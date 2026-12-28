"""Windows-side actions: audio, media keys, hotkeys, always-on-top, launching things."""
import concurrent.futures
import ctypes
import json
import os
import re
import subprocess
import threading
import time
from ctypes import wintypes

u32 = ctypes.WinDLL("user32", use_last_error=True)
k32 = ctypes.WinDLL("kernel32", use_last_error=True)

u32.GetForegroundWindow.restype = wintypes.HWND
u32.GetWindowLongW.restype = ctypes.c_long
u32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
u32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT]
u32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
u32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
u32.IsWindow.argtypes = [wintypes.HWND]
u32.IsWindowVisible.argtypes = [wintypes.HWND]
u32.IsIconic.argtypes = [wintypes.HWND]
u32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
u32.SetForegroundWindow.argtypes = [wintypes.HWND]
u32.BringWindowToTop.argtypes = [wintypes.HWND]
u32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
u32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
u32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
u32.OpenClipboard.argtypes = [wintypes.HWND]
u32.OpenClipboard.restype = wintypes.BOOL
u32.CloseClipboard.restype = wintypes.BOOL
u32.EmptyClipboard.restype = wintypes.BOOL
u32.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
u32.IsClipboardFormatAvailable.restype = wintypes.BOOL
u32.GetClipboardData.argtypes = [wintypes.UINT]
u32.GetClipboardData.restype = wintypes.HANDLE
u32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
u32.SetClipboardData.restype = wintypes.HANDLE
u32.GetClipboardSequenceNumber.restype = wintypes.DWORD
k32.GetCurrentThreadId.restype = wintypes.DWORD
k32.OpenProcess.restype = wintypes.HANDLE
k32.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
k32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
k32.GlobalAlloc.restype = wintypes.HGLOBAL
k32.GlobalLock.argtypes = [wintypes.HGLOBAL]
k32.GlobalLock.restype = ctypes.c_void_p
k32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
k32.GlobalUnlock.restype = wintypes.BOOL
k32.GlobalFree.argtypes = [wintypes.HGLOBAL]
k32.GlobalFree.restype = wintypes.HGLOBAL

try:
    _dwm = ctypes.WinDLL("dwmapi", use_last_error=True)
    _dwm.DwmGetWindowAttribute.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
except OSError:
    _dwm = None

CREATE_NO_WINDOW = 0x08000000
DETACHED_PROCESS = 0x00000008

# ---------------------------------------------------------------- COM worker
# All Core Audio calls run on one thread that has COM initialised.
def _com_init():
    import comtypes
    comtypes.CoInitialize()

_com = concurrent.futures.ThreadPoolExecutor(max_workers=1, initializer=_com_init)


def _endpoint(mic):
    from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume
    from comtypes import CLSCTX_ALL
    dev = AudioUtilities.GetMicrophone() if mic else AudioUtilities.GetSpeakers()
    if dev is None:
        return None
    if hasattr(dev, "EndpointVolume"):
        return dev.EndpointVolume
    iface = dev.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
    return iface.QueryInterface(IAudioEndpointVolume)


def _audio_state():
    out = {}
    for name, mic in (("spk", False), ("mic", True)):
        try:
            ep = _endpoint(mic)
            if ep is None:
                out[name] = None
                continue
            out[name] = {"muted": bool(ep.GetMute()), "vol": round(ep.GetMasterVolumeLevelScalar() * 100)}
        except Exception as e:  # device unplugged etc.
            out[name] = {"error": str(e)}
    return out


def _audio_do(what, mic=False, step=None, value=None):
    ep = _endpoint(mic)
    if ep is None:
        raise RuntimeError("No default %s device" % ("microphone" if mic else "output"))
    if what == "toggle":
        ep.SetMute(0 if ep.GetMute() else 1, None)
    elif what == "mute":
        ep.SetMute(1, None)
    elif what == "unmute":
        ep.SetMute(0, None)
    elif what == "step":
        v = max(0.0, min(1.0, ep.GetMasterVolumeLevelScalar() + step / 100.0))
        ep.SetMasterVolumeLevelScalar(v, None)
        if v > 0 and ep.GetMute():
            ep.SetMute(0, None)
    elif what == "set":
        ep.SetMasterVolumeLevelScalar(max(0.0, min(1.0, value / 100.0)), None)
    return {"muted": bool(ep.GetMute()), "vol": round(ep.GetMasterVolumeLevelScalar() * 100)}


def audio_state():
    return _com.submit(_audio_state).result(5)


def _default_output_name():
    from pycaw.pycaw import AudioUtilities
    dev = AudioUtilities.GetSpeakers()
    if dev is None:
        return ""
    if not hasattr(dev, "FriendlyName"):  # older pycaw hands back the raw IMMDevice
        dev = AudioUtilities.CreateDevice(dev)
    return dev.FriendlyName or ""


def default_output_name():
    """Windows' default playback device right now, e.g. "Speakers (Realtek(R) Audio)"."""
    return _com.submit(_default_output_name).result(5)


def audio(what, mic=False, step=None, value=None):
    return _com.submit(_audio_do, what, mic, step, value).result(5)


def _friendly_exe(exe):
    base = os.path.splitext(os.path.basename(str(exe or "")))[0]
    nice = {"firefox": "Firefox", "chrome": "Chrome", "msedge": "Edge", "explorer": "Explorer",
            "Code": "VS Code", "Discord": "Discord", "Telegram": "Telegram", "Plex": "Plex",
            "Spotify": "Spotify", "vlc": "VLC", "steam": "Steam", "claude": "Claude"}
    return nice.get(base, base or "App")


def _audio_sessions():
    """List master speakers/mic + every per-app Windows audio session (grouped by app name)."""
    from pycaw.pycaw import AudioUtilities, ISimpleAudioVolume
    master = _audio_state()
    grouped = {}
    for s in AudioUtilities.GetAllSessions():
        try:
            vol_ctl = s._ctl.QueryInterface(ISimpleAudioVolume)
            vol = round(vol_ctl.GetMasterVolume() * 100)
            muted = bool(vol_ctl.GetMute())
            if s.Process:
                pid = int(s.Process.pid)
                exe = s.Process.name()
                key = exe.lower()
                name = _friendly_exe(exe)
            else:
                pid = 0
                exe = "System"
                key = "__system__"
                name = "System Sounds"
            state = getattr(s, "State", 0)  # 1 = active, 0 = inactive
            cur = grouped.get(key)
            if cur is None:
                grouped[key] = {"key": key, "name": name, "exe": exe, "pids": [pid],
                                "vol": vol, "muted": muted, "active": state == 1}
            else:
                if pid not in cur["pids"]:
                    cur["pids"].append(pid)
                if state == 1:
                    cur["active"] = True
                    cur["vol"] = vol
                    cur["muted"] = muted
        except Exception:
            continue
    apps = sorted(grouped.values(), key=lambda x: (not x["active"], x["key"] == "__system__", x["name"].lower()))
    return {"master": master, "apps": apps}


