"""Camera / RTSP streams on the tablet, and recording them.

One connection per camera does everything, as many cameras only allow two:
  Source    ffmpeg takes the camera's own video (not converted) and sound, and hands it over as MPEG-TS. The last
            PRE_S seconds are kept in memory, never on disk, and only while someone watches or records.
  Stream    browsers can't play rtsp://, so a second ffmpeg turns that into JPEG pictures and the deck fetches them one
            after another (works back to iOS 12, about a second behind, no sound). One per camera and size however many
            tablets watch; it stops a few seconds after the last one stops asking.
  Recorder  puts the kept seconds and everything after them in an mp4 on this PC.
Addresses can hold a camera login, so they are never logged or put in an error.
"""
import collections
import logging
import os
import queue
import re
import shutil
import subprocess
import threading
import time

import micfx

log = logging.getLogger("tapdeck")
CREATE_NO_WINDOW = 0x08000000
IDLE_S = 8        # stop converting this long after the last request
STALL_S = 15      # no picture for this long: the connection is dead (also covers a slow first connect)
FPS = 15          # at most this many pictures a second
BUFFER = 9        # pictures held back (0.6 s): Wi-Fi cameras send in bursts, and this evens them out
SIZES = {"small": 854, "standard": 1280, "large": 1920, "max": 2560}  # never more than the camera sends
MAX_BUF = 16 * 1024 * 1024
PRE_S = 30        # a recording starts this long before Record was pressed
PRE_MAX = 96 * 1024 * 1024  # but never keep more than this in memory
REC_MAX_S = 2 * 3600  # a recording nobody stops ends by itself
REC_MIN_FREE = 2 * 1024 ** 3  # don't start one with less than this free on the drive
REC_LOW_FREE = 512 * 1024 ** 2  # and end it at this
TS = 188          # size of an MPEG-TS packet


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
    if "operation not permitted" in low or "end of file" in low or "453" in low:  # some allow only two at once
        return "The camera won't allow another connection right now (many allow only two)"
    line = [x for x in err.strip().splitlines() if x.strip()]
    return "The stream stopped" + (": " + line[-1].strip()[:140] if line else "")


def ffmpeg():
    ff = micfx.MicEngine._ffmpeg()
    if not ff:
        raise RuntimeError("ffmpeg isn't installed on the PC")
    return ff


class Feed:
    """Writes to a process's stdin from its own thread, so a slow reader can't hold up the camera."""

    def __init__(self, proc):
        self.proc, self.q, self.held, self.closed = proc, queue.Queue(), 0, False
        self.lock = threading.Lock()
        self.t = threading.Thread(target=self._run, daemon=True)
        self.t.start()

    def put(self, data):
        with self.lock:
            if self.closed:
                return
            self.held += len(data)
            full = self.held > PRE_MAX * 2
        if full:  # it has stopped reading
            return self.close()
        self.q.put(data)

    def close(self):
        """No more data: what is waiting still gets written, then stdin closes."""
        with self.lock:
            if self.closed:
                return
            self.closed = True
        self.q.put(None)

    def _run(self):
        try:
            while True:
                data = self.q.get()
                if data is None:
                    break
                self.proc.stdin.write(data)
                self.proc.stdin.flush()
                with self.lock:
                    self.held -= len(data)
        except (OSError, ValueError):
            pass
        finally:
            with self.lock:
                self.closed = True
            try:
                self.proc.stdin.close()
            except (OSError, ValueError):
                pass


