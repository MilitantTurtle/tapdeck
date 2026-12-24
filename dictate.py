"""Voice typing: tap a TapDeck key, talk, and the words are typed into whatever has focus on the PC.

The PC's own microphone records (the one picked in the mixer, through the same clean-up filters as TapDeck
Mic), Whisper turns it into text offline (faster-whisper in dictate_worker.py, on the GPU when there is one),
and winactions.type_text types it as Unicode key presses. Tapping the iPad doesn't move the PC's focus, so
the text lands in the field you left the cursor in.

Optional: needs `pip install -r requirements-dictation.txt`. Settings in data/dictate.json.
"""
import base64
import importlib.util
import json
import logging
import os
import re
import subprocess
import sys
import threading
import time

import micfx
import paths
import winactions as wa

log = logging.getLogger("tapdeck")

HAVE = importlib.util.find_spec("faster_whisper") is not None
WHY = "" if HAVE else ("Voice typing isn't in the packaged TapDeck yet: it needs TapDeck run from source." if paths.FROZEN
                       else "It needs faster-whisper: in TapDeck's folder run "
                            ".venv\\Scripts\\python -m pip install -r requirements-dictation.txt")

MODELS = [  # (name, label, size on disk)
    ("large-v3-turbo", "Large v3 Turbo (best, needs a GPU)", "1.6 GB"),
    ("distil-large-v3", "Distil Large v3 (English only, fast)", "1.5 GB"),
    ("medium", "Medium", "1.5 GB"),
    ("small", "Small (fine on the CPU)", "480 MB"),
    ("base", "Base (fastest, rougher)", "145 MB"),
]
DEFAULTS = {
    "model": "large-v3-turbo",
    "device": "auto",       # auto | cuda | cpu
    "language": "en",       # "" = detect it each time
    "live": False,          # type words as you talk (they settle a second or two behind you) instead of at the end
    "autoStop": 2.0,        # stop after this many seconds of quiet once you've said something; 0 = tap to stop
    "maxSec": 600,          # never record longer than this
    "after": "space",       # what to type after the text: space | none | enter
    "unloadMin": 10,        # free the model's memory after this many idle minutes; 0 = keep it loaded
                            # (a model loaded with a Load key stays until it's unloaded)
    "prompt": "",           # words Whisper should expect (names, jargon)
}
# settings each key (or the Discord button) can bring along; the rest (model, memory) is shared
PER_USE = ("live", "autoStop", "maxSec", "after", "language", "prompt")
CREATE_NO_WINDOW = 0x08000000
RATE = micfx.RATE           # recording rate; Whisper wants 16 kHz (RATE / 3)
SR = 16000
HOLD = 1                    # "as I talk" waits for this many newer words before typing one
MAX_SEC = 1800              # longest allowed setting (30 min = 115 MB of 16 kHz audio)


class Pcm:
    """The recording at 16 kHz: small blocks from the audio callback, sealed into bigger ones when read."""

    def __init__(self):
        self.lock = threading.Lock()
        self.small, self.blocks, self.starts, self.n = [], [], [], 0

    def add(self, x):
        with self.lock:
            self.small.append(x)

    def _seal(self):
        with self.lock:
            sm, self.small = self.small, []
        if sm:
            a = micfx.np.concatenate(sm)
            self.blocks.append(a)
            self.starts.append(self.n)
            self.n += len(a)

    def total(self):
        self._seal()
        return self.n

    def get(self, start=0):
        self._seal()
        parts = [b[max(0, start - s):] for s, b in zip(self.starts, self.blocks) if s + len(b) > start]
        return micfx.np.concatenate(parts) if parts else micfx.np.zeros(0, micfx.np.float32)


def _norm(w):
    return re.sub(r"[^\w']", "", w.lower())


def _level_up(y, ref_pk=0.0):
    """Bring a quiet mic up to a sensible level (at most +30 dB); a single loud knock doesn't decide it.
    ref_pk keeps silent chunks (after buf0 trims) from suddenly getting boosted +30 dB."""
    np = micfx.np
    if not len(y):
        return y
    pk = max(float(np.percentile(np.abs(y), 99.9)), float(ref_pk)) or 1e-9
    return np.clip(y * min(0.5 / pk, 30.0), -1, 1).astype(np.float32)


