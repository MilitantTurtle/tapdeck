"""AI noise removal for TapDeck Mic (optional): DPDFNet, a small neural network trained to keep a voice and drop
everything else, also while you talk (Ceva, Apache 2.0, https://github.com/ceva-ip/DPDFNet).

Runs on the CPU with onnxruntime, one step per 10 ms block, straight in the mic's audio callback. Adds 50 ms of delay.
The model (dpdfnet2_48khz_hr.onnx, 10 MB, from https://huggingface.co/Ceva-IP/DPDFNet) goes in data/models/denoise.
While it loads, or if it fails, the mic simply goes on without it.
"""
import hashlib
import importlib.util
import logging
import os
import threading
import time
import urllib.request

import numpy as np

import nettls

log = logging.getLogger("tapdeck")

MODEL = "dpdfnet2_48khz_hr.onnx"
MODEL_URL = "https://huggingface.co/Ceva-IP/DPDFNet/resolve/dd6818d/onnx/dpdfnet2_48khz_hr.onnx"
MODEL_SHA256 = "7f0575a5cec0ba4ffd8f8bd657e06d007e4ccdd955d76faab922b9d3291dc14b"
HOP = 480            # 10 ms at 48 kHz
LIFT = 16.0          # +24 dB for the network's ears only: it takes a very faint voice for noise
DELAY = 5            # blocks from a sound going in to it coming out
ENDS = 25            # blocks after the voice in which a sound that stands out from the background is kept
# groups of 50 Hz bands, and how far above the background (power) a group must be to stand out
GROUPS = ((2, 8, 4.0), (8, 30, 2.5), (30, 80, 2.0), (80, 180, 2.0), (180, 300, 2.0))
LIMIT = 0.008        # average seconds per 10 ms block that still leaves room for the rest of the mic chain


class Net:
    """The network with its memory of the last moments."""

    def __init__(self, path):
        import onnxruntime as ort
        o = ort.SessionOptions()
        o.intra_op_num_threads = o.inter_op_num_threads = 1
        o.add_session_config_entry("session.set_denormal_as_zero", "1")  # silence must not make it slow
        self.net = ort.InferenceSession(path, o, providers=["CPUExecutionProvider"])
        self.names = [i.name for i in self.net.get_inputs()[:2]]
        self.outs = [i.name for i in self.net.get_outputs()[:2]]
        meta = self.net.get_modelmeta().custom_metadata_map
        start = np.array([v for k in ("erb_norm_init", "spec_norm_init") for v in meta[k].split(",")], np.float32)
        self.start = np.zeros(int(meta["state_size"]), np.float32)
        self.start[:len(start)] = start
        k = (np.arange(2 * HOP) + 0.5) / (2 * HOP)
        self.win = np.sin(np.pi / 2 * np.sin(np.pi * k) ** 2).astype(np.float32)  # Vorbis: sums to 1 at 50% overlap
        self.reset()

    def reset(self):
        self.state = self.start
        self.last = np.zeros(HOP, np.float32)
        self.tail = np.zeros(HOP, np.float32)
        self.heard = [(np.zeros(HOP + 1, np.complex64), 1.0)] * DELAY  # what the network's output is about, 4 back
        self.back = None        # the background, power per band
        self.since = 10 * ENDS  # blocks since the last voice

    def endings(self, Y, on):
        """Puts back the soft end of a word (the d in "bad") that the network took for noise: right after the voice,
        whatever clearly stands out from the background. The background is learned while nobody talks."""
        X, lift = self.heard[0]
        P, Q = np.abs(X) ** 2 / lift ** 2, np.abs(Y) ** 2 / lift ** 2
        self.since = 0 if Q[3:160].sum() > 0.1 * P[3:160].sum() + 1e-12 else self.since + 1
        if self.since > ENDS:
            if P.any():
                self.back = P if self.back is None else self.back + 0.03 * (P - self.back)
            return Y
        if not on or self.back is None:
            return Y
        keep, smooth = np.zeros(HOP + 1, np.float32), np.convolve(P, np.ones(5) / 5, "same") + 1e-20
        for a, b, over in GROUPS:
            if P[a:b].sum() > over * self.back[a:b].sum():
                keep[a:b] = np.maximum(0.0, 1.0 - 2.5 * self.back[a:b] / smooth[a:b])
        return Y + X * np.maximum(0.0, keep - np.sqrt(Q / (P + 1e-20)))

    def step(self, x, ends=False, lift=1.0):
        X = np.fft.rfft(np.concatenate((self.last, x)) * self.win)
        self.last = x.copy()
        self.heard = self.heard[1:] + [(X, lift)]
        spec = np.stack((X.real, X.imag), axis=-1).astype(np.float32)[None, None]
        y, self.state = self.net.run(self.outs, {self.names[0]: spec, self.names[1]: self.state})
        y = np.fft.irfft(self.endings(y[0, 0, :, 0] + 1j * y[0, 0, :, 1], ends)).astype(np.float32) * self.win
        out = self.tail + y[:HOP]
        self.tail = y[HOP:]
        return out