class Source:
    """The one connection to a camera."""

    def __init__(self, url):
        self.url = url
        self.lock = threading.Lock()
        self.feeds = []
        self.parts = collections.deque()  # [when it came, bytes]: each starts with a whole picture (keyframe)
        self.head = {}      # the latest PAT and PMT packets: a reader needs them first
        self.came = collections.deque(maxlen=90)  # when the last pictures arrived
        self.error, self.done = None, False
        self.convert = False
        self.errlines = []
        self.fresh = self.born = time.monotonic()
        self._start()
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=self._watch, daemon=True).start()

    def _start(self):
        # TCP: pictures over UDP smear when packets get lost on Wi-Fi. Times by the PC's clock: some cameras put
        # uneven times on evenly sent pictures. Leave ffmpeg its normal look at the stream first: with
        # -analyzeduration 0 it often put the sound hours away from the picture
        self.proc = subprocess.Popen(
            [ffmpeg(), "-hide_banner", "-loglevel", "level+warning", "-nostdin", "-rtsp_transport", "tcp", "-timeout", "10000000",
             "-fflags", "nobuffer", "-use_wallclock_as_timestamps", "1", "-i", self.url, "-map", "0:v:0", "-map", "0:a:0?"]
            + (["-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-g", "60", "-fps_mode", "passthrough"] if self.convert else ["-c:v", "copy"])
            + ["-c:a", "aac", "-b:a", "64k", "-af", "aresample=async=1000", "-f", "mpegts", "-muxdelay", "0", "-muxpreload", "0",
               "-max_interleave_delta", "300000",  # don't hold the picture back for up to 10 s when there's no sound yet
               "-omit_video_pes_length", "0", "-flush_packets", "1", "-"],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=CREATE_NO_WINDOW)
        self.errt = threading.Thread(target=self._errors, args=(self.proc,), daemon=True)
        self.errt.start()

    def _errors(self, proc):
        for raw in proc.stderr:
            line = clean(raw.decode("utf-8", "replace"), self.url)
            if "[error]" in line or "[fatal]" in line:
                self.errlines = (self.errlines + [re.sub(r"\[(error|fatal)\] ", "", line)])[-8:]

    def _read(self):
        try:
            while True:
                converting = self.convert
                buf = b""
                while True:
                    chunk = self.proc.stdout.read1(262144)
                    if not chunk:
                        break
                    buf += chunk
                    whole = len(buf) - len(buf) % TS
                    if whole and self.convert == converting:
                        self._take(buf[:whole])
                        buf = buf[whole:]
                self.proc.wait()
                self.errt.join(2)
                if self.convert == converting or self.error:
                    break
                with self.lock:
                    self.parts.clear()
                    self.head.clear()
                self._start()
        except Exception:
            log.exception("camera connection")
        finally:
            self.stop()
            with self.lock:
                self.error = self.error or why("".join(self.errlines))
                self.done = True
                self.parts.clear()
                feeds, self.feeds = self.feeds, []
            for f in feeds:
                f.close()

    def _take(self, data):
        now = time.monotonic()
        with self.lock:
            start = 0
            for i in range(0, len(data), TS):
                if data[i] != 0x47 or not data[i + 1] & 0x40:  # only packets that start something matter here
                    continue
                pid = (data[i + 1] & 0x1F) << 8 | data[i + 2]
                at = i + 4 + (1 + data[i + 4] if data[i + 3] & 0x20 else 0)
                if pid == 0:
                    self.head["pat"] = data[i:i + TS]
                elif data[at:at + 3] == b"\0\0\1":
                    if data[at + 3] & 0xF0 == 0xE0:  # a picture
                        self.came.append(now)
                        self.fresh = now
                        if data[i + 3] & 0x20 and data[i + 4] and data[i + 5] & 0x40:  # a whole one
                            self._keep(data[start:i])
                            start = i
                            self.parts.append([now, bytearray()])
                elif data[at:at + 2] == b"\0\2":  # table 2: the PMT
                    self.head["pmt"] = data[i:i + TS]
                    if not self.convert and 6 in self._kinds(data[at + 1:i + TS]):
                        self.convert = True  # video that MPEG-TS can't hold, such as MJPEG: start again, converting it
                        return self.stop()
            self._keep(data[start:])
            while len(self.parts) > 1 and (self.parts[1][0] <= now - PRE_S or sum(len(p[1]) for p in self.parts) > PRE_MAX):
                self.parts.popleft()
            if self.parts and len(self.parts[0][1]) > PRE_MAX:
                self.parts.clear()
            self.feeds = [f for f in self.feeds if not f.closed]
            for f in self.feeds:
                f.put(data)

    @staticmethod
    def _kinds(pmt):
        """The stream types listed in a PMT."""
        end = 3 + ((pmt[1] & 0x0F) << 8 | pmt[2]) - 4
        at = 12 + ((pmt[10] & 0x0F) << 8 | pmt[11])
        kinds = []
        while at + 4 < min(end, len(pmt)):
            kinds.append(pmt[at])
            at += 5 + ((pmt[at + 3] & 0x0F) << 8 | pmt[at + 4])
        return kinds

    def _keep(self, data):
        if self.parts and data:
            self.parts[-1][1] += data

    def join(self, feed, before=False):
        """Send everything from now on to this feed, from the last whole picture, or with the seconds before as well.
        Returns how many seconds that adds."""
        with self.lock:
            if self.done:
                raise RuntimeError(self.error)
            parts = list(self.parts) if before else list(self.parts)[-1:]
            if parts:
                feed.put(self.head.get("pat", b"") + self.head.get("pmt", b"") + b"".join(p[1] for p in parts))
            self.feeds.append(feed)
            return time.monotonic() - parts[0][0] if parts else 0

    def rate(self):
        """Pictures a second the camera really sends, going by when they arrive."""
        t = list(self.came)
        return (len(t) - 1) / (t[-1] - t[0]) if len(t) > 15 and t[-1] - t[0] > 2 else FPS

    def _watch(self):
        while not self.done:
            time.sleep(1)
            now = time.monotonic()
            with self.lock:
                self.feeds = [f for f in self.feeds if not f.closed]
                if not self.feeds and now - self.born > 5:
                    self.error = self.error or "Nobody was watching"
                elif now - self.fresh > STALL_S:
                    self.error = self.error or ("The camera stopped sending pictures" if self.came else why("timed out"))
            if self.error:
                return self.stop()

    def stop(self):
        try:
            self.proc.kill()
        except OSError:
            pass


