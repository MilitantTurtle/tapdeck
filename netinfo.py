"""Addresses a tablet can reach this PC on (for the tray menu and the setup wizard), plus Windows Firewall helpers."""
import ctypes
import json
import os
import re
import socket
import subprocess
import sys
import time
from ctypes import wintypes

CREATE_NO_WINDOW = 0x08000000
_fw_cache = {"t": 0.0, "port": 0, "res": None}


# Adapters a tablet can't reach the PC through (outbound VPNs, virtual switches) are left out; overlay
# networks a tablet can join (ZeroTier, Tailscale) are listed after the real LAN.
_SKIP = re.compile(r"mullvad|wireguard|openvpn|nordlynx|proton|wintun|\btun\b|vethernet|virtualbox|vmware|hyper-v|loopback", re.I)
_OVERLAY = re.compile(r"zerotier|tailscale|hamachi|netbird", re.I)


def addresses():
    """[(adapter, ip)] other devices can use, best first: real LAN adapters, then overlay networks."""
    import psutil
    up = psutil.net_if_stats()
    found = []
    for name, addrs in psutil.net_if_addrs().items():
        if name in up and not up[name].isup or _SKIP.search(name):
            continue
        for a in addrs:
            if a.family == socket.AF_INET and not a.address.startswith(("127.", "169.254.")):
                found.append((1 if _OVERLAY.search(name) else 0, name, a.address))
    found.sort(key=lambda x: x[0])
    if not found:  # fall back to the interface used for the default route
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("10.255.255.255", 1))  # no packet is sent
            found = [(0, "default", s.getsockname()[0])]
        except OSError:
            found = [(0, "this PC", "127.0.0.1")]
        finally:
            s.close()
    return [(n, ip) for _, n, ip in found]


# ---------------------------------------------------------------- Windows Defender Firewall helpers
_FW_CHECK_PS = r"""
$ErrorActionPreference = 'SilentlyContinue'
$port = [string]$env:TD_FW_PORT
$exe  = [string]$env:TD_FW_EXE
$profs = @(Get-NetConnectionProfile | Select-Object -ExpandProperty NetworkCategory)
$hasPublic = ($profs -contains 'Public')

$rules = @(Get-NetFirewallRule -Direction Inbound -Enabled True)
$ok = $false
$blocked = $false
$ruleName = ''
$coversPublic = $false

# 1. Check inbound rules by TCP port
$pfilters = @(Get-NetFirewallPortFilter | Where-Object { $_.Protocol -eq 'TCP' -and ($_.LocalPort -contains $port) })
$pById = @{}
foreach ($pf in $pfilters) { $pById[$pf.InstanceID] = $true }
foreach ($r in $rules) {
    if ($pById.ContainsKey($r.InstanceID)) {
        $pr = [string]$r.Profile
        if ($r.Action -eq 'Block') {
            $blocked = $true
        } elseif ($r.Action -eq 'Allow') {
            $ok = $true
            if (-not $ruleName) { $ruleName = $r.DisplayName }
            if ($pr -match 'Any|Public') { $coversPublic = $true }
        }
    }
}

# 2. Check inbound rules matching our executable (e.g. Windows Security Alert app rule, TCP/Any only)
if ($exe) {
    $tcpIds = @{}
    foreach ($pf in @(Get-NetFirewallPortFilter | Where-Object { $_.Protocol -in @('TCP','Any') -and ($_.LocalPort -eq 'Any' -or $_.LocalPort -contains $port) })) {
        $tcpIds[$pf.InstanceID] = $true
    }
    $af = @(Get-NetFirewallApplicationFilter | Where-Object { $_.Program -and ($_.Program -ieq $exe) })
    $aById = @{}
    foreach ($a in $af) { $aById[$a.InstanceID] = $true }
    foreach ($r in $rules) {
        if ($aById.ContainsKey($r.InstanceID) -and $tcpIds.ContainsKey($r.InstanceID)) {
            $pr = [string]$r.Profile
            if ($r.Action -eq 'Block') {
                $blocked = $true
            } elseif ($r.Action -eq 'Allow') {
                $ok = $true
                if (-not $ruleName) { $ruleName = $r.DisplayName }
                if ($pr -match 'Any|Public') { $coversPublic = $true }
            }
        }
    }
}

$publicWarn = ($hasPublic -and -not $coversPublic)
if ($blocked -or $publicWarn) { $ok = $false }
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
@{
    checked = $true
    ok = $ok
    blocked = $blocked
    publicNet = $publicWarn
    ruleName = $ruleName
} | ConvertTo-Json -Compress
"""