def _set_app_audio(key, vol=None, mute=None):
    from pycaw.pycaw import AudioUtilities, ISimpleAudioVolume
    key = str(key or "").lower()
    if key in ("__spk__", "__mic__"):
        mic = (key == "__mic__")
        if vol is not None:
            _audio_do("set", mic=mic, value=max(0, min(100, float(vol))))
        if mute is not None:
            _audio_do("mute" if mute else "unmute", mic=mic)
        return _audio_sessions()
    found = 0
    for s in AudioUtilities.GetAllSessions():
        try:
            skey = s.Process.name().lower() if s.Process else "__system__"
            if skey != key:
                continue
            vol_ctl = s._ctl.QueryInterface(ISimpleAudioVolume)
            if vol is not None:
                v = max(0.0, min(1.0, float(vol) / 100.0))
                vol_ctl.SetMasterVolume(v, None)
                if v > 0 and vol_ctl.GetMute():
                    vol_ctl.SetMute(0, None)
            if mute is not None:
                vol_ctl.SetMute(1 if mute else 0, None)
            found += 1
        except Exception:
            continue
    if not found:
        raise RuntimeError("That app isn't playing audio right now")
    return _audio_sessions()


def audio_sessions():
    return _com.submit(_audio_sessions).result(5)


def set_app_audio(key, vol=None, mute=None):
    return _com.submit(_set_app_audio, key, vol, mute).result(5)


# ---------------------------------------------------------------- keyboard
class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", ctypes.c_long), ("dy", ctypes.c_long), ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]


class _INPUTUNION(ctypes.Union):
    _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", _INPUTUNION)]


KEYEVENTF_EXTENDEDKEY = 0x1
KEYEVENTF_KEYUP = 0x2
_EXTENDED = {0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x6F, 0x90,
             0xA3, 0xA5, 0xAD, 0xAE, 0xAF, 0xB0, 0xB1, 0xB2, 0xB3}

VK = {
    "ctrl": 0xA2, "control": 0xA2, "lctrl": 0xA2, "rctrl": 0xA3, "shift": 0xA0, "lshift": 0xA0, "rshift": 0xA1,
    "alt": 0xA4, "lalt": 0xA4, "ralt": 0xA5, "altgr": 0xA5, "win": 0x5B, "lwin": 0x5B, "rwin": 0x5C, "meta": 0x5B,
    "enter": 0x0D, "return": 0x0D, "esc": 0x1B, "escape": 0x1B, "tab": 0x09, "space": 0x20, "backspace": 0x08,
    "delete": 0x2E, "del": 0x2E, "insert": 0x2D, "ins": 0x2D, "home": 0x24, "end": 0x23, "pageup": 0x21, "pgup": 0x21,
    "pagedown": 0x22, "pgdn": 0x22, "left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28,
    "printscreen": 0x2C, "prtsc": 0x2C, "pause": 0x13, "capslock": 0x14, "numlock": 0x90, "scrolllock": 0x91,
    "menu": 0x5D, "apps": 0x5D,
    "playpause": 0xB3, "play": 0xB3, "nexttrack": 0xB0, "next": 0xB0, "prevtrack": 0xB1, "prev": 0xB1,
    "stop": 0xB2, "volumemute": 0xAD, "mute": 0xAD, "volumedown": 0xAE, "voldown": 0xAE, "volumeup": 0xAF, "volup": 0xAF,
    "-": 0xBD, "minus": 0xBD, "=": 0xBB, "plus": 0xBB, ",": 0xBC, ".": 0xBE, "/": 0xBF, ";": 0xBA, "'": 0xDE,
    "[": 0xDB, "]": 0xDD, "\\": 0xDC, "`": 0xC0,
    "num0": 0x60, "num1": 0x61, "num2": 0x62, "num3": 0x63, "num4": 0x64, "num5": 0x65, "num6": 0x66,
    "num7": 0x67, "num8": 0x68, "num9": 0x69, "num*": 0x6A, "num+": 0x6B, "num-": 0x6D, "num.": 0x6E, "num/": 0x6F,
}
for _i in range(1, 25):
    VK["f%d" % _i] = 0x6F + _i
for _c in "abcdefghijklmnopqrstuvwxyz0123456789":
    VK[_c] = ord(_c.upper())


def _key_input(vk, up):
    flags = (KEYEVENTF_KEYUP if up else 0) | (KEYEVENTF_EXTENDEDKEY if vk in _EXTENDED else 0)
    i = INPUT(type=1)
    i.u.ki = KEYBDINPUT(wVk=vk, wScan=u32.MapVirtualKeyW(vk, 0) & 0xFF, dwFlags=flags, time=0, dwExtraInfo=0)
    return i


def parse_combo(combo):
    keys = []
    for part in str(combo).lower().replace(" ", "").split("+"):
        if part == "" and keys is not None:
            part = "plus"
        if part not in VK:
            raise ValueError("Unknown key '%s'" % part)
        keys.append(VK[part])
    if not keys:
        raise ValueError("Empty hotkey")
    return keys


def send_combo(combo):
    """'ctrl+shift+m' -> press all in order, release in reverse. Several combos may be
    separated by commas: 'ctrl+k, ctrl+s'."""
    for chunk in str(combo).split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        keys = parse_combo(chunk)
        seq = [_key_input(k, False) for k in keys] + [_key_input(k, True) for k in reversed(keys)]
        arr = (INPUT * len(seq))(*seq)
        if u32.SendInput(len(seq), arr, ctypes.sizeof(INPUT)) != len(seq):
            raise OSError("SendInput was blocked (an elevated window may be in front)")
        time.sleep(0.03)


KEYEVENTF_UNICODE = 0x4


def _unicode_input(unit, up):
    i = INPUT(type=1)
    i.u.ki = KEYBDINPUT(wVk=0, wScan=unit, dwFlags=KEYEVENTF_UNICODE | (KEYEVENTF_KEYUP if up else 0), time=0,
                        dwExtraInfo=0)
    return i


