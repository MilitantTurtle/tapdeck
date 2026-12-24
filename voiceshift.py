"""Natural-sounding voice changing for the TapDeck Mic: pitch and voice size (formants) moved separately.

Plain pitch shifting moves the resonances of the throat and mouth along with the pitch, which is what makes a
voice sound like a chipmunk or a slowed-down tape. This works on single pitch periods instead (TD-PSOLA): it finds
the pitch, cuts out grains two periods long, plays each grain a little faster or slower (voice size) and lays
them down closer together or further apart (pitch). Breath and consonants (no pitch) keep their timing.

Mono float32 blocks at 48 kHz in, the same number of samples out, DELAY samples (30 ms) later.
"""
import math

import numpy as np

RATE = 48000
DELAY = int(0.030 * RATE)
DEC = 4                        # the pitch finder works at 12 kHz
LOW, HIGH = 70, 500            # Hz, the pitches it looks for
WIN = 480                      # pitch finder window, 40 ms at 12 kHz
T_NONE = 240                   # grain spacing without a pitch, 5 ms
KEEP = int(0.12 * RATE)        # input kept
OUT = RATE // 4                # output being built
LAG0, LAG1 = RATE // DEC // HIGH, RATE // DEC // LOW


class VoiceShift:
    def __init__(self):
        self.reset()

    def reset(self):
        self.x = np.zeros(KEEP, np.float32)
        self.now = 0                       # input samples so far; self.x holds [now - KEEP, now)
        self.y = np.zeros(OUT, np.float32)  # output being built, starting at input time now - DELAY
        self.marks = [(-DELAY - T_NONE, T_NONE, False)]  # where each input period sits: (time, length, has a pitch)
        self.org = -DELAY
        self.ts = float(-DELAY)            # where the next grain goes
        self.period, self.voiced = float(T_NONE), False

    # ---- pitch
    def _find_pitch(self):
        d = self.x[-WIN * DEC:].reshape(-1, DEC).mean(axis=1)
        d = d - d.mean()
        self.voiced = False
        if float(d @ d) / WIN < 1e-8:      # quieter than -80 dB
            return
        spec = np.fft.rfft(d, 1024)
        ac = np.fft.irfft(spec * np.conj(spec), 1024)[:LAG1 + 2]
        cs = np.concatenate(([0.0], np.cumsum(d * d)))
        lags = np.arange(LAG1 + 2)
        n = 2 * ac / (cs[WIN - lags] + cs[WIN] - cs[lags] + 1e-12)  # 1 = repeats perfectly at this lag
        c = n[LAG0:LAG1 + 1]
        peaks = np.flatnonzero((c >= n[LAG0 - 1:LAG1]) & (c > n[LAG0 + 1:LAG1 + 2])) + LAG0
        if not len(peaks):
            return
        top = float(n[peaks].max())
        if top < 0.55:
            return
        i = int(peaks[n[peaks] >= 0.88 * top][0])  # the first good one: later ones are multiples of the period
        a, b, e = float(n[i - 1]), float(n[i]), float(n[i + 1])
        den = a - 2 * b + e
        self.period = (i + (0.5 * (a - e) / den if den < 0 else 0.0)) * DEC
        self.voiced = True

    # ---- grains
    def _seg(self, a, b):
        o = KEEP - self.now
        return self.x[a + o:b + o]

    def _add_marks(self):
        while True:
            t, T, v = self.marks[-1]
            if not self.voiced:
                if t + 2 * T_NONE > self.now:
                    return
                self.marks.append((t + T_NONE, T_NONE, False))
                continue
            P = int(round(self.period))
            s = max(8, P // 6)
            if t + 2 * P + s > self.now:
                return
            if v:                          # one period on, nudged to where the wave matches best
                h = P // 2
                ref, area = self._seg(t - h, t + h), self._seg(t + P - s - h, t + P + s + h)
                k = np.correlate(area, ref, "valid")
                e = np.concatenate(([0.0], np.cumsum(area.astype(np.float64) ** 2)))
                k = k / np.sqrt(e[2 * h:] - e[:-2 * h] + 1e-9)
                nt = t + P - s + int(np.argmax(k))
            else:                          # a word starts: begin on the biggest peak of its first period
                nt = t + T_NONE + int(np.argmax(np.abs(self._seg(t + T_NONE, t + P + s)))) if P + s > T_NONE else t + P
            self.marks.append((nt, P, True))

    def _grain(self, m, r, size):
        """Lay the grain around input mark m down at self.ts, moved on by its own length / r."""
        t, T, _ = m
        half = T / size
        a = int(math.ceil(self.ts - half))
        n = np.arange(a, int(math.floor(self.ts + half)) + 1) - self.ts
        pos = t + n * size + KEEP - self.now
        i = np.floor(pos).astype(np.int64)
        fr = (pos - i).astype(np.float32)
        ok = (i >= 0) & (i < KEEP - 1)
        i = np.clip(i, 0, KEEP - 2)
        g = (self.x[i] * (1 - fr) + self.x[i + 1] * fr) * ok
        g = g * (0.5 + 0.5 * np.cos(np.pi * n / half)) * math.sqrt(size / r)
        o = a - self.org
        lo, hi = max(0, -o), min(len(g), OUT - o)
        if hi > lo:
            self.y[o + lo:o + hi] += g[lo:hi].astype(np.float32)
        self.ts += T / r

    def _step(self, x, semis, size_semis, flat_hz):
        n = len(x)
        self.x = np.concatenate((self.x[n:], x))
        self.org = self.now - DELAY        # the input time self.y starts at
        self.now += n
        pitch, size = 2.0 ** (semis / 12.0), 2.0 ** (size_semis / 12.0)
        self._find_pitch()
        self._add_marks()
        self.marks = [m for m in self.marks if m[0] > self.org - KEEP // 4] or self.marks[-1:]
        while True:
            m = min(self.marks, key=lambda q: abs(q[0] - self.ts))
            if self.ts - m[1] / size >= self.org + n:
                break
            r = 1.0 if not m[2] else min(4.0, max(0.25, m[1] * flat_hz / RATE)) if flat_hz > 0 else pitch
            self._grain(m, r, size)
        out = self.y[:n].copy()
        self.y = np.concatenate((self.y[n:], np.zeros(n, np.float32)))
        return out

    def process(self, x, semis, size_semis, flat_hz=0.0):
        """semis: pitch, size_semis: voice size (+ = smaller, brighter), flat_hz: hold this pitch (0 = off)."""
        if len(x) <= 480:
            return self._step(x, semis, size_semis, flat_hz)
        return np.concatenate([self._step(x[k:k + 480], semis, size_semis, flat_hz) for k in range(0, len(x), 480)])
