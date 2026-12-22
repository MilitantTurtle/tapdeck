"""Install VB-CABLE (VB-Audio's free virtual audio cable) for TapDeck Mic, straight from VB-Audio.

TapDeck doesn't ship the driver (VB-Audio's licence doesn't allow bundling it). This finds the newest
Windows pack linked on vb-audio.com/Cable, downloads it from download.vb-audio.com, checks Windows trusts
the installer's signature and that it's signed by VB-Audio, then runs it elevated. The user answers the
Windows prompt and clicks "Install Driver"; when the installer closes, TapDeck configures the newly
installed cable (renames the stereo pair to TapDeck Feed / TapDeck Mic, disables any 16ch endpoints, and
restores Windows' previous default speakers/mic once if VB-CABLE took over) and rescans for it.
"""
import contextlib
import ctypes
import io
import json
import logging
import os
import re
import subprocess
import threading
import time
import urllib.request
import zipfile
from ctypes import HRESULT, POINTER, byref, wintypes

import nettls

log = logging.getLogger("tapdeck")

PAGE = "https://vb-audio.com/Cable/"
LINK = re.compile(r"https://download\.vb-audio\.com/Download_CABLE/VBCABLE_Driver_Pack(\d+)\.zip", re.I)
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TapDeck-setup"
SIGNERS = ("vb-audio", "burel")  # the certificate subject names VB-Audio / Vincent Burel
DRIVER = "vb-audio virtual cable"  # the "(...)" part of its device names
FEED_NAME = "TapDeck Feed"  # playback (render) endpoint: TapDeck sends mic + sounds here
MIC_NAME = "TapDeck Mic"    # recording (capture) endpoint: Discord / apps listen to this
CREATE_NO_WINDOW = 0x08000000

_DEVICE_STATE_ACTIVE = 0x1
_DEVICE_STATE_DISABLED = 0x2
_DEVICE_STATE_ACTIVE_OR_DISABLED = _DEVICE_STATE_ACTIVE | _DEVICE_STATE_DISABLED
_RPC_E_CHANGED_MODE = -2147417850  # 0x80010106
_ROLES = (0, 1, 2)  # eConsole, eMultimedia, eCommunications


def _is_vbcable_driver(name):
    """True when an adapter/driver name is the free VB-Audio Virtual Cable (including '2- VB-Audio ...')."""
    s = re.sub(r"^\d+-\s*", "", (name or "").strip().lower())
    return s == DRIVER


def cable_devices(devices):
    """The free VB-CABLE's playback side ("CABLE Input" / "TapDeck Feed") among sounddevice output names, or ""."""
    matches = []
    for n in devices.get("outputs", []):
        m = re.search(r"\(([^()]*)\)\s*$", n)
        if m and _is_vbcable_driver(m.group(1)):
            matches.append(n)
    # Newer VB-CABLE packs also add a "CABLE In 16ch" endpoint; prefer the standard stereo endpoint.
    for n in matches:
        if "16ch" not in n.lower():
            return n
    return matches[0] if matches else ""


