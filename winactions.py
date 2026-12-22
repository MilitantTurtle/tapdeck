"""Windows-side actions: audio, media keys, hotkeys, always-on-top, launching things."""
import concurrent.futures
import ctypes
import json
import os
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
u32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
u32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
k32.OpenProcess.restype = wintypes.HANDLE
k32.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]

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


# ---------------------------------------------------------------- windows
HWND_TOPMOST = wintypes.HWND(-1)
HWND_NOTOPMOST = wintypes.HWND(-2)
SWP_NOSIZE, SWP_NOMOVE, SWP_NOACTIVATE = 0x1, 0x2, 0x10
GWL_EXSTYLE = -20
WS_EX_TOPMOST = 0x8
_IGNORE_CLASSES = {"Shell_TrayWnd", "Progman", "WorkerW", "Shell_SecondaryTrayWnd"}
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
