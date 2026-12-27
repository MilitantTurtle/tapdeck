"""Makes .venv\\Scripts\\TapDeck.exe, so a TapDeck run from source shows in Windows as "TapDeck" (Task Manager, the volume
mixer, microphone use, firewall prompts) and not as Python's pythonw.exe.

It's a copy of the pythonw.exe this .venv was made from, with TapDeck's name, version and icon, next to the Python DLLs
it needs. Python finds the .venv from where the exe is, so nothing else changes. Run it with the .venv's python.exe:
    .venv\\Scripts\\python.exe ownexe.py
It does nothing when the exe is up to date. install.ps1 -OwnName makes it; start.ps1 keeps it up to date after that.
The packaged TapDeck.exe doesn't use this.
"""
import ctypes
import filecmp
import glob
import os
import shutil
import struct
import sys
import tempfile
import time
from ctypes import wintypes as wt

import version

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.join(sys.prefix, "Scripts")
NAME = "TapDeck.exe"
RT_ICON, RT_GROUP_ICON, RT_VERSION = 3, 14, 16

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
ENUMNAMES = ctypes.WINFUNCTYPE(wt.BOOL, wt.HMODULE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ssize_t)
ENUMLANGS = ctypes.WINFUNCTYPE(wt.BOOL, wt.HMODULE, ctypes.c_void_p, ctypes.c_void_p, wt.WORD, ctypes.c_ssize_t)
k32.LoadLibraryExW.argtypes, k32.LoadLibraryExW.restype = [wt.LPCWSTR, wt.HANDLE, wt.DWORD], wt.HMODULE
k32.FreeLibrary.argtypes = [wt.HMODULE]
k32.EnumResourceNamesW.argtypes = [wt.HMODULE, ctypes.c_void_p, ENUMNAMES, ctypes.c_ssize_t]
k32.EnumResourceLanguagesW.argtypes = [wt.HMODULE, ctypes.c_void_p, ctypes.c_void_p, ENUMLANGS, ctypes.c_ssize_t]
k32.BeginUpdateResourceW.argtypes, k32.BeginUpdateResourceW.restype = [wt.LPCWSTR, wt.BOOL], wt.HANDLE
k32.UpdateResourceW.argtypes = [wt.HANDLE, ctypes.c_void_p, ctypes.c_void_p, wt.WORD, ctypes.c_char_p, wt.DWORD]
k32.EndUpdateResourceW.argtypes = [wt.HANDLE, wt.BOOL]


def _check(ok):
    if not ok:
        raise ctypes.WinError(ctypes.get_last_error())
    return ok