def type_text(text):
    """Type text into whatever has keyboard focus, as Unicode key presses (any language, no clipboard).
    New lines press Enter, tabs press Tab."""
    seq = []
    for ch in str(text).replace("\r\n", "\n"):
        if ch == "\n":
            seq += [_key_input(0x0D, False), _key_input(0x0D, True)]
        elif ch == "\t":
            seq += [_key_input(0x09, False), _key_input(0x09, True)]
        else:
            b = ch.encode("utf-16-le")
            for k in range(0, len(b), 2):  # characters past U+FFFF go as two surrogate halves
                unit = b[k] | (b[k + 1] << 8)
                seq += [_unicode_input(unit, False), _unicode_input(unit, True)]
    # in pieces: some apps drop keys from one huge burst
    for k in range(0, len(seq), 120):
        part = seq[k:k + 120]
        arr = (INPUT * len(part))(*part)
        if u32.SendInput(len(part), arr, ctypes.sizeof(INPUT)) != len(part):
            raise OSError("Typing was blocked (an elevated window may be in front)")
        time.sleep(0.01)


# ---------------------------------------------------------------- mouse
MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_MIDDLEDOWN = 0x0020
MOUSEEVENTF_MIDDLEUP = 0x0040
MOUSEEVENTF_WHEEL = 0x0800
MOUSEEVENTF_HWHEEL = 0x1000