class Worker:
    """The dictate_worker.py process and its one-line-per-message pipe."""

    def __init__(self):
        self.p = None
        self.lock = threading.Lock()
        self.info = {}

    def alive(self):
        return self.p is not None and self.p.poll() is None

    def start(self):
        if paths.FROZEN:
            cmd = [sys.executable, "--dictate-worker"]
        else:
            py = os.path.join(os.path.dirname(sys.executable), "python.exe")
            cmd = [py if os.path.exists(py) else sys.executable, os.path.join(paths.APP, "dictate_worker.py")]
        errlog = open(os.path.join(paths.DATA, "dictate-worker.log"), "ab")
        env = dict(os.environ, PYTHONUNBUFFERED="1", HF_HUB_DISABLE_TELEMETRY="1", HF_HUB_DISABLE_PROGRESS_BARS="1")
        self.p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errlog, env=env,
                                  creationflags=CREATE_NO_WINDOW, cwd=paths.APP)
        errlog.close()

    def ask(self, msg):
        with self.lock:
            if not self.alive():
                raise RuntimeError("the voice typing engine isn't running")
            self.p.stdin.write((json.dumps(msg) + "\n").encode("utf-8"))
            self.p.stdin.flush()
            line = self.p.stdout.readline()
        if not line:
            raise RuntimeError("the voice typing engine stopped (see dictate-worker.log in the data folder)")
        r = json.loads(line)
        if not r.get("ok"):
            raise RuntimeError(r.get("error") or "voice typing failed")
        return r

    def stop(self):
        p, self.p = self.p, None
        self.info = {}
        if p is None:
            return
        try:
            p.stdin.write(b'{"cmd": "quit"}\n')
            p.stdin.flush()
            p.wait(3)
        except Exception:
            try:
                p.kill()
            except Exception:
                pass