# ---------------------------------------------------------------- Core Audio / IPolicyConfig helpers
def _com_types():
    """Lazy-import comtypes/pycaw definitions and our accurate IPolicyConfig (pycaw's copy omits bFxStore)."""
    import comtypes
    from comtypes import CLSCTX_ALL, COMMETHOD, GUID, IUnknown
    from comtypes.automation import VT_LPWSTR
    from pycaw.api.mmdeviceapi import IMMDeviceEnumerator
    from pycaw.api.mmdeviceapi.depend.structures import PROPERTYKEY, PROPVARIANT
    from pycaw.constants import CLSID_MMDeviceEnumerator

    class _IPolicyConfig(IUnknown):
        _iid_ = GUID("{f8679f50-850a-41cf-9c72-430f290290c8}")
        _methods_ = (
            COMMETHOD([], HRESULT, "GetMixFormat"),
            COMMETHOD([], HRESULT, "GetDeviceFormat"),
            COMMETHOD([], HRESULT, "ResetDeviceFormat"),
            COMMETHOD([], HRESULT, "SetDeviceFormat"),
            COMMETHOD([], HRESULT, "GetProcessingPeriod"),
            COMMETHOD([], HRESULT, "SetProcessingPeriod"),
            COMMETHOD([], HRESULT, "GetShareMode"),
            COMMETHOD([], HRESULT, "SetShareMode"),
            COMMETHOD(
                [], HRESULT, "GetPropertyValue",
                (["in"], wintypes.LPCWSTR, "pwstrDeviceId"),
                (["in"], wintypes.BOOL, "bFxStore"),
                (["in"], POINTER(PROPERTYKEY), "pKey"),
                (["out"], POINTER(PROPVARIANT), "pValue"),
            ),
            COMMETHOD(
                [], HRESULT, "SetPropertyValue",
                (["in"], wintypes.LPCWSTR, "pwstrDeviceId"),
                (["in"], wintypes.BOOL, "bFxStore"),
                (["in"], POINTER(PROPERTYKEY), "pKey"),
                (["in"], POINTER(PROPVARIANT), "pValue"),
            ),
            COMMETHOD(
                [], HRESULT, "SetDefaultEndpoint",
                (["in"], wintypes.LPCWSTR, "pwstrDeviceId"),
                (["in"], wintypes.DWORD, "role"),
            ),
            COMMETHOD(
                [], HRESULT, "SetEndpointVisibility",
                (["in"], wintypes.LPCWSTR, "pwstrDeviceId"),
                (["in"], wintypes.BOOL, "bVisible"),
            ),
        )

    return {
        "comtypes": comtypes,
        "CLSCTX_ALL": CLSCTX_ALL,
        "GUID": GUID,
        "VT_LPWSTR": VT_LPWSTR,
        "IMMDeviceEnumerator": IMMDeviceEnumerator,
        "PROPERTYKEY": PROPERTYKEY,
        "PROPVARIANT": PROPVARIANT,
        "CLSID_MMDeviceEnumerator": CLSID_MMDeviceEnumerator,
        "CLSID_PolicyConfig": GUID("{870af99c-171d-4f9e-af0d-e63df40c2bc9}"),
        "IPolicyConfig": _IPolicyConfig,
        "PKEY_DESC": PROPERTYKEY(GUID("{a45c254e-df1c-4efd-8020-67d146a850e0}"), 2),
        "PKEY_FRIENDLY": PROPERTYKEY(GUID("{a45c254e-df1c-4efd-8020-67d146a850e0}"), 14),
        "PKEY_IFACE": PROPERTYKEY(GUID("{026e516e-b814-414b-83cd-856d6fef4822}"), 2),
        "PKEY_IFACE_ALT": PROPERTYKEY(GUID("{b3f8fa53-0004-438e-9003-51a46e139bfc}"), 6),
    }


@contextlib.contextmanager
def _com_session():
    ct = _com_types()
    inited = False
    try:
        ct["comtypes"].CoInitialize()
        inited = True
    except OSError as e:
        if getattr(e, "winerror", None) != _RPC_E_CHANGED_MODE and getattr(e, "hresult", None) != _RPC_E_CHANGED_MODE:
            raise
    try:
        yield ct
    finally:
        if inited:
            ct["comtypes"].CoUninitialize()


def _read_prop(store, pkey):
    pv = None
    try:
        pv = store.GetValue(byref(pkey))
        v = pv.GetValue()
        return v if isinstance(v, str) else ""
    except Exception:
        return ""
    finally:
        if pv is not None:
            try:
                pv.clear()
            except Exception:
                pass


def _enum_vbcable(enum, ct):
    """All active or disabled endpoints belonging to the free VB-Audio Virtual Cable."""
    out = []
    for flow_name, flow_id in (("render", 0), ("capture", 1)):
        coll = enum.EnumAudioEndpoints(flow_id, _DEVICE_STATE_ACTIVE_OR_DISABLED)
        for i in range(coll.GetCount()):
            dev = coll.Item(i)
            dev_id = dev.GetId()
            state = int(dev.GetState())
            store = dev.OpenPropertyStore(0)  # STGM_READ
            desc = _read_prop(store, ct["PKEY_DESC"])
            friendly = _read_prop(store, ct["PKEY_FRIENDLY"])
            adapter = _read_prop(store, ct["PKEY_IFACE"]) or _read_prop(store, ct["PKEY_IFACE_ALT"])
            if not adapter:
                m = re.search(r"\(([^()]*)\)\s*$", friendly)
                adapter = m.group(1) if m else ""
            if _is_vbcable_driver(adapter):
                out.append({
                    "id": dev_id,
                    "flow": flow_name,
                    "state": state,
                    "desc": desc,
                    "friendly": friendly,
                })
    return out


