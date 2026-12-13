"""Copy soundboard sounds out of the Discord app's own cache on this PC.

Discord keeps your favourites on its servers, but every sound the app plays (or previews) is fetched from
cdn.discordapp.com/soundboard-sounds/<id> and kept in its Chromium HTTP cache. This reads that cache (the
"blockfile" format: index entries in data_1, bodies in f_xxxxxx files or data_N blocks) without touching
the account or the network. The cached catalog of Discord's built-in sounds gives those their names.
"""
import ctypes
import gzip
import json
import os
import re
import struct
from ctypes import wintypes

_k32 = ctypes.WinDLL("kernel32", use_last_error=True)
_k32.CreateFileW.restype = wintypes.HANDLE
_k32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD,
                             wintypes.DWORD, wintypes.HANDLE]
_k32.ReadFile.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
_k32.CloseHandle.argtypes = [wintypes.HANDLE]
_INVALID = wintypes.HANDLE(-1).value

APPS = ("discord", "discordcanary", "discordptb")
BLOCK_SIZE = {2: 256, 3: 1024, 4: 4096}  # blockfile address types -> block size
SOUND_KEY = re.compile(r"^1/0/https://cdn\.discordapp\.com/soundboard-sounds/(\d+)$")


def _read_shared(path):
    """Read a file Discord has open (Python's open() is refused; sharing read/write/delete works)."""
    h = _k32.CreateFileW(path, 0x80000000, 7, None, 3, 0, None)  # GENERIC_READ, share all, OPEN_EXISTING
    if h in (None, _INVALID):
        raise OSError(ctypes.get_last_error(), "Can't read %s" % path)
    try:
        out = bytearray()
        buf = ctypes.create_string_buffer(1 << 20)
        n = wintypes.DWORD()
        while _k32.ReadFile(h, buf, len(buf), ctypes.byref(n), None) and n.value:
            out += buf.raw[:n.value]
        return bytes(out)
    finally:
        _k32.CloseHandle(h)


class _Cache:
    def __init__(self, folder):
        self.dir = folder
        self.blocks = {}
        self.index = _read_shared(os.path.join(folder, "data_1"))

    def _block_file(self, n):
        if n not in self.blocks:
            self.blocks[n] = _read_shared(os.path.join(self.dir, "data_%d" % n))
        return self.blocks[n]

    def body(self, addr, size):
        if not addr & 0x80000000 or size <= 0:
            return b""
        kind = (addr >> 28) & 7
        if kind == 0:
            return _read_shared(os.path.join(self.dir, "f_%06x" % (addr & 0x0FFFFFFF)))[:size]
        if kind not in BLOCK_SIZE:
            return b""
        start = 8192 + (addr & 0xFFFF) * BLOCK_SIZE[kind]
        return self._block_file((addr >> 16) & 0xFF)[start:start + size]

    def entries(self):
        """(key, headers, body) for every entry with a short (inline) key."""
        b = self.index
        for off in range(8192, len(b) - 256, 256):
            key_len = struct.unpack_from("<i", b, off + 32)[0]
            if not 0 < key_len <= 160:
                continue
            key = b[off + 96:off + 96 + key_len].decode("latin1", "replace")
            if "soundboard-sounds/" not in key:
                continue
            sizes = struct.unpack_from("<4i", b, off + 40)
            addrs = struct.unpack_from("<4I", b, off + 56)
            yield key, addrs, sizes


def _audio_ext(data):
    if data[:3] == b"ID3" or (len(data) > 1 and data[0] == 0xFF and data[1] & 0xE0 == 0xE0):
        return ".mp3"
    if data[:4] == b"OggS":
        return ".ogg"
    return None


def find_sounds():
    """[{"id", "name" (built-in sounds only), "data", "ext", "app"}] for every soundboard sound in the caches."""
    out, names, seen = [], {}, set()
    for app in APPS:
        folder = os.path.join(os.environ.get("APPDATA", ""), app, "Cache", "Cache_Data")
        if not os.path.isfile(os.path.join(folder, "data_1")):
            continue
        try:
            cache = _Cache(folder)
            entries = list(cache.entries())
        except OSError:
            continue
        for key, addrs, sizes in entries:
            if key.endswith("soundboard-sounds/catalog"):
                try:
                    raw = cache.body(addrs[1], sizes[1])
                    if raw[:2] == b"\x1f\x8b":
                        raw = gzip.decompress(raw)
                    for s in json.loads(raw.decode("utf-8")).get("default_sounds", []):
                        names[str(s.get("sound_id"))] = s.get("name") or ""
                except Exception:
                    pass
                continue
            m = SOUND_KEY.match(key)
            if not m or m.group(1) in seen:
                continue
            try:
                data = cache.body(addrs[1], sizes[1])
            except OSError:
                continue
            ext = _audio_ext(data)
            if not ext or len(data) != sizes[1]:
                continue  # evicted or only partly cached
            seen.add(m.group(1))
            out.append({"id": m.group(1), "data": data, "ext": ext, "app": app})
    for s in out:
        s["name"] = names.get(s["id"], "")
    return out