_MOUSE_BTNS = {
    "left": (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
    "right": (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
    "middle": (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
}


def _mouse_input(flags, dx=0, dy=0, data=0):
    i = INPUT(type=0)
    i.u.mi = MOUSEINPUT(dx=int(dx), dy=int(dy), mouseData=int(data) & 0xFFFFFFFF,
                        dwFlags=flags, time=0, dwExtraInfo=0)
    return i


def _send_mouse(seq):
    if not seq:
        return
    arr = (INPUT * len(seq))(*seq)
    if u32.SendInput(len(seq), arr, ctypes.sizeof(INPUT)) != len(seq):
        raise OSError("Mouse input was blocked (an elevated window may be in front)")


def mouse_move(dx, dy):
    dx = max(-2000, min(2000, int(round(dx))))
    dy = max(-2000, min(2000, int(round(dy))))
    if dx == 0 and dy == 0:
        return
    _send_mouse([_mouse_input(MOUSEEVENTF_MOVE, dx=dx, dy=dy)])


def mouse_button(button="left", action="click"):
    pair = _MOUSE_BTNS.get(str(button or "left").lower())
    if not pair:
        raise ValueError("Unknown mouse button")
    dn, up = pair
    if action == "down":
        _send_mouse([_mouse_input(dn)])
    elif action == "up":
        _send_mouse([_mouse_input(up)])
    elif action == "double":
        _send_mouse([_mouse_input(dn), _mouse_input(up)])
        time.sleep(0.03)
        _send_mouse([_mouse_input(dn), _mouse_input(up)])
    elif action == "click":
        _send_mouse([_mouse_input(dn), _mouse_input(up)])
    else:
        raise ValueError("Unknown mouse action")


def mouse_scroll(dx=0, dy=0):
    seq = []
    dy = max(-2400, min(2400, int(round(dy))))
    dx = max(-2400, min(2400, int(round(dx))))
    if dy:
        seq.append(_mouse_input(MOUSEEVENTF_WHEEL, data=dy))
    if dx:
        seq.append(_mouse_input(MOUSEEVENTF_HWHEEL, data=dx))
    _send_mouse(seq)


def send_input_key(text=None, key=None, mods=None, combo=None):
    """Send either a key combo, a single named key with optional sticky modifiers, or Unicode text."""
    if combo:
        send_combo(combo)
        return
    clean_mods = [str(m).lower() for m in (mods or []) if str(m).lower() in ("ctrl", "shift", "alt", "win")]
    if key:
        parts = clean_mods + [str(key).lower()]
        send_combo("+".join(parts))
        return
    if text is not None:
        s = str(text)
        if not s:
            return
        # If Ctrl/Alt/Win is held with a single keyable character, send as a shortcut (e.g. Ctrl+C)
        if any(m in ("ctrl", "alt", "win") for m in clean_mods) and len(s) == 1 and s.lower() in VK:
            send_combo("+".join(clean_mods + [s.lower()]))
            return
        type_text(s)


# ---------------------------------------------------------------- windows
HWND_TOPMOST = wintypes.HWND(-1)
HWND_NOTOPMOST = wintypes.HWND(-2)
SWP_NOSIZE, SWP_NOMOVE, SWP_NOACTIVATE = 0x1, 0x2, 0x10
GWL_EXSTYLE = -20
WS_EX_TOPMOST = 0x8
WS_EX_TOOLWINDOW = 0x80
WS_EX_APPWINDOW = 0x40000
WM_CLOSE = 0x0010
SW_RESTORE = 9
DWMWA_CLOAKED = 14
_IGNORE_CLASSES = {"Shell_TrayWnd", "Progman", "WorkerW", "Shell_SecondaryTrayWnd"}
_PROTECTED_EXES = {"csrss.exe", "wininit.exe", "winlogon.exe", "lsass.exe", "services.exe",
                   "smss.exe", "dwm.exe", "svchost.exe", "system", "registry", "fontdrvhost.exe"}
_pinned = {}  # hwnd -> title
_pin_lock = threading.Lock()


def _title(hwnd):
    buf = ctypes.create_unicode_buffer(256)
    u32.GetWindowTextW(hwnd, buf, 256)
    return buf.value


def _class(hwnd):
    buf = ctypes.create_unicode_buffer(128)
    u32.GetClassNameW(hwnd, buf, 128)
    return buf.value


def _proc_name(hwnd):
    pid = wintypes.DWORD()
    u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    h = k32.OpenProcess(0x1000, False, pid.value)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(520)
        n = wintypes.DWORD(520)
        if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)):
            return os.path.splitext(os.path.basename(buf.value))[0]
        return ""
    finally:
        k32.CloseHandle(h)


def _friendly(hwnd):
    name = _proc_name(hwnd)
    title = _title(hwnd)
    nice = {"firefox": "Firefox", "chrome": "Chrome", "msedge": "Edge", "explorer": "Explorer",
            "Code": "VS Code", "Discord": "Discord", "Telegram": "Telegram", "Plex": "Plex",
            "Playnite.DesktopApp": "Playnite", "Playnite.FullscreenApp": "Playnite", "claude": "Claude"}
    return nice.get(name, name or title[:24]), title


def foreground():
    hwnd = u32.GetForegroundWindow()
    if not hwnd or _class(hwnd) in _IGNORE_CLASSES:
        return {"app": "", "title": "", "topmost": False, "pinned": len(_pinned)}
    app, title = _friendly(hwnd)
    top = bool(u32.GetWindowLongW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST)
    return {"app": app, "title": title[:80], "topmost": top, "pinned": len(_live_pins())}


def _live_pins():
    with _pin_lock:
        for h in list(_pinned):
            if not u32.IsWindow(h):
                _pinned.pop(h, None)
        return dict(_pinned)


def toggle_topmost():
    hwnd = u32.GetForegroundWindow()
    if not hwnd or _class(hwnd) in _IGNORE_CLASSES:
        raise RuntimeError("No app window is in front")
    top = bool(u32.GetWindowLongW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST)
    ok = u32.SetWindowPos(hwnd, HWND_NOTOPMOST if top else HWND_TOPMOST, 0, 0, 0, 0,
                          SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
    if not ok:
        raise RuntimeError("Windows refused (the app may be running as admin)")
    app, title = _friendly(hwnd)
    with _pin_lock:
        if top:
            _pinned.pop(hwnd, None)
        else:
            _pinned[hwnd] = app
    return "%s %s" % (app, "unpinned" if top else "kept on top")


def unpin_all():
    n = 0
    for h in _live_pins():
        if u32.SetWindowPos(h, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE):
            n += 1
    with _pin_lock:
        _pinned.clear()
    return "Unpinned %d window%s" % (n, "" if n == 1 else "s")


def _self_pids():
    """TapDeck's own PID (and its Python/TapDeck launcher parent, if any), so TaskDeck never kills itself."""
    pids = {os.getpid()}
    try:
        ppid = os.getppid()
        pexe, _ = _proc_info(ppid)
        if pexe and pexe.lower().startswith(("python", "tapdeck")):
            pids.add(ppid)
    except OSError:
        pass
    return pids


def _is_cloaked(hwnd):
    if not _dwm:
        return False
    val = wintypes.DWORD(0)
    if _dwm.DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, ctypes.byref(val), ctypes.sizeof(val)) == 0:
        return bool(val.value)
    return False


def _proc_info(pid):
    """Best-effort (exe_name, rss_mb) for a process id."""
    try:
        import psutil
        p = psutil.Process(pid)
        return p.name(), round(p.memory_info().rss / (1024 * 1024))
    except Exception:
        return "", None


def list_windows():
    """Visible top-level application windows in Z-order (frontmost first)."""
    fg_hwnd = u32.GetForegroundWindow()
    own = _self_pids()
    rows = []
    proc_cache = {}
    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(hwnd, _lp):
        if not u32.IsWindowVisible(hwnd):
            return True
        if _class(hwnd) in _IGNORE_CLASSES:
            return True
        ex = u32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        if (ex & WS_EX_TOOLWINDOW) and not (ex & WS_EX_APPWINDOW):
            return True
        title = _title(hwnd).strip()
        if not title:
            return True
        if _is_cloaked(hwnd):
            return True
        pid = wintypes.DWORD()
        u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        p = int(pid.value)
        if p not in proc_cache:
            proc_cache[p] = _proc_info(p)
        exe, mem_mb = proc_cache[p]
        app, _ = _friendly(hwnd)
        if not exe and app:
            exe = app + ".exe"
        low = (exe or "").lower()
        rows.append({
            "hwnd": int(hwnd),
            "pid": p,
            "app": app or (os.path.splitext(exe)[0] if exe else "Window"),
            "exe": exe,
            "title": title[:160],
            "fg": int(hwnd) == int(fg_hwnd),
            "minimized": bool(u32.IsIconic(hwnd)),
            "topmost": bool(ex & WS_EX_TOPMOST),
            "memMb": mem_mb,
            "protected": (p in own) or (low in _PROTECTED_EXES),
            "self": p in own,
        })
        return True

    u32.EnumWindows(EnumWindowsProc(cb), 0)
    return rows


def focus_window(hwnd):
    hwnd = int(hwnd)
    if not u32.IsWindow(hwnd):
        raise RuntimeError("That window is no longer open")
    if u32.IsIconic(hwnd):
        u32.ShowWindow(hwnd, SW_RESTORE)
    fg = u32.GetForegroundWindow()
    fg_tid = u32.GetWindowThreadProcessId(fg, None) if fg else 0
    cur_tid = k32.GetCurrentThreadId()
    attached = False
    if fg_tid and fg_tid != cur_tid:
        attached = bool(u32.AttachThreadInput(cur_tid, fg_tid, True))
    try:
        u32.BringWindowToTop(hwnd)
        u32.SetForegroundWindow(hwnd)
    finally:
        if attached:
            u32.AttachThreadInput(cur_tid, fg_tid, False)
    app, _ = _friendly(hwnd)
    return "Switched to %s" % (app or "window")


def close_window(hwnd):
    hwnd = int(hwnd)
    if not u32.IsWindow(hwnd):
        raise RuntimeError("That window is no longer open")
    pid = wintypes.DWORD()
    u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if int(pid.value) in _self_pids():
        raise RuntimeError("TapDeck won't close itself here")
    app, _ = _friendly(hwnd)
    if not u32.PostMessageW(hwnd, WM_CLOSE, 0, 0):
        raise RuntimeError("Windows refused to close that window")
    return "Sent close to %s" % (app or "window")


def kill_process(pid, tree=False):
    pid = int(pid)
    if pid <= 4:
        raise RuntimeError("System process can't be killed")
    if pid in _self_pids():
        raise RuntimeError("TapDeck won't kill itself here")
    exe, _ = _proc_info(pid)
    if (exe or "").lower() in _PROTECTED_EXES:
        raise RuntimeError("%s is a Windows system process and won't be killed" % exe)
    cmd = ["taskkill", "/F"]
    if tree:
        cmd.append("/T")
    cmd += ["/PID", str(pid)]
    r = subprocess.run(cmd, capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=10, stdin=subprocess.DEVNULL)
    out = ((r.stdout or b"") + b"\n" + (r.stderr or b"")).decode("utf-8", "replace").strip().splitlines()
    last = out[-1].strip() if out else ""
    if r.returncode != 0:
        raise RuntimeError(last or ("taskkill failed (exit %d)" % r.returncode))
    return "Ended %s (PID %d)" % (exe or "process", pid)


# ---------------------------------------------------------------- system
def lock_pc():
    if not u32.LockWorkStation():
        raise OSError("LockWorkStation failed")
    return "Locked"


def monitors_off():
    # SC_MONITORPOWER, 2 = off. Posted (not sent) so we never block on a hung window.
    u32.PostMessageW(wintypes.HWND(0xFFFF), 0x0112, 0xF170, 2)
    return "Monitors off"


def launch(target, args="", cwd=""):
    target = os.path.expandvars(str(target).strip().strip('"'))
    if not target:
        raise ValueError("Nothing to launch")
    if target.lower().startswith("shell:appsfolder\\") or "://" in target or not args:
        if args:
            subprocess.Popen('start "" "%s" %s' % (target, args), shell=True, creationflags=CREATE_NO_WINDOW)
        else:
            os.startfile(target)
    else:
        subprocess.Popen('"%s" %s' % (target, args), cwd=cwd or os.path.dirname(target) or None,
                         creationflags=DETACHED_PROCESS, close_fds=True)
    return "Launched " + os.path.basename(target.rstrip("\\/")) if "://" not in target else "Opened"


def run_powershell(cmd, wait=False, timeout=60):
    p = subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd],
                         creationflags=CREATE_NO_WINDOW, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         stdin=subprocess.DEVNULL)
    if not wait:
        threading.Thread(target=p.communicate, daemon=True).start()
        return "Started"
    try:
        out, _ = p.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        return "Still running after %ds" % timeout
    text = out.decode("utf-8", "replace").strip().splitlines()
    if p.returncode:
        raise RuntimeError((text[-1] if text else "exit code %d" % p.returncode)[:160])
    return (text[-1] if text else "Done")[:160]


