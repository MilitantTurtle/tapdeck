"""VST3 voice plugins for TapDeck Mic: finds the ones on this PC and runs the chosen one in its own process
(pluginhost.py). People install the plugins themselves; TapDeck comes with none."""
import hashlib
import importlib.util
import json
import logging
import os
import queue
import subprocess
import sys
import threading
import time

import paths

log = logging.getLogger("tapdeck")
HAVE = importlib.util.find_spec("pedalboard") is not None
WHY = "" if HAVE else "Voice plugins need the pedalboard package (.venv\\Scripts\\python -m pip install pedalboard)"
CREATE_NO_WINDOW = 0x08000000
IDLE_S = 300        # an unused plugin is unloaded after this long
LOAD_S = 60         # AI voice plugins read a big model first


def folders(data_dir):
    """Where Windows programs put VST3 plugins, plus TapDeck's own plugins folder."""
    out = [os.path.join(data_dir, "plugins")]
    for base, sub in ((os.environ.get("CommonProgramFiles"), "VST3"),
                      (os.environ.get("LOCALAPPDATA"), os.path.join("Programs", "Common", "VST3"))):
        if base:
            out.append(os.path.join(base, sub))
    return out


def plugin_id(path):
    return "vst-" + hashlib.sha1(os.path.normcase(os.path.abspath(path)).encode("utf-8")).hexdigest()[:10]


def find(data_dir):
    """[{"id", "name", "path"}] of the VST3 plugins on this PC (a .vst3 is a file or a folder)."""
    out = {}
    for top in folders(data_dir):
        for d, dirs, files in os.walk(top):
            for f in [x for x in dirs + files if x.lower().endswith(".vst3")]:
                p = os.path.join(d, f)
                out[plugin_id(p)] = {"id": plugin_id(p), "name": os.path.splitext(f)[0], "path": p}
            dirs[:] = [x for x in dirs if not x.lower().endswith(".vst3")]
    return sorted(out.values(), key=lambda x: x["name"].lower())


class Plugin:
    """The running plugin. process() is called from the mic callback, so it never waits: it hands a block over and
    takes what has come back. While the plugin loads, or if it stops, the mic is silent rather than your real voice."""

    def __init__(self, data_dir, ring):
        self.data_dir = data_dir
        self.new_ring, self.ring = ring, ring()
        self.lock = threading.RLock()
        self.p = None
        self.spec = None                # the plugin that runs or should run: {"id", "name", "path"}
        self.state = "off"              # off | loading | ready | error
        self.err, self.editor = "", False
        self.q = None
        self.used = self.since = 0.0

    def info(self):
        s = self.spec
        return {"state": self.state, "id": s["id"] if s else "", "name": s["name"] if s else "",
                "error": self.err, "editor": self.editor}

    def state_file(self, pid):
        return os.path.join(self.data_dir, "plugins", pid + ".state")

    def start(self, spec):
        """Load this plugin (or keep it, if it already runs). Returns at once."""
        with self.lock:
            self.used = time.monotonic()
            if self.spec and self.spec["id"] == spec["id"] and self.state in ("loading", "ready"):
                return
            self.stop()
            self.spec, self.state, self.err, self.since = dict(spec), "loading", "", time.monotonic()
            self.ring = self.new_ring()
            os.makedirs(os.path.join(self.data_dir, "plugins"), exist_ok=True)
            if paths.FROZEN:
                cmd = [sys.executable, "--plugin-host"]
            else:
                py = os.path.join(os.path.dirname(sys.executable), "python.exe")
                cmd = [py if os.path.exists(py) else sys.executable, os.path.join(paths.APP, "pluginhost.py")]
            cmd += [spec["path"], spec.get("effect") or "", self.state_file(spec["id"])]
            try:
                with open(os.path.join(self.data_dir, "plugin-host.log"), "ab") as errlog:
                    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errlog,
                                         cwd=paths.APP, creationflags=CREATE_NO_WINDOW if os.name == "nt" else 0)
            except OSError as e:
                self.state, self.err = "error", str(e)
                return
            self.p, self.q = p, queue.Queue()
            threading.Thread(target=self._write, args=(p, self.q), daemon=True).start()
            threading.Thread(target=self._read, args=(p, self.ring), daemon=True).start()

    def stop(self):
        with self.lock:
            p, q, self.p, self.q = self.p, self.q, None, None
            self.spec, self.state, self.err, self.editor = None, "off", "", False
        if p is not None:
            q.put((b"Q", b""))
            q.put(None)
            threading.Thread(target=self._reap, args=(p,), daemon=True).start()

    @staticmethod
    def _reap(p, wait=4):
        try:
            p.wait(wait)
        except subprocess.TimeoutExpired:
            p.kill()

    def shutdown(self):
        p = self.p
        self.stop()
        if p is not None:
            self._reap(p, 2)  # it saves the plugin's settings on the way out

    def open_editor(self):
        with self.lock:
            if self.state != "ready":
                raise RuntimeError(self.err or "The plugin is still loading; try again in a moment")
            if not self.editor:
                self.q.put((b"E", b""))

    def tick(self, wanted):
        """Every second or so: unload it when it hasn't been used for a while, give up on one that never loads."""
        now = time.monotonic()
        with self.lock:
            if wanted or self.editor:
                self.used = now
            if self.state == "loading" and now - self.since > LOAD_S:
                p, name = self.p, self.spec["name"]
                self._failed(p, "%s took too long to load" % name)
                p.kill()
            elif self.state != "off" and now - self.used > IDLE_S:
                self.stop()

    def process(self, x):
        q = self.q
        if self.state != "ready" or q is None:
            return x * 0
        if q.qsize() < 20:              # it can't keep up: skip instead of building up delay
            q.put((b"A", x.tobytes()))
        return self.ring.read(len(x))

    # ---- the pipe
    def _failed(self, p, why):
        with self.lock:
            if self.p is p:
                self.state, self.err, self.editor, self.p = "error", why, False, None
                if self.q is not None:
                    self.q.put(None)
                    self.q = None
                log.warning("voice plugin: %s", why)

    def _write(self, p, q):
        import pluginhost
        try:
            while True:
                m = q.get()
                if m is None:
                    break
                p.stdin.write(pluginhost.HEAD.pack(m[0], len(m[1])) + m[1])
                p.stdin.flush()
        except (OSError, ValueError):
            pass
        try:
            p.stdin.close()
        except OSError:
            pass

    def _read(self, p, ring):
        import numpy as np
        import pluginhost
        head = pluginhost.HEAD
        name = self.spec["name"] if self.spec else "The plugin"
        try:
            while True:
                b = p.stdout.read(head.size)
                if len(b) < head.size:
                    break
                kind, n = head.unpack(b)
                data = p.stdout.read(n) if n else b""
                if kind == b"A":
                    ring.write(np.frombuffer(data, np.float32))
                    continue
                m = json.loads(data)
                if m["event"] == "error":
                    self._failed(p, m["error"])
                    p.kill()
                elif self.p is p:
                    if m["event"] == "ready":
                        self.state = "ready"
                        log.info("voice plugin loaded: %s", m.get("name") or name)
                    elif m["event"] == "editor":
                        self.editor = bool(m.get("open"))
        except (OSError, ValueError):
            pass
        self._failed(p, "%s stopped by itself. Pick its voice again to restart it." % name)
