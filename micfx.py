"""TapDeck Mic: your microphone with effects plus soundboard sounds, played into a virtual audio cable that
Discord (or anything else) uses as its microphone.

    real mic -> clean-up (low cut, whine notches, high cut, noise reduction) -> gain -> gate -> compressor -> normaliser
             -> voice changer (pitch, voice size, VST3 plugin, ring mod, echo, grit, radio) ------------------------------------------------+
                                                                              +-> limiter -> cable ("TapDeck Mic")
    soundboard sounds --------------------------------------------------------+
    soundboard sounds (+ "hear myself") ---------------------------------------------> your speakers / headphones

Windows only lets a driver create a microphone, so this needs a virtual cable (VB-Audio Cable A works well:
rename its playback side "TapDeck Feed" and its recording side "TapDeck Mic"). Without one the soundboard
still plays on the speakers. Needs numpy, sounddevice and soundfile (scipy for the clean-up filters); ffmpeg
on the PATH adds m4a/aac/webm.
"""
import base64
import copy
import json
import logging
import math
import os
import re
import shutil
import subprocess
import threading
import time

import plugins

log = logging.getLogger("tapdeck")

try:
    import numpy as np
    import sounddevice as sd
    import soundfile as sf
    import voiceshift
    HAVE, WHY = True, ""
except Exception as e:  # pragma: no cover - missing packages
    HAVE, WHY = False, "Mic & soundboard need numpy, sounddevice and soundfile (%s)" % e
try:
    from scipy import signal as sps
    HAVE_FILTERS = True
except Exception:  # pragma: no cover
    HAVE_FILTERS = False
try:
    import denoise_ai
except Exception:  # pragma: no cover - no numpy
    denoise_ai = None

RATE = 48000
BLOCK = 480            # 10 ms
CHUNK = 48             # detectors run every 1 ms
DT = CHUNK / RATE
PHONE_INPUT = "Phone / Tablet Mic (Wi-Fi)"
SOUND_EXT = (".wav", ".mp3", ".ogg", ".oga", ".opus", ".flac", ".aif", ".aiff", ".m4a", ".aac", ".webm", ".wma")
WIN_RESERVED = {"CON", "PRN", "AUX", "NUL"} | {"COM%d" % i for i in range(1, 10)} | {"LPT%d" % i for i in range(1, 10)}
MAX_SOUND_S = 600      # longer files are cut (what's played is kept decoded in memory: 23 MB a minute)
CACHE_FRAMES = RATE * 60 * 12  # all sounds together
CREATE_NO_WINDOW = 0x08000000

DEFAULTS = {
    "enabled": False,       # TapDeck Mic running (your voice + sounds into the cable)
    "input": "",            # microphone name; "" = the Windows default
    "output": "",           # the cable's playback side; "" = find "TapDeck" / "CABLE-A Input"
    # WASAPI Exclusive on virtual cables: bypasses Windows' shared mixer, so Discord's Entire Screen share doesn't
    # double your voice. Off by default: on VB-CABLE it clicked every 12 ms, which sounds like a robot
    "cableExclusive": False,
    "cableExclusiveReset": True,  # saved once the old default (on, 1.1.14 to 1.1.22) has been switched off
    "bypass": False,        # effects off (the clean-up filters stay on)
    # clean-up filters, before everything else: low cut (rumble), notches (whine/hum tones), high cut (hiss)
    "clean": {"lowCut": True, "lowCutHz": 80.0, "notch": False, "notches": [], "notchWidth": 40.0,
              "highCut": False, "highCutHz": 12000.0, "denoise": False, "denoiseDb": 15.0,
              "noise": [], "noiseTrip": 6.0,  # the background learned by Find background noise (learn_noise)
              "ai": False, "aiQuiet": False,  # AI noise removal (denoise_ai.py), instead of "denoise"; for faint voices
              "aiEnds": False},  # and keep the soft ends of words
    "gain": 6.0,            # dB
    "gate": {"on": True, "threshold": -50.0},
    "comp": {"on": True, "threshold": -24.0, "ratio": 3.0, "attack": 5.0, "release": 150.0, "makeup": 4.0},
    "norm": {"on": False, "target": -20.0, "maxBoost": 12.0},
    "limiter": {"on": True, "ceiling": -1.0},
    "monitor": {"on": False, "vol": 80},     # hear your processed mic (use headphones)
    "soundsMic": 80,        # % sounds into TapDeck Mic
    "soundsLocal": 70,      # % sounds on your speakers
    "retrigger": "restart",  # pressing a sound that's playing: restart | stop | overlap
    "soundsOverflow": "fit",  # when Soundboard page is full: fit (auto-fit grid) | page (new page) | stop (keep size)
    "soundsSort": "alpha",    # Soundboard sort order: alpha | added | custom
    "soundsOrder": [],        # custom order of filenames when soundsSort == "custom"
    "trimSilence": False,   # cut leading silence when decoding sounds so they start straight away
    "soundsNorm": True,     # match loudness across sounds when decoding (non-destructive, peak-safe)
    # voice changer, last in the mic chain (see VOICES for the presets)
    "voice": {"on": False, "preset": "deep", "pitch": -5.0, "ring": 0.0, "ringMix": 0.0, "echoMs": 0.0,
              "echoFb": 0.0, "echoMix": 0.0, "drive": 0.0, "radio": False,
              "natural": False, "size": 0.0, "flat": 0.0, "plugin": ""},
    "sounds": {},           # file -> {"name": ..., "vol": 100}
    "micPresets": [],       # your own mic presets: [{"id", "name", "emoji", "settings": {MIC_KEYS...}}]
    "micPreset": "",        # the mic preset last applied ("" once you change one of its settings)
    "customVoices": [],     # your own voice presets: [{"id", "name", "emoji", "settings"}]
    "plugins": [],          # VST3 plugins added as voices: [{"id", "name", "path"}]
    "discordIds": [],       # Discord soundboard sounds already imported (not imported again, even if deleted)
}
RANGES = {
    ("gain",): (-12, 36), ("gate", "threshold"): (-80, -10), ("comp", "threshold"): (-60, 0),
    ("comp", "ratio"): (1, 20), ("comp", "attack"): (0.5, 100), ("comp", "release"): (10, 1000),
    ("comp", "makeup"): (0, 24), ("norm", "target"): (-40, -6), ("norm", "maxBoost"): (0, 24),
    ("limiter", "ceiling"): (-12, 0), ("monitor", "vol"): (0, 150), ("soundsMic",): (0, 200),
    ("soundsLocal",): (0, 200), ("clean", "lowCutHz"): (20, 300), ("clean", "highCutHz"): (3000, 20000),
    ("voice", "pitch"): (-12, 12), ("voice", "ring"): (0, 2000), ("voice", "ringMix"): (0, 1),
    ("voice", "echoMs"): (0, 800), ("voice", "echoFb"): (0, 0.9), ("voice", "echoMix"): (0, 1), ("voice", "drive"): (0, 1),
    ("voice", "size"): (-6, 6), ("voice", "flat"): (0, 300),
    ("clean", "notchWidth"): (5, 200), ("clean", "denoiseDb"): (3, 40), ("clean", "notches"): (30, RATE / 2 - 150),
    ("clean", "noise"): (-200, 80), ("clean", "noiseTrip"): (3, 15),
}


MIC_KEYS = ("clean", "gain", "gate", "comp", "norm", "limiter")  # what a mic preset holds (not the voice changer)
VOICE_KEYS = ("pitch", "ring", "ringMix", "echoMs", "echoFb", "echoMix", "drive", "radio",
              "natural", "size", "flat", "plugin")
# name -> (label, emoji, settings); keys left out are 0 / off
VOICES = [
    ("deeper", "Deeper voice", "\U0001F9D4", {"natural": True, "pitch": -4, "size": -2}),
    ("giant", "Giant", "\U0001F5FF", {"natural": True, "pitch": -7, "size": -5}),
    ("android", "Android", "\U0001F9BE", {"natural": True, "flat": 110, "echoMs": 12, "echoFb": 0.3, "echoMix": 0.25}),
    ("deep", "Deep", "\U0001F43B", {"pitch": -5}),
    ("monster", "Monster", "\U0001F996", {"pitch": -9, "drive": 0.35, "echoMs": 70, "echoFb": 0.25, "echoMix": 0.25}),
    ("high", "High", "\U0001F388", {"pitch": 5}),
    ("chipmunk", "Chipmunk", "\U0001F43F\uFE0F", {"pitch": 9}),
    ("alien", "Alien", "\U0001F47D", {"pitch": 3, "ring": 90, "ringMix": 0.45, "echoMs": 110, "echoFb": 0.35, "echoMix": 0.3}),
    ("robot", "Robot", "\U0001F916", {"ring": 55, "ringMix": 0.9, "echoMs": 11, "echoFb": 0.55, "echoMix": 0.45}),
    ("radio", "Radio", "\U0001F4FB", {"radio": True, "drive": 0.5}),
    ("cave", "Cave", "\U0001F987", {"echoMs": 280, "echoFb": 0.45, "echoMix": 0.35}),
]


def voice_preset(name):
    for k, label, emoji, vals in VOICES:
        if k == name:
            d = dict((x, type(DEFAULTS["voice"][x])()) for x in VOICE_KEYS)  # everything off
            d.update(vals)
            return d
    return None


def db2lin(d):
    return 10.0 ** (d / 20.0)


def lin2db(x):
    return 20.0 * math.log10(max(float(x), 1e-6))


def coef(tau_s):
    return 1.0 - math.exp(-DT / max(tau_s, 1e-4))