# ---------------------------------------------------------------- VRAM Cleaner
# Optional integration: set "vramCleaner" in data/settings.json to the folder holding VramCleaner.ps1.
_vram_lock = threading.Lock()


def vram_cleaner(mode, folder):
    if not folder or not os.path.isdir(folder):
        raise RuntimeError("VRAM Cleaner isn't set up (vramCleaner in data/settings.json)")
    script = os.path.join(folder, "VramCleaner.ps1")
    if mode == "open":
        lnk = os.path.join(folder, "VRAM Cleaner.lnk")
        os.startfile(lnk if os.path.exists(lnk) else folder)
        return "VRAM Cleaner opened"
    if not _vram_lock.acquire(blocking=False):
        raise RuntimeError("VRAM Cleaner is already running")
    try:
        log = os.path.join(folder, "auto.log")
        before = os.path.getsize(log) if os.path.exists(log) else 0
        subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                        "-File", script, "--mode", mode], creationflags=CREATE_NO_WINDOW, timeout=180,
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if os.path.exists(log) and os.path.getsize(log) > before:
            with open(log, "r", encoding="utf-8", errors="replace") as f:
                f.seek(before)
                lines = [l.strip() for l in f.read().splitlines() if l.strip()]
            if lines:
                last = lines[-1]
                # "2026-11-28 22:10:01  auto: closed X, Y; freed 600 MB" -> after the "mode:" tag
                if ":" in last[20:]:
                    last = last[last.index(":", 20) + 1:].strip()
                return last[:160]
        return "VRAM Cleaner %s done" % mode
    finally:
        _vram_lock.release()


# ---------------------------------------------------------------- app list (for the picker)
_apps_cache = {"t": 0, "apps": []}


def start_apps():
    if time.time() - _apps_cache["t"] < 600 and _apps_cache["apps"]:
        return _apps_cache["apps"]
    out = subprocess.run(["powershell.exe", "-NoProfile", "-Command",
                          "Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress"],
                         capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=30)
    try:
        data = json.loads(out.stdout.decode("utf-8", "replace") or "[]")
    except ValueError:
        data = []
    if isinstance(data, dict):
        data = [data]
    apps = []
    seen = set()
    for a in data:
        name, aid = a.get("Name"), a.get("AppID")
        if not name or not aid or name.lower() in seen:
            continue
        low = name.lower()
        if any(w in low for w in ("uninstall", "readme", "release notes", "help", "documentation", "website")):
            continue
        seen.add(low)
        apps.append({"name": name, "target": "shell:AppsFolder\\" + aid})
    apps.sort(key=lambda a: a["name"].lower())
    _apps_cache.update(t=time.time(), apps=apps)
    return apps


# ---------------------------------------------------------------- clipboard sharer + history
CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002
_clip_lock = threading.Lock()
_clip_hist = []  # newest first, list of {"text": str, "t": unix_ts}
_clip_seq = 0


def poll_clipboard_change():
    """Lock-free check: only reads the clipboard when Windows reports it actually changed."""
    global _clip_seq
    seq = int(u32.GetClipboardSequenceNumber())
    if seq and seq != _clip_seq:
        _clip_seq = seq
        try:
            get_clipboard()
        except Exception:
            pass


def _record_clip(text):
    text = str(text or "")
    if not text.strip():
        return
    if len(text) > 100000:
        text = text[:100000]
    with _clip_lock:
        if _clip_hist and _clip_hist[0]["text"] == text:
            return
        _clip_hist[:] = [{"text": text, "t": int(time.time())}] + [x for x in _clip_hist if x["text"] != text][:14]


def get_clipboard():
    """Read plain text from the Windows clipboard (returns '' if non-text or empty)."""
    text = ""
    for _ in range(5):
        if u32.OpenClipboard(None):
            try:
                if u32.IsClipboardFormatAvailable(CF_UNICODETEXT):
                    h = u32.GetClipboardData(CF_UNICODETEXT)
                    if h:
                        ptr = k32.GlobalLock(h)
                        if ptr:
                            try:
                                text = ctypes.wstring_at(ptr)
                            finally:
                                k32.GlobalUnlock(h)
            finally:
                u32.CloseClipboard()
            break
        time.sleep(0.02)
    _record_clip(text)
    with _clip_lock:
        hist = list(_clip_hist)
    return {"text": text, "history": hist}


def set_clipboard(text, paste=False):
    """Write plain text to the Windows clipboard, and optionally send Ctrl+V into the focused window."""
    text = str(text or "")
    raw = (text + "\x00").encode("utf-16-le")
    ok = False
    for _ in range(5):
        if u32.OpenClipboard(None):
            try:
                u32.EmptyClipboard()
                h = k32.GlobalAlloc(GMEM_MOVEABLE, len(raw))
                if not h:
                    raise OSError("GlobalAlloc failed")
                ptr = k32.GlobalLock(h)
                if not ptr:
                    k32.GlobalFree(h)
                    raise OSError("GlobalLock failed")
                ctypes.memmove(ptr, raw, len(raw))
                k32.GlobalUnlock(h)
                if not u32.SetClipboardData(CF_UNICODETEXT, h):
                    k32.GlobalFree(h)
                    raise OSError("SetClipboardData failed")
                ok = True
            finally:
                u32.CloseClipboard()
            break
        time.sleep(0.02)
    if not ok:
        raise RuntimeError("Windows clipboard is busy; try again")
    _record_clip(text)
    if paste:
        time.sleep(0.04)
        send_combo("ctrl+v")
    with _clip_lock:
        hist = list(_clip_hist)
    return {"text": text, "history": hist}


