"""TapDeck tray app: runs the server and puts an icon in the notification area.

Start it with  .venv\\Scripts\\pythonw.exe tray.py  (start.ps1 does this), or run TapDeck.exe. Right-click the icon for
Open TapDeck Launcher, Check for updates, Start with Windows, Restart and Quit; double-click opens the Launcher.

Plain ctypes (Shell_NotifyIconW), no extra packages in the tray process. The server runs in a thread of this process,
and the native WebView2 Launcher window runs in its own lightweight subprocess (`--launcher`).
"""
import ctypes
import ctypes.wintypes as wt
import os
import subprocess
import sys
import threading
import webbrowser

import paths

ROOT = paths.APP
os.chdir(ROOT)
sys.path.insert(0, ROOT)
import startup  # noqa: E402

user32 = ctypes.WinDLL("user32", use_last_error=True)
shell32 = ctypes.WinDLL("shell32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

LRESULT = ctypes.c_ssize_t
WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)

WM_DESTROY, WM_CLOSE, WM_COMMAND, WM_NULL, WM_APP = 0x0002, 0x0010, 0x0111, 0x0000, 0x8000
WM_POWERBROADCAST = 0x0218
PBT_APMSUSPEND, PBT_POWERSETTINGCHANGE = 0x0004, 0x8013
WM_LBUTTONDBLCLK, WM_RBUTTONUP, WM_CONTEXTMENU = 0x0203, 0x0205, 0x007B
WM_TRAY = WM_APP + 1
WM_APP_QUIT = WM_APP + 2
NIM_ADD, NIM_MODIFY, NIM_DELETE = 0, 1, 2
NIF_MESSAGE, NIF_ICON, NIF_TIP, NIF_INFO = 0x1, 0x2, 0x4, 0x10
MF_STRING, MF_SEPARATOR, MF_GRAYED, MF_CHECKED, MF_POPUP = 0x0, 0x800, 0x1, 0x8, 0x10
TPM_RIGHTBUTTON, TPM_RETURNCMD, TPM_BOTTOMALIGN = 0x2, 0x100, 0x20
IMAGE_ICON, LR_LOADFROMFILE = 1, 0x10
MB_ICONERROR, MB_OK, MB_YESNO, MB_ICONINFO, IDYES = 0x10, 0x0, 0x4, 0x40, 6
ERROR_ALREADY_EXISTS = 183
WAIT_TIMEOUT = 0x102


GERMAN = {  # the tray's own texts; the pages have theirs in web/lang.js
    "Open TapDeck Launcher": "TapDeck Launcher öffnen",
    "Update to v%s...": "Auf v%s aktualisieren...",
    "Updating...": "Aktualisiert...",
    "Check for updates...": "Nach Updates suchen...",
    "Start with Windows": "Mit Windows starten",
    "Restart": "Neu starten",
    "Quit TapDeck": "TapDeck beenden",
    "That didn't work: %s": "Das ging nicht: %s",
    "Won't start with Windows any more.": "Startet nicht mehr mit Windows.",
    "Will start when you sign in.": "Startet, wenn du dich anmeldest.",
    "Updating TapDeck": "TapDeck wird aktualisiert",
    "Update in progress…": "Das Update läuft…",
    "Checking for updates…": "Sucht nach Updates…",
    "Update check failed": "Update-Suche fehlgeschlagen",
    "Couldn't reach GitHub.": "GitHub ist nicht erreichbar.",
    "TapDeck is up to date.": "TapDeck ist aktuell.",
    "TapDeck update": "TapDeck-Update",
    "TapDeck update failed": "TapDeck-Update fehlgeschlagen",
    "Update failed": "Update fehlgeschlagen",
    "Downloading v%s… TapDeck will restart automatically.": "Lädt v%s… TapDeck startet automatisch neu.",
    "TapDeck v%s is available": "TapDeck v%s ist verfügbar",
    "Right-click the TapDeck tray icon and choose Update to v%s.":
        "Klicke mit der rechten Maustaste auf das TapDeck-Symbol und wähle „Auf v%s aktualisieren“.",
    "TapDeck v%s is available (you have v%s).\n\nOpen the GitHub release page?":
        "TapDeck v%s ist verfügbar (du hast v%s).\n\nDie GitHub-Seite dieser Version öffnen?",
    "TapDeck v%s is available (you have v%s).\n\nDownload and install it now? "
    "TapDeck will restart automatically and keep all your settings and sounds.":
        "TapDeck v%s ist verfügbar (du hast v%s).\n\nJetzt herunterladen und installieren? "
        "TapDeck startet automatisch neu und behält alle Einstellungen und Sounds.",
}


