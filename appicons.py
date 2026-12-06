"""Grab a large app icon from the Windows shell (works for .exe, .lnk, folders and
shell:AppsFolder\\<AppID> store apps) and save it as a PNG for the deck."""
import ctypes
import struct
import zlib
from ctypes import wintypes

import comtypes
from comtypes import GUID, HRESULT, COMMETHOD, IUnknown

gdi32 = ctypes.WinDLL("gdi32")
shell32 = ctypes.WinDLL("shell32")
user32 = ctypes.WinDLL("user32")
gdi32.GetObjectW.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p]
gdi32.GetDIBits.argtypes = [wintypes.HDC, wintypes.HBITMAP, wintypes.UINT, wintypes.UINT, ctypes.c_void_p,
                            ctypes.c_void_p, wintypes.UINT]
gdi32.DeleteObject.argtypes = [wintypes.HANDLE]
user32.GetDC.restype = wintypes.HDC
user32.GetDC.argtypes = [wintypes.HWND]
user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]


class SIZE(ctypes.Structure):
    _fields_ = [("cx", ctypes.c_long), ("cy", ctypes.c_long)]


class IShellItemImageFactory(IUnknown):
    _iid_ = GUID("{bcc18b79-ba16-442f-80c4-8a59c30c463b}")
    _methods_ = [COMMETHOD([], HRESULT, "GetImage",
                           (["in"], SIZE, "size"), (["in"], ctypes.c_int, "flags"),
                           (["out"], ctypes.POINTER(wintypes.HBITMAP), "phbm"))]


shell32.SHCreateItemFromParsingName.argtypes = [wintypes.LPCWSTR, ctypes.c_void_p, ctypes.POINTER(GUID),
                                                ctypes.POINTER(ctypes.POINTER(IShellItemImageFactory))]
shell32.SHCreateItemFromParsingName.restype = HRESULT


class BITMAP(ctypes.Structure):
    _fields_ = [("bmType", ctypes.c_long), ("bmWidth", ctypes.c_long), ("bmHeight", ctypes.c_long),
                ("bmWidthBytes", ctypes.c_long), ("bmPlanes", wintypes.WORD), ("bmBitsPixel", wintypes.WORD),
                ("bmBits", ctypes.c_void_p)]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize", wintypes.DWORD), ("biWidth", ctypes.c_long), ("biHeight", ctypes.c_long),
                ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", ctypes.c_long),
                ("biYPelsPerMeter", ctypes.c_long), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]


def _png(w, h, rgba):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    rows = b"".join(b"\x00" + rgba[y * w * 4:(y + 1) * w * 4] for y in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))


def icon_png(parsing_name, size=192):
    """Return PNG bytes for the item's icon, or raise."""
    comtypes.CoInitialize()
    try:
        fac = ctypes.POINTER(IShellItemImageFactory)()
        shell32.SHCreateItemFromParsingName(parsing_name, None, ctypes.byref(IShellItemImageFactory._iid_),
                                            ctypes.byref(fac))
        # SIIGBF_BIGGERSIZEOK | SIIGBF_ICONONLY
        hbm = fac.GetImage(SIZE(size, size), 0x1 | 0x4)
        try:
            bm = BITMAP()
            gdi32.GetObjectW(hbm, ctypes.sizeof(bm), ctypes.byref(bm))
            w, h = bm.bmWidth, bm.bmHeight
            bih = BITMAPINFOHEADER(biSize=ctypes.sizeof(BITMAPINFOHEADER), biWidth=w, biHeight=-h,
                                   biPlanes=1, biBitCount=32, biCompression=0)
            buf = ctypes.create_string_buffer(w * h * 4)
            hdc = user32.GetDC(None)
            gdi32.GetDIBits(hdc, hbm, 0, h, buf, ctypes.byref(bih), 0)
            user32.ReleaseDC(None, hdc)
        finally:
            gdi32.DeleteObject(hbm)
        raw = bytearray(buf.raw)
        has_alpha = any(raw[i] for i in range(3, len(raw), 4))
        for i in range(0, len(raw), 4):
            b, g, r, a = raw[i], raw[i + 1], raw[i + 2], raw[i + 3]
            if not has_alpha:
                a = 255
            elif 0 < a < 255:  # un-premultiply
                r, g, b = min(255, r * 255 // a), min(255, g * 255 // a), min(255, b * 255 // a)
            raw[i], raw[i + 1], raw[i + 2], raw[i + 3] = r, g, b, a
        return _png(w, h, bytes(raw))
    finally:
        comtypes.CoUninitialize()