# ---------------------------------------------------------------- building blocks
class Ring:
    """Mono sample FIFO between the mic callback and an output callback (different devices, different clocks)."""

    def __init__(self, cap=RATE // 2, target=2 * BLOCK):
        self.buf = np.zeros(cap, np.float32)
        self.cap, self.target = cap, target
        self.r = self.n = 0
        self.primed = False
        self.lock = threading.Lock()

    def clear(self):
        with self.lock:
            self.r = self.n = 0
            self.primed = False

    def write(self, x):
        with self.lock:
            m = len(x)
            if m > self.cap:
                x, m = x[-self.cap:], self.cap
            over = self.n + m - self.cap
            if over > 0:
                self.r = (self.r + over) % self.cap
                self.n -= over
            w = (self.r + self.n) % self.cap
            k = min(m, self.cap - w)
            self.buf[w:w + k] = x[:k]
            self.buf[:m - k] = x[k:]
            self.n += m

    def read(self, m):
        out = np.zeros(m, np.float32)
        with self.lock:
            if not self.primed:
                if self.n < self.target + m:
                    return out
                self.primed = True
            if self.n > 4 * self.target + m:  # clocks drifted: drop the excess so the delay stays small
                drop = self.n - self.target - m
                self.r = (self.r + drop) % self.cap
                self.n -= drop
            if self.n < m:  # ran dry: wait until there's a cushion again
                self.primed = False
                return out
            k = min(m, self.cap - self.r)
            out[:k] = self.buf[self.r:self.r + k]
            out[k:] = self.buf[:m - k]
            self.r = (self.r + m) % self.cap
            self.n -= m
        return out


def _interp_gain(prev, gains, n):
    centers = np.arange(len(gains)) * CHUNK + CHUNK / 2.0
    return np.interp(np.arange(n), np.concatenate(([-1.0], centers)), np.concatenate(([prev], gains))).astype(np.float32)


def _chunks(x):
    n = len(x)
    nc = (n + CHUNK - 1) // CHUNK
    xp = np.pad(x, (0, nc * CHUNK - n)) if nc * CHUNK != n else x
    return xp.reshape(nc, CHUNK)


class Filters:
    """Low cut, notch filters and high cut as one chain of biquads (scipy), rebuilt when the settings change."""

    def __init__(self):
        self.key, self.sos, self.zi = None, None, None

    def process(self, x, c):
        if not HAVE_FILTERS:
            return x
        key = (c["lowCut"], c["lowCutHz"], c["notch"], tuple(c["notches"]), c["notchWidth"], c["highCut"], c["highCutHz"])
        if key != self.key:
            self.key = key
            self._build(c)
        if self.sos is None:
            return x
        y, self.zi = sps.sosfilt(self.sos, x, zi=self.zi)
        return y.astype(np.float32)

    def _build(self, c):
        secs = []
        if c["lowCut"]:
            secs.append(sps.butter(2, c["lowCutHz"], "highpass", fs=RATE, output="sos"))
        if c["notch"]:
            for f in c["notches"][:48]:
                if 30 < f < RATE / 2 - 150:
                    b, a = sps.iirnotch(f, f / max(c["notchWidth"], 1.0), fs=RATE)
                    secs.append(np.array([[b[0], b[1], b[2], a[0], a[1], a[2]]]))
        if c["highCut"]:
            secs.append(sps.butter(4, c["highCutHz"], "lowpass", fs=RATE, output="sos"))
        if secs:
            self.sos = np.concatenate(secs)
            self.zi = np.zeros((len(self.sos), 2))
        else:
            self.sos = self.zi = None


class VoiceFX:
    """Voice changer: delay-line pitch shifter or natural voice (voiceshift.py), VST3 plugin, ring modulator, radio band-pass, grit (soft clip) and echo."""
    PW = int(0.05 * RATE)  # pitch shifter window: 50 ms (adds ~25 ms delay while pitch is shifted)

    def __init__(self):
        self.reset()

    def reset(self):
        self.hist = np.zeros(self.PW + 4, np.float32)
        self.phase = 0.0
        self.ring_ph = 0.0
        self.echo = np.zeros(int(0.8 * RATE) + 2, np.float32)  # past output, newest last
        self.radio_sos = None
        self.radio_zi = None
        self.shift = None  # the natural voice, while it's used

    def _pitch(self, x, semis):
        n, W = len(x), self.PW
        ratio = 2.0 ** (semis / 12.0)
        buf = np.concatenate((self.hist, x))
        H = len(self.hist)
        ph = (self.phase + (1.0 - ratio) / W * np.arange(1, n + 1)) % 1.0
        self.phase = float(ph[-1])
        out = np.zeros(n, np.float32)
        base = H + np.arange(n)
        for off in (0.0, 0.5):  # two read taps half a window apart, cross-faded (sin^2 + cos^2 = 1)
            p = (ph + off) % 1.0
            pos = base - (p * W + 2.0)
            i0 = np.floor(pos).astype(np.int64)
            fr = (pos - i0).astype(np.float32)
            out += (buf[i0] * (1 - fr) + buf[i0 + 1] * fr) * (np.sin(np.pi * p) ** 2).astype(np.float32)
        self.hist = buf[-H:]
        return out

    def _echo(self, x, ms, fb, mix):
        d = max(1, int(ms * RATE / 1000))
        out = np.empty_like(x)
        i = 0
        while i < len(x):  # in pieces no longer than the delay, so each piece only needs past output
            m = min(d, len(x) - i)
            past = self.echo[len(self.echo) - d:len(self.echo) - d + m]
            y = x[i:i + m] + fb * past
            out[i:i + m] = y
            self.echo = np.concatenate((self.echo[m:], y))
            i += m
        return (1 - mix) * x + mix * out

    def process(self, x, v, plugin=None):
        y = x
        if v["natural"]:
            if self.shift is None:
                self.shift = voiceshift.VoiceShift()
            y = self.shift.process(y, v["pitch"], v["size"], v["flat"])
        else:
            self.shift = None
            if abs(v["pitch"]) > 0.05:
                y = self._pitch(y, v["pitch"])
        if v["plugin"] and plugin is not None:
            y = plugin(y)
        if v["ring"] > 0 and v["ringMix"] > 0:
            n = len(y)
            ph = self.ring_ph + 2 * np.pi * v["ring"] / RATE * np.arange(n)
            self.ring_ph = float((ph[-1] + 2 * np.pi * v["ring"] / RATE) % (2 * np.pi))
            y = ((1 - v["ringMix"]) * y + v["ringMix"] * y * np.sin(ph).astype(np.float32)) * (1 + 0.45 * v["ringMix"])
        if v["radio"] and HAVE_FILTERS:
            if self.radio_sos is None:
                self.radio_sos = sps.butter(2, (450, 3000), "bandpass", fs=RATE, output="sos")
                self.radio_zi = np.zeros((len(self.radio_sos), 2))
            y, self.radio_zi = sps.sosfilt(self.radio_sos, y, zi=self.radio_zi)
            y = (y * 2.0).astype(np.float32)
        if v["drive"] > 0:
            k = 1 + 15 * v["drive"]  # quiet parts pass at about the same level, loud parts get squashed
            y = (np.tanh(k * y) / k * (1 + v["drive"])).astype(np.float32)
        if v["echoMs"] > 0 and v["echoMix"] > 0:
            y = self._echo(y, v["echoMs"], v["echoFb"], v["echoMix"])
        return y.astype(np.float32)


class Denoise:
    """Steady background noise (hiss, fans, 'ocean') removed per frequency band, under speech too.

    STFT (512-point frames, 50% overlap, sqrt-Hann windows) with a noise estimate that follows the quietest
    level of each band over the last ~1.5 s (so it adapts by itself), and a decision-directed Wiener gain
    (Ephraim-Malah), which keeps the 'musical noise' of plain spectral subtraction down. Adds N samples
    (about 11 ms) of delay.

    With a learned background (learn_noise) it knows the noise from the start, and fades to silence whenever
    nothing rises above it. The live estimate still counts: a louder fan is followed, and a background that got
    quieter (other mic, lower input level) can't make it mistake your voice for noise.
    """
    N, HOP = 512, 256
    BANDS = np.array([2, 5, 8, 12, 17, 24, 34, 48, 68, 96]) if HAVE else None  # band edges, 190 Hz to 9 kHz
    PAUSE = 0.001                       # -60 dB between words
    HOLD = 56                           # frames it stays open after the last sound (~0.3 s)

    def __init__(self):
        self.win = np.sqrt(np.hanning(self.N + 1)[:-1]).astype(np.float32)  # periodic: sums to 1 at 50% overlap
        self.reset()

    def reset(self):
        nb = self.N // 2 + 1
        self.inbuf = np.zeros(0, np.float32)
        self.outacc = np.zeros(self.N, np.float32)
        self.outq = np.zeros(self.N, np.float32)
        self.smooth = None
        self.mins = []                 # per-section minimum of the smoothed power
        self.cur_min = np.full(nb, np.inf)
        self.frames = 0
        self.noise = None
        self.g_prev = np.ones(nb)
        self.p_prev = np.zeros(nb)
        self.learned_db, self.learned = None, None
        self.above = np.zeros(len(self.BANDS) - 1)
        self.hold, self.g_pause = self.HOLD, 1.0

    @classmethod
    def rise(cls, P, noise, prev):
        """How far each band is above the noise (power ratio), smoothed over the last few frames."""
        return 0.5 * prev + 0.5 * np.add.reduceat(P / noise, cls.BANDS)[:-1] / np.diff(cls.BANDS)

    def process(self, x, reduction_db, learned_db=None, trip_db=6.0):
        floor = db2lin(-reduction_db)
        if learned_db is not self.learned_db:
            self.learned_db = learned_db
            ok = learned_db is not None and len(learned_db) == self.N // 2 + 1
            self.learned = 10.0 ** (np.array(learned_db) / 10.0) if ok else None
            self.hold, self.g_pause = self.HOLD, 1.0
        trip = 10.0 ** (trip_db / 10.0)
        keep = 9 if self.learned is None else 25  # with a learned background there's no hurry: ~4 s
        self.inbuf = np.concatenate((self.inbuf, x))
        out = []
        sec = 30                        # frames per minimum-tracking section (~160 ms); 9 sections ~ 1.5 s
        while len(self.inbuf) >= self.N:
            fr = self.inbuf[:self.N] * self.win
            self.inbuf = self.inbuf[self.HOP:]
            X = np.fft.rfft(fr)
            P = (X.real ** 2 + X.imag ** 2)
            self.smooth = P if self.smooth is None else 0.8 * self.smooth + 0.2 * P
            self.cur_min = np.minimum(self.cur_min, self.smooth)
            self.frames += 1
            if self.frames % sec == 0:
                self.mins.append(self.cur_min)
                self.mins = self.mins[-keep:]
                self.cur_min = self.smooth.copy()
            if self.mins:
                est = np.minimum(np.min(self.mins, axis=0), self.cur_min) * 2.0  # the minimum sits below the mean
            else:
                est = self.smooth
            if self.learned is not None:
                est = np.clip(self.learned, est, 8.0 * est) if self.mins else self.learned
            self.noise = est if self.noise is None else 0.9 * self.noise + 0.1 * est
            nz = self.noise + 1e-12
            gamma = P / nz
            xi = 0.98 * (self.g_prev ** 2) * self.p_prev / nz + 0.02 * np.maximum(gamma - 1.0, 0.0)
            g = xi / (1.0 + xi)
            g = np.convolve(g, (0.25, 0.5, 0.25), mode="same")  # a little smoothing across bands
            g = np.maximum(g, floor)
            self.g_prev, self.p_prev = g, P
            if self.learned is not None:
                self.above = self.rise(P, nz, self.above)
                self.hold = self.HOLD if self.above.max() > trip else self.hold - 1
                self.g_pause = 1.0 if self.hold > 0 else max(self.PAUSE, self.g_pause * 0.85)
                g = g * self.g_pause
            y = np.fft.irfft(X * g, self.N).astype(np.float32) * self.win
            self.outacc += y
            out.append(self.outacc[:self.HOP].copy())
            self.outacc = np.concatenate((self.outacc[self.HOP:], np.zeros(self.HOP, np.float32)))
        if out:
            self.outq = np.concatenate([self.outq] + out)
        y, self.outq = self.outq[:len(x)], self.outq[len(x):]
        return y


def learn_noise(x):
    """The background in a recording of 'silence' (after the clean-up filters), for Denoise.

    Returns (power per band in dB, how many dB a sound must rise above it to count as sound, level in dBFS).
    Short sounds such as a click or a chair are left out; too many of them (talking) is an error.
    """
    N, H = Denoise.N, Denoise.HOP
    if len(x) < RATE:
        raise RuntimeError("Not enough audio to learn the background noise")
    if np.abs(x).max() < 1e-7:
        raise RuntimeError("The microphone sends no sound at all. Is it muted?")
    win = np.sqrt(np.hanning(N + 1)[:-1])
    P = np.abs(np.fft.rfft(np.lib.stride_tricks.sliding_window_view(x, N)[::H] * win, axis=1)) ** 2 + 1e-12

    def rises(noise):
        prev, out = np.ones(len(Denoise.BANDS) - 1), []
        for p in P:
            prev = Denoise.rise(p, noise, prev)
            out.append(prev.max())
        return 10 * np.log10(np.array(out))
    # start from the quietest moments, then take everything that sounds like them
    level = np.convolve(P[:, Denoise.BANDS[0]:Denoise.BANDS[-1]].mean(axis=1), np.ones(9) / 9, mode="same")
    level[:4] = level[-4:] = np.inf  # half-filled averages
    quiet = P[level <= np.quantile(level, 0.3)].mean(axis=0)
    loud = rises(quiet) > 9.0
    if loud.mean() > 0.25:
        raise RuntimeError("Heard more than background noise. Stay quiet and try again")
    loud = np.convolve(loud, np.ones(9), mode="same") > 0  # and the moments around it
    noise = P[~loud].mean(axis=0) if (~loud).sum() > 60 else quiet
    trip = float(np.quantile(rises(noise)[~loud], 0.998)) + 2.0 if (~loud).sum() > 60 else 9.0
    rms = float(10 * np.log10((noise[0] + 2 * noise[1:-1].sum() + noise[-1]) / (N * (win ** 2).sum())))
    return [round(float(v), 1) for v in 10 * np.log10(noise)], round(min(12.0, max(4.0, trip)), 1), rms


def find_tones(x, sr=RATE):
    """Steady tones (whine, hum) in a recording of 'silence': [(Hz, dB above the noise around it)]."""
    n = 8192
    if len(x) < 3 * n:
        raise RuntimeError("Not enough audio to look for a whine")
    win = np.hanning(n)
    P = np.mean([np.abs(np.fft.rfft(x[i:i + n] * win)) ** 2 for i in range(0, len(x) - n, n // 2)], axis=0)
    db = 10 * np.log10(P + 1e-20)
    f = np.fft.rfftfreq(n, 1.0 / sr)
    k = int(150 / (sr / n))
    floor = np.median(np.lib.stride_tricks.sliding_window_view(np.pad(db, k, mode="edge"), 2 * k + 1), axis=1)
    ex = db - floor
    found = []
    for i in range(2, len(db) - 2):
        if ex[i] > 10 and db[i] >= db[i - 1] and db[i] >= db[i + 1] and 45 < f[i] < min(20500, sr / 2 - 200):
            a, b, c = db[i - 1], db[i], db[i + 1]
            d = 0.5 * (a - c) / (a - 2 * b + c) if (a - 2 * b + c) != 0 else 0.0
            found.append(((i + d) * sr / n, float(ex[i])))
    found.sort(key=lambda t: -t[1])
    out = []
    for fr, e in found:
        if all(abs(fr - g) > 20 for g, _ in out):
            out.append((fr, e))
    return out[:40]


def plan_notches(tones):
    """Notch frequencies for the tones found. A harmonic series (e.g. USB noise every 1 kHz) is filled in."""
    fs = sorted(t[0] for t in tones)
    if not fs:
        return [], None

    def fits(f, b0):
        k = int(round(f / b0))
        return k >= 1 and abs(f - k * b0) < max(8.0, 0.004 * f)
    best = None
    if len(fs) >= 3:
        cands = set(int(round(v)) for v in fs[:4]) | set(int(round(b - a)) for a, b in zip(fs, fs[1:]))
        for b0 in cands:
            if b0 < 150:
                continue
            score = sum(1 for f in fs if fits(f, b0))
            if score >= max(3, 0.6 * len(fs)) and (best is None or (score, b0) > best):
                best = (score, b0)
    if not best:
        return [round(float(f), 1) for f in fs], None
    b0 = best[1]
    matched = [(f, int(round(f / b0))) for f in fs if fits(f, b0)]
    base = sum(f * k for f, k in matched) / sum(k * k for _, k in matched)
    top = max(k for _, k in matched)
    exact = dict((k, f) for f, k in matched)
    notches = [exact.get(k, base * k) for k in range(1, top + 1) if base * k < RATE / 2 - 150]
    extras = [f for f in fs if all(abs(f - x) > 15 for x in notches)]
    return [round(float(f), 1) for f in sorted(notches + extras)][:48], round(float(base), 1)


class Chain:
    """Clean-up filters, gain, noise gate, compressor and normaliser for the mic (mono float32 blocks)."""

    def __init__(self):
        self.filters = Filters()
        self.denoise = Denoise()
        self.dn_on = False
        self.ai = None  # denoise_ai.AiDenoise (Mic sets it)
        self.voice = VoiceFX()
        self.plugin = None  # runs a block through the voice plugin (Mic sets it)
        self.voice_on = False
        self.reset()
        # the first block sets up the filters, which can take 50 ms: do that now, not in the audio callback
        self.process(np.zeros(BLOCK, np.float32), copy.deepcopy(DEFAULTS))
        self.reset()

    def reset(self):
        self.g_gate, self.hold, self.env, self.agc, self.loud, self.prev = 1.0, 0.0, -90.0, 0.0, -30.0, 1.0
        self.m = {"in": -90.0, "gate": False, "gr": 0.0, "agc": 0.0, "out": -90.0}
        self.filters.key = None
        self.denoise.reset()
        if self.ai:
            self.ai.reset()

    def process(self, x, s):
        c = s["clean"]
        x = self.filters.process(x, c)
        ai = self.ai.process(x, c["aiQuiet"], c["aiEnds"]) if self.ai and c["ai"] else None
        if ai is not None:
            x, self.dn_on = ai, False
        elif c["denoise"]:
            if not self.dn_on:
                self.denoise.reset()
                self.dn_on = True
            x = self.denoise.process(x, c["denoiseDb"], c["noise"], c["noiseTrip"])
        else:
            self.dn_on = False
        if s.get("bypass"):
            self.m.update({"in": peak_db(x), "gate": True, "gr": 0.0, "agc": 0.0, "out": peak_db(x)})
            return x
        x = x * db2lin(s["gain"])
        ch = _chunks(x)
        lv = 10.0 * np.log10((ch * ch).mean(axis=1) + 1e-12)  # dB RMS per 1 ms
        gate, comp, norm = s["gate"], s["comp"], s["norm"]
        gfloor = db2lin(-40.0)
        g_open, g_close = coef(0.002), coef(0.12)
        r = max(1.0, comp["ratio"])
        c_att, c_rel = coef(comp["attack"] / 1000.0), coef(comp["release"] / 1000.0)
        c_loud, c_agc = coef(1.5), coef(0.6)
        knee = 6.0
        gains = np.empty(len(lv))
        gr_max, any_open = 0.0, False
        for i in range(len(lv)):
            L = float(lv[i])
            if gate["on"]:
                if L > gate["threshold"]:
                    self.hold = 0.2
                else:
                    self.hold -= DT
                is_open = self.hold > 0
                tgt = 1.0 if is_open else gfloor
                self.g_gate += (tgt - self.g_gate) * (g_open if tgt > self.g_gate else g_close)
            else:
                self.g_gate, is_open = 1.0, L > -60
            any_open = any_open or is_open
            gdb = lin2db(self.g_gate) if self.g_gate < 0.9999 else 0.0
            Lc = L + gdb
            cdb = 0.0
            if comp["on"]:
                self.env += (Lc - self.env) * (c_att if Lc > self.env else c_rel)
                over = self.env - comp["threshold"]
                if over <= -knee / 2:
                    gr = 0.0
                elif over >= knee / 2:
                    gr = over * (1 - 1 / r)
                else:
                    gr = (1 - 1 / r) * (over + knee / 2) ** 2 / (2 * knee)
                gr_max = max(gr_max, gr)
                cdb = comp["makeup"] - gr
            if norm["on"]:
                if is_open and Lc > -55:
                    self.loud += (Lc + cdb - self.loud) * c_loud
                want = min(norm["maxBoost"], max(-12.0, norm["target"] - self.loud))
                self.agc += (want - self.agc) * c_agc
            else:
                self.agc = 0.0
            gains[i] = 10.0 ** ((gdb + cdb + self.agc) / 20.0)
        g = _interp_gain(self.prev, gains, len(x))
        self.prev = float(gains[-1])
        y = x * g
        v = s["voice"]
        if v["on"]:
            if not self.voice_on:
                self.voice.reset()
                self.voice_on = True
            y = self.voice.process(y, v, self.plugin)
        else:
            self.voice_on = False
        self.m.update({"in": peak_db(x), "gate": any_open, "gr": gr_max, "agc": self.agc, "out": peak_db(y)})
        return y


class Limiter:
    def __init__(self):
        self.g = 1.0
        self.gr = 0.0

    def process(self, y, ceiling_db, on):
        """y: frames x 2."""
        if not on:
            self.gr = 0.0
            return np.clip(y, -1.0, 1.0, out=y)
        ceil = db2lin(ceiling_db)
        pk = np.abs(_chunks(np.abs(y).max(axis=1))).max(axis=1)
        rel = coef(0.08)
        gains = np.empty(len(pk))
        g = self.g
        prev = g
        for i in range(len(pk)):
            want = min(1.0, ceil / pk[i]) if pk[i] > 1e-9 else 1.0
            g = want if want < g else g + (want - g) * rel
            gains[i] = g
        self.g = g
        gv = _interp_gain(prev, gains, len(y))
        y *= gv[:, None]
        self.gr = -lin2db(float(gains.min()))
        return np.clip(y, -ceil, ceil, out=y)


def peak_db(x):
    return lin2db(float(np.abs(x).max())) if len(x) else -90.0


class Voice:
    __slots__ = ("file", "data", "pos")

    def __init__(self, file, data):
        self.file, self.data, self.pos = file, data, 0


class Mixer:
    """Sounds playing into one output. gain_of(file) gives the live volume (sliders work mid-sound)."""

    def __init__(self, gain_of):
        self.voices = []
        self.lock = threading.Lock()
        self.gain_of = gain_of

    def add(self, v):
        with self.lock:
            self.voices.append(v)

    def stop(self, file=None):
        with self.lock:
            self.voices = [v for v in self.voices if file is not None and v.file != file]

    def playing(self):
        with self.lock:
            return [v.file for v in self.voices]

    def busy(self):
        return bool(self.voices)

    def mix(self, out):
        if not self.voices:
            return
        m = len(out)
        with self.lock:
            keep = []
            for v in self.voices:
                take = v.data[v.pos:v.pos + m]
                g = self.gain_of(v.file)
                if g > 0:
                    out[:len(take)] += take * g
                v.pos += m
                if v.pos < len(v.data):
                    keep.append(v)
            self.voices = keep


# ---------------------------------------------------------------- engine
class MicEngine:
    def __init__(self, data_dir):
        self.dir = os.path.join(data_dir, "sounds")
        os.makedirs(self.dir, exist_ok=True)
        self.path = os.path.join(data_dir, "mic.json")
        self.s = self._load()
        self.lock = threading.RLock()
        self.cache, self.cache_order = {}, []
        self.in_stream = self.cable = self.local = None
        self.cable_exclusive = False
        self.in_name = self.out_name = self.local_name = ""
        self.err, self.local_err = "", ""
        self.next_try, self.local_idle = 0.0, 0.0
        self.next_refresh, self.refreshing = 0.0, False
        self.default_out = None  # optional: gives Windows' current default output's name (server.py sets it)
        self.thread = None
        self.stopping = False
        self.probe = None
        self.listening = threading.Lock()  # one Find whine / Find background noise at a time
        self.zero_run = 0
        self.ext_streams = set()  # other code's open streams (voice typing): PortAudio mustn't restart under them
        self.found = []  # VST3 plugins on this PC
        self.jobs, self.wake = [], threading.Event()  # work for the audio thread
        if not HAVE:
            self.err = WHY
            return
        self.chain, self.lim = Chain(), Limiter()
        self.plugin = plugins.Plugin(data_dir, Ring)
        self.chain.plugin = self.plugin.process
        self.data_dir = data_dir
        self.ai = denoise_ai.AiDenoise(data_dir) if denoise_ai else None
        if self.ai:
            self.chain.ai = self.ai
            self.ai.set(self.s["clean"]["ai"])
        self.ring_cable, self.ring_mon = Ring(), Ring()
        self.phone_ring = Ring(cap=RATE // 2, target=4 * BLOCK)  # ~40 ms jitter buffer, up to 500 ms cap
        self.phone_mode = False
        self.phone_last = 0.0
        self.phone_meta = {"ip": "", "ua": "", "muted": False, "sr": RATE, "pk": -90.0}
        self.mix_cable = Mixer(lambda f: self._vol(f) * self.s["soundsMic"] / 100.0)
        self.mix_local = Mixer(lambda f: self._vol(f) * self.s["soundsLocal"] / 100.0)
        self.out_pk = -90.0

    # ---- settings
    def _load(self):
        s = copy.deepcopy(DEFAULTS)
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                saved = json.load(f)
            for k, v in saved.items():
                if isinstance(s.get(k), dict) and isinstance(v, dict) and k != "sounds":
                    s[k].update(v)
                elif k in s:
                    s[k] = v
            if not saved.get("cableExclusiveReset"):  # on because it was the default: off once, then it's your choice
                s["cableExclusive"] = False
                s["cableExclusiveReset"] = True
        except FileNotFoundError:
            pass
        except Exception as e:
            log.warning("mic.json unreadable, using defaults: %s", e)
        return s

    def _save(self):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.s, f, indent=2, ensure_ascii=False)
        os.replace(tmp, self.path)

    def settings(self):
        out = copy.deepcopy(self.s)
        out.pop("sounds", None)
        out.pop("soundsOrder", None)
        out.pop("discordIds", None)
        out.pop("customVoices", None)
        out.pop("micPresets", None)
        out.pop("plugins", None)
        return out

    def update(self, patch, keep_preset=False):
        """Merge a partial settings dict from the mixer page. Returns True if the streams need a restart."""
        with self.lock:
            restart = False
            if not keep_preset and any(k in MIC_KEYS for k in (patch or {})):
                self.s["micPreset"] = ""  # the settings no longer match the preset
            for k, v in (patch or {}).items():
                if k not in DEFAULTS or k in ("sounds", "soundsOrder", "discordIds", "customVoices", "micPresets", "micPreset", "plugins"):
                    continue
                if isinstance(DEFAULTS[k], dict):
                    if not isinstance(v, dict):
                        continue
                    for kk, vv in v.items():
                        if kk in DEFAULTS[k]:
                            self.s[k][kk] = self._clean((k, kk), DEFAULTS[k][kk], vv)
                else:
                    new = self._clean((k,), DEFAULTS[k], v)
                    if k in ("input", "output", "enabled", "cableExclusive") and new != self.s[k]:
                        restart = True
                    if k in ("trimSilence", "soundsNorm") and new != self.s[k]:
                        self.cache.clear()
                        self.cache_order.clear()
                    self.s[k] = new
            self._save()
        if "clean" in (patch or {}) and HAVE and self.ai:
            self.ai.set(self.s["clean"]["ai"])
        if "voice" in (patch or {}):
            if HAVE and (patch["voice"] or {}).get("plugin") and self.plugin.state == "error":
                self.plugin.stop()  # its voice was picked again: try again
            self.wake.set()  # loads its plugin
        if restart:
            self._call(self.stop_mic)
            self.err = ""
            self.next_try = 0
            self.wake.set()
        return restart

    def _mic_running(self):
        return self.cable is not None and (self.phone_mode or self.in_stream is not None)

    def wait_started(self, timeout=4.0):
        """After switching on: wait for the first start attempt. True if TapDeck Mic is really running."""
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if self._mic_running():
                return True
            if self.err:
                return False
            time.sleep(0.1)
        return self._mic_running()

    @staticmethod
    def _clean(key, default, v):
        if isinstance(default, bool):
            return bool(v)
        if isinstance(default, (int, float)):
            v = float(v)
            if not math.isfinite(v):
                raise ValueError("Bad number for %s" % ".".join(key))
            lo, hi = RANGES.get(key, (-1e9, 1e9))
            return max(lo, min(hi, v))
        if isinstance(default, list):
            lo, hi = RANGES.get(key, (-1e9, 1e9))
            vals = [float(i) for i in (v if isinstance(v, list) else [])]
            if key == ("clean", "noise"):  # one value per band, in order; anything else means none
                ok = HAVE and len(vals) == Denoise.N // 2 + 1 and all(math.isfinite(i) for i in vals)
                return [round(max(lo, min(hi, i)), 1) for i in vals] if ok else []
            return sorted(round(max(lo, min(hi, i)), 1) for i in vals if math.isfinite(i))[:48]
        if key == ("retrigger",):
            return v if v in ("restart", "stop", "overlap") else "restart"
        if key == ("soundsOverflow",):
            return v if v in ("fit", "page", "stop") else "fit"
        if key == ("soundsSort",):
            return v if v in ("alpha", "added", "custom") else "alpha"
        return str(v)[:200]

    # ---- devices
    def _wasapi(self):
        for i, h in enumerate(sd.query_hostapis()):
            if "WASAPI" in h["name"]:
                return i, h
        raise RuntimeError("No WASAPI audio on this PC")

    def devices(self):
        if not HAVE:
            return {"inputs": [], "outputs": []}
        with self.lock:
            hi, h = self._wasapi()
            ins, outs = [], []
            for i, d in enumerate(sd.query_devices()):
                if d["hostapi"] != hi:
                    continue
                if d["max_input_channels"] > 0:
                    ins.append(d["name"])
                if d["max_output_channels"] > 0:
                    outs.append(d["name"])
            if PHONE_INPUT not in ins:
                ins.append(PHONE_INPUT)
            dfi, dfo = h["default_input_device"], h["default_output_device"]
            # a cable's recording side has the same "(driver)" suffix as its playback side
            listen = {}
            for o in outs:
                if self.is_cable(o):
                    want16 = "16ch" in o.lower()
                    m = sorted([i for i in ins if self._driver(i) == self._driver(o)],
                               key=lambda n: (("16ch" in n.lower()) != want16, n.lower()))
                    if m:
                        listen[o] = m[0]
            return {"inputs": ins, "outputs": outs,
                    "cables": sorted([o for o in outs if self.is_cable(o)], key=lambda n: ("16ch" in n.lower(), n.lower())),
                    "cableInputs": [i for i in ins if self.is_cable(i)],
                    "listen": listen,
                    "defaultIn": sd.query_devices(dfi)["name"] if dfi >= 0 else "",
                    "defaultOut": sd.query_devices(dfo)["name"] if dfo >= 0 else "",
                    "autoOut": self._auto_out(outs)}

    @classmethod
    def is_cable(cls, name):
        """Virtual audio devices (VB-CABLE, VoiceMeeter, Virtual Audio Cable...), as opposed to real hardware."""
        d, n = cls._driver(name), name.lower()
        return any(k in d for k in ("vb-audio", "virtual", "voicemeeter")) or "tapdeck" in n

    @staticmethod
    def _auto_out(outs):
        for want in ("tapdeck", "cable-a input"):
            for n in outs:
                if want in n.lower():
                    return n
        return ""

    def _find(self, name, kind):
        hi, h = self._wasapi()
        chans = "max_input_channels" if kind == "in" else "max_output_channels"
        cands = [(i, d) for i, d in enumerate(sd.query_devices()) if d["hostapi"] == hi and d[chans] > 0]
        if not name:
            di = h["default_input_device" if kind == "in" else "default_output_device"]
            for i, d in cands:
                if i == di:
                    return i, d
            return None, None
        for i, d in cands:
            if d["name"] == name:
                return i, d
        for i, d in cands:
            if name.lower() in d["name"].lower():
                return i, d
        return None, None

    @staticmethod
    def _driver(name):
        m = re.search(r"\(([^()]*)\)\s*$", name)
        return m.group(1).strip().lower() if m else name.lower()

    def _rescan(self):
        """PortAudio only sees devices (and default changes) from when it started: restart it while idle."""
        if self.in_stream or self.cable or self.local or self.ext_streams:
            return
        try:
            sd._terminate()
            sd._initialize()
        except Exception as e:
            log.warning("audio rescan failed: %s", e)

    def rescan(self):
        """Look for newly connected devices (closes the streams for a moment; the watchdog reopens them)."""
        if not HAVE:
            return

        def job():
            self.stop_mic()
            self._close_local()
            self._rescan()
            self.next_try = 0
        self._call(job)

    def _open_cable(self, oi, ch, want_excl):
        """Open the virtual cable output stream. WASAPI Exclusive Mode (if wanted) is so Windows' shared-mode
        process loopback (Discord Entire Screen share) can't capture TapDeck's feed; fall back to Shared."""
        if want_excl:
            for dtype in ("float32", "int16"):
                st = None
                try:
                    ws_ex = sd.WasapiSettings(exclusive=True)
                    # Polling, not PortAudio's usual event mode: VB-CABLE garbles event-driven exclusive sound (robot
                    # voice, whatever the block size). sounddevice has no option for paWinWasapiPolling (1 << 3).
                    ws_ex._streaminfo.flags |= 8
                    st = sd.OutputStream(device=oi, samplerate=RATE, channels=ch, dtype=dtype,
                                         blocksize=BLOCK, latency="low", extra_settings=ws_ex,
                                         callback=self._cable_cb)
                    st.start()
                    return st, True
                except Exception as e:
                    if st is not None:
                        try:
                            st.abort()
                            st.close()
                        except Exception:
                            pass
                    log.info("Cable exclusive mode (%s) unavailable, falling back: %s", dtype, e)
        ws = sd.WasapiSettings(auto_convert=True)
        st = sd.OutputStream(device=oi, samplerate=RATE, channels=ch, dtype="float32",
                             blocksize=BLOCK, latency="low", extra_settings=ws,
                             callback=self._cable_cb)
        st.start()
        return st, False

    # ---- the mic path (input + cable)
    def start_mic(self):
        with self.lock:
            if self.in_stream or self.cable:
                return
            self._close_local()
            self._rescan()
            ws = sd.WasapiSettings(auto_convert=True)
            outs = self.devices()["outputs"]
            want = self.s["output"] or self._auto_out(outs)
            if not want:
                raise RuntimeError("No cable picked: choose one under Devices > Cable in the mixer "
                                   "(or install VB-CABLE first)")
            oi, od = self._find(want, "out")
            if oi is None:
                raise RuntimeError("Output '%s' isn't connected" % want)
            self.chain.reset()
            self.zero_run = 0
            self.ring_cable.clear()
            self.ring_mon.clear()
            och = 1 if od["max_output_channels"] < 2 else 2
            want_excl = bool(self.s.get("cableExclusive")) and self.is_cable(od["name"])
            if self.s["input"] == PHONE_INPUT:
                self.phone_ring.clear()
                self.phone_mode = True
                try:
                    self.cable, self.cable_exclusive = self._open_cable(oi, och, want_excl)
                except Exception:
                    self.stop_mic()
                    raise
                self.in_name, self.out_name = PHONE_INPUT, od["name"]
                self.err = ""
                log.info("TapDeck Mic on: %s -> %s%s", self.in_name, self.out_name,
                         " (exclusive)" if self.cable_exclusive else "")
            else:
                self.phone_mode = False
                ii, idev = self._find(self.s["input"], "in")
                if ii is None:
                    raise RuntimeError("No microphone found" if not self.s["input"] else
                                       "Microphone '%s' isn't connected" % self.s["input"])
                if self._driver(idev["name"]) == self._driver(od["name"]) and "vb-audio" in od["name"].lower():
                    raise RuntimeError("The microphone is the TapDeck cable itself; pick your real mic")
                ich = 1 if idev["max_input_channels"] == 1 else 2
                try:
                    self.cable, self.cable_exclusive = self._open_cable(oi, och, want_excl)
                    self.in_stream = sd.InputStream(device=ii, samplerate=RATE, channels=ich, dtype="float32",
                                                    blocksize=BLOCK, latency="low", extra_settings=ws,
                                                    callback=self._in_cb)
                    self.in_stream.start()
                except Exception:
                    self.stop_mic()
                    raise
                self.in_name, self.out_name = idev["name"], od["name"]
                self.err = ""
                log.info("TapDeck Mic on: %s -> %s%s", self.in_name, self.out_name,
                         " (exclusive)" if self.cable_exclusive else "")
        self._open_local_if_needed()

    def stop_mic(self):
        with self.lock:
            for st in (self.in_stream, self.cable):
                if st is not None:
                    try:
                        st.abort()
                        st.close()
                    except Exception:
                        pass
            if self.in_stream or self.cable:
                log.info("TapDeck Mic stopped")
            self.in_stream = self.cable = None
            self.phone_mode = False
            self.cable_exclusive = False
            self.in_name = self.out_name = ""
            if HAVE:
                self.mix_cable.stop()

    def push_phone_audio(self, pcm_int16, sr=RATE, ip="", ua="", muted=False):
        """Feed mono int16 PCM audio streamed from a phone/tablet browser over Wi-Fi."""
        if not HAVE:
            return -90.0
        now = time.monotonic()
        self.phone_last = now
        sr = int(sr or RATE)
        if sr < 8000 or sr > 96000:
            sr = RATE
        pk = -90.0
        if muted or not pcm_int16:
            pk = -90.0
        else:
            x = np.frombuffer(pcm_int16, dtype=np.int16).astype(np.float32) / 32768.0
            if x.size:
                if sr != RATE:
                    n_out = max(1, int(round(x.size * float(RATE) / float(sr))))
                    xp = np.linspace(0.0, 1.0, x.size, dtype=np.float32)
                    xq = np.linspace(0.0, 1.0, n_out, dtype=np.float32)
                    x = np.interp(xq, xp, x).astype(np.float32)
                pk = peak_db(x)
                self.phone_ring.write(x)
        self.phone_meta = {"ip": str(ip or ""), "ua": str(ua or ""), "muted": bool(muted), "sr": sr, "pk": pk}
        return pk

    def phone_status(self):
        now = time.monotonic()
        connected = bool(self.phone_last and (now - self.phone_last) < 3.0)
        m = self.phone_meta
        return {
            "connected": connected,
            "using": self.s["input"] == PHONE_INPUT,
            "ip": m["ip"] if connected else "",
            "ua": m["ua"] if connected else "",
            "muted": bool(m["muted"]) if connected else False,
            "sr": m["sr"] if connected else 0,
            "pk": round(float(m["pk"]), 1) if connected else -90.0,
        }

    def _listen(self, seconds):
        """Record the raw mic for a moment."""
        if not self.listening.acquire(blocking=False):
            raise RuntimeError("Already listening to the microphone")
        try:
            return self._listen_now(seconds)
        finally:
            self.listening.release()

    def _listen_now(self, seconds):
        n = int(seconds * RATE)
        if self._mic_running():  # TapDeck Mic is running: take the raw mic from its callback
            self.probe = []
            end = time.monotonic() + seconds + 3
            while sum(len(p) for p in self.probe) < n and time.monotonic() < end:
                time.sleep(0.05)
            parts, self.probe = self.probe, None
            x = np.concatenate(parts) if parts else np.zeros(0, np.float32)
        else:
            def rec():
                self._rescan()
                ii, idev = self._find(self.s["input"], "in")
                if ii is None:
                    raise RuntimeError("No microphone found")
                r = sd.rec(n, samplerate=RATE, channels=1, dtype="float32", device=ii, blocking=True,
                           extra_settings=sd.WasapiSettings(auto_convert=True))
                return r[:, 0]
            x = self._call(rec, timeout=seconds + 8)
        return x

    def find_noise(self, wait=0.5, seconds=4.0):
        """Learn the background (the user stays quiet) and set up noise reduction to take it out.

        Waits first, so the click on the button isn't in the recording. A thin whine above 1 kHz also gets a
        notch: that takes it out completely and hardly touches a voice.
        """
        if not HAVE_FILTERS:
            raise RuntimeError("The noise finder needs scipy (pip install scipy)")
        time.sleep(wait)
        x = self._listen(seconds + 0.2)[int(0.2 * RATE):].astype(np.float32)  # a fresh recording starts with a gap
        c = copy.deepcopy(self.s["clean"])

        def cleaned():  # as the noise reduction will hear it, without the filters' own start
            return Filters().process(np.concatenate((x[:RATE // 2][::-1], x)), c)[RATE // 2:]
        y = cleaned()
        learn_noise(y)  # stops here if it wasn't quiet, before anything is changed
        old = c["notches"] if c["notch"] else []
        new = [round(float(f), 1) for f, _ in find_tones(y) if f > 1000 and all(abs(f - o) > c["notchWidth"] for o in old)]
        new = new[:48 - len(old)]
        if new:
            c["notch"], c["notches"] = True, sorted(old + new)
            y = cleaned()
        noise, trip, level = learn_noise(y)
        # under your voice only as much as needed (between words it goes silent anyway): more would sound watery
        cut = float(round(min(18.0, max(10.0, level + self.s["gain"] + 64.0))))
        patch = {"denoise": True, "denoiseDb": cut, "noise": noise, "noiseTrip": trip}
        if new:
            patch.update({"notch": True, "notches": c["notches"]})
        self.update({"clean": patch})
        return {"level": round(level, 1), "cut": cut, "tones": len(new)}

    def find_whine(self, seconds=2.5):
        """Record the mic for a moment (the user stays quiet), find steady tones and set notches for them."""
        if not HAVE_FILTERS:
            raise RuntimeError("The whine filter needs scipy (pip install scipy)")
        x = self._listen(seconds)[int(0.2 * RATE):]  # skip the start
        tones = find_tones(x)
        notches, base = plan_notches(tones)
        if notches:
            self.update({"clean": {"notch": True, "notches": notches}})
        return {"tones": [[round(f, 1), round(e, 1)] for f, e in tones], "notches": notches, "base": base}

    def _in_cb(self, indata, frames, t, status):
        try:
            x = indata.mean(axis=1) if indata.shape[1] > 1 else indata[:, 0].copy()
            # count how long the mic has sent nothing at all (a muted or disconnected mic sends exact zeros)
            self.zero_run = self.zero_run + frames if not x.any() else 0
            if self.probe is not None:
                self.probe.append(x.copy())
            y = self.chain.process(x.astype(np.float32), self.s)
            self.ring_cable.write(y)
            if self.s["monitor"]["on"]:
                self.ring_mon.write(y)
        except Exception as e:  # never let an exception stop the stream
            self.err = "Mic effects: %s" % e

    def _cable_cb(self, outdata, frames, t, status):
        try:
            if self.phone_mode:
                x = self.phone_ring.read(frames)
                self.zero_run = 0  # phone mic silence/mute is normal while waiting for phone
                if self.probe is not None:
                    self.probe.append(x.copy())
                mic = self.chain.process(x, self.s)
                if self.s["monitor"]["on"]:
                    self.ring_mon.write(mic)
            else:
                mic = self.ring_cable.read(frames)
            y = np.repeat(mic[:, None], 2, axis=1)
            self.mix_cable.mix(y)
            lim = self.s["limiter"]
            y = self.lim.process(y, lim["ceiling"], lim["on"])
            out = y if outdata.shape[1] == 2 else y.mean(axis=1, keepdims=True)
            self.out_pk = peak_db(out)
            if outdata.dtype == np.int16:
                outdata[:] = np.clip(out * 32767.0, -32768.0, 32767.0).astype(np.int16)
            else:
                outdata[:] = out
        except Exception as e:
            outdata.fill(0)
            self.err = "Mic output: %s" % e

    # ---- your speakers (sounds + hear-myself), opened only while needed
    def _need_local(self):
        return self.mix_local.busy() or (self.s["monitor"]["on"] and self._mic_running())

    def _open_local_if_needed(self, force=False):
        if not HAVE or self.local or self.refreshing or not (force or self._need_local()):
            return
        # PortAudio keeps the device list (and default) from when it started, and can't re-read it while
        # TapDeck Mic runs. So if Windows' default output has changed since (a Bluetooth headset switched
        # off, say), or the speakers won't open, re-read it now: the mic drops out for a moment.
        if self._default_changed():
            self._refresh_devices()
        self._open_local()
        if self.local is None and self._refresh_devices():
            self._open_local()

    def _default_changed(self):
        if self.default_out is None:
            return False
        try:
            want = self.default_out()
            hi, h = self._wasapi()
            di = h["default_output_device"]
            have = sd.query_devices(di)["name"] if di >= 0 else ""
        except Exception:
            return False
        return bool(want) and want != have

    def _refresh_devices(self):
        """Re-read the device list, even while TapDeck Mic runs (stopped for a moment). At most every 10 s."""
        now = time.monotonic()
        if now < self.next_refresh:
            return False
        self.next_refresh = now + 10
        self.refreshing = True
        try:
            was = self._mic_running()
            if was:
                self.stop_mic()
            self._close_local()
            self._rescan()
            if was:
                try:
                    self.start_mic()
                except Exception as e:
                    self.err = str(e)
                    self.next_try = 0  # the watchdog keeps trying
            log.info("audio devices re-read (speakers: %s)", self._find("", "out")[1]["name"]
                     if self._find("", "out")[0] is not None else "none")
        finally:
            self.refreshing = False
        return True

    def _open_local(self):
        with self.lock:
            if self.local:
                return
            try:
                self._rescan()
                oi, od = self._find("", "out")
                if oi is None:
                    raise RuntimeError("No speakers found")
                if self.out_name and od["name"] == self.out_name:
                    raise RuntimeError("Windows' default speakers are the TapDeck cable; pick your real speakers "
                                       "in Windows sound settings")
                # a Bluetooth headset in hands-free mode only offers mono: stereo would be refused
                ch = 1 if od["max_output_channels"] < 2 else 2
                self.local = sd.OutputStream(device=oi, samplerate=RATE, channels=ch, dtype="float32",
                                             latency="low", extra_settings=sd.WasapiSettings(auto_convert=True),
                                             callback=self._local_cb)
                self.local.start()
                self.local_name, self.local_err = od["name"], ""
                self.local_idle = time.monotonic()
            except Exception as e:
                self.local, self.local_err = None, str(e)
                self.mix_local.stop()
                if str(e) != getattr(self, "_last_local_warn", ""):  # the watchdog retries every second
                    self._last_local_warn = str(e)
                    log.warning("speakers for sounds: %s", e)

    def _close_local(self):
        if self.local is not None:
            try:
                self.local.abort()
                self.local.close()
            except Exception:
                pass
            self.local = None
            self.local_name = ""

    def _local_cb(self, outdata, frames, t, status):
        try:
            y = np.zeros((frames, 2), np.float32)
            if self.s["monitor"]["on"]:
                mon = self.ring_mon.read(frames) * (self.s["monitor"]["vol"] / 100.0)
                y += mon[:, None]
            self.mix_local.mix(y)
            np.clip(y, -1.0, 1.0, out=y)
            outdata[:] = y if outdata.shape[1] == 2 else y.mean(axis=1, keepdims=True)
        except Exception as e:
            outdata.fill(0)
            self.local_err = str(e)

    # ---- the audio thread: owns every stream (PortAudio's WASAPI streams failed to open from the HTTP
    # threads), starts the mic when enabled, restarts it after device trouble, closes idle speakers
    def run(self):
        if not HAVE or self.thread:
            return
        self.thread = threading.Thread(target=self._loop, name="micfx", daemon=True)
        self.thread.start()

    def _call(self, fn, timeout=6.0):
        """Run fn on the audio thread and wait for it (inline if there's no audio thread)."""
        if self.thread is None or threading.current_thread() is self.thread:
            return fn()
        box, done = {}, threading.Event()

        def job():
            try:
                box["r"] = fn()
            except Exception as e:
                box["e"] = e
            done.set()
        with self.lock:
            self.jobs.append(job)
        self.wake.set()
        if not done.wait(timeout):
            raise RuntimeError("The audio engine is busy; try again")
        if "e" in box:
            raise box["e"]
        return box.get("r")

    def shutdown(self):
        """Stop all audio streams cleanly before process exit so PortAudio doesn't hang teardown."""
        self.stopping = True
        if not HAVE:
            return
        self.plugin.shutdown()
        self.wake.set()
        try:
            self._call(lambda: (self.stop_mic(), self._close_local()), timeout=1.5)
        except Exception:
            pass

    def _loop(self):
        fails = 0
        while not self.stopping:
            self.wake.wait(1.0)
            self.wake.clear()
            if self.stopping:
                break
            with self.lock:
                jobs, self.jobs = self.jobs, []
            for j in jobs:
                j()
            try:
                self._plugin_tick()
                now = time.monotonic()
                running = self._mic_running()
                if running and not (self.cable.active and (self.phone_mode or self.in_stream.active)):
                    self.err = "The microphone or cable went away; retrying"
                    log.warning("TapDeck Mic stream stopped; restarting")
                    self.stop_mic()
                    running = False
                if self.s["enabled"] and not running and now >= self.next_try:
                    try:
                        self.start_mic()
                        fails = 0
                    except Exception as e:
                        fails += 1
                        self.err = str(e)
                        self.next_try = now + min(30, 3 * fails)
                        if fails <= 2:
                            log.warning("TapDeck Mic: %s", e)
                elif not self.s["enabled"]:
                    if running:
                        self.stop_mic()
                    self.err, fails = "", 0
                if self.local is not None:
                    if self._need_local():
                        self.local_idle = now
                    elif now - self.local_idle > 15:
                        with self.lock:
                            self._close_local()
                    elif not self.local.active:
                        with self.lock:
                            self._close_local()
                else:
                    self._open_local_if_needed()  # e.g. "hear myself" switched on
            except Exception as e:
                log.warning("micfx watchdog: %s", e)

    # ---- sounds
    def _vol(self, f):
        return float((self.s["sounds"].get(f) or {}).get("vol", 100)) / 100.0

    def sounds(self):
        out = []
        try:
            names = os.listdir(self.dir)
        except FileNotFoundError:
            names = []
        meta = self.s["sounds"]
        for f in names:
            p = os.path.join(self.dir, f)
            if not os.path.isfile(p) or os.path.splitext(f)[1].lower() not in SOUND_EXT:
                continue
            m = meta.get(f) or {}
            try:
                st = os.stat(p)
                added = m.get("added")
                if added is None:
                    added = st.st_ctime or st.st_mtime
                size = st.st_size
            except OSError:
                added, size = m.get("added") or 0.0, 0
            out.append({"file": f, "name": m.get("name") or os.path.splitext(f)[0],
                        "vol": m.get("vol", 100), "size": size, "added": float(added),
                        "start": m.get("start"), "end": m.get("end"),
                        "trimmed": m.get("start") is not None or m.get("end") is not None})
        mode = self.s.get("soundsSort", "alpha")
        if mode == "added":
            out.sort(key=lambda s: (s["added"], s["name"].lower(), s["file"].lower()))
        elif mode == "custom":
            order = self.s.get("soundsOrder") or []
            rank = {f: i for i, f in enumerate(order)}
            big = len(rank) + 1
            out.sort(key=lambda s: (rank.get(s["file"], big), s["added"], s["name"].lower(), s["file"].lower()))
        else:
            out.sort(key=lambda s: (s["name"].lower(), s["file"].lower()))
        return out

    def set_sounds_order(self, order, set_mode=True):
        """Persist custom sound order (list of filenames). Appends any existing files missing from the list."""
        with self.lock:
            existing = {s["file"] for s in self.sounds()}
            clean, seen = [], set()
            for f in (order if isinstance(order, list) else []):
                if isinstance(f, str) and f in existing and f not in seen:
                    clean.append(f)
                    seen.add(f)
            for s in self.sounds():
                if s["file"] not in seen:
                    clean.append(s["file"])
                    seen.add(s["file"])
            self.s["soundsOrder"] = clean
            if set_mode:
                self.s["soundsSort"] = "custom"
            self._save()
            return clean

    @staticmethod
    def _ffmpeg():
        """Find bundled ffmpeg (packaged exe or imageio-ffmpeg), else ffmpeg on PATH."""
        import paths
        bdir = os.path.join(paths.APP, "bin")
        if os.path.isdir(bdir):
            for fn in os.listdir(bdir):
                low = fn.lower()
                if low.startswith("ffmpeg") and low.endswith(".exe"):
                    p = os.path.join(bdir, fn)
                    if os.path.isfile(p):
                        return p
        try:
            import imageio_ffmpeg
            p = imageio_ffmpeg.get_ffmpeg_exe()
            if p and os.path.isfile(p):
                return p
        except Exception:
            pass
        return shutil.which("ffmpeg")

    @staticmethod
    def _trim_start(data):
        """Trim leading silence (below -45 dBFS) with a 5 ms pre-roll and 2 ms fade-in to avoid clicks."""
        if not len(data):
            return data
        peak = np.max(np.abs(data), axis=1)
        mx = float(peak.max())
        if mx <= 1e-6:
            return data
        thr = min(0.00562, mx * 0.1)  # ~-45 dBFS, or -20 dB below peak for very quiet clips
        hits = np.flatnonzero(peak >= thr)
        if not len(hits):
            return data
        start = max(0, int(hits[0]) - int(0.005 * RATE))
        if start <= 0:
            return data
        out = np.ascontiguousarray(data[start:].copy())
        fade = min(len(out), int(0.002 * RATE))
        if fade > 1:
            out[:fade] *= np.linspace(0.0, 1.0, fade, dtype=np.float32)[:, None]
        return out

    def _decode_raw(self, path, start=None, end=None):
        """Decode an audio file, or only start..end seconds of it, into a 48 kHz stereo float32 array.

        Works through the file in 10 s pieces, so a short part of a long file never needs memory for all of it.
        """
        first = int(round(max(0.0, float(start or 0)) * RATE))
        last = MAX_SOUND_S * RATE if end is None else min(MAX_SOUND_S * RATE, int(round(float(end) * RATE)))
        if last <= first:
            return np.zeros((0, 2), np.float32)
        try:
            with sf.SoundFile(path) as fh:
                return self._read_part(fh, first, last)
        except Exception as e:
            ff = self._ffmpeg()
            if not ff:
                raise RuntimeError("Can't read %s (%s). Use wav, mp3, ogg or flac, or install ffmpeg"
                                   % (os.path.basename(path), e))
            # -ss after -i: slower than before it, but exact
            r = subprocess.run([ff, "-v", "error", "-i", path, "-ss", "%.6f" % (first / RATE),
                                "-t", "%.6f" % ((last - first) / RATE), "-f", "f32le", "-ac", "2",
                                "-ar", str(RATE), "-"], capture_output=True, timeout=120, creationflags=CREATE_NO_WINDOW)
            if r.returncode or not (r.stdout or first):
                raise RuntimeError("ffmpeg couldn't read %s" % os.path.basename(path))
            return np.frombuffer(r.stdout, np.float32).reshape(-1, 2)

    @staticmethod
    def _read_part(fh, first, last):
        """Frames first..last (counted at 48 kHz) of an open sound file."""
        step = fh.samplerate / float(RATE)
        last = min(last, int(round(fh.frames / step)))
        if last <= first:
            return np.zeros((0, 2), np.float32)
        out = np.empty((last - first, 2), np.float32)
        at = int(first * step)  # the source frame buf starts at
        if fh.format == "MP3":
            # Seeking in a variable bitrate MP3 lands in the wrong place, and soundfile also seeks after every read
            # unless it thinks it can't. So read straight through, up to the part that's wanted.
            fh.seekable = lambda: False
            skip = at
            while skip:
                got = len(fh.read(min(skip, 10 * fh.samplerate), dtype="float32", always_2d=True))
                if not got:
                    return out[:0]
                skip -= got
        else:
            fh.seek(at)
        buf, done, eof = np.zeros((0, 2), np.float32), 0, False
        while done < len(out):
            n = min(10 * RATE, len(out) - done)
            pos = (np.arange(n) + first + done) * step  # where these frames are in the source
            need = int(pos[-1]) + 2
            while not eof and at + len(buf) < need:
                part = fh.read(need - at - len(buf), dtype="float32", always_2d=True)
                eof = not len(part)
                if not eof:
                    part = np.repeat(part, 2, axis=1) if part.shape[1] == 1 else part[:, :2]
                    buf = np.concatenate([buf, part])
            if eof:  # the file is shorter than it said
                n = int(np.count_nonzero(pos < at + len(buf)))
                if not n:
                    break
                pos = pos[:n]
            if step == 1:
                out[done:done + n] = buf[:n]
            else:
                src = np.arange(at, at + len(buf))
                for c in range(2):
                    out[done:done + n, c] = np.interp(pos, src, buf[:, c])
            done += n
            keep = min(len(buf), int((first + done) * step) - at)
            buf, at = buf[keep:].copy(), at + keep
            if eof:
                break
        return out if done == len(out) else out[:done].copy()

    def _decode_cut(self, path, start=None, end=None):
        """Only start..end of a file (None = from the beginning / to the end), with 2 ms fades where it was cut."""
        data = self._decode_raw(path, start, end)
        fade = min(len(data) // 2, int(0.002 * RATE))
        if fade > 1 and (start or end is not None):
            if not data.flags.writeable:
                data = data.copy()
            if start:
                data[:fade] *= np.linspace(0.0, 1.0, fade, dtype=np.float32)[:, None]
            if end is not None:
                data[-fade:] *= np.linspace(1.0, 0.0, fade, dtype=np.float32)[:, None]
        return data

    @staticmethod
    def _normalise_sound(data, target_db=-16.0, ceiling_db=-1.0, max_boost_db=18.0):
        """Match active loudness to target_db while capping peaks below ceiling_db (never clips)."""
        if not len(data):
            return data
        pk = float(np.max(np.abs(data)))
        if pk < 1e-5:
            return data
        blk = int(0.05 * RATE)
        nblk = len(data) // blk
        if nblk >= 1:
            pwr = (data[:nblk * blk].reshape(nblk, blk, 2) ** 2).mean(axis=(1, 2))
            mxp = float(pwr.max())
            gate = max(1e-5, mxp * 0.01)  # ignore blocks under -50 dBFS or >20 dB below loudest
            act = pwr[pwr >= gate]
            rms = float(np.sqrt(act.mean() if len(act) else pwr.mean()))
        else:
            rms = float(np.sqrt((data ** 2).mean()))
        if rms < 1e-6:
            return data
        rms_db = 20.0 * math.log10(rms)
        pk_db = 20.0 * math.log10(pk)
        gain_db = min(max_boost_db, max(-24.0, target_db - rms_db), ceiling_db - pk_db)
        if abs(gain_db) < 0.1 and pk_db <= ceiling_db:
            return data
        gain = np.float32(10.0 ** (gain_db / 20.0))
        return np.ascontiguousarray(data * gain, dtype=np.float32)

    def _decode(self, path, name=None):
        m = (self.s["sounds"].get(name) or {}) if name else {}
        if m.get("start") is not None or m.get("end") is not None:
            data = self._decode_cut(path, m.get("start"), m.get("end"))
        else:
            data = self._decode_raw(path)
            if self.s.get("trimSilence"):
                data = self._trim_start(data)
        return self._normalise_sound(data) if self.s.get("soundsNorm", True) else data

    def _get(self, f):
        p = os.path.join(self.dir, f)
        if os.path.basename(f) != f or not os.path.isfile(p):
            raise RuntimeError("No sound called %s" % f)
        mt = os.path.getmtime(p)
        c = self.cache.get(f)
        if c and c[0] == mt:
            return c[1]
        data = self._decode(p, f)
        self.cache[f] = (mt, data)
        if f in self.cache_order:
            self.cache_order.remove(f)
        self.cache_order.append(f)
        while sum(len(v[1]) for v in self.cache.values()) > CACHE_FRAMES and len(self.cache_order) > 1:
            self.cache.pop(self.cache_order.pop(0), None)
        return data

    def sound_peaks(self, f, bins=220, rate=0):
        """Return waveform peaks (0..100; `rate` a second, at least `bins`), full duration (s), and current trim bounds for the trimmer UI."""
        if not HAVE:
            raise RuntimeError(WHY)
        p = os.path.join(self.dir, f)
        if os.path.basename(f) != f or not os.path.isfile(p):
            raise RuntimeError("No sound called %s" % f)
        data = self._decode_raw(p)
        n = len(data)
        dur = n / float(RATE)
        bins = max(bins, int(dur * min(rate, 100)))
        if n == 0:
            peaks = [0] * bins
        else:
            idx = np.linspace(0, n, bins + 1, dtype=int)[:-1]
            raw = np.maximum(np.maximum.reduceat(data, idx).max(axis=1), -np.minimum.reduceat(data, idx).min(axis=1))
            peaks = np.rint(raw / (float(raw.max()) or 1.0) * 100).astype(int).tolist()
        m = self.s["sounds"].get(f) or {}
        return {"file": f, "duration": round(dur, 3), "peaks": peaks,
                "start": m.get("start"), "end": m.get("end")}

    def preview_sound(self, f, start=None, end=None):
        """Play a trimmed slice on local speakers ONLY (never sent to Discord) for auditioning edits."""
        if not HAVE:
            raise RuntimeError(WHY)
        p = os.path.join(self.dir, f)
        if os.path.basename(f) != f or not os.path.isfile(p):
            raise RuntimeError("No sound called %s" % f)
        s_val = float(start) if start is not None and str(start).strip() != "" else None
        e_val = float(end) if end is not None and str(end).strip() != "" else None
        clipped = self._decode_cut(p, s_val, e_val)
        if not len(clipped):
            raise ValueError("Selected trim range is empty")
        if self.s.get("soundsNorm", True):
            clipped = self._normalise_sound(clipped)
        self.mix_local.stop("__preview__")
        if self.local is None:
            self._call(lambda: self._open_local_if_needed(force=True), timeout=10)
        if self.local is None:
            raise RuntimeError(self.local_err or "Your speakers won't open")
        self.mix_local.add(Voice("__preview__", clipped))
        return None

    def play(self, f):
        if not HAVE:
            raise RuntimeError(WHY)
        data = self._get(f)
        mode = self.s["retrigger"]
        playing = f in self.mix_local.playing() or f in self.mix_cable.playing()
        if playing and mode != "overlap":
            self.mix_local.stop(f)
            self.mix_cable.stop(f)
            if mode == "stop":
                return "Stopped"
        if self.local is None:  # open the speakers first: that may re-read the devices and restart the mic
            self._call(lambda: self._open_local_if_needed(force=True), timeout=10)
        if self.cable is not None:
            self.mix_cable.add(Voice(f, data))
        if self.local is not None:
            self.mix_local.add(Voice(f, data))
        if self.local is None and self.cable is None:
            raise RuntimeError(self.local_err or self.err or "Nothing to play on")
        if self.local is None:
            return "Playing into the mic only: your speakers won't open (%s)" % (self.local_err or "unknown error")
        return None

    def stop_sounds(self, f=None):
        """Stop sound f, or everything."""
        if HAVE:
            self.mix_local.stop(f)
            self.mix_cable.stop(f)

    def playing(self):
        if not HAVE:
            return []
        return sorted(set(self.mix_local.playing()) | set(self.mix_cable.playing()))

    def add_sound(self, name, b64):
        if "," in b64[:100]:
            b64 = b64.split(",", 1)[1]
        raw = base64.b64decode(b64)
        base, ext = os.path.splitext(os.path.basename(name or "sound"))
        ext = ext.lower()
        if ext not in SOUND_EXT:
            raise ValueError("Use wav, mp3, ogg, flac, opus or m4a")
        base = re.sub(r"[^\w\- ().']+", "_", base).strip(" ._") or "sound"
        f = base[:60] + ext
        i = 2
        while os.path.exists(os.path.join(self.dir, f)):
            f = "%s (%d)%s" % (base[:56], i, ext)
            i += 1
        p = os.path.join(self.dir, f)
        with open(p, "wb") as fh:
            fh.write(raw)
        try:
            self._get(f)
        except Exception:
            os.remove(p)
            raise
        with self.lock:
            self.s["sounds"][f] = {"name": os.path.splitext(f)[0], "vol": 100, "added": time.time()}
            if self.s.get("soundsOrder") and f not in self.s["soundsOrder"]:
                self.s["soundsOrder"].append(f)
            self._save()
        return f

    def import_discord(self):
        """Copy soundboard sounds from the Discord app's cache on this PC (see discordcache.py)."""
        import discordcache
        found = discordcache.find_sounds()
        added = []
        with self.lock:
            done = set(self.s.get("discordIds") or [])
            for snd in found:
                if snd["id"] in done:
                    continue
                if snd["name"]:  # one of Discord's built-in sounds
                    nice = snd["name"][:1].upper() + snd["name"][1:]
                    base = re.sub(r"[^\w\- ().']+", "_", nice).strip(" ._") or snd["id"]
                else:
                    nice, base = "Discord sound " + snd["id"][-4:], "Discord " + snd["id"]
                f = base + snd["ext"]
                i = 2
                while os.path.exists(os.path.join(self.dir, f)):
                    f = "%s (%d)%s" % (base, i, snd["ext"])
                    i += 1
                with open(os.path.join(self.dir, f), "wb") as fh:
                    fh.write(snd["data"])
                self.s["sounds"][f] = {"name": nice, "vol": 100, "added": time.time()}
                if self.s.get("soundsOrder") and f not in self.s["soundsOrder"]:
                    self.s["soundsOrder"].append(f)
                done.add(snd["id"])
                added.append(f)
            self.s["discordIds"] = sorted(done)
            self._save()
        log.info("Discord import: %d in the cache, %d new", len(found), len(added))
        return {"found": len(found), "added": added}

    @staticmethod
    def _parse_time(val):
        if val is None:
            return None
        s = str(val).strip()
        if not s:
            return None
        parts = s.split(":")
        if len(parts) > 3:
            raise ValueError("Use seconds (e.g. 12) or mm:ss (e.g. 1:23) for start/end")
        try:
            sec = 0.0
            for p in parts:
                v = float(p)
                if not math.isfinite(v) or v < 0:
                    raise ValueError()
                sec = sec * 60.0 + v
            return sec
        except ValueError:
            raise ValueError("Use seconds (e.g. 12) or mm:ss (e.g. 1:23) for start/end")

    def import_youtube(self, url, name="", start=None, end=None):
        """Download audio from a YouTube link (optional start/end clip) into data/sounds/ as MP3."""
        import tempfile
        import urllib.parse
        url = str(url or "").strip()
        if not url:
            raise ValueError("Paste a YouTube link first")
        if not re.match(r"^https?://", url, re.I):
            url = "https://" + url
        pu = urllib.parse.urlparse(url)
        host = (pu.hostname or "").lower()
        if pu.scheme not in ("http", "https") or host not in (
            "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"
        ):
            raise ValueError("Paste a YouTube link (youtube.com or youtu.be)")
        start_s = self._parse_time(start)
        end_s = self._parse_time(end)
        if end_s is not None and start_s is not None and end_s <= start_s:
            raise ValueError("End time must be after Start time")
        ff = self._ffmpeg()
        if not ff:
            raise RuntimeError("FFmpeg isn't available to convert YouTube audio")
        try:
            import yt_dlp
        except ImportError:
            raise RuntimeError("YouTube import needs yt-dlp (pip install yt-dlp)")

        base_opts = {
            "format": "bestaudio/best",
            "noplaylist": True,
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "socket_timeout": 20,
            "ffmpeg_location": ff,
        }
        with yt_dlp.YoutubeDL(base_opts) as ydl:
            info = ydl.extract_info(url, download=False)
        if not info:
            raise RuntimeError("Couldn't read that YouTube link")
        if info.get("is_live"):
            raise ValueError("Live streams can't be added as soundboard clips")
        dur = float(info.get("duration") or 0)
        if dur > 600 and start_s is None and end_s is None:
            raise ValueError("That video is %d minutes long — enter Start and End times (e.g. 0:10 to 0:15) to grab just the clip you want" % int(dur // 60))
        clip_start = start_s or 0.0
        clip_dur = min(float(MAX_SOUND_S), (end_s - clip_start) if end_s is not None else float(MAX_SOUND_S))
        if clip_dur <= 0.05:
            raise ValueError("Clip length is too short")

        title = str(name or "").strip() or str(info.get("title") or "").strip() or "YouTube sound"
        nice = title[:60].strip() or "YouTube sound"

        with tempfile.TemporaryDirectory() as td:
            dl_opts = dict(base_opts, outtmpl=os.path.join(td, "src.%(ext)s"))
            ranged = False
            if dur > 180 and (start_s is not None or end_s is not None):
                dl_opts["download_ranges"] = yt_dlp.utils.download_range_func(None, [(clip_start, clip_start + clip_dur)])
                ranged = True
            with yt_dlp.YoutubeDL(dl_opts) as ydl:
                ydl.extract_info(url, download=True)
            files = [os.path.join(td, fn) for fn in os.listdir(td) if os.path.isfile(os.path.join(td, fn))]
            if not files:
                raise RuntimeError("Couldn't download audio from YouTube")
            src = max(files, key=os.path.getsize)
            out_tmp = os.path.join(td, "out.mp3")
            cmd = [ff, "-y", "-v", "error"]
            if not ranged and start_s is not None:
                cmd += ["-ss", "%.3f" % clip_start]
            cmd += ["-i", src, "-t", "%.3f" % clip_dur, "-vn", "-ac", "2", "-ar", str(RATE), "-b:a", "192k", out_tmp]
            r = subprocess.run(cmd, capture_output=True, timeout=120, creationflags=CREATE_NO_WINDOW)
            if r.returncode or not os.path.isfile(out_tmp) or os.path.getsize(out_tmp) == 0:
                err = (r.stderr or b"").decode("utf-8", "replace").strip()
                raise RuntimeError("Couldn't convert YouTube audio%s" % (": " + err[:120] if err else ""))
            with open(out_tmp, "rb") as fh:
                mp3_bytes = fh.read()

        with self.lock:
            base = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", nice).strip(" ._")[:60].strip(" ._") or "youtube"
            if base.upper() in WIN_RESERVED:
                base += "_"
            existing = {e.lower() for e in os.listdir(self.dir)} if os.path.isdir(self.dir) else set()
            f = base + ".mp3"
            i = 2
            while f.lower() in existing:
                f = "%s (%d).mp3" % (base[:56].strip(" ._"), i)
                i += 1
            dest = os.path.join(self.dir, f)
            with open(dest, "wb") as fh:
                fh.write(mp3_bytes)
            try:
                self._get(f)
            except Exception:
                try:
                    os.remove(dest)
                except OSError:
                    pass
                raise
            self.s["sounds"][f] = {"name": nice, "vol": 100, "added": time.time()}
            if self.s.get("soundsOrder") and f not in self.s["soundsOrder"]:
                self.s["soundsOrder"].append(f)
            self._save()
        log.info("YouTube sound added: %s (%s)", f, url)
        return {"file": f, "name": nice}

    def set_sound(self, f, name=None, vol=None, start=None, end=None, clear_trim=False):
        with self.lock:
            if f not in [s["file"] for s in self.sounds()]:
                raise ValueError("No sound called %s" % f)
            m = self.s["sounds"].setdefault(f, {})
            if name is not None:
                m["name"] = str(name).strip()[:60]
            if vol is not None:
                m["vol"] = max(0, min(300, int(vol)))
            if clear_trim:
                m.pop("start", None)
                m.pop("end", None)
                self.cache.pop(f, None)
            elif start is not None or end is not None:
                s_val = round(max(0.0, float(start)), 3) if start is not None else m.get("start")
                e_val = round(max(0.0, float(end)), 3) if end is not None else m.get("end")
                if s_val is not None and e_val is not None and e_val <= s_val + 0.02:
                    raise ValueError("End time must be after Start time")
                if s_val is not None:
                    m["start"] = s_val
                if e_val is not None:
                    m["end"] = e_val
                self.cache.pop(f, None)
            self._save()

    def rename_sound_files(self):
        """Rename sound files on disk to match their display names in TapDeck. Returns {old_file: new_file}."""
        with self.lock:
            try:
                all_entries = os.listdir(self.dir)
            except FileNotFoundError:
                return {}
            meta = self.s["sounds"]
            files = sorted(
                (f for f in all_entries
                 if os.path.isfile(os.path.join(self.dir, f)) and os.path.splitext(f)[1].lower() in SOUND_EXT),
                key=str.lower,
            )
            taken = {e.lower(): e for e in all_entries}
            plan = []
            for f in files:
                m = meta.get(f) or {}
                label = (m.get("name") or "").strip()
                if not label:
                    continue
                ext = os.path.splitext(f)[1]
                base = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", label).strip(" ._")[:60].strip(" ._")
                if not base:
                    continue
                if base.upper() in WIN_RESERVED:
                    base += "_"
                cand = base + ext
                i = 2
                while cand.lower() in taken and cand.lower() != f.lower():
                    cand = "%s (%d)%s" % (base[:56].strip(" ._"), i, ext)
                    i += 1
                if cand == f:
                    continue
                taken.pop(f.lower(), None)
                taken[cand.lower()] = cand
                plan.append((f, cand))
            if not plan:
                return {}
            # Two-phase rename via temp names so case-only renames always succeed on Windows
            temps, done = [], []
            stamp = time.time_ns()
            try:
                for idx, (old, new) in enumerate(plan):
                    if HAVE:
                        self.mix_local.stop(old)
                        self.mix_cable.stop(old)
                    tmp = ".tapdeck-rename-%d-%d-%d%s" % (os.getpid(), stamp, idx, os.path.splitext(old)[1])
                    os.replace(os.path.join(self.dir, old), os.path.join(self.dir, tmp))
                    temps.append((old, tmp, new))
                for old, tmp, new in temps:
                    os.replace(os.path.join(self.dir, tmp), os.path.join(self.dir, new))
                    done.append((old, new))
            except Exception:
                for old, new in reversed(done):
                    np_ = os.path.join(self.dir, new)
                    if os.path.exists(np_):
                        try:
                            os.replace(np_, os.path.join(self.dir, old))
                        except Exception:
                            pass
                for old, tmp, new in temps:
                    tp = os.path.join(self.dir, tmp)
                    if os.path.exists(tp):
                        try:
                            os.replace(tp, os.path.join(self.dir, old))
                        except Exception:
                            pass
                raise
            renamed = dict(plan)
            old_meta = {old: meta.pop(old) for old, _ in plan if old in meta}
            for old, new in plan:
                if old in old_meta:
                    meta[new] = old_meta[old]
            old_cache = {old: self.cache.pop(old) for old, _ in plan if old in self.cache}
            for old, new in plan:
                if old in old_cache:
                    self.cache[new] = old_cache[old]
            self.cache_order = [renamed.get(x, x) for x in self.cache_order]
            if self.s.get("soundsOrder"):
                self.s["soundsOrder"] = [renamed.get(x, x) for x in self.s["soundsOrder"]]
            self._save()
            log.info("Renamed %d sound file(s)", len(renamed))
            return renamed

    def delete_sound(self, f):
        """Moves the file to sounds\\deleted (not gone for good)."""
        with self.lock:
            p = os.path.join(self.dir, f)
            if os.path.basename(f) != f or not os.path.isfile(p):
                raise ValueError("No sound called %s" % f)
            self.mix_local.stop(f)
            self.mix_cable.stop(f)
            trash = os.path.join(self.dir, "deleted")
            os.makedirs(trash, exist_ok=True)
            os.replace(p, os.path.join(trash, "%d-%s" % (int(time.time()), f)))
            self.cache.pop(f, None)
            self.s["sounds"].pop(f, None)
            if self.s.get("soundsOrder"):
                self.s["soundsOrder"] = [x for x in self.s["soundsOrder"] if x != f]
            self._save()

    # ---- what the pages show
    def status(self):
        on = self._mic_running()
        silent = ""
        if on and self.zero_run > 8 * RATE:
            silent = ("No sound at all from %s for a while. Bluetooth headsets do this while you're quiet; if it stays "
                      "silent while you talk, check the mic isn't muted (on the headset or in Windows Sound settings), "
                      "or pick another mic." % (self.in_name or "the microphone"))
        return {"available": HAVE, "on": on, "enabled": bool(self.s["enabled"]), "error": self.err, "silent": silent,
                "input": self.in_name, "output": self.out_name, "cableExclusive": bool(self.cable_exclusive),
                "speakers": self.local_name, "speakersError": self.local_err}

    def levels(self):
        if not HAVE:
            return {"on": False}
        m = self.chain.m if self._mic_running() else {"in": -90, "gate": False, "gr": 0, "agc": 0, "out": -90}
        return {"on": self._mic_running(), "in": round(m["in"], 1), "gate": m["gate"], "gr": round(m["gr"], 1),
                "agc": round(m["agc"], 1), "post": round(m["out"], 1),
                "out": round(self.out_pk if self.cable is not None else -90, 1),
                "lim": round(self.lim.gr if self.cable is not None else 0, 1), "playing": self.playing(), "ai": self.ai_info()}

    def ai_info(self):
        a = self.ai if HAVE else None
        return {"state": a.state, "error": a.err, "msg": a.msg} if a else {"state": "off", "error": "", "msg": ""}

    def mic_presets(self):
        return [{"id": p["id"], "name": p["name"], "emoji": p.get("emoji") or ""} for p in self.s.get("micPresets") or []]

    def save_mic_preset(self, name, emoji=""):
        """Save the current mic settings (clean-up, boost, gate, compressor, normaliser, limiter) under a name."""
        name = str(name or "").strip()[:30]
        if not name:
            raise ValueError("Give the preset a name")
        pid = "mp-" + (re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "preset")
        with self.lock:
            lst = [p for p in self.s.get("micPresets") or [] if p["id"] != pid]
            lst.append({"id": pid, "name": name, "emoji": str(emoji or "").strip()[:8],
                        "settings": copy.deepcopy(dict((k, self.s[k]) for k in MIC_KEYS))})
            self.s["micPresets"] = lst
            self.s["micPreset"] = pid
            self._save()
        return pid

    def apply_mic_preset(self, pid):
        p = next((x for x in self.s.get("micPresets") or [] if x["id"] == pid), None)
        if p is None:
            raise ValueError("No mic preset called %s" % pid)
        self.update(copy.deepcopy(p["settings"]), keep_preset=True)
        with self.lock:
            self.s["micPreset"] = pid
            self._save()
        return "Mic: " + p["name"]

    def delete_mic_preset(self, pid):
        with self.lock:
            lst = self.s.get("micPresets") or []
            if not any(p["id"] == pid for p in lst):
                raise ValueError("No mic preset called %s" % pid)
            self.s["micPresets"] = [p for p in lst if p["id"] != pid]
            if self.s["micPreset"] == pid:
                self.s["micPreset"] = ""
            self._save()

    def voices(self):
        """Every voice preset: Discord-style built-ins, then your own. [{"id", "name", "emoji", "settings", "custom"}]"""
        out = [{"id": k, "name": label, "emoji": e, "settings": voice_preset(k), "custom": False} for k, label, e, x in VOICES]
        for c in self.s.get("customVoices") or []:
            d = voice_preset("deep")
            d.update(dict((k, c["settings"][k]) for k in VOICE_KEYS if k in c.get("settings", {})))
            out.append({"id": c["id"], "name": c["name"], "emoji": c.get("emoji") or "\U0001F399\uFE0F", "settings": d,
                        "custom": True})
        for p in self.s.get("plugins") or []:
            d = voice_preset("deep")
            d.update({"pitch": 0.0, "plugin": p["id"]})
            out.append({"id": p["id"], "name": p["name"], "emoji": "\U0001F50C", "settings": d, "custom": True, "isPlugin": True})
        return out

    # ---- voice plugins (VST3)
    def plugin_info(self):
        """What the mixer shows: the running plugin, the ones added as voices and the others found on this PC."""
        if not HAVE:
            return None
        added = self.s.get("plugins") or []
        ids = {p["id"] for p in added}
        return dict(self.plugin.info(), available=plugins.HAVE, why=plugins.WHY,
                    added=[{"id": p["id"], "name": p["name"]} for p in added],
                    found=[{"id": p["id"], "name": p["name"]} for p in self.found if p["id"] not in ids])

    def find_plugins(self):
        self.found = plugins.find(self.plugin.data_dir)

    def add_plugin(self, pid):
        """Add a plugin found on this PC as a voice (by id, so a page can't make TapDeck load just any file)."""
        if not plugins.HAVE:
            raise RuntimeError(plugins.WHY)
        self.find_plugins()
        p = next((x for x in self.found if x["id"] == pid), None)
        if p is None:
            raise ValueError("That plugin isn't on this PC any more")
        with self.lock:
            self.s["plugins"] = [x for x in self.s.get("plugins") or [] if x["id"] != pid] + [p]
            self._save()
        return p["name"]

    def edit_plugin(self, pid):
        """Open the plugin's own window on the PC, loading it first if needed."""
        p = next((x for x in self.s.get("plugins") or [] if x["id"] == pid), None)
        if p is None:
            raise ValueError("No plugin called %s" % pid)
        self.plugin.start(p)
        end = time.monotonic() + 12
        while self.plugin.state == "loading" and time.monotonic() < end:
            time.sleep(0.1)
        self.plugin.open_editor()

    def _plugin_tick(self):
        v = self.s["voice"]
        want = v["plugin"] if v["on"] and self.s["enabled"] and not self.s["bypass"] else ""
        cur = self.plugin.spec
        if want and not (cur and cur["id"] == want):  # one that failed stays off until its voice is picked again
            p = next((x for x in self.s.get("plugins") or [] if x["id"] == want), None)
            if p is not None:
                self.plugin.start(p)
        self.plugin.tick(bool(want))

    def save_voice(self, name, emoji="", settings=None, select=True):
        """Save the current voice settings (or the ones given) as your own preset; the same name overwrites it."""
        name = str(name or "").strip()[:30]
        if not name:
            raise ValueError("Give the preset a name")
        src = settings if isinstance(settings, dict) else self.s["voice"]
        vals = {}
        for k in VOICE_KEYS:
            if k in src:
                vals[k] = self._clean(("voice", k), DEFAULTS["voice"][k], src[k])
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "voice"
        vid = "my-" + slug
        with self.lock:
            lst = [c for c in self.s.get("customVoices") or [] if c["id"] != vid]
            lst.append({"id": vid, "name": name, "emoji": str(emoji or "").strip()[:8], "settings": vals})
            self.s["customVoices"] = lst
            if select:  # the current voice is now this preset (so the deck key lights up)
                self.s["voice"]["preset"] = vid
            self._save()
        return vid

    def delete_voice(self, vid):
        with self.lock:
            lst = self.s.get("customVoices") or []
            if any(p["id"] == vid for p in self.s.get("plugins") or []):  # a plugin (its files stay on the PC)
                self.s["plugins"] = [p for p in self.s["plugins"] if p["id"] != vid]
                if self.s["voice"]["plugin"] == vid:
                    self.s["voice"].update({"on": False, "plugin": ""})
                if self.plugin.spec and self.plugin.spec["id"] == vid:
                    self.plugin.stop()
                self._save()
                return
            if not any(c["id"] == vid for c in lst):
                raise ValueError("No preset called %s" % vid)
            self.s["customVoices"] = [c for c in lst if c["id"] != vid]
            if self.s["voice"]["preset"] == vid:
                self.s["voice"]["on"] = False
            self._save()

    def set_voice(self, name):
        """Deck key: switch to a voice preset; the same one again (or "off") switches back to your own voice."""
        v = self.s["voice"]
        if name == "off" or (v["on"] and v["preset"] == name):
            self.update({"voice": {"on": False}})
            return "Normal voice"
        p = next((x for x in self.voices() if x["id"] == name), None)
        if p is None:
            raise ValueError("No voice called %s" % name)
        vals = dict(p["settings"])
        vals.update({"on": True, "preset": name})
        self.update({"voice": vals})
        return "Voice: " + p["name"]

    def brief(self):
        v = self.s["voice"]
        return {"on": self._mic_running(), "enabled": bool(self.s["enabled"]), "fx": not self.s["bypass"],
                "voice": v["preset"] if v["on"] else "", "micPreset": self.s.get("micPreset") or "",
                "playing": self.playing(), "error": self.err or (self.plugin.err if HAVE and v["on"] and v["plugin"] else "")}