class Stream:
    """JPEG pictures of a camera for the tablets."""

    def __init__(self, src, width):
        self.src = src
        self.cond = threading.Condition()
        self.queue = collections.deque(maxlen=FPS * 2)  # converted, not shown yet; the oldest drop out if it fills
        self.credit = 0.0
        self.frame, self.seq = None, 0
        self.error = None
        self.done = False
        self.wanted = time.monotonic()
        self.errlines = []
        # passthrough: every picture as it comes, timed here. Going by the camera's own times (fps=15) dropped nearly half
        # of some cameras' and froze for 0.4 s every second
        self.proc = subprocess.Popen(
            [ffmpeg(), "-hide_banner", "-loglevel", "error", "-fflags", "nobuffer", "-flags", "low_delay",
             "-analyzeduration", "100000", "-f", "mpegts", "-i", "pipe:0", "-map", "0:v:0", "-an",
             "-vf", "scale='min(%d,iw)':-2" % width, "-fps_mode", "passthrough", "-c:v", "mjpeg", "-q:v", "5",
             "-f", "image2pipe", "-flush_packets", "1", "-"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=CREATE_NO_WINDOW)
        self.feed = Feed(self.proc)
        for f in (self._errors, self._read, self._pace, self._watch):
            threading.Thread(target=f, daemon=True).start()
        try:
            src.join(self.feed)
        except RuntimeError:
            self.stop()
            raise

    def _errors(self):
        for raw in self.proc.stderr:
            self.errlines = (self.errlines + [clean(raw.decode("utf-8", "replace"), self.src.url)])[-8:]

    def _keep(self):
        """Whether to use the picture that just came: all of them, or evenly spaced ones if the camera sends more than FPS."""
        rate = self.src.rate()
        if rate < FPS * 1.15:
            return True
        self.credit += FPS / rate
        if self.credit < 1:
            return False
        self.credit -= 1
        return True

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
                    if pic.startswith(b"\xff\xd8") and self._keep():
                        with self.cond:
                            self.queue.append(pic)
                            self.cond.notify_all()
                if len(buf) > MAX_BUF:
                    break
        finally:
            self.stop()
            self.proc.wait()
            if not self.error:  # let the connection say what went wrong first
                end = time.monotonic() + 3
                while self.src.error and not self.src.done and time.monotonic() < end:
                    time.sleep(0.05)
            with self.cond:
                self.error = self.error or self.src.error or why("".join(self.errlines))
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
                n, rate = len(self.queue), min(FPS, max(1, self.src.rate()))
            step = (0.8 if n > BUFFER + 4 else 1.15 if n < BUFFER - 4 else 1.0) / rate
            due = max(due + step, time.monotonic() - step)
            time.sleep(max(0, due - time.monotonic()))

    def _watch(self):
        while self.proc.poll() is None:
            time.sleep(1)
            if time.monotonic() - self.wanted > IDLE_S:
                self.error = "Nobody was watching"
                return self.stop()

    def stop(self):
        self.feed.close()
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


def videos_dir():
    """The Videos folder, wherever Windows has it."""
    import ctypes
    import uuid
    p = ctypes.c_wchar_p()
    guid = (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID("{18989B1D-99B5-455B-841C-AB7C74E4DDFC}").bytes_le)
    try:
        if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(p)) == 0:
            return p.value
    except OSError:
        pass
    finally:
        ctypes.windll.ole32.CoTaskMemFree(p)
    return os.path.join(os.path.expanduser("~"), "Videos")