# ---------------------------------------------------------------- screen OCR (Windows built-in WinRT OCR)
_OCR_PS = r"""
$Mode = '__MODE__'
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public static class TdCap {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int sz);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint f);
    [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr h, int id, uint mod, uint vk);
    [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr h, int id);
    [DllImport("user32.dll")] public static extern bool ClipCursor(IntPtr r);
}
// Like Snipping Tool: a dimmed still picture of every monitor to drag a box on.
public class TdPick : Form {
    const string Hint = "Drag over the text to read. Esc or right-click cancels.";
    readonly Bitmap shot, dim;
    readonly Rectangle all;
    readonly Timer life = new Timer();
    Point from;
    bool down;
    public Rectangle Sel;
    public TdPick(Bitmap picture, Rectangle bounds, int ms) {
        shot = picture; all = bounds;
        dim = new Bitmap(shot.Width, shot.Height, PixelFormat.Format32bppPArgb);
        using (Graphics g = Graphics.FromImage(dim))
        using (Brush b = new SolidBrush(Color.FromArgb(110, 0, 0, 0))) {
            g.DrawImage(shot, new Rectangle(Point.Empty, dim.Size), new Rectangle(Point.Empty, shot.Size), GraphicsUnit.Pixel);
            g.FillRectangle(b, 0, 0, dim.Width, dim.Height);
        }
        Text = "TapDeck Screen OCR";
        AutoScaleMode = AutoScaleMode.None;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false; TopMost = true; DoubleBuffered = true;
        Cursor = Cursors.Cross;
        Bounds = all;
        life.Interval = ms;
        life.Tick += delegate { Finish(false); };
    }
    void Finish(bool ok) { life.Stop(); DialogResult = ok ? DialogResult.OK : DialogResult.Cancel; }
    protected override void OnShown(EventArgs e) {
        base.OnShown(e);
        TdCap.SetWindowPos(Handle, new IntPtr(-1), all.X, all.Y, all.Width, all.Height, 0x40);
        TdCap.RegisterHotKey(Handle, 1, 0, 0x1B);  // Esc, even when another window keeps the focus
        TdCap.ClipCursor(IntPtr.Zero);
        TdCap.SetForegroundWindow(Handle);
        life.Start();
    }
    protected override void OnFormClosed(FormClosedEventArgs e) { TdCap.UnregisterHotKey(Handle, 1); base.OnFormClosed(e); }
    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x312) { Finish(false); return; }
        if (m.Msg == 0x2E0) return;  // WM_DPICHANGED: stay in real pixels over monitors with different scaling
        base.WndProc(ref m);
    }
    protected override void OnKeyDown(KeyEventArgs e) { if (e.KeyCode == Keys.Escape) Finish(false); }
    protected override void OnMouseDown(MouseEventArgs e) {
        if (e.Button == MouseButtons.Right) { Finish(false); return; }
        if (e.Button != MouseButtons.Left) return;
        down = true; from = e.Location; Sel = Rectangle.Empty; Invalidate();
    }
    protected override void OnMouseMove(MouseEventArgs e) { if (down) Drag(e.Location); }
    protected override void OnMouseUp(MouseEventArgs e) {
        if (!down || e.Button != MouseButtons.Left) return;
        Drag(e.Location); down = false;
        if (Sel.Width >= 6 && Sel.Height >= 6) { Finish(true); return; }
        Sel = Rectangle.Empty; Invalidate();  // only a click: keep waiting for a drag
    }
    void Drag(Point p) {
        Rectangle old = Sel;
        Sel = Rectangle.Intersect(new Rectangle(Point.Empty, all.Size),
            Rectangle.FromLTRB(Math.Min(from.X, p.X), Math.Min(from.Y, p.Y), Math.Max(from.X, p.X), Math.Max(from.Y, p.Y)));
        old.Inflate(3, 3); Invalidate(old);
        Rectangle now = Sel; now.Inflate(3, 3); Invalidate(now);
    }
    protected override void OnPaintBackground(PaintEventArgs e) { }
    protected override void OnPaint(PaintEventArgs e) {
        Graphics g = e.Graphics;
        g.DrawImage(dim, e.ClipRectangle, e.ClipRectangle, GraphicsUnit.Pixel);
        if (Sel.Width > 0 && Sel.Height > 0) {
            g.DrawImage(shot, Sel, Sel, GraphicsUnit.Pixel);
            using (Pen p = new Pen(Color.White, 2)) g.DrawRectangle(p, Sel);
        }
        if (down) return;
        using (Font f = new Font("Segoe UI", 20, GraphicsUnit.Pixel))
        using (Brush back = new SolidBrush(Color.FromArgb(32, 36, 42)))
            foreach (Screen s in Screen.AllScreens) {
                Size t = TextRenderer.MeasureText(Hint, f);
                Rectangle r = new Rectangle(s.Bounds.X - all.X + (s.Bounds.Width - t.Width) / 2 - 16, s.Bounds.Y - all.Y + 36, t.Width + 32, t.Height + 20);
                g.FillRectangle(back, r);
                TextRenderer.DrawText(g, Hint, f, r, Color.White, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            }
    }
}
"@
[void][TdCap]::SetProcessDPIAware()
try { [void][TdCap]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch {}  # real pixels on every monitor (Windows 10 1703+)
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$x = $bounds.X; $y = $bounds.Y; $w = $bounds.Width; $h = $bounds.Height
if ($Mode -eq 'window') {
    $hwnd = [TdCap]::GetForegroundWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
        $rect = New-Object TdCap+RECT
        $ok = ([TdCap]::DwmGetWindowAttribute($hwnd, 9, [ref]$rect, 16) -eq 0)
        if (-not $ok) { $ok = [TdCap]::GetWindowRect($hwnd, [ref]$rect) }
        if ($ok -and ($rect.R - $rect.L) -gt 40 -and ($rect.B - $rect.T) -gt 40) {
            $x = $rect.L; $y = $rect.T; $w = $rect.R - $rect.L; $h = $rect.B - $rect.T
        }
    }
} elseif ($Mode -eq 'area') {
    $x = [TdCap]::GetSystemMetrics(76); $y = [TdCap]::GetSystemMetrics(77)
    $w = [TdCap]::GetSystemMetrics(78); $h = [TdCap]::GetSystemMetrics(79)
}
$tmp = [IO.Path]::Combine([IO.Path]::GetTempPath(), 'td-ocr-' + [Guid]::NewGuid().ToString('N') + '.png')
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
    $g.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
    if ($Mode -eq 'area') {
        $before = [TdCap]::GetForegroundWindow()
        $pick = New-Object TdPick($bmp, (New-Object System.Drawing.Rectangle($x, $y, $w, $h)), __WAIT_MS__)
        $picked = $pick.ShowDialog()
        $sel = $pick.Sel
        $pick.Dispose()
        [void][TdCap]::SetForegroundWindow($before)
        if ($picked -ne [System.Windows.Forms.DialogResult]::OK) { exit 3 }
        # Small print reads better enlarged
        $z = 1; if ($sel.Width -le 2000 -and $sel.Height -le 2000) { $z = 2 }
        $cut = New-Object System.Drawing.Bitmap(($sel.Width * $z), ($sel.Height * $z))
        $cg = [System.Drawing.Graphics]::FromImage($cut)
        $cg.InterpolationMode = 'HighQualityBicubic'; $cg.PixelOffsetMode = 'HighQuality'
        $cg.DrawImage($bmp, (New-Object System.Drawing.Rectangle(0, 0, $cut.Width, $cut.Height)), $sel, [System.Drawing.GraphicsUnit]::Pixel)
        $cg.Dispose(); $bmp.Dispose()
        $bmp = $cut
    }
    $bmp.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
    $g.Dispose(); $bmp.Dispose()
}
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    function Await($op, $type) {
        $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
        $t.Wait() | Out-Null
        return $t.Result
    }
    [void][Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
    [void][Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    [void][Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    [void][Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($tmp)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if (-not $eng) {
        $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
        if ($langs.Count -eq 0) { throw "No Windows OCR language pack installed" }
        $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langs[0])
    }
    $res = Await ($eng.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
    $lines = @()
    foreach ($ln in $res.Lines) { $lines += $ln.Text }
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output ($lines -join "`n")
} finally {
    if (Test-Path $tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}
"""