class Dictation:
    def __init__(self, mic, data_dir):
        self.mic = mic
        self.path = os.path.join(data_dir, "dictate.json")
        self.models_dir = os.path.join(data_dir, "models")
        self.s = self._load()
        self.lock = threading.RLock()
        self.state = "idle"          # idle | recording | transcribing
        self.model_state = "off"     # off | loading | ready | error
        self.err, self.msg = "", ""
        self.seq = 0                 # counts finished recordings, so the deck shows each result once
        self.worker = Worker()
        self.load_done = threading.Event()
        self.cancel_load = False     # "free memory" pressed while it was still loading
        self.held = False            # loaded with a Load key: stays loaded until it's unloaded by hand
        self.stream = None
        self.pcm, self.levels = Pcm(), []
        self.cur = {k: self.s[k] for k in PER_USE}  # the running recording's settings
        self.dec_b = self.dec_zi = None
        self.lvl_sos = self.lvl_zi = None
        self.dec_phase, self.live_now, self.typed = 0, False, ""
        self.t_start = self.last_speech = self.last_sound = 0.0
        self.last_speech_n = self.last_sound_n = 0
        self.peak = 0.0
        self.heard = 0
        self.last_used = time.monotonic()
        self.filters = micfx.Filters() if micfx.HAVE else None
        self.last_text = ""
        threading.Thread(target=self._watch, name="dictate", daemon=True).start()

    # ---- settings
    def _load(self):
        s = dict(DEFAULTS)
        try:
            with open(self.path, encoding="utf-8") as f:
                s.update({k: v for k, v in json.load(f).items() if k in DEFAULTS})
        except (OSError, ValueError):
            pass
        return s

    @staticmethod
    def _clean(k, v):
        if k in ("autoStop", "maxSec", "unloadMin"):
            return max(0.0, min(float(v), float(MAX_SEC)))
        if k == "live":
            return bool(v)
        if k == "model" and v not in [m[0] for m in MODELS]:
            raise ValueError("Unknown model")
        if k == "device" and v not in ("auto", "cuda", "cpu"):
            raise ValueError("Unknown device")
        if k == "after" and v not in ("space", "none", "enter"):
            raise ValueError("Unknown option")
        return str(v)[:400]

    def update(self, patch):
        old = dict(self.s)
        for k, v in (patch or {}).items():
            if k in DEFAULTS:
                self.s[k] = self._clean(k, v)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.s, f, indent=2)
        os.replace(tmp, self.path)
        if (old["model"], old["device"]) != (self.s["model"], self.s["device"]) and self.state == "idle":
            self.unload()  # the next use loads the new one
        return self.info()

    def info(self):
        cached = os.path.isdir(self.models_dir) and any(
            self.s["model"] in n for n in os.listdir(self.models_dir) if n.startswith("models--"))
        return {"settings": self.s, "models": [{"id": m[0], "name": m[1], "size": m[2]} for m in MODELS],
                "available": HAVE and micfx.HAVE, "why": WHY or (micfx.WHY if not micfx.HAVE else ""),
                "downloaded": cached, "status": self.brief(), "engine": self.worker.info,
                "current": self.cur}

    def brief(self):
        return {"state": self.state, "model": self.model_state, "error": self.err, "msg": self.msg, "seq": self.seq,
                "unloading": self.model_state == "loading" and self.cancel_load,
                "secs": round(time.monotonic() - self.t_start, 1) if self.state == "recording" else 0}

    # ---- the model (in the worker process)
    def ensure_model(self):
        """Start loading the model in the background (if it isn't already)."""
        with self.lock:
            self.cancel_load = False
            if self.model_state == "loading" or (self.model_state == "ready" and self.worker.alive()):
                return
            self.model_state, self.err = "loading", ""
            self.load_done.clear()
        threading.Thread(target=self._load_model, name="dictate-load", daemon=True).start()

    def _load_model(self):
        try:
            os.makedirs(self.models_dir, exist_ok=True)
            self.worker.stop()
            self.worker.start()
            r = self.worker.ask({"cmd": "load", "model": self.s["model"], "device": self.s["device"],
                                 "root": self.models_dir})
            log.info("Voice typing: %s loaded on %s in %ss", r.get("model"), r.get("device"), r.get("secs"))
            with self.lock:
                if self.cancel_load:
                    self.worker.stop()
                    self.model_state = "off"
                    log.info("Voice typing: model unloaded")
                else:
                    self.worker.info = {"device": r.get("device"), "model": r.get("model")}
                    self.model_state = "ready"
        except Exception as e:
            self.worker.stop()
            self.model_state, self.err = "error", "Couldn't load the speech model: %s" % e
            log.warning("Voice typing: %s", self.err)
            if self.held and self.state == "idle":  # a Load key started this: the deck shows what went wrong
                self.seq += 1
        finally:
            self.last_used = time.monotonic()
            self.load_done.set()

    def unload(self):
        with self.lock:
            if self.state != "idle":
                return
            self.held = False
            if self.model_state == "loading":  # the loader frees it as soon as it's done
                self.cancel_load = True
                return
            if self.worker.alive():
                log.info("Voice typing: model unloaded")
            self.worker.stop()
            self.model_state = "off"

    # ---- separate keys: one loads the model, one unloads it, one only listens
    def press(self, do, opts=None):
        """A voice typing key: do = "load" | "unload" | "listen"; anything else is the all-in-one key."""
        if do == "load":
            return self.load_key()
        if do == "unload":
            return self.unload_key()
        if do == "listen":
            return self.listen(opts)
        return self.toggle(opts)

    def load_key(self):
        """Load the model and keep it loaded (no idle timer) until it's unloaded by hand."""
        if not HAVE:
            raise RuntimeError(WHY)
        with self.lock:
            self.held = True
            if self.model_state == "ready" and self.worker.alive():
                return "Voice typing is already loaded"
            self.ensure_model()
        return ("Loading voice typing…" if self.info()["downloaded"] else
                "Downloading the speech model: give it a few minutes")

    def unload_key(self):
        with self.lock:
            if self.state == "recording":
                raise RuntimeError("Still listening: press Dictate to stop first")
            if self.state != "idle":
                raise RuntimeError("Still writing the last bit: try again in a moment")
            was = self.model_state
            self.unload()
            self.err = ""
        return ("It unloads as soon as it has finished loading" if was == "loading" else
                "Voice typing unloaded" if was == "ready" else "Voice typing isn't loaded")

    def listen(self, opts=None):
        """Start or stop listening with a model that's already loaded. It never loads one, and only stops when
        it's pressed again (or at the longest time)."""
        with self.lock:
            if self.state == "idle":
                loading = self.model_state == "loading" and not self.cancel_load
                if not loading and not (self.model_state == "ready" and self.worker.alive()):
                    raise RuntimeError("Voice typing isn't loaded: press your Load key first")
                self.start(dict({"live": True, "maxSec": 600}, **dict(opts or {}, autoStop=0)))
                return ("Listening… your words appear once the model has loaded" if loading else
                        "Listening… press again to stop")
        return self.toggle()

    # ---- recording
    def toggle(self, opts=None):
        """opts: this key's own settings (PER_USE); anything missing comes from data/dictate.json."""
        if self.state == "recording":
            return self.stop()
        if self.state == "transcribing":
            return "Still writing the last bit…"
        return self.start(opts)

    def start(self, opts=None):
        if not HAVE:
            raise RuntimeError(WHY)
        if not micfx.HAVE:
            raise RuntimeError(micfx.WHY)
        with self.lock:
            if self.state != "idle":
                return "Already listening"
            cur = {k: self.s[k] for k in PER_USE}
            for k, v in (opts or {}).items():
                if k in PER_USE and v is not None:
                    cur[k] = self._clean(k, v)
            self.cur = cur
            self.pcm, self.levels, self.heard = Pcm(), [], 0
            self.err, self.msg = "", ""
            self.filters = micfx.Filters()
            np = micfx.np
            self.dec_b = micfx.sps.firwin(48, 7000, fs=RATE).astype(np.float64) if micfx.HAVE_FILTERS else None
            self.dec_zi = np.zeros(47) if micfx.HAVE_FILTERS else None
            self.lvl_sos = micfx.sps.butter(4, 150, "highpass", fs=RATE, output="sos") if micfx.HAVE_FILTERS else None
            self.lvl_zi = np.zeros((len(self.lvl_sos), 2)) if self.lvl_sos is not None else None
            self.dec_phase = 0
            self.live_now = bool(self.cur["live"])
            self.typed = ""
            self.last_speech_n = self.last_sound_n = 0
            self.peak = 0.0
            self.mic._call(self._open)
            self.t_start = self.last_speech = self.last_sound = time.monotonic()
            self.state = "recording"
            if self.live_now:
                threading.Thread(target=self._live, name="dictate-live", daemon=True).start()
        self.ensure_model()
        first = self.model_state != "ready" and not self.info()["downloaded"]
        return ("Listening… (the first time, the speech model downloads: give it a few minutes)" if first
                else "Listening… tap again when you're done" if not self.cur["autoStop"] else "Listening…")

    def _open(self):  # on the micfx audio thread (PortAudio only works from there)
        sd = micfx.sd
        # PortAudio must be (re)started on this thread before it can open streams here (otherwise a bogus
        # "GetNameFromCategory" host error); _rescan does that, and only while nothing else is open
        self.mic._rescan()
        ii, idev = self.mic._find(self.mic.s["input"], "in")
        if ii is None:
            raise RuntimeError("No microphone found" if not self.mic.s["input"] else
                               "Microphone '%s' isn't connected" % self.mic.s["input"])
        st = sd.InputStream(device=ii, samplerate=RATE, channels=1 if idev["max_input_channels"] == 1 else 2,
                            dtype="float32", blocksize=micfx.BLOCK, extra_settings=sd.WasapiSettings(auto_convert=True),
                            callback=self._cb)
        st.start()
        self.stream = st
        self.mic.ext_streams.add(st)  # keeps micfx from restarting PortAudio under it

    def _close(self):  # on the micfx audio thread
        st, self.stream = self.stream, None
        if st is not None:
            self.mic.ext_streams.discard(st)
            try:
                st.abort()
                st.close()
            except Exception:
                pass

    def _cb(self, indata, frames, t, status):
        try:
            np = micfx.np
            x = indata.mean(axis=1) if indata.shape[1] > 1 else indata[:, 0].copy()
            x = self.filters.process(x.astype(np.float32), self.mic.s["clean"])
            # high-pass the level meter at 150 Hz (4th order) so sub-80 Hz mic rumble / desk thumps don't fake speech
            if self.lvl_sos is not None:
                xl, self.lvl_zi = micfx.sps.sosfilt(self.lvl_sos, x, zi=self.lvl_zi)
            else:
                xl = x
            self.levels.append(float(10 * np.log10(np.mean(xl * xl) + 1e-12)))
            # down to 16 kHz as it comes in (anti-alias FIR, then every 3rd sample): 4 bytes per sample, so
            # half an hour stays around 115 MB
            if self.dec_b is not None:
                y, self.dec_zi = micfx.sps.lfilter(self.dec_b, 1.0, x, zi=self.dec_zi)
            else:
                y = x
            self.pcm.add(y[self.dec_phase::3].astype(np.float32))
            self.dec_phase = (self.dec_phase - len(x)) % 3
        except Exception as e:
            self.err = "Recording: %s" % e

    def _speech_check(self):
        """Is the latest audio speech? Level against the recording's own noise floor (no fixed threshold)."""
        np = micfx.np
        lv = self.levels
        if len(lv) < 30:
            return
        if len(lv) > 6000:  # the last minute is plenty for the noise floor
            del lv[:len(lv) - 3000]
        floor = float(np.percentile(lv, 10))
        thr = max(floor + 12.0, -72.0)
        recent = lv[-10:]
        now = time.monotonic()
        total_n = self.pcm.total()
        loud_idx = [i for i, v in enumerate(recent) if v > thr]
        if len(loud_idx) >= 3:
            self.heard += len(loud_idx)
            age = (len(recent) - 1 - loud_idx[-1]) * 0.01
            self.last_speech = max(self.last_speech, now - age)
            self.last_speech_n = max(self.last_speech_n, total_n - int(age * SR))
        # the quiet timer goes by a softer test: a quiet word or an "um" while you think keeps it listening
        soft_idx = [i for i, v in enumerate(recent) if v > max(floor + 8.0, -76.0)]
        if len(soft_idx) >= 3:
            age = (len(recent) - 1 - soft_idx[-1]) * 0.01
            self.last_sound = max(self.last_sound, now - age)
            self.last_sound_n = max(self.last_sound_n, total_n - int(age * SR))

    def stop(self, why=""):
        with self.lock:
            if self.state != "recording":
                return None
            try:
                self.mic._call(self._close)
            except Exception as e:
                log.warning("Voice typing: closing the mic: %s", e)
            self.state = "transcribing"
        if not self.live_now:  # the live thread does its own last pass
            threading.Thread(target=self._finish, name="dictate-stt", daemon=True).start()
        return why or "Writing…"

    def _wait_model(self):
        if not self.load_done.wait(900):
            raise RuntimeError("the speech model is taking too long to load")
        if self.model_state != "ready":
            raise RuntimeError(self.err or "the speech model isn't loaded")

    def _stt(self, y, prompt="", words=False):
        pcm = (y * 32767).astype(micfx.np.int16).tobytes()
        return self.worker.ask({"cmd": "transcribe", "pcm": base64.b64encode(pcm).decode("ascii"), "words": words,
                                "language": self.cur["language"], "prompt": prompt})

    def _done(self, text):
        self.last_text = text
        self.msg = "Typed: " + (text if len(text) <= 60 else text[:57] + "…") if text else "Didn't catch any words"

    def _after(self):
        return {"space": " ", "enter": "\n", "none": ""}.get(self.cur["after"], " ")

    def _finish(self):
        """Typing at the end: the whole recording in one go (the most accurate)."""
        try:
            y = _level_up(self.pcm.get())
            if len(y) < SR // 4:
                self.msg = "Nothing recorded"
                return
            self._wait_model()
            r = self._stt(y, self.cur["prompt"])
            text = (r.get("text") or "").strip()
            log.info("Voice typing: %.1fs of audio -> %d characters in %ss", len(y) / float(SR), len(text), r.get("secs"))
            if text:
                wa.type_text(text + self._after())
            self._done(text)
        except Exception as e:
            self.err = "Voice typing: %s" % e
            log.warning("%s", self.err)
        finally:
            self.pcm = Pcm()
            self.last_used = time.monotonic()
            self.seq += 1
            self.state = "idle"

    # ---- "as I talk": the recent audio is transcribed again every ~0.8 s and a word is typed once two passes
    # in a row agree on it (LocalAgreement, as in whisper_streaming). Typed words can't be taken back.
    def _paused(self, secs=0.6):
        """Quiet for at least secs since the last speech (the watchdog tracks it every 0.1 s)."""
        return self.heard > 0 and time.monotonic() - self.last_speech >= secs

    @staticmethod
    def _after_typed(words, typed, done_t):
        """Index of the first word in this pass that isn't typed yet. Found by matching the end of the typed
        text inside the pass (word times wobble by a few tenths of a second between passes, so time alone
        loses words); by time when nothing matches."""
        by_time = sum(1 for w in words if (w[0] + w[1]) / 2 < done_t)
        if not typed:
            return by_time
        tn, wn = [_norm(w[2]) for w in typed], [_norm(w[2]) for w in words]
        for k in range(min(6, len(tn)), 0, -1):
            hits = [j for j in range(k, len(wn) + 1) if wn[j - k:j] == tn[-k:]]
            if k == 1:  # a single common word ("the") only counts close to where it should be
                hits = [j for j in hits if abs(j - by_time) <= 2]
            if hits:
                return min(hits, key=lambda j: abs(j - by_time))
        return by_time

    def _live(self):
        buf0 = 0                  # where the audio still being worked on starts (16 kHz samples)
        done_t = 0.0              # end of the last typed word (seconds into the recording)
        typed, hyp = [], []       # typed words / the last pass's not-yet-agreed words, as (start, end, word)
        last_n = pass_n = 0
        hyp_key, hyp_t = None, 0.0
        try:
            while True:
                final = self.state != "recording"
                if not final:
                    time.sleep(0.1)
                    if self.model_state != "ready":
                        continue
                    cur_n = self.pcm.total()
                    now = time.monotonic()
                    # nothing pending and already transcribed past the last audible sound: stay quiet
                    # (saves GPU and stops Whisper hallucinating "..." during long thinking pauses)
                    if not hyp and (self.last_sound_n == 0 or pass_n >= self.last_sound_n + int(0.8 * SR)):
                        last_n = max(last_n, cur_n - int(0.45 * SR))
                        continue
                    # a fresh pass every 0.8 s of audio while talking; quicker (0.35 s) once you pause
                    pausing = self._paused(0.35)
                    need_tail = pausing and pass_n < self.last_speech_n + int(0.3 * SR)
                    step = 0.35 if (pausing and (hyp or need_tail)) else 0.8
                    if cur_n - last_n < int(step * SR) and not (need_tail and cur_n >= self.last_speech_n + int(0.3 * SR)):
                        continue
                else:
                    self._wait_model()
                    if not hyp and (self.last_sound_n == 0 or (pass_n > 0 and pass_n >= self.last_sound_n + int(0.8 * SR))):
                        break
                y_raw = self.pcm.get(buf0)
                pass_end = buf0 + len(y_raw)
                last_n = pass_end
                if len(y_raw) >= SR // 2:
                    if self.heard > 0 and self.last_speech_n > buf0:
                        self.peak = float(micfx.np.percentile(micfx.np.abs(y_raw), 99.9))
                    y = _level_up(y_raw, self.peak if self.last_speech_n <= buf0 else 0.0)
                    # (no typed text as a prompt: Whisper copies its style, and early words have no full stops)
                    r = self._stt(y, self.cur["prompt"], words=True)
                    pass_n = pass_end
                    off = buf0 / float(SR)
                    audio_t = pass_end / float(SR)
                    words = [(a + off, b + off, w) for a, b, w in (r.get("words") or []) if _norm(w)]
                    new = words[self._after_typed(words, [w for w in typed if w[1] > off - 0.6], done_t):]
                    if final:
                        agree = new
                    else:
                        now = time.monotonic()
                        agree = []
                        # never the newest word while talking: its punctuation isn't known yet (no full stop
                        # until the next sentence starts) and Whisper often stretches its end time to the end
                        for a, b in zip(new[:-HOLD], hyp):  # punctuation must agree too ("typing" vs "typing.")
                            if a[2].strip() != b[2].strip():
                                break
                            agree.append(a)
                        # once you've paused, release held words promptly (target <= ~1.5 s):
                        # 1) two passes agree and you paused (or >=0.75 s quiet after the last word)
                        # 2) quiet >=0.95 s with audio covering past speech end (even if punctuation on an
                        #    earlier word flickered, so words are never held hostage)
                        # 3) safety net if room noise hides the pause: same words sitting >=1.25 s
                        if new:
                            same_all = len(hyp) == len(new) and all(
                                a[2].strip() == b[2].strip() for a, b in zip(new, hyp))
                            same_tail = len(agree) == len(new) - HOLD and len(hyp) >= len(new) and all(
                                a[2].strip() == b[2].strip() for a, b in zip(new[len(agree):], hyp[len(agree):]))
                            same_words = len(hyp) == len(new) and all(
                                _norm(a[2]) == _norm(b[2]) for a, b in zip(new, hyp))
                            paused = self._paused(0.45)
                            paused_long = self._paused(0.95) and pass_n >= self.last_speech_n + int(0.25 * SR)
                            tail_quiet = audio_t - new[-1][1] >= 0.75
                            if (same_all or same_tail) and (paused or tail_quiet or (hyp_t > 0 and now - hyp_t >= 0.85)):
                                agree = list(new)
                            elif paused_long:
                                agree = list(new)
                            elif same_words and hyp_t > 0 and now - hyp_t >= 1.25:
                                agree = list(new)
                        if not agree and len(y) > 25 * SR and len(new) > 4:  # it keeps changing its mind
                            agree = new[:len(new) // 2]
                        hyp = new[len(agree):]
                        new_key = (_norm(hyp[-1][2]), round(hyp[-1][0], 1)) if hyp else None
                        if new_key != hyp_key:
                            hyp_key = new_key
                            hyp_t = now if hyp else 0.0
                    if agree:
                        txt = "".join(w[2] for w in agree)
                        txt = txt.lstrip() if not typed else (txt if txt[:1].isspace() else " " + txt)
                        wa.type_text(txt)
                        self.typed += txt
                        typed += agree
                        done_t = agree[-1][1]
                    # keep the audio being worked on short: restart it at the end of a typed sentence (with half a
                    # second to spare: a word's end time often reaches into the next word)
                    if not final and done_t - off > 8:
                        ends = [w[1] for w in typed if w[1] > off + 2 and w[2].strip()[-1:] in ".?!"]
                        clean_pause = not hyp and self._paused(0.95)
                        cut = ends[-1] if ends else (done_t if (clean_pause or done_t - off > 20) else None)
                        if cut is not None:
                            buf0 = max(buf0, int((cut - 0.5) * SR))
                if final:
                    break
            if typed:
                wa.type_text(self._after())
            log.info("Voice typing (live): %.1fs of audio -> %d characters", self.pcm.total() / float(SR), len(self.typed))
            self._done(self.typed.strip())
        except Exception as e:
            self.err = "Voice typing: %s" % e
            log.warning("%s", self.err)
            if self.state == "recording":
                self.stop()
        finally:
            self.pcm = Pcm()
            self.last_used = time.monotonic()
            self.seq += 1
            self.state = "idle"

    def _watch(self):
        while True:
            time.sleep(0.1)
            try:
                now = time.monotonic()
                if self.state == "recording":
                    self._speech_check()
                    secs = now - self.t_start
                    if secs >= max(5.0, self.cur["maxSec"]):
                        self.stop()
                    elif self.cur["autoStop"] > 0:
                        if self.heard >= 15 and now - self.last_sound >= self.cur["autoStop"]:
                            self.stop()
                        elif self.heard < 15 and secs >= 12:  # nothing said at all
                            self.stop()
                elif self.state == "idle" and self.model_state == "ready" and self.worker.p is not None and not self.worker.alive():
                    log.warning("Voice typing: the engine stopped by itself")
                    self.unload()  # so the keys don't say it's still loaded
                elif (self.state == "idle" and self.model_state == "ready" and not self.held and self.s["unloadMin"] > 0
                      and now - self.last_used > self.s["unloadMin"] * 60):
                    self.unload()
            except Exception as e:
                log.warning("Voice typing watchdog: %s", e)

    def shutdown(self):
        try:
            if self.stream is not None:
                self.mic._call(self._close, timeout=1.5)
        except Exception:
            pass
        self.worker.stop()