def _version_info(ver):
    """A VS_VERSIONINFO resource (US English, Unicode)."""
    def pad(b):
        return b + b"\0" * (-len(b) % 4)

    def block(key, value=b"", text=False, kids=()):
        head = pad(b"\0" * 6 + (key + "\0").encode("utf-16-le"))
        body = head + value
        for k in kids:
            body = pad(body) + k
        return struct.pack("<HHH", len(body), len(value) // 2 if text else len(value), int(text)) + body[6:]

    n = ([int(x) for x in ver.split(".")] + [0, 0, 0, 0])[:4]
    ms, ls = n[0] << 16 | n[1], n[2] << 16 | n[3]
    fixed = struct.pack("<13I", 0xFEEF04BD, 0x10000, ms, ls, ms, ls, 0x3F, 0, 0x40004, 1, 0, 0, 0)
    strings = [("FileDescription", "TapDeck"), ("ProductName", "TapDeck"), ("FileVersion", ver), ("ProductVersion", ver),
               ("InternalName", "TapDeck"), ("OriginalFilename", NAME),
               ("Comments", "Python's pythonw.exe with TapDeck's name and icon"),
               ("LegalCopyright", "TapDeck: GPL-3.0. Python: (c) Python Software Foundation")]
    table = block("040904B0", kids=[block(k, (v + "\0").encode("utf-16-le"), True) for k, v in strings])
    return block("VS_VERSION_INFO", fixed, kids=[
        block("StringFileInfo", kids=[table]),
        block("VarFileInfo", kids=[block("Translation", struct.pack("<HH", 0x409, 1200))])])


def _drop_signature(path):
    """Python's signature can't match the changed file, and a broken one looks worse to Windows than none."""
    with open(path, "r+b") as f:
        d = f.read()
        pe = struct.unpack_from("<I", d, 0x3C)[0]
        opt = pe + 24
        entry = opt + (112 if struct.unpack_from("<H", d, opt)[0] == 0x20B else 96) + 4 * 8  # security directory
        off, size = struct.unpack_from("<II", d, entry)
        if off:
            f.seek(entry)
            f.write(b"\0" * 8)
            if off + size >= len(d):
                f.truncate(off)


def _old_resources(path):
    """(type, name, language) of the icons and version info already in the file. Names there are all numbers."""
    found = []
    mod = _check(k32.LoadLibraryExW(path, None, 0x22))  # as a data file only
    try:
        for typ in (RT_ICON, RT_GROUP_ICON, RT_VERSION):
            names = []
            k32.EnumResourceNamesW(mod, typ, ENUMNAMES(lambda m, t, n, p: names.append(n) or True), 0)
            for name in names:
                if name and name < 0x10000:
                    k32.EnumResourceLanguagesW(mod, typ, name, ENUMLANGS(
                        lambda m, t, n, lang, p: found.append((typ, name, lang)) or True), 0)
    finally:
        k32.FreeLibrary(mod)
    return found


def _brand(path):
    _drop_signature(path)
    old = _old_resources(path)
    with open(os.path.join(HERE, "web", "icon.ico"), "rb") as f:
        ico = f.read()
    count = struct.unpack_from("<H", ico, 4)[0]
    group, images = struct.pack("<HHH", 0, 1, count), []
    for i in range(count):
        size, off = struct.unpack_from("<II", ico, 6 + 16 * i + 8)
        group += ico[6 + 16 * i:6 + 16 * i + 12] + struct.pack("<H", i + 1)
        images.append(ico[off:off + size])
    h = _check(k32.BeginUpdateResourceW(path, False))
    try:
        for typ, name, lang in old:
            _check(k32.UpdateResourceW(h, typ, name, lang, None, 0))
        for typ, name, data in ([(RT_ICON, i + 1, d) for i, d in enumerate(images)] +
                                [(RT_GROUP_ICON, 1, group), (RT_VERSION, 1, _version_info(version.VERSION))]):
            _check(k32.UpdateResourceW(h, typ, name, 0x409, data, len(data)))
    except Exception:
        k32.EndUpdateResourceW(h, True)
        raise
    _check(k32.EndUpdateResourceW(h, False))


def make():
    """Create or refresh the exe. Returns True if something changed."""
    if sys.prefix == sys.base_prefix:
        raise RuntimeError("run this with the .venv's python.exe")
    base = sys.base_prefix
    want = {os.path.basename(p): p for p in glob.glob(os.path.join(base, "python3*.dll")) +
            glob.glob(os.path.join(base, "vcruntime*.dll"))}
    if not any(n.lower() == "python%d%d.dll" % sys.version_info[:2] for n in want):
        raise RuntimeError("no Python DLL in %s" % base)
    changed = False
    with tempfile.TemporaryDirectory(prefix="tapdeck-exe-") as tmp:
        new = os.path.join(tmp, NAME)
        shutil.copyfile(os.path.join(base, "pythonw.exe"), new)
        for attempt in range(5):  # a virus scanner can hold a fresh exe for a moment
            try:
                _brand(new)
                break
            except OSError:
                if attempt == 4:
                    raise
                time.sleep(0.4)
                shutil.copyfile(os.path.join(base, "pythonw.exe"), new)
        want[NAME] = new  # last, so the exe never appears without its DLLs
        for name, src in want.items():
            dst = os.path.join(SCRIPTS, name)
            if os.path.exists(dst) and filecmp.cmp(src, dst, shallow=False):
                continue
            shutil.copyfile(src, dst + ".new")
            os.replace(dst + ".new", dst)
            changed = True
    return changed


if __name__ == "__main__":
    print("%s %s" % (os.path.join(SCRIPTS, NAME), "made" if make() else "is up to date"))