def tr(text):
    """The text in the language picked for TapDeck."""
    server = sys.modules.get("server")
    settings = getattr(server, "settings", None) or {}
    return GERMAN.get(text, text) if settings.get("lang") == "de" else text


class WNDCLASSW(ctypes.Structure):
    _fields_ = [("style", wt.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int),
                ("hInstance", wt.HINSTANCE), ("hIcon", wt.HICON), ("hCursor", wt.HANDLE), ("hbrBackground", wt.HBRUSH),
                ("lpszMenuName", wt.LPCWSTR), ("lpszClassName", wt.LPCWSTR)]


class GUID(ctypes.Structure):
    _fields_ = [("Data1", wt.DWORD), ("Data2", wt.WORD), ("Data3", wt.WORD), ("Data4", ctypes.c_ubyte * 8)]


class POWERBROADCAST_SETTING(ctypes.Structure):
    _fields_ = [("PowerSetting", GUID), ("DataLength", wt.DWORD), ("Data", ctypes.c_ubyte * 4)]


# Windows console display power state: 0 = off, 1 = on, 2 = dimmed
GUID_CONSOLE_DISPLAY_STATE = GUID(
    0x6FE69556, 0x704A, 0x47A0, (ctypes.c_ubyte * 8)(0x8F, 0x24, 0xC2, 0x8D, 0x93, 0x6F, 0xDA, 0x47)
)


class NOTIFYICONDATAW(ctypes.Structure):
    _fields_ = [("cbSize", wt.DWORD), ("hWnd", wt.HWND), ("uID", wt.UINT), ("uFlags", wt.UINT),
                ("uCallbackMessage", wt.UINT), ("hIcon", wt.HICON), ("szTip", wt.WCHAR * 128), ("dwState", wt.DWORD),
                ("dwStateMask", wt.DWORD), ("szInfo", wt.WCHAR * 256), ("uVersion", wt.UINT),
                ("szInfoTitle", wt.WCHAR * 64), ("dwInfoFlags", wt.DWORD), ("guidItem", GUID), ("hBalloonIcon", wt.HICON)]


class POINT(ctypes.Structure):
    _fields_ = [("x", wt.LONG), ("y", wt.LONG)]


class MSG(ctypes.Structure):
    _fields_ = [("hwnd", wt.HWND), ("message", wt.UINT), ("wParam", wt.WPARAM), ("lParam", wt.LPARAM),
                ("time", wt.DWORD), ("pt", POINT)]


def _sig(fn, res, *args):
    fn.restype, fn.argtypes = res, list(args)


_sig(user32.RegisterClassW, wt.ATOM, ctypes.POINTER(WNDCLASSW))
_sig(user32.CreateWindowExW, wt.HWND, wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD, ctypes.c_int, ctypes.c_int,
     ctypes.c_int, ctypes.c_int, wt.HWND, wt.HMENU, wt.HINSTANCE, wt.LPVOID)
