"""Install VB-CABLE (VB-Audio's free virtual audio cable) for TapDeck Mic, straight from VB-Audio.

TapDeck doesn't ship the driver (VB-Audio's licence doesn't allow bundling it). This finds the newest
Windows pack linked on vb-audio.com/Cable, downloads it from download.vb-audio.com, checks Windows trusts
the installer's signature and that it's signed by VB-Audio, then runs it elevated. The user answers the
Windows prompt and clicks "Install Driver"; when the installer closes, TapDeck looks for the new device.
"""
import ctypes
import io
import json
import os
import re
import subprocess
import threading
import time
import urllib.request
import zipfile
from ctypes import wintypes

PAGE = "https://vb-audio.com/Cable/"
LINK = re.compile(r"https://download\.vb-audio\.com/Download_CABLE/VBCABLE_Driver_Pack(\d+)\.zip", re.I)
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TapDeck-setup"
SIGNERS = ("vb-audio", "burel")  # the certificate subject names VB-Audio / Vincent Burel
DRIVER = "vb-audio virtual cable"  # the "(...)" part of its device names
CREATE_NO_WINDOW = 0x08000000


def cable_devices(devices):
    """The free VB-CABLE's playback side ("CABLE Input") among sounddevice output names, or ""."""
    matches = []
    for n in devices.get("outputs", []):
        m = re.search(r"\(([^()]*)\)\s*$", n)
        if m and m.group(1).strip().lower() == DRIVER:
            matches.append(n)
    # Newer VB-CABLE packs also add a "CABLE In 16ch" endpoint; prefer the standard stereo "CABLE Input".
    for n in matches:
        if "16ch" not in n.lower():
            return n
    return matches[0] if matches else ""


class _SHELLEXECUTEINFOW(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("fMask", ctypes.c_ulong), ("hwnd", wintypes.HWND),
                ("lpVerb", wintypes.LPCWSTR), ("lpFile", wintypes.LPCWSTR), ("lpParameters", wintypes.LPCWSTR),
                ("lpDirectory", wintypes.LPCWSTR), ("nShow", ctypes.c_int), ("hInstApp", wintypes.HINSTANCE),
                ("lpIDList", ctypes.c_void_p), ("lpClass", wintypes.LPCWSTR), ("hkeyClass", wintypes.HKEY),
                ("dwHotKey", wintypes.DWORD), ("hIconOrMonitor", wintypes.HANDLE), ("hProcess", wintypes.HANDLE)]


_shell32 = ctypes.WinDLL("shell32", use_last_error=True)
_kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
_shell32.ShellExecuteExW.argtypes = [ctypes.POINTER(_SHELLEXECUTEINFOW)]
_shell32.ShellExecuteExW.restype = wintypes.BOOL
_kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
_kernel32.CloseHandle.argtypes = [wintypes.HANDLE]


def _run_elevated_and_wait(exe, folder, timeout=1800):
    """Run exe as administrator (Windows asks the user) and wait for it to close."""
    info = _SHELLEXECUTEINFOW(cbSize=ctypes.sizeof(_SHELLEXECUTEINFOW), fMask=0x40,  # SEE_MASK_NOCLOSEPROCESS
                              lpVerb="runas", lpFile=exe, lpDirectory=folder, nShow=1)
    if not _shell32.ShellExecuteExW(ctypes.byref(info)):
        err = ctypes.get_last_error()
        if err == 1223:  # ERROR_CANCELLED
            raise RuntimeError("The Windows prompt was declined, so VB-CABLE wasn't installed")
        raise RuntimeError("Couldn't start the VB-CABLE installer (Windows error %d)" % err)
    if info.hProcess:
        _kernel32.WaitForSingleObject(info.hProcess, timeout * 1000)
        _kernel32.CloseHandle(info.hProcess)


def _get(url, limit=30 * 1024 * 1024):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read(limit + 1)
    if len(data) > limit:
        raise RuntimeError("The download was bigger than expected")
    return data