class AiDenoise:
    """Loads the network when it's switched on and runs the mic through it. state: off | loading | on | error"""

    def __init__(self, data_dir):
        self.path = os.path.join(data_dir, "models", "denoise", MODEL)
        self.net, self.state, self.err, self.msg = None, "off", "", ""
        self.want = False
        self.lock = threading.Lock()
        self.fresh = True
        self.cost = 0.0
        self.peak, self.lifts = 0.0, [1.0] * (DELAY + 2)

    def available(self):
        return importlib.util.find_spec("onnxruntime") is not None

    def set(self, on):
        """Switch on (downloads model if needed and loads in the background) or off."""
        with self.lock:
            if on == self.want and not (on and self.state == "error"):
                return
            self.want = on
            if not on:
                self.state, self.err, self.msg = "off", "", ""
                return
            self.state, self.err = "loading", ""
            self.msg = "Loading AI model…" if os.path.isfile(self.path) else "Downloading AI model (10 MB)…"
        threading.Thread(target=self._load, daemon=True, name="ai-denoise").start()

    def _ensure_model(self):
        if os.path.isfile(self.path):
            return
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        req = urllib.request.Request(MODEL_URL, headers={"User-Agent": "TapDeck"})
        h = hashlib.sha256()
        got = 0
        try:
            with nettls.urlopen(req, timeout=30) as resp, open(tmp, "wb") as f:
                total = int(resp.headers.get("Content-Length") or 0)
                while True:
                    if not self.want:
                        raise RuntimeError("Cancelled")
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    f.write(chunk)
                    h.update(chunk)
                    got += len(chunk)
                    if total > 0:
                        pct = min(100, int(got * 100 / total))
                        self.msg = "Downloading AI model… %d%%" % pct
            digest = h.hexdigest().lower()
            if digest != MODEL_SHA256:
                raise RuntimeError("Downloaded AI model failed checksum verification")
            os.replace(tmp, self.path)
            log.info("Downloaded AI noise model (%d bytes) to %s", got, self.path)
        except Exception:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass
            raise

    def _load(self):
        err = ""
        try:
            if not self.available():
                raise RuntimeError("The AI noise remover needs onnxruntime")
            self._ensure_model()
            if not self.want:
                return
            self.msg = "Loading AI model…"
            net = self.net or Net(self.path)
            for _ in range(20):  # the first runs are slow: not in the audio callback
                net.step(np.zeros(HOP, np.float32))
            net.reset()
        except Exception as e:
            if self.want:
                log.warning("AI noise remover: %s", e)
            net, err = None, str(e)
        with self.lock:
            if not self.want:
                self.net = net or self.net
                self.msg = ""
                return
            if err:
                self.state, self.err, self.msg = "error", err, ""
                return
            self.net, self.fresh, self.cost = net, True, 0.0
            self.state, self.msg = "on", ""

    def reset(self):
        self.fresh = True

    def _step(self, x, quiet, ends):
        """One step, for a faint voice (quiet) lifted before the network and put back by the same amount after it."""
        self.peak = max(float(np.abs(x).max()), self.peak * 0.9995)  # falls about 0.4 dB a second
        self.lifts = self.lifts[1:] + [min(LIFT, 1.0 / max(self.peak, 1e-6)) if quiet and self.peak < 1.0 else 1.0]
        if self.lifts.count(1.0) == len(self.lifts):
            return self.net.step(x, ends)
        y = self.net.step(x * np.linspace(self.lifts[-2], self.lifts[-1], HOP, dtype=np.float32), ends, self.lifts[-1])
        return y / np.linspace(self.lifts[0], self.lifts[1], HOP, dtype=np.float32)

    def process(self, x, quiet=False, ends=False):
        """One block of the mic. Returns None when it isn't running (yet): the caller goes on without it."""
        if self.state != "on":
            return None
        try:
            if self.fresh:
                self.fresh = False
                self.net.reset()
                self.peak, self.lifts = 0.0, [1.0] * (DELAY + 2)
                self.inq = np.zeros(0, np.float32)
                self.outq = np.zeros(0 if len(x) % HOP == 0 else HOP, np.float32)
            t = time.perf_counter()
            self.inq = np.concatenate((self.inq, x))
            out, steps = [self.outq], 0
            while len(self.inq) >= HOP:
                out.append(self._step(self.inq[:HOP], quiet, ends))
                self.inq = self.inq[HOP:]
                steps += 1
            if steps:
                self.cost += 0.005 * ((time.perf_counter() - t) / steps - self.cost)  # over the last ~2 s
                if self.cost > LIMIT:
                    raise RuntimeError("This PC is too busy for the AI noise remover, so it was switched off")
            out = np.concatenate(out)
            y, self.outq = out[:len(x)], out[len(x):]
            return np.concatenate((np.zeros(len(x) - len(y), np.float32), y)) if len(y) < len(x) else y
        except Exception as e:
            log.warning("AI noise remover stopped: %s", e)
            self.state, self.err = "error", str(e)
            return None
