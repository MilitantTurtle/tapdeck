"""Runs one VST3 voice plugin for TapDeck Mic, in its own process.

plugins.py starts this (`python pluginhost.py <plugin.vst3> <effect name> <state file>`, or `TapDeck.exe
--plugin-host ...`). A plugin is other people's code: apart from TapDeck, a crash in one can't take the deck and
the mic down with it, and its window gets the main thread it needs.

Messages both ways are <type: 1 byte><length: 4 bytes><data>:
  -> A mono float32 audio at 48 kHz    <- A the same, processed (empty while the plugin fills its own delay)
  -> E open the plugin's window        <- J {"event": "ready" | "error" | "editor" | "saved", ...}
  -> Q quit (also when stdin closes)
The plugin's settings (its state) are loaded from the state file and saved there when its window closes and on quit.
"""
import json
import os
import queue
import struct
import sys
import threading
import time

RATE = 48000
HEAD = struct.Struct("<cI")


def _pipes():
    """The binary pipes to TapDeck. Anything a plugin prints goes to stderr instead of into the audio."""
    if os.name == "nt":
        import ctypes
        import msvcrt
        k = ctypes.windll.kernel32
        k.GetStdHandle.restype = ctypes.c_void_p
        k.GetStdHandle.argtypes = [ctypes.c_uint32]
        # straight from the handles: TapDeck.exe has no console, so sys.stdin/stdout can be None there
        r = msvcrt.open_osfhandle(k.GetStdHandle(0xFFFFFFF6), os.O_RDONLY | os.O_BINARY)
        w = os.dup(msvcrt.open_osfhandle(k.GetStdHandle(0xFFFFFFF5), os.O_BINARY))
        msvcrt.setmode(w, os.O_BINARY)
    else:
        r, w = os.dup(0), os.dup(1)
    try:
        os.dup2(2, 1)
    except OSError:
        pass
    sys.stdout = sys.stderr or open(os.devnull, "w")
    return os.fdopen(r, "rb", buffering=65536), os.fdopen(w, "wb", buffering=0)


def plugin_file(path):
    """A .vst3 can be a folder with the plugin itself in Contents\\x86_64-win; on Windows pedalboard only opens that."""
    if os.name != "nt" or not os.path.isdir(path):
        return path
    d = os.path.join(path, "Contents", "x86_64-win")
    names = sorted(f for f in os.listdir(d) if f.lower().endswith(".vst3")) if os.path.isdir(d) else []
    if not names:
        raise RuntimeError("%s has no 64-bit Windows version inside" % os.path.basename(path))
    same = os.path.basename(path).lower()
    return os.path.join(d, next((f for f in names if f.lower() == same), names[0]))


class Host:
    def __init__(self, path, name, state):
        self.path, self.name, self.state = path, name, state
        self.inp, self.out = _pipes()
        self.wlock = threading.Lock()
        self.jobs = queue.Queue()
        self.quit = threading.Event()  # also closes the plugin's window
        self.plugin = None
        self.mono = False
        self.heard = 0.0  # when audio last came

    def send(self, kind, data=b""):
        if isinstance(data, dict):
            data = json.dumps(data).encode("utf-8")
        with self.wlock:
            self.out.write(HEAD.pack(kind, len(data)) + data)

    # ---- the plugin
    def load(self):
        import numpy as np
        from pedalboard import VST3Plugin
        self.path = plugin_file(self.path)
        names = VST3Plugin.get_plugin_names_for_file(self.path)
        name = self.name if self.name in names else (names[0] if names else None)
        p = VST3Plugin(self.path, plugin_name=name)
        if not p.is_effect:
            raise RuntimeError("%s is an instrument, not an effect" % (name or "This plugin"))
        if self.state and os.path.isfile(self.state):
            try:
                with open(self.state, "rb") as f:
                    p.raw_state = f.read()
            except Exception as e:
                print("plugin settings not restored: %s" % e, file=sys.stderr)
        self.plugin = p
        silence = np.zeros(480, np.float32)
        try:
            self.run(silence)
        except Exception:  # some voice plugins only take one channel
            self.mono = True
            self.run(silence)
        p.reset()
        return name or p.name

    def run(self, x):
        import numpy as np
        buf = x[None, :] if self.mono else np.stack((x, x))
        y = self.plugin.process(buf, RATE, buffer_size=max(1, len(x)), reset=False)
        return np.nan_to_num(y.mean(axis=0) if y.ndim == 2 else y).astype(np.float32)

    def save(self):
        if not (self.state and self.plugin):
            return
        try:
            if time.monotonic() - self.heard > 0.5:  # changed settings only reach the plugin's state with some audio
                import numpy as np
                self.run(np.zeros(480, np.float32))
            data = bytes(self.plugin.raw_state)
            tmp = self.state + ".tmp"
            with open(tmp, "wb") as f:
                f.write(data)
            os.replace(tmp, self.state)
        except Exception as e:
            print("plugin settings not saved: %s" % e, file=sys.stderr)
            return
        try:
            self.send(b"J", {"event": "saved"})
        except Exception:
            pass  # TapDeck already closed; the state file is on disk

    # ---- the pipe (its own thread: audio goes on while the plugin's window is open)
    def read(self):
        import numpy as np
        try:
            while True:
                head = self.inp.read(HEAD.size)
                if len(head) < HEAD.size:
                    break
                kind, n = HEAD.unpack(head)
                data = self.inp.read(n) if n else b""
                if len(data) < n or kind == b"Q":
                    break
                if kind == b"A":
                    self.heard = time.monotonic()
                    self.send(b"A", self.run(np.frombuffer(data, np.float32)).tobytes())
                else:
                    self.jobs.put(kind)
        except Exception as e:
            try:
                self.send(b"J", {"event": "error", "error": "The plugin stopped: %s" % e})
            except Exception:
                pass
        self.quit.set()
        self.jobs.put(b"Q")

    def main(self):
        try:
            name = self.load()
        except Exception as e:
            self.send(b"J", {"event": "error", "error": str(e).strip().split("\n")[0][:300] or type(e).__name__})
            return
        self.send(b"J", {"event": "ready", "name": name})
        threading.Thread(target=self.read, daemon=True).start()
        while True:
            job = self.jobs.get()
            if job == b"Q":
                break
            if job == b"E":
                try:
                    self.send(b"J", {"event": "editor", "open": True})
                    self.plugin.show_editor(self.quit)
                    self.send(b"J", {"event": "editor", "open": False})
                except Exception as e:
                    print("plugin window: %s" % e, file=sys.stderr)
                    if not self.quit.is_set():
                        self.send(b"J", {"event": "editor", "open": False, "error": str(e)[:300]})
                self.save()
        self.save()


def main(args):
    path, name, state = (list(args) + ["", "", ""])[:3]
    try:
        Host(path, name, state).main()
    except (BrokenPipeError, OSError):
        pass  # TapDeck went away
    sys.stderr and sys.stderr.flush()
    os._exit(0)  # some plugins hang while being taken down


if __name__ == "__main__":
    main(sys.argv[1:])