class Recorder:
    """One recording: the camera's own video, not converted, with its sound and the seconds before."""

    def __init__(self, src, name, folder):
        folder = folder or os.path.join(videos_dir(), "TapDeck")
        if not os.path.isabs(folder) or not os.path.splitdrive(folder)[0]:
            raise RuntimeError("The recording folder needs a full path, such as D:\\Recordings")
        try:
            os.makedirs(folder, exist_ok=True)
            free = shutil.disk_usage(folder).free
        except OSError:
            raise RuntimeError("Can't use the recording folder. Is the drive there?")
        if free < REC_MIN_FREE:
            raise RuntimeError("There's too little free space on the PC to record")
        name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", name).strip(" .")[:60] or "Camera"
        self.folder = folder
        self.path = os.path.join(folder, "%s %s.mp4" % (name, time.strftime("%Y-%m-%d %H.%M.%S")))
        self.started, self.pictures, self.errlines = time.monotonic(), 0, []
        # hybrid_fragmented: a normal mp4 when it's stopped, and still playable if the PC goes off in the middle.
        # It ends by itself, file finished, when its stdin closes: also if TapDeck is killed
        self.proc = subprocess.Popen(
            [ffmpeg(), "-hide_banner", "-loglevel", "error", "-analyzeduration", "2000000", "-f", "mpegts", "-i", "pipe:0",
             "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+hybrid_fragmented",
             "-progress", "pipe:1", "-stats_period", "0.5", "-n", self.path],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=CREATE_NO_WINDOW)
        self.errt = threading.Thread(target=self._errors, daemon=True)
        self.errt.start()
        threading.Thread(target=self._progress, daemon=True).start()
        self.feed = Feed(self.proc)
        try:
            self.before = src.join(self.feed, before=True)
            self._wait_start(src)
        except RuntimeError:
            self.stop()
            try:  # nothing in it
                os.remove(self.path)
            except OSError:
                pass
            raise
        threading.Thread(target=self._watch, daemon=True).start()

    def _errors(self):
        for raw in self.proc.stderr:
            self.errlines = (self.errlines + [clean(raw.decode("utf-8", "replace"))])[-8:]

    def _progress(self):
        for raw in self.proc.stdout:
            if raw.startswith(b"frame="):
                self.pictures = int(raw[6:].strip() or 0)

    def size(self):
        try:
            return os.path.getsize(self.path)
        except OSError:
            return 0

    def _wait_start(self, src, limit=15):
        """Return once video is being saved."""
        end = time.monotonic() + limit
        while time.monotonic() < end and self.proc.poll() is None:
            if self.pictures:
                return
            time.sleep(0.05)
        self.errt.join(1 if self.proc.poll() is not None else 0)
        text = "".join(self.errlines).lower()
        if "permission denied" in text or "no such file" in text:
            raise RuntimeError("Can't save in the recording folder")
        raise RuntimeError(src.error or why("".join(self.errlines) or "timed out"))

    def _watch(self):
        while self.proc.poll() is None:
            time.sleep(5)
            try:
                low = shutil.disk_usage(self.folder).free < REC_LOW_FREE
            except OSError:
                low = False
            if low or time.monotonic() - self.started > REC_MAX_S:
                self.feed.close()
                return

    def stop(self):
        """Finish the file properly; end ffmpeg if it won't."""
        self.feed.close()
        try:
            self.proc.wait(10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()


_sources, _streams, _recs = {}, {}, {}
_lock = threading.Lock()
_rec_lock = threading.Lock()


def _source(action):
    """The running connection for a key's action, started if needed. Call with _lock held."""
    url = str(action.get("url") or "").strip()
    if not re.match(r"^rtsps?://[^\s/]+", url, re.I):
        raise ValueError("The key needs an address that starts with rtsp://")
    s = _sources.get(url)
    if s is None or s.error or s.done:
        if s:  # so the camera sees the old connection go before the new one comes
            s.proc.wait(3)
        s = _sources[url] = Source(url)
        log.info("camera connected")
    for k in [k for k, v in _sources.items() if v.done]:
        del _sources[k]
    return s


def get(action, size=""):
    """The running Stream for a key's action, started if needed. size: what this device picked, else the key's."""
    width = SIZES.get(size) or SIZES.get(action.get("size"), SIZES["standard"])
    with _lock:
        src = _source(action)
        s = _streams.get((src.url, width))
        if s is None or s.src is not src or s.error or s.done or s.proc.poll() is not None:
            s = _streams[(src.url, width)] = Stream(src, width)
            log.info("stream started (%d px wide)", width)
        for k in [k for k, v in _streams.items() if v.done]:
            del _streams[k]
        return s


def record(key, action, name):
    """Start recording a camera key's stream, from up to PRE_S seconds ago."""
    with _rec_lock:
        old = _recs.get(key)
        if old and old.proc.poll() is None:
            return old
        with _lock:
            src = _source(action)
        rec = _recs[key] = Recorder(src, name, str(action.get("folder") or "").strip())
        log.info("recording a camera to %s (%d s from before)", rec.path, rec.before)
        return rec


def record_stop(key):
    """Stop it and return its path, or None if nothing was recording."""
    with _rec_lock:
        rec = _recs.pop(key, None)
        if not rec:
            return None
        rec.stop()
        log.info("recording saved: %s (%.1f MB)", rec.path, rec.size() / 1e6)
        return rec.path


def recording(key):
    """(seconds since Record or None, whether it ended without being stopped)"""
    rec = _recs.get(key)
    if not rec:
        return None, False
    if rec.proc.poll() is not None:
        return None, True
    return int(time.monotonic() - rec.started), False


def shutdown():
    for key in list(_recs):
        record_stop(key)