_sig(user32.DefWindowProcW, LRESULT, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
_sig(user32.DestroyWindow, wt.BOOL, wt.HWND)
_sig(user32.PostQuitMessage, None, ctypes.c_int)
_sig(user32.GetMessageW, wt.BOOL, ctypes.POINTER(MSG), wt.HWND, wt.UINT, wt.UINT)
_sig(user32.TranslateMessage, wt.BOOL, ctypes.POINTER(MSG))
_sig(user32.DispatchMessageW, LRESULT, ctypes.POINTER(MSG))
_sig(user32.PostMessageW, wt.BOOL, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
_sig(user32.RegisterWindowMessageW, wt.UINT, wt.LPCWSTR)
_sig(user32.RegisterPowerSettingNotification, wt.HANDLE, wt.HANDLE, ctypes.POINTER(GUID), wt.DWORD)
_sig(user32.UnregisterPowerSettingNotification, wt.BOOL, wt.HANDLE)
_sig(user32.LoadImageW, wt.HANDLE, wt.HINSTANCE, wt.LPCWSTR, wt.UINT, ctypes.c_int, ctypes.c_int, wt.UINT)
_sig(user32.GetSystemMetrics, ctypes.c_int, ctypes.c_int)
_sig(user32.CreatePopupMenu, wt.HMENU)
_sig(user32.AppendMenuW, wt.BOOL, wt.HMENU, wt.UINT, ctypes.c_size_t, wt.LPCWSTR)
_sig(user32.SetMenuDefaultItem, wt.BOOL, wt.HMENU, wt.UINT, wt.UINT)
_sig(user32.DestroyMenu, wt.BOOL, wt.HMENU)
_sig(user32.TrackPopupMenu, wt.BOOL, wt.HMENU, wt.UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.HWND, wt.LPVOID)
_sig(user32.SetForegroundWindow, wt.BOOL, wt.HWND)
_sig(user32.GetCursorPos, wt.BOOL, ctypes.POINTER(POINT))
_sig(user32.MessageBoxW, ctypes.c_int, wt.HWND, wt.LPCWSTR, wt.LPCWSTR, wt.UINT)
_sig(user32.OpenClipboard, wt.BOOL, wt.HWND)
_sig(user32.EmptyClipboard, wt.BOOL)
_sig(user32.SetClipboardData, wt.HANDLE, wt.UINT, wt.HANDLE)
_sig(user32.CloseClipboard, wt.BOOL)
_sig(kernel32.GlobalAlloc, wt.HGLOBAL, wt.UINT, ctypes.c_size_t)
_sig(kernel32.GlobalLock, wt.LPVOID, wt.HGLOBAL)
_sig(kernel32.GlobalUnlock, wt.BOOL, wt.HGLOBAL)
_sig(kernel32.GetModuleHandleW, wt.HMODULE, wt.LPCWSTR)
_sig(kernel32.CreateMutexW, wt.HANDLE, wt.LPVOID, wt.BOOL, wt.LPCWSTR)
_sig(kernel32.WaitForSingleObject, wt.DWORD, wt.HANDLE, wt.DWORD)
_sig(shell32.Shell_NotifyIconW, wt.BOOL, wt.DWORD, ctypes.POINTER(NOTIFYICONDATAW))

CREATE_NO_WINDOW = 0x08000000
DETACHED_PROCESS = 0x00000008


def configured_port():
    try:
        import json
        with open(os.path.join(paths.DATA, "settings.json"), encoding="utf-8") as f:
            return int(json.load(f).get("port") or 8686)
    except Exception:
        return 8686


def message_box(text, title="TapDeck", flags=MB_OK):
    return user32.MessageBoxW(None, text, title, flags)


from netinfo import addresses  # noqa: E402  (after sys.path is set)


def lan_ip():
    return addresses()[0][1]


def copy_text(text):
    data = ctypes.create_unicode_buffer(text)
    size = ctypes.sizeof(data)
    h = kernel32.GlobalAlloc(0x0002, size)  # GMEM_MOVEABLE
    p = kernel32.GlobalLock(h)
    ctypes.memmove(p, data, size)
    kernel32.GlobalUnlock(h)
    if user32.OpenClipboard(None):
        user32.EmptyClipboard()
        user32.SetClipboardData(13, h)  # CF_UNICODETEXT
        user32.CloseClipboard()


class Tray:
    ID_LAUNCHER, ID_UPDATE, ID_STARTUP, ID_RESTART, ID_QUIT = range(1, 6)

    def __init__(self, srv, port):
        self.srv, self.port = srv, port
        self.hinst = kernel32.GetModuleHandleW(None)
        self.msg_taskbar = user32.RegisterWindowMessageW("TaskbarCreated")
        self._proc = WNDPROC(self._wndproc)  # keep a reference: the window calls back into it
        wc = WNDCLASSW(lpfnWndProc=self._proc, hInstance=self.hinst, lpszClassName="TapDeckTray")
        user32.RegisterClassW(ctypes.byref(wc))
        # a normal (never shown) window, so it also hears "TaskbarCreated" when Explorer restarts
        self.hwnd = user32.CreateWindowExW(0, "TapDeckTray", "TapDeck", 0, 0, 0, 0, 0, None, None, self.hinst, None)
        ico = os.path.join(paths.WEB, "icon.ico")
        cx = user32.GetSystemMetrics(49)  # SM_CXSMICON
        self.hicon = user32.LoadImageW(None, ico, IMAGE_ICON, cx, cx, LR_LOADFROMFILE)
        self._pwr_notify = user32.RegisterPowerSettingNotification(
            self.hwnd, ctypes.byref(GUID_CONSOLE_DISPLAY_STATE), 0
        )
        self._add()

    def url_tablet(self):
        return "http://%s:%d" % (lan_ip(), self.port)

    def _nid(self, flags):
        nid = NOTIFYICONDATAW()
        nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
        nid.hWnd, nid.uID, nid.uFlags = self.hwnd, 1, flags
        nid.uCallbackMessage, nid.hIcon = WM_TRAY, self.hicon
        nid.szTip = ("TapDeck: " + self.url_tablet())[:127]
        return nid

    def _add(self):
        shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(self._nid(NIF_MESSAGE | NIF_ICON | NIF_TIP)))

    def notify(self, title, text):
        nid = self._nid(NIF_INFO)
        nid.szInfoTitle, nid.szInfo, nid.dwInfoFlags = title[:63], text[:255], 0x1  # NIIF_INFO
        shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(nid))

    def menu(self):
        m = user32.CreatePopupMenu()
        user32.AppendMenuW(m, MF_STRING, self.ID_LAUNCHER, tr("Open TapDeck Launcher"))
        user32.SetMenuDefaultItem(m, self.ID_LAUNCHER, 0)
        user32.AppendMenuW(m, MF_SEPARATOR, 0, None)
        upd = self.updater()
        ust = upd.info() if upd else {}
        if ust.get("state") == "available" and ust.get("latest"):
            upd_label = tr("Update to v%s...") % ust["latest"]
        elif ust.get("state") in ("downloading", "verifying", "installing"):
            upd_label = tr("Updating...")
        else:
            upd_label = tr("Check for updates...")
        user32.AppendMenuW(m, MF_STRING, self.ID_UPDATE, upd_label)
        user32.AppendMenuW(m, MF_STRING | (MF_CHECKED if startup.is_on() else 0), self.ID_STARTUP,
                           tr("Start with Windows"))
        user32.AppendMenuW(m, MF_SEPARATOR, 0, None)
        user32.AppendMenuW(m, MF_STRING, self.ID_RESTART, tr("Restart"))
        user32.AppendMenuW(m, MF_STRING, self.ID_QUIT, tr("Quit TapDeck"))
        pt = POINT()
        user32.GetCursorPos(ctypes.byref(pt))
        user32.SetForegroundWindow(self.hwnd)  # so the menu closes when clicking elsewhere
        cmd = user32.TrackPopupMenu(m, TPM_RIGHTBUTTON | TPM_RETURNCMD | TPM_BOTTOMALIGN, pt.x, pt.y, 0, self.hwnd, None)
        user32.PostMessageW(self.hwnd, WM_NULL, 0, 0)
        user32.DestroyMenu(m)
        if cmd:
            try:
                self.command(cmd)
            except Exception as e:  # an exception in a window callback would otherwise vanish
                self.notify("TapDeck", tr("That didn't work: %s") % e)

    @staticmethod
    def updater():
        server = sys.modules.get("server")
        fn = getattr(server, "_updater", None) if server else None
        return fn() if fn else None

    def open_launcher(self, tab=""):
        """Open (or bring to front) the native WebView2 TapDeck Launcher window."""
        import launcher
        if not tab and launcher.focus_existing():
            return
        args = paths.launch_command() + ["--launcher", "--port=%d" % self.port]
        if tab:
            args.append("--tab=" + tab)
        subprocess.Popen(args, cwd=ROOT, creationflags=DETACHED_PROCESS, close_fds=True)

    def command(self, cmd):
        if cmd == self.ID_LAUNCHER:
            self.open_launcher()
        elif cmd == self.ID_UPDATE:
            threading.Thread(target=self._check_and_update, daemon=True).start()
        elif cmd == self.ID_STARTUP:
            on = startup.is_on()
            threading.Thread(target=startup.set_on, args=(not on,), daemon=True).start()
            self.notify("TapDeck", tr("Won't start with Windows any more." if on else "Will start when you sign in."))
        elif cmd == self.ID_RESTART:
            subprocess.Popen(paths.launch_command() + ["--restarted"], cwd=ROOT,
                             creationflags=DETACHED_PROCESS, close_fds=True)
            self.quit()
        elif cmd == self.ID_QUIT:
            self.quit()

    def _check_and_update(self):
        upd = self.updater()
        if not upd:
            return
        st = upd.info()
        if st["state"] in ("downloading", "verifying", "installing"):
            self.notify(tr("Updating TapDeck"), tr("Update in progress…"))
            return
        if st["state"] != "available":
            self.notify("TapDeck", tr("Checking for updates…"))
            st = upd.check(force=True)
        if st["state"] == "error":
            self.notify(tr("Update check failed"), st.get("msg") or tr("Couldn't reach GitHub."))
            return
        if st["state"] != "available":
            self.notify("TapDeck", tr("TapDeck is up to date."))
            return
        if not paths.FROZEN:
            ans = message_box(
                tr("TapDeck v%s is available (you have v%s).\n\nOpen the GitHub release page?")
                % (st["latest"], st["current"]),
                tr("TapDeck update"), MB_YESNO | MB_ICONINFO,
            )
            if ans == IDYES:
                webbrowser.open(st["url"])
            return
        ans = message_box(
            tr("TapDeck v%s is available (you have v%s).\n\nDownload and install it now? "
               "TapDeck will restart automatically and keep all your settings and sounds.")
            % (st["latest"], st["current"]),
            tr("TapDeck update"), MB_YESNO | MB_ICONINFO,
        )
        if ans != IDYES:
            return
        try:
            upd.start_install(
                on_quit=self.request_quit,
                on_error=lambda msg: self.notify(tr("TapDeck update failed"), msg),
            )
            self.notify(tr("Updating TapDeck"), tr("Downloading v%s… TapDeck will restart automatically.") % st["latest"])
        except Exception as e:
            self.notify(tr("Update failed"), str(e))

    def request_quit(self):
        """Thread-safe quit: posts WM_APP_QUIT so DestroyWindow runs on the window's owning thread."""
        user32.PostMessageW(self.hwnd, WM_APP_QUIT, 0, 0)

    def quit(self):
        if getattr(self, "_quitting", False):
            return
        self._quitting = True
        try:
            import launcher
            launcher.close_existing()
        except Exception:
            pass
        try:
            server = sys.modules.get("server")
            mic = getattr(server, "mic", None) if server else None
            dictation = getattr(server, "dictation", None) if server else None
            if dictation is not None:
                dictation.shutdown()
            if mic is not None:
                mic.shutdown()
            hsrv = getattr(server, "_https_srv", None) if server else None
            if hsrv is not None:
                try:
                    hsrv.shutdown()
                    hsrv.server_close()
                except Exception:
                    pass
        except Exception:
            pass
        if getattr(self, "_pwr_notify", None):
            try:
                user32.UnregisterPowerSettingNotification(self._pwr_notify)
            except Exception:
                pass
            self._pwr_notify = None
        shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(self._nid(0)))
        threading.Thread(target=self.srv.shutdown, daemon=True).start()
        user32.DestroyWindow(self.hwnd)

    def _wndproc(self, hwnd, msg, wparam, lparam):
        if msg == WM_TRAY:
            if lparam in (WM_RBUTTONUP, WM_CONTEXTMENU):
                self.menu()
            elif lparam == WM_LBUTTONDBLCLK:
                self.open_launcher()
            return 0
        if msg == self.msg_taskbar:  # Explorer restarted: put the icon back
            self._add()
            return 0
        if msg == WM_POWERBROADCAST:
            srv = sys.modules.get("server")
            set_mon = getattr(srv, "set_monitors_on", None) if srv else None
            if set_mon:
                if wparam == PBT_POWERSETTINGCHANGE and lparam:
                    pbs = ctypes.cast(lparam, ctypes.POINTER(POWERBROADCAST_SETTING)).contents
                    g = pbs.PowerSetting
                    if (g.Data1 == GUID_CONSOLE_DISPLAY_STATE.Data1
                            and g.Data2 == GUID_CONSOLE_DISPLAY_STATE.Data2
                            and g.Data3 == GUID_CONSOLE_DISPLAY_STATE.Data3
                            and bytes(g.Data4) == bytes(GUID_CONSOLE_DISPLAY_STATE.Data4)
                            and pbs.DataLength >= 1):
                        set_mon(pbs.Data[0] != 0)
                elif wparam == PBT_APMSUSPEND:
                    set_mon(False)
            return 1
        if msg in (WM_APP_QUIT, WM_CLOSE):
            self.quit()
            return 0
        if msg == WM_DESTROY:
            user32.PostQuitMessage(0)
            return 0
        return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

    def run(self):
        m = MSG()
        while user32.GetMessageW(ctypes.byref(m), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(m))
            user32.DispatchMessageW(ctypes.byref(m))