def has_vbcable_endpoints():
    """True if Windows already has any active or disabled free VB-CABLE endpoint."""
    try:
        with _com_session() as ct:
            enum = ct["comtypes"].CoCreateInstance(
                ct["CLSID_MMDeviceEnumerator"], interface=ct["IMMDeviceEnumerator"], clsctx=ct["CLSCTX_ALL"]
            )
            return bool(_enum_vbcable(enum, ct))
    except Exception as e:
        log.debug("vbcable endpoint check failed: %s", e)
        return False


def snapshot_defaults():
    """Capture Windows' current default render/capture endpoint IDs (excluding VB-CABLE) before install."""
    snap = {"render": {}, "capture": {}}
    try:
        with _com_session() as ct:
            enum = ct["comtypes"].CoCreateInstance(
                ct["CLSID_MMDeviceEnumerator"], interface=ct["IMMDeviceEnumerator"], clsctx=ct["CLSCTX_ALL"]
            )
            vb_ids = {ep["id"] for ep in _enum_vbcable(enum, ct)}
            for flow_name, flow_id in (("render", 0), ("capture", 1)):
                for role in _ROLES:
                    try:
                        dev = enum.GetDefaultAudioEndpoint(flow_id, role)
                        dev_id = dev.GetId()
                        if dev_id and dev_id not in vb_ids:
                            snap[flow_name][str(role)] = dev_id
                    except Exception:
                        pass
    except Exception as e:
        log.warning("Couldn't snapshot default audio devices before VB-CABLE install: %s", e)
    return snap


def _set_desc(pc, ct, dev_id, new_name):
    buf = ctypes.create_unicode_buffer(new_name)
    pv = ct["PROPVARIANT"]()
    pv.vt = ct["VT_LPWSTR"]
    pv.union.pwszVal = ctypes.cast(buf, wintypes.LPWSTR)
    pc.SetPropertyValue(dev_id, False, byref(ct["PKEY_DESC"]), byref(pv))


def _restore_defaults(enum, pc, vb_ids, prev_defaults, errors):
    """Restore previous default endpoints once, ONLY where VB-CABLE currently holds the default."""
    restored = []
    if not isinstance(prev_defaults, dict):
        return restored
    for flow_name, flow_id in (("render", 0), ("capture", 1)):
        saved_flow = prev_defaults.get(flow_name)
        if not isinstance(saved_flow, dict):
            continue
        for role in _ROLES:
            target_id = saved_flow.get(str(role))
            if not target_id or target_id in vb_ids:
                continue
            try:
                cur_dev = enum.GetDefaultAudioEndpoint(flow_id, role)
                cur_id = cur_dev.GetId()
            except Exception:
                continue
            if cur_id not in vb_ids:
                continue  # VB-CABLE didn't take over this default; leave the user's choice alone
            try:
                tgt = enum.GetDevice(target_id)
                if int(tgt.GetState()) != _DEVICE_STATE_ACTIVE:
                    continue
                pc.SetDefaultEndpoint(target_id, role)
                restored.append("%s:%d" % (flow_name, role))
            except Exception as e:
                errors.append("restore %s:%d: %s" % (flow_name, role, e))
    return restored