def firewall_status(port=8686, fresh=False):
    """Read-only check (no admin needed) of whether Windows Firewall allows inbound TCP on TapDeck's port."""
    port = int(port or 8686)
    now = time.monotonic()
    if not fresh and _fw_cache["res"] is not None and _fw_cache["port"] == port and now - _fw_cache["t"] < 15.0:
        return dict(_fw_cache["res"])

    res = {"checked": False, "ok": False, "blocked": False, "publicNet": False, "ruleName": "", "port": port}
    if os.name != "nt":
        return res
    env = dict(os.environ, TD_FW_PORT=str(port), TD_FW_EXE=os.path.abspath(sys.executable))
    try:
        r = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", _FW_CHECK_PS],
            capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=12, env=env, stdin=subprocess.DEVNULL
        )
        if r.returncode == 0 and r.stdout:
            data = json.loads(r.stdout.decode("utf-8", "replace").strip() or "{}")
            res.update({
                "checked": bool(data.get("checked", True)),
                "ok": bool(data.get("ok")),
                "blocked": bool(data.get("blocked")),
                "publicNet": bool(data.get("publicNet")),
                "ruleName": str(data.get("ruleName") or ""),
            })
    except Exception:
        pass
    _fw_cache.update(t=now, port=port, res=dict(res))
    return res


class _SHELLEXECUTEINFOW(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("fMask", ctypes.c_ulong), ("hwnd", wintypes.HWND),
                ("lpVerb", wintypes.LPCWSTR), ("lpFile", wintypes.LPCWSTR), ("lpParameters", wintypes.LPCWSTR),
                ("lpDirectory", wintypes.LPCWSTR), ("nShow", ctypes.c_int), ("hInstApp", wintypes.HINSTANCE),
                ("lpIDList", ctypes.c_void_p), ("lpClass", wintypes.LPCWSTR), ("hkeyClass", wintypes.HKEY),
                ("dwHotKey", wintypes.DWORD), ("hIcon", wintypes.HANDLE), ("hProcess", wintypes.HANDLE)]


def allow_firewall(port=8686):
    """Prompt once with Windows UAC to add a LAN/VPN-scoped inbound firewall rule for TapDeck's port."""
    import paths

    port = int(port or 8686)
    if not (1 <= port <= 65535):
        raise ValueError("Invalid port")
    if os.name != "nt":
        raise RuntimeError("Windows Firewall rules are only supported on Windows")

    rule_name = "TapDeck (TCP %d)" % port
    # Only clear accidental auto-block rules for the frozen TapDeck.exe (never generic pythonw.exe)
    unblock_ps = ""
    if paths.FROZEN and os.path.basename(sys.executable).lower() == "tapdeck.exe":
        exe_esc = os.path.abspath(sys.executable).replace("'", "''")
        unblock_ps = (
            "$af = Get-NetFirewallApplicationFilter | Where-Object { $_.Program -ieq '%s' }; "
            "foreach ($a in $af) { Get-NetFirewallRule -InstanceID $a.InstanceID -ErrorAction SilentlyContinue | "
            "Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' } | Remove-NetFirewallRule -ErrorAction SilentlyContinue }; "
        ) % exe_esc

    ps = (
        "$ErrorActionPreference = 'Stop'; "
        "Get-NetFirewallRule -DisplayName 'TapDeck' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue; "
        "Get-NetFirewallRule -DisplayName '%s' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue; "
        "%s"
        "New-NetFirewallRule -DisplayName '%s' -Direction Inbound -Action Allow -Protocol TCP -LocalPort %d "
        "-RemoteAddress @('LocalSubnet','10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','100.64.0.0/10') "
        "-Profile Any -Description 'Allow TapDeck connections from local LAN and private VPNs only' | Out-Null"
    ) % (rule_name, unblock_ps, rule_name, port)

    shell32 = ctypes.WinDLL("shell32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    shell32.ShellExecuteExW.argtypes = [ctypes.POINTER(_SHELLEXECUTEINFOW)]
    shell32.ShellExecuteExW.restype = wintypes.BOOL
    kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

    params = '-NoProfile -ExecutionPolicy Bypass -Command "%s"' % ps.replace('"', '\\"')
    info = _SHELLEXECUTEINFOW(
        cbSize=ctypes.sizeof(_SHELLEXECUTEINFOW),
        fMask=0x40,  # SEE_MASK_NOCLOSEPROCESS
        lpVerb="runas",
        lpFile="powershell.exe",
        lpParameters=params,
        nShow=0,     # SW_HIDE
    )
    if not shell32.ShellExecuteExW(ctypes.byref(info)):
        err = ctypes.get_last_error()
        if err == 1223:  # ERROR_CANCELLED
            raise RuntimeError("Windows administrator prompt was declined, so no firewall rule was added")
        raise OSError(err, "Could not start the firewall prompt")
    exit_code = wintypes.DWORD(1)
    try:
        kernel32.WaitForSingleObject(info.hProcess, 30000)
        kernel32.GetExitCodeProcess(info.hProcess, ctypes.byref(exit_code))
    finally:
        kernel32.CloseHandle(info.hProcess)
    _fw_cache["t"] = 0.0
    if exit_code.value != 0:
        raise RuntimeError("Windows Firewall rule could not be created (code %d)" % exit_code.value)
    return firewall_status(port, fresh=True)