def main():
    if "--dictate-worker" in sys.argv:  # voice typing engine (TapDeck.exe only; from source it's dictate_worker.py)
        import dictate_worker
        dictate_worker.main()
        return
    if "--plugin-host" in sys.argv:  # a voice plugin's own process (from source it's pluginhost.py)
        import pluginhost
        pluginhost.main(sys.argv[sys.argv.index("--plugin-host") + 1:])
        return
    # Lightweight WebView2 launcher window subprocess (shares TapDeck.exe in frozen builds)
    if "--launcher" in sys.argv:
        import launcher
        port = configured_port()
        tab = ""
        for arg in sys.argv[1:]:
            if arg.startswith("--port="):
                try:
                    port = int(arg.split("=", 1)[1])
                except ValueError:
                    pass
            elif arg.startswith("--tab="):
                tab = arg.split("=", 1)[1]
        launcher.run_launcher(port, tab)
        return

    # one tray per PC; "Restart" starts a new copy that waits for the old one to let go
    # (one per data folder, so a test copy with TAPDECK_DATA can run beside the real one on another port)
    import hashlib
    tag = hashlib.md5(paths.DATA.lower().encode("utf-8")).hexdigest()[:8]
    mutex = kernel32.CreateMutexW(None, True, "Local\\TapDeckTray-" + tag)
    if ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
        if "--resume-setup" in sys.argv:  # already started by the Startup shortcut
            return
        if "--restarted" not in sys.argv:  # already running: open or focus the TapDeck Launcher
            import launcher
            if not launcher.focus_existing():
                launcher.run_launcher(configured_port())
            return
        if kernel32.WaitForSingleObject(mutex, 15000) == WAIT_TIMEOUT:
            message_box("The previous TapDeck didn't close, so this one won't start.", flags=MB_ICONERROR)
            return
    try:
        import server
        srv = server.make_server()
    except OSError as e:
        import server
        cur_p = int(server.settings.get("port") or 8686)
        alt_p = server.find_free_port(server.settings.get("bind", "0.0.0.0"), cur_p + 1, skip=(cur_p,))
        if alt_p:
            ans = message_box(
                "Port %d is already in use by another program (or reserved by Windows).\n\n"
                "Switch TapDeck to free port %d automatically?\n"
                "(You'll just need to open the new address on your phone or tablet.)" % (cur_p, alt_p),
                flags=0x04 | 0x30  # MB_YESNO | MB_ICONWARNING
            )
            if ans == 6:  # IDYES
                try:
                    srv = server.make_server(auto_port=True)
                except Exception as e2:
                    message_box("TapDeck still couldn't start:\n\n%s" % e2, flags=MB_ICONERROR)
                    return
            else:
                return
        else:
            message_box("TapDeck couldn't start its server:\n\n%s\n\nIs another copy of TapDeck (or another program) "
                        "using the port? You can change the port in data\\settings.json." % e, flags=MB_ICONERROR)
            return
    except Exception as e:  # bad settings file and the like
        message_box("TapDeck couldn't start:\n\n%s" % e, flags=MB_ICONERROR)
        return
    threading.Thread(target=srv.serve_forever, name="http", daemon=True).start()
    tray = Tray(srv, srv.server_address[1])
    server.ON_QUIT = tray.request_quit
    def _on_update(st):
        if paths.FROZEN:
            tray.notify(tr("TapDeck v%s is available") % st["latest"],
                        tr("Right-click the TapDeck tray icon and choose Update to v%s.") % st["latest"])
    server._updater().start_background(on_available=_on_update)
    if not server.settings.get("setupDone") or server.settings.get("setupResume"):  # first run or resuming after restart
        tray.open_launcher("setup")
    elif server.PORT_SWITCHED or server.HTTPS_PORT_SWITCHED:
        def _check_switched_fw():
            try:
                import netinfo
                p = int(server.settings["port"])
                hp = server.resolve_https_port()
                need_hp = bool(server._https_srv is not None or server.settings.get("phoneMicHttps") or server.HTTPS_PORT_SWITCHED)
                fw = netinfo.firewall_status(p, fresh=True, extra_port=hp if need_hp else 0)
                if not fw.get("checked") or fw.get("ok"):
                    return
                if server.PORT_SWITCHED:
                    msg = (
                        "TapDeck switched to port %d, which isn't allowed in Windows Firewall yet.\n\n"
                        "Update Windows Firewall now so your phone or tablet can connect?"
                    ) % p
                else:
                    msg = (
                        "Phone Mic switched to secure port %d because the previous port was busy, "
                        "and Windows Firewall doesn't allow it yet.\n\n"
                        "Update Windows Firewall now so your phone or tablet can connect?"
                    ) % hp
                if message_box(msg, flags=MB_YESNO | 0x30) == IDYES:
                    netinfo.allow_firewall(p, extra_port=hp, programs=[server.micfx.MicEngine._ffmpeg()])
                    tray.notify("TapDeck", "Windows Firewall updated for ports %d & %d." % (p, hp))
            except Exception as e:
                tray.notify("TapDeck", "Windows Firewall wasn't updated: %s" % e)
        threading.Thread(target=_check_switched_fw, name="fw-check", daemon=True).start()
    tray.run()
    server.stream.shutdown()  # finish a camera recording's file
    import logging
    logging.shutdown()
    os._exit(0)


if __name__ == "__main__":
    main()