OCR_WAIT_S = 45  # how long the area picker stays up; iOS gives up on a request after 60 s
_ocr_lock = threading.Lock()
_ocr_pick = None  # the picker that is on screen now


def _ocr_step_aside():
    """Minimise the TapDeck window (launcher or browser) the key was just pressed in, so it doesn't cover the text."""
    hwnd = u32.GetForegroundWindow()
    if not hwnd or "TapDeck" not in _title(hwnd):
        return None
    u32.ShowWindow(hwnd, 6)  # SW_MINIMIZE
    time.sleep(0.35)  # Windows' minimise animation
    return hwnd


def ocr_screen(mode="window", copy_to_pc=True, on_pc=False):
    """Read text from the screen; on_pc: the key was pressed on this PC, so TapDeck's own window moves away meanwhile."""
    aside = _ocr_step_aside() if on_pc else None
    try:
        return _ocr_screen(mode, copy_to_pc)
    finally:
        if aside:
            try:
                focus_window(aside)
            except Exception:
                pass  # closed meanwhile


def _ocr_screen(mode, copy_to_pc):
    """Read text with Windows' built-in OCR from an area picked with the mouse, the foreground window or the primary screen."""
    global _ocr_pick
    mode = str(mode or "").lower()
    if mode not in ("area", "screen"):
        mode = "window"
    script = _OCR_PS.replace("__MODE__", mode).replace("__WAIT_MS__", str(OCR_WAIT_S * 1000))
    with _ocr_lock:
        if _ocr_pick is not None:  # a new scan replaces a picker nobody used, and must not photograph it
            _ocr_pick.kill()
            _ocr_pick.wait()
        p = subprocess.Popen(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL, creationflags=CREATE_NO_WINDOW
        )
        _ocr_pick = p if mode == "area" else None
    try:
        out, errout = p.communicate(timeout=20 + (OCR_WAIT_S if mode == "area" else 0))
    except subprocess.TimeoutExpired:
        p.kill()
        p.communicate()
        raise RuntimeError("OCR took too long")
    finally:
        with _ocr_lock:
            replaced = mode == "area" and _ocr_pick is not p
            if _ocr_pick is p:
                _ocr_pick = None
    if replaced or (mode == "area" and p.returncode == 3):
        return {"text": "", "mode": mode, "copied": False, "cancelled": True}
    if p.returncode != 0:
        err = (errout or out or b"").decode("utf-8", "replace").strip().splitlines()
        raise RuntimeError((err[-1] if err else "OCR failed")[:200])
    text = (out or b"").decode("utf-8", "replace").strip()
    if copy_to_pc and text:
        try:
            set_clipboard(text, paste=False)
        except Exception:
            pass
    return {"text": text, "mode": mode, "copied": bool(copy_to_pc and text)}


# ---------------------------------------------------------------- shortcut drag-and-drop resolver
_LNK_PS = r"""
$p = $env:TD_LNK_PATH
$sh = New-Object -ComObject WScript.Shell
$sc = $sh.CreateShortcut($p)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
@{
    target = [string]$sc.TargetPath
    args   = [string]$sc.Arguments
    icon   = [string]$sc.IconLocation
    desc   = [string]$sc.Description
} | ConvertTo-Json -Compress
"""


def _read_lnk(path):
    env = dict(os.environ, TD_LNK_PATH=str(path))
    r = subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", _LNK_PS],
        capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=10, env=env, stdin=subprocess.DEVNULL
    )
    if r.returncode != 0:
        return {}
    try:
        return json.loads((r.stdout or b"{}").decode("utf-8", "replace").strip() or "{}")
    except Exception:
        return {}


def _clean_shortcut_label(name):
    s = os.path.splitext(os.path.basename(str(name or "").strip()))[0]
    s = re.sub(r"\s*-\s*Shortcut$", "", s, flags=re.I).strip()
    return s[:40] or "App"