def _signature(path):
    ps = ("$s = Get-AuthenticodeSignature -LiteralPath '%s'; "
          "@{status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject} | ConvertTo-Json -Compress"
          % path.replace("'", "''"))
    r = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True,
                       text=True, timeout=60, creationflags=CREATE_NO_WINDOW)
    try:
        return json.loads(r.stdout.strip() or "{}")
    except ValueError:
        return {}


class Installer:
    def __init__(self, data_dir, devices, rescan):
        self.dir = os.path.join(data_dir, "downloads")
        self.devices, self.rescan = devices, rescan  # callables from the mic engine
        self.state = {"state": "idle", "msg": "", "device": ""}
        self.thread = None

    def _set(self, state, msg, **extra):
        self.state = dict({"state": state, "msg": msg, "device": ""}, **extra)

    def start(self):
        if self.thread and self.thread.is_alive():
            return
        self.thread = threading.Thread(target=self._run, name="vbcable", daemon=True)
        self.thread.start()

    def _run(self):
        try:
            self._set("finding", "Finding the latest VB-CABLE on vb-audio.com…")
            html = _get(PAGE, 5 * 1024 * 1024).decode("utf-8", "replace")
            packs = sorted(set((int(n), m.group(0)) for m in LINK.finditer(html) for n in [m.group(1)]))
            if not packs:
                raise RuntimeError("Couldn't find the VB-CABLE download on vb-audio.com. Get it from "
                                   "https://vb-audio.com/Cable/ and run VBCABLE_Setup_x64.exe yourself")
            num, url = packs[-1]
            self._set("downloading", "Downloading VB-CABLE (pack %d) from download.vb-audio.com…" % num)
            blob = _get(url)
            folder = os.path.join(self.dir, "VBCABLE_Driver_Pack%d" % num)
            os.makedirs(folder, exist_ok=True)
            with zipfile.ZipFile(io.BytesIO(blob)) as z:
                for name in z.namelist():
                    target = os.path.normpath(os.path.join(folder, name))
                    if not target.startswith(folder + os.sep):
                        raise RuntimeError("The VB-CABLE download looks wrong; not installing it")
                    if name.endswith("/"):
                        os.makedirs(target, exist_ok=True)
                    else:
                        os.makedirs(os.path.dirname(target), exist_ok=True)
                        with open(target, "wb") as f:
                            f.write(z.read(name))
            exe = "VBCABLE_Setup_x64.exe" if os.environ.get("PROCESSOR_ARCHITECTURE", "").endswith("64") or \
                os.environ.get("PROCESSOR_ARCHITEW6432") else "VBCABLE_Setup.exe"
            exe = os.path.join(folder, exe)
            if not os.path.isfile(exe):
                raise RuntimeError("The VB-CABLE download didn't contain its installer")
            self._set("verifying", "Checking the installer is signed by VB-Audio…")
            sig = _signature(exe)
            subject = (sig.get("subject") or "").lower()
            if sig.get("status") != "Valid" or not any(s in subject for s in SIGNERS):
                raise RuntimeError("The VB-CABLE installer's signature didn't check out (%s), so TapDeck won't run it"
                                   % (sig.get("status") or "unknown"))
            self._set("installing", 'Windows will ask whether to let the installer make changes: choose Yes. '
                                    'Then click "Install Driver". VB-CABLE needs a Windows restart afterwards — '
                                    'TapDeck has saved your place and will pick up the wizard after you restart.')
            _run_elevated_and_wait(exe, folder)
            self._set("checking", "Looking for the new cable…")
            for _ in range(6):
                self.rescan()
                found = cable_devices(self.devices())
                if found:
                    self._set("done", "VB-CABLE installed. VB-Audio recommends restarting Windows so the new audio "
                                      "cable works cleanly (especially in Discord) — TapDeck will pick up right here "
                                      "when you sign back in.", device=found, needsRestart=True)
                    return
                time.sleep(2)
            self._set("restart", "VB-CABLE finished installing, and Windows needs a restart before the new audio "
                                 "cable appears. TapDeck has saved your place and will pick up the setup wizard "
                                 "right here after you restart.")
        except Exception as e:
            self._set("error", str(e))