def configure_vbcable(prev_defaults=None):
    """Configure a freshly TapDeck-installed VB-CABLE:
    - Disable any 16ch endpoints (e.g. 'CABLE In 16ch') so they don't clutter device lists.
    - Rename stock 'CABLE Input' -> 'TapDeck Feed' and 'CABLE Output' -> 'TapDeck Mic'.
    - Restore previous default playback/recording devices if VB-CABLE stole them (caller passes prev_defaults once).

    Never modifies endpoints that don't have stock VB-CABLE names.
    """
    res = {"found": False, "renamed": [], "disabled": [], "restored": [], "errors": []}
    try:
        with _com_session() as ct:
            enum = ct["comtypes"].CoCreateInstance(
                ct["CLSID_MMDeviceEnumerator"], interface=ct["IMMDeviceEnumerator"], clsctx=ct["CLSCTX_ALL"]
            )
            eps = _enum_vbcable(enum, ct)
            if not eps:
                return res
            res["found"] = True
            pc = ct["comtypes"].CoCreateInstance(
                ct["CLSID_PolicyConfig"], interface=ct["IPolicyConfig"], clsctx=ct["CLSCTX_ALL"]
            )
            vb_ids = {ep["id"] for ep in eps}

            # 1. Disable 16ch endpoints first (before restoring defaults, in case Windows defaulted to 16ch).
            has_std = False
            for ep in eps:
                desc_l = (ep["desc"] or "").strip().lower()
                if "16ch" in desc_l:
                    if ep["state"] == _DEVICE_STATE_ACTIVE:
                        try:
                            pc.SetEndpointVisibility(ep["id"], False)
                            res["disabled"].append(ep["desc"] or ep["friendly"])
                        except Exception as e:
                            res["errors"].append("disable %s: %s" % (ep["desc"], e))
                else:
                    has_std = True
            res["hasStandard"] = has_std

            # 2. Rename the standard stereo pair (only if still carrying VB-CABLE's stock names).
            for ep in eps:
                desc_l = (ep["desc"] or "").strip().lower()
                if "16ch" in desc_l:
                    continue
                want = None
                if ep["flow"] == "render" and desc_l == "cable input":
                    want = FEED_NAME
                elif ep["flow"] == "capture" and desc_l == "cable output":
                    want = MIC_NAME
                if want:
                    try:
                        _set_desc(pc, ct, ep["id"], want)
                        res["renamed"].append("%s -> %s" % (ep["desc"], want))
                    except Exception as e:
                        res["errors"].append("rename %s: %s" % (ep["desc"], e))

            # 3. Restore previous Windows defaults once if VB-CABLE took over.
            if prev_defaults and has_std:
                res["restored"] = _restore_defaults(enum, pc, vb_ids, prev_defaults, res["errors"])
    except Exception as e:
        res["errors"].append(str(e))
        log.warning("VB-CABLE post-install configuration failed: %s", e)
    return res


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
    with nettls.urlopen(req, timeout=30) as r:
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
    def __init__(self, data_dir, devices, rescan, on_installed=None, on_error=None):
        self.dir = os.path.join(data_dir, "downloads")
        self.devices, self.rescan = devices, rescan  # callables from the mic engine
        self.on_installed = on_installed
        self.on_error = on_error
        self.state = {"state": "idle", "msg": "", "device": ""}
        self.thread = None

    def _set(self, state, msg, **extra):
        self.state = dict({"state": state, "msg": msg, "device": ""}, **extra)

    def running(self):
        return bool(self.thread and self.thread.is_alive())

    def start(self):
        if self.running():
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
                cfg = None
                if has_vbcable_endpoints():
                    time.sleep(1.0)  # let Windows finish registering all endpoints and any default-device switch
                    if self.on_installed:
                        try:
                            cfg = self.on_installed()
                        except Exception as e:
                            log.warning("VB-CABLE post-install hook failed: %s", e)
                self.rescan()
                found = cable_devices(self.devices())
                if found:
                    renamed = bool(cfg and cfg.get("renamed"))
                    lead = ("VB-CABLE installed and set up as %s." % MIC_NAME) if renamed else "VB-CABLE installed."
                    self._set("done", "%s VB-Audio recommends restarting Windows so the new audio "
                                      "cable works cleanly (especially in Discord) — TapDeck will pick up right here "
                                      "when you sign back in." % lead, device=found, needsRestart=True)
                    return
                time.sleep(2)
            self._set("restart", "VB-CABLE finished installing, and Windows needs a restart before the new audio "
                                 "cable appears. TapDeck has saved your place and will pick up the setup wizard "
                                 "right here after you restart.")
        except Exception as e:
            if self.on_error:
                try:
                    self.on_error()
                except Exception:
                    pass
            self._set("error", str(e))