def resolve_shortcut(name="", data_bytes=None, full_path="", url=""):
    """Resolve a dropped Windows shortcut (.lnk / .url), file path, or URL into a TapDeck button spec."""
    import tempfile
    import urllib.parse

    name = str(name or "").strip()
    full_path = str(full_path or "").strip()
    url = str(url or "").strip()

    if full_path and os.path.isfile(full_path) and full_path.lower().endswith((".lnk", ".url")) and not data_bytes:
        with open(full_path, "rb") as f:
            data_bytes = f.read(512 * 1024)
        if not name:
            name = os.path.basename(full_path)

    ext = os.path.splitext(name or full_path)[1].lower()
    icon_png_bytes = None

    def try_icon(*candidates):
        import appicons
        for c in candidates:
            c = str(c or "").strip().strip('"')
            if not c:
                continue
            # Strip ",0" icon index suffix if present
            if "," in c and not os.path.exists(c):
                c = c.rsplit(",", 1)[0].strip().strip('"')
            if not c:
                continue
            try:
                png = appicons.icon_png(c)
                if png:
                    return png
            except Exception:
                continue
        return None

    # Case 1: .lnk shortcut bytes
    if ext == ".lnk" and data_bytes:
        if len(data_bytes) > 512 * 1024:
            raise ValueError("Shortcut file is too large")
        fd, tmp = tempfile.mkstemp(suffix=".lnk", prefix="td-drop-")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data_bytes)
            info = _read_lnk(tmp)
            target = (info.get("target") or "").strip()
            args = (info.get("args") or "").strip()
            icon_loc = (info.get("icon") or "").strip()
            label = _clean_shortcut_label(name or info.get("desc") or target)

            # Fallback for UWP / Store app shortcuts whose TargetPath is empty
            if not target:
                low = label.lower()
                for ap in start_apps():
                    if ap["name"].lower() == low:
                        target = ap["target"]
                        break
            if not target:
                raise RuntimeError("Could not read target from that shortcut (try adding it from the app list)")

            icon_png_bytes = try_icon(tmp, icon_loc, target)
            action = {"type": "launch", "target": target}
            if args:
                action["args"] = args
            return {"label": label, "action": action, "iconPng": icon_png_bytes, "fallbackIcon": "app"}
        finally:
            try:
                os.remove(tmp)
            except OSError:
                pass

    # Case 2: .url shortcut bytes (Steam games, Epic games, web shortcuts)
    if ext == ".url" and data_bytes:
        if len(data_bytes) > 128 * 1024:
            raise ValueError("URL shortcut is too large")
        txt = data_bytes.decode("utf-8", "ignore")
        u, icon_file = "", ""
        for line in txt.splitlines():
            k, sep, v = line.partition("=")
            if not sep:
                continue
            kl = k.strip().lower()
            if kl == "url" and not u:
                u = v.strip()
            elif kl == "iconfile" and not icon_file:
                icon_file = v.strip()
        if not u:
            raise RuntimeError("That .url shortcut has no URL inside")
        label = _clean_shortcut_label(name or u)
        is_web = u.lower().startswith(("http://", "https://"))
        action = {"type": "url", "url": u} if is_web else {"type": "launch", "target": u}
        icon_png_bytes = try_icon(icon_file)
        if not icon_png_bytes:
            fd, tmp = tempfile.mkstemp(suffix=".url", prefix="td-drop-")
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(data_bytes)
                icon_png_bytes = try_icon(tmp)
            finally:
                try:
                    os.remove(tmp)
                except OSError:
                    pass
        return {"label": label, "action": action, "iconPng": icon_png_bytes,
                "fallbackIcon": "globe" if is_web else "game" if u.lower().startswith("steam://") else "app"}

    # Case 3: direct local file/folder path
    if full_path and os.path.exists(full_path):
        label = _clean_shortcut_label(name or full_path)
        low_base = os.path.basename(full_path).lower()
        for ap in start_apps():
            if os.path.basename(ap["target"].replace("shell:AppsFolder\\", "")).lower() == low_base:
                label = ap["name"]
                break
        icon_png_bytes = try_icon(full_path)
        return {"label": label, "action": {"type": "launch", "target": full_path},
                "iconPng": icon_png_bytes, "fallbackIcon": "folder" if os.path.isdir(full_path) else "app"}

    # Case 4: dragged URL / browser link
    if url:
        is_web = url.lower().startswith(("http://", "https://"))
        if not is_web and not re.match(r"^[a-z][a-z0-9+.-]*://", url, re.I):
            raise ValueError("Unsupported link")
        parsed = urllib.parse.urlparse(url)
        host = (parsed.hostname or "").replace("www.", "")
        label = _clean_shortcut_label(name) if name else (host or url)[:40]
        action = {"type": "url", "url": url} if is_web else {"type": "launch", "target": url}
        return {"label": label, "action": action, "iconPng": None, "fallbackIcon": "globe" if is_web else "app"}

    # Case 5: browser hid full path of a dropped .exe / dereferenced .lnk -> match Start Menu apps by exe or name
    if name:
        low_name = os.path.basename(name).lower()
        stem = _clean_shortcut_label(name).lower()
        stem_first = re.split(r"[.\s_-]+", stem)[0] if stem else ""
        apps = start_apps()
        # 5a. Exact exe filename match in target (e.g. Playnite.DesktopApp.exe -> shell:AppsFolder\...\Playnite.DesktopApp.exe)
        for ap in apps:
            tbase = os.path.basename(ap["target"].replace("shell:AppsFolder\\", "")).lower()
            if tbase and tbase == low_name:
                icon_png_bytes = try_icon(ap["target"])
                return {"label": ap["name"], "action": {"type": "launch", "target": ap["target"]},
                        "iconPng": icon_png_bytes, "fallbackIcon": "app"}
        # 5b. Exact or partial app name match
        for ap in apps:
            an = ap["name"].lower()
            if an == stem or (stem and (stem in an or an in stem)) or (len(stem_first) >= 4 and an == stem_first):
                icon_png_bytes = try_icon(ap["target"])
                return {"label": ap["name"], "action": {"type": "launch", "target": ap["target"]},
                        "iconPng": icon_png_bytes, "fallbackIcon": "app"}
        # 5c. Check user/public Desktop for a matching .lnk or .url file
        for desk in (os.path.join(os.path.expanduser("~"), "Desktop"),
                     os.path.join(os.environ.get("PUBLIC", ""), "Desktop")):
            if not desk or not os.path.isdir(desk):
                continue
            for fn in os.listdir(desk):
                if fn.lower().endswith((".lnk", ".url")):
                    fl = _clean_shortcut_label(fn).lower()
                    if fl == stem or (len(stem_first) >= 4 and fl == stem_first):
                        return resolve_shortcut(full_path=os.path.join(desk, fn))
        raise RuntimeError("Browsers hide the folder of %s — open TapDeck Launcher (tray icon) and drag it onto the Deck tab" % name)

    raise ValueError("Nothing dropped to add")
