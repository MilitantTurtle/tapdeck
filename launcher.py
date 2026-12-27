"""TapDeck Desktop Launcher window (Windows WebView2 via pywebview).

Runs in its own lightweight subprocess (`tray.py --launcher` or `TapDeck.exe --launcher`) so the tray +
audio engine stays free of .NET/Chromium memory overhead when the window is closed. Falls back to Edge
`--app` or the default browser if pywebview/WebView2 isn't available.
"""
import ctypes
import ctypes.wintypes as wt
import hashlib
import os
import subprocess
import sys
import webbrowser

import paths

WINDOW_TITLE = "TapDeck Launcher"
SW_RESTORE = 9
SW_SHOW = 5
WM_CLOSE = 0x0010
ERROR_ALREADY_EXISTS = 183

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
shell32 = ctypes.WinDLL("shell32", use_last_error=True)

user32.FindWindowExW.argtypes = [wt.HWND, wt.HWND, wt.LPCWSTR, wt.LPCWSTR]
user32.FindWindowExW.restype = wt.HWND
user32.GetShellWindow.argtypes = []
user32.GetShellWindow.restype = wt.HWND
user32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
user32.GetWindowThreadProcessId.restype = wt.DWORD
user32.IsIconic.argtypes = [wt.HWND]
user32.IsIconic.restype = wt.BOOL
user32.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
user32.ShowWindow.restype = wt.BOOL
user32.SetForegroundWindow.argtypes = [wt.HWND]
user32.SetForegroundWindow.restype = wt.BOOL
user32.PostMessageW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
user32.PostMessageW.restype = wt.BOOL
kernel32.CreateMutexW.argtypes = [wt.LPVOID, wt.BOOL, wt.LPCWSTR]
kernel32.CreateMutexW.restype = wt.HANDLE


def _find_window():
    """Find an existing visible/minimized TapDeck launcher window.

    Explorer can keep a hidden taskbar preview (TabProxyWindow) with our title after the launcher has closed.
    Taking that for the launcher meant it never opened again, so Explorer's own windows don't count.
    """
    shell = _window_pid(user32.GetShellWindow())
    hwnd = None
    while True:
        hwnd = user32.FindWindowExW(None, hwnd, None, WINDOW_TITLE)
        if not hwnd:
            return None
        if not shell or _window_pid(hwnd) != shell:
            return hwnd


def _window_pid(hwnd):
    pid = wt.DWORD()
    if hwnd:
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value


def focus_existing():
    """If the TapDeck Launcher window is already open, restore and focus it. Returns True if found."""
    hwnd = _find_window()
    if not hwnd:
        return False
    try:
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)
        user32.SetForegroundWindow(hwnd)
        return True
    except Exception:
        return False


def close_existing():
    """Politely ask an open TapDeck Launcher window to close (used on tray Quit/Restart)."""
    hwnd = _find_window()
    if hwnd:
        try:
            user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
        except Exception:
            pass


def _fallback_open(url):
    """Fallback when pywebview/WebView2 isn't available: Edge --app window, else default browser."""
    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles")):
        edge = os.path.join(base or "", "Microsoft", "Edge", "Application", "msedge.exe")
        if base and os.path.exists(edge):
            subprocess.Popen([edge, "--app=" + url, "--window-size=1240,860"], close_fds=True)
            return
    webbrowser.open(url)


def run_launcher(port, tab=""):
    """Open the native WebView2 TapDeck Launcher window (single-instance per data folder)."""
    tag = hashlib.md5(paths.DATA.lower().encode("utf-8")).hexdigest()[:8]
    mutex = kernel32.CreateMutexW(None, True, "Local\\TapDeckLauncher-" + tag)
    if ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
        focus_existing()
        return

    try:
        shell32.SetCurrentProcessExplicitAppUserModelID("TapDeck.Launcher")
    except Exception:
        pass

    url = "http://127.0.0.1:%d/launcher.html" % int(port)
    clean_tab = str(tab or "").strip().lower()
    if clean_tab in ("home", "mixer", "deck", "setup"):
        url += "#" + clean_tab

    try:
        import webview
    except Exception:
        _fallback_open(url)
        return

    storage_dir = os.path.join(paths.DATA, "webview")
    os.makedirs(storage_dir, exist_ok=True)
    icon_path = os.path.join(paths.WEB, "icon.ico")

    class LauncherApi:
        def take_dropped_paths(self):
            try:
                from webview.dom import _dnd_state
                paths_out = [p for _, p in list(_dnd_state.get("paths") or []) if p]
                _dnd_state["paths"] = []
                return paths_out
            except Exception:
                return []

    def on_ready(win):
        # Enable pywebview's CoreWebView2File full-path capture for dropped files
        try:
            from webview.dom import _dnd_state
            _dnd_state["num_listeners"] = max(1, int(_dnd_state.get("num_listeners", 0)))
        except Exception:
            pass
        # Never allow dropping a .lnk/.exe onto the Launcher to navigate to file:// and launch it
        try:
            browser = getattr(getattr(win, "native", None), "browser", None)
            wv = getattr(browser, "webview", None)
            if wv is not None:
                def _block_file_nav(sender, args):
                    try:
                        uri = str(getattr(args, "Uri", "") or "")
                        if uri.lower().startswith("file:"):
                            args.Cancel = True
                    except Exception:
                        pass
                wv.NavigationStarting += _block_file_nav
        except Exception:
            pass

    try:
        win = webview.create_window(
            WINDOW_TITLE,
            url,
            width=1240,
            height=860,
            min_size=(760, 560),
            background_color="#11151a",
            js_api=LauncherApi(),
        )
        kwargs = {
            "gui": "edgechromium",
            "private_mode": False,
            "storage_path": storage_dir,
        }
        if os.path.isfile(icon_path):
            kwargs["icon"] = icon_path
        webview.start(on_ready, win, **kwargs)
    except Exception:
        _fallback_open(url)
    finally:
        if mutex:
            try:
                kernel32.CloseHandle(mutex)
            except Exception:
                pass


if __name__ == "__main__":
    p = 8686
    t = ""
    for arg in sys.argv[1:]:
        if arg.startswith("--port="):
            try:
                p = int(arg.split("=", 1)[1])
            except ValueError:
                pass
        elif arg.startswith("--tab="):
            t = arg.split("=", 1)[1]
    run_launcher(p, t)
