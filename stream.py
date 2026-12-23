"""Camera / RTSP streams on the tablet.

Browsers can't play rtsp://, so ffmpeg on this PC turns the stream into JPEG pictures and the deck fetches them
one after another (works back to iOS 12, about a second behind, no sound). One ffmpeg runs per stream however
many tablets watch, and it stops a few seconds after the last one stops asking. Addresses can hold a camera login,
so they are never logged or put in an error.
"""
import collections
import logging
import re
import subprocess
import threading
import time

import micfx

log = logging.getLogger("tapdeck")
CREATE_NO_WINDOW = 0x08000000
IDLE_S = 8        # stop converting this long after the last request
STALL_S = 15      # no picture for this long: the connection is dead (also covers a slow first connect)
FPS = 15
BUFFER = 9        # pictures held back (0.6 s): Wi-Fi cameras send in bursts, and this evens them out
SIZES = {"standard": 1280, "small": 854}
MAX_BUF = 16 * 1024 * 1024


def clean(text, url=""):
    """Take the address and any login out of a message."""
    if url:
        text = text.replace(url, "the stream")
    return re.sub(r"[a-z]+://\S+", "the stream", text, flags=re.I)


def why(err):
    low = err.lower()
    if "401" in low or "403" in low or "unauthorized" in low:
        return "The camera refused the login in the address"
    if "404" in low or "not found" in low:
        return "The camera has no stream at that address"
    if "refused" in low or "timed out" in low or "timeout" in low or "-138" in low or "unreachable" in low or "i/o error" in low:
        return "Can't reach the camera (is it on, and is ffmpeg allowed through the firewall?)"
    line = [x for x in err.strip().splitlines() if x.strip()]
    return "The stream stopped" + (": " + line[-1].strip()[:140] if line else "")


class Stream:
    def __init__(self, url, width):
        self.url = url
        self.cond = threading.Condition()
        self.queue = collections.deque(maxlen=FPS * 2)  # converted, not shown yet; the oldest drop out if it fills
        self.frame, self.seq = None, 0
        self.error = None
        self.done = False
        self.wanted = self.fresh = time.monotonic()
        self.errlines = []
        ff = micfx.MicEngine._ffmpeg()
        if not ff:
            raise RuntimeError("ffmpeg isn't installed on the PC")
        # TCP: pictures over UDP smear when packets get lost on Wi-Fi
        self.proc = subprocess.Popen(
            [ff, "-hide_banner", "-loglevel", "error", "-nostdin", "-rtsp_transport", "tcp", "-timeout", "10000000",
             "-fflags", "nobuffer", "-flags", "low_delay", "-i", url, "-map", "0:v:0", "-an",
             "-vf", "fps=%d,scale='min(%d,iw)':-2" % (FPS, width), "-c:v", "mjpeg", "-q:v", "5",
             "-f", "image2pipe", "-flush_packets", "1", "-"],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=CREATE_NO_WINDOW)
        self.errt = threading.Thread(target=self._errors, daemon=True)
        self.errt.start()
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=self._pace, daemon=True).start()
        threading.Thread(target=self._watch, daemon=True).start()

    def _errors(self):
        for raw in self.proc.stderr:
            self.errlines = (self.errlines + [clean(raw.decode("utf-8", "replace"), self.url)])[-8:]

    def _read(self):
        buf = b""
        try:
            while True:
                chunk = self.proc.stdout.read1(262144)
                if not chunk:
                    break
                start = max(0, len(buf) - 1)
                buf += chunk
                while True:  # FF D9 only ever ends a JPEG: inside the picture data every FF is escaped
                    end = buf.find(b"\xff\xd9", start)
                    if end < 0:
                        break
                    pic, buf, start = buf[:end + 2], buf[end + 2:], 0
                    if pic.startswith(b"\xff\xd8"):
                        with self.cond:
                            self.queue.append(pic)
                            self.fresh = time.monotonic()
                            self.cond.notify_all()
                if len(buf) > MAX_BUF:
                    break
        finally:
            self.stop()
            self.proc.wait()
            self.errt.join(2)
            with self.cond:
                self.error = self.error or why("".join(self.errlines))
                self.done = True
                self.cond.notify_all()

    def _pace(self):
        """Hand the pictures out evenly, a little faster or slower to keep about BUFFER of them in hand."""
        due = time.monotonic()
        while True:
            with self.cond:
                if self.seq and not self.queue:  # ran dry: fill up again before going on
                    limit = time.monotonic() + BUFFER / FPS
                    while len(self.queue) < BUFFER and not self.done and time.monotonic() < limit:
                        self.cond.wait(0.1)
                while not self.queue and not self.done:
                    self.cond.wait(1)
                if self.done:
                    return
                self.frame = self.queue.popleft()
                self.seq += 1
                self.cond.notify_all()
                n = len(self.queue)
            step = (0.8 if n > BUFFER + 4 else 1.15 if n < BUFFER - 4 else 1.0) / FPS
            due = max(due + step, time.monotonic() - step)
            time.sleep(max(0, due - time.monotonic()))

    def _watch(self):
        while self.proc.poll() is None:
            time.sleep(1)
            now = time.monotonic()
            if now - self.wanted > IDLE_S:
                self.error = "Nobody was watching"
                return self.stop()
            if now - self.fresh > STALL_S:
                self.error = "The camera stopped sending pictures" if self.seq else why("timed out")
                return self.stop()

    def stop(self):
        try:
            self.proc.kill()
        except OSError:
            pass

    def next(self, after, wait):
        """(seq, jpeg) newer than `after`, or None if there is none yet."""
        end = time.monotonic() + wait
        with self.cond:
            while True:
                self.wanted = time.monotonic()
                if self.done:
                    raise RuntimeError(self.error)
                if self.frame and self.seq != after:
                    return self.seq, self.frame
                left = end - time.monotonic()
                if left <= 0:
                    return None
                self.cond.wait(min(left, 1))


_streams = {}
_lock = threading.Lock()


def get(action):
    """The running Stream for a key's action, started if needed."""
    url = str(action.get("url") or "").strip()
    if not re.match(r"^rtsps?://[^\s/]+", url, re.I):
        raise ValueError("The key needs an address that starts with rtsp://")
    width = SIZES.get(action.get("size"), SIZES["standard"])
    with _lock:
        s = _streams.get((url, width))
        if s is None or s.error or s.done or s.proc.poll() is not None:
            s = _streams[(url, width)] = Stream(url, width)
            log.info("stream started (%d px wide)", width)
        for k in [k for k, v in _streams.items() if v.done]:
            del _streams[k]
        return s
