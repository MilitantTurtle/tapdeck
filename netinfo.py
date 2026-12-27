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
$port  = [string]$env:TD_FW_PORT
$port2 = [string]$env:TD_FW_PORT2
$exe   = [string]$env:TD_FW_EXE
$profs = @(Get-NetConnectionProfile | Select-Object -ExpandProperty NetworkCategory)
$hasPublic = ($profs -contains 'Public')

$rules = @(Get-NetFirewallRule -Direction Inbound -Enabled True)
$ok = $false
$ok2 = (-not $port2)
$blocked = $false
$ruleName = ''
$coversPublic = $false
$coversPublic2 = (-not $port2)

function PortMatches($lp, $want) {
    if (-not $want) { return $false }
    if ($lp -contains $want -or $lp -eq $want) { return $true }
    foreach ($item in @($lp)) {
        if ($item -match '^(\d+)-(\d+)$') {
            $w = [int]$want
            if ($w -ge [int]$Matches[1] -and $w -le [int]$Matches[2]) { return $true }
        }
    }
    return $false
}

# 1. Check inbound rules by TCP port
$pfilters = @(Get-NetFirewallPortFilter | Where-Object { $_.Protocol -eq 'TCP' })
$pById = @{}
$p2ById = @{}
foreach ($pf in $pfilters) {
    if (PortMatches $pf.LocalPort $port)  { $pById[$pf.InstanceID] = $true }
    if ($port2 -and (PortMatches $pf.LocalPort $port2)) { $p2ById[$pf.InstanceID] = $true }
}
foreach ($r in $rules) {
    $m1 = $pById.ContainsKey($r.InstanceID)
    $m2 = $port2 -and $p2ById.ContainsKey($r.InstanceID)
    if ($m1 -or $m2) {
        $pr = [string]$r.Profile
        if ($r.Action -eq 'Block') {
            $blocked = $true
        } elseif ($r.Action -eq 'Allow') {
            if ($m1) {
                $ok = $true
                if (-not $ruleName) { $ruleName = $r.DisplayName }
                if ($pr -match 'Any|Public') { $coversPublic = $true }
            }
            if ($m2) {
                $ok2 = $true
                if ($pr -match 'Any|Public') { $coversPublic2 = $true }
            }
        }
    }
}

# 2. Check inbound rules matching our executable (e.g. Windows Security Alert app rule, TCP/Any only)
if ($exe) {
    $tcpIds = @{}
    $tcp2Ids = @{}
    foreach ($pf in @(Get-NetFirewallPortFilter | Where-Object { $_.Protocol -in @('TCP','Any') })) {
        if ($pf.LocalPort -eq 'Any' -or (PortMatches $pf.LocalPort $port)) { $tcpIds[$pf.InstanceID] = $true }
        if ($port2 -and ($pf.LocalPort -eq 'Any' -or (PortMatches $pf.LocalPort $port2))) { $tcp2Ids[$pf.InstanceID] = $true }
    }
    $af = @(Get-NetFirewallApplicationFilter | Where-Object { $_.Program -and ($_.Program -ieq $exe) })
    $aById = @{}
    foreach ($a in $af) { $aById[$a.InstanceID] = $true }
    foreach ($r in $rules) {
        $e1 = $aById.ContainsKey($r.InstanceID) -and $tcpIds.ContainsKey($r.InstanceID)
        $e2 = $port2 -and $aById.ContainsKey($r.InstanceID) -and $tcp2Ids.ContainsKey($r.InstanceID)
        if ($e1 -or $e2) {
            $pr = [string]$r.Profile
            if ($r.Action -eq 'Block') {
                $blocked = $true
            } elseif ($r.Action -eq 'Allow') {
                if ($e1) {
                    $ok = $true
                    if (-not $ruleName) { $ruleName = $r.DisplayName }
                    if ($pr -match 'Any|Public') { $coversPublic = $true }
                }
                if ($e2) {
                    $ok2 = $true
                    if ($pr -match 'Any|Public') { $coversPublic2 = $true }
                }
            }
        }
    }
}

$publicWarn = ($hasPublic -and ((-not $coversPublic) -or (-not $coversPublic2)))
if ($blocked -or $publicWarn -or (-not $ok2)) { $ok = $false }
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
@{
    checked = $true
    ok = $ok
    blocked = $blocked
    publicNet = $publicWarn
    ruleName = $ruleName
} | ConvertTo-Json -Compress
"""


def firewall_status(port=8686, fresh=False, extra_port=0):
    """Read-only check (no admin needed) of whether Windows Firewall allows inbound TCP on TapDeck's port(s)."""
    port = int(port or 8686)
    extra_port = int(extra_port or 0)
    cache_key = (port, extra_port)
    now = time.monotonic()
    if not fresh and _fw_cache["res"] is not None and _fw_cache["port"] == cache_key and now - _fw_cache["t"] < 15.0:
        return dict(_fw_cache["res"])

    res = {"checked": False, "ok": False, "blocked": False, "publicNet": False, "ruleName": "", "port": port, "extraPort": extra_port}
    if os.name != "nt":
        return res
    env = dict(os.environ, TD_FW_PORT=str(port), TD_FW_PORT2=str(extra_port) if extra_port else "", TD_FW_EXE=os.path.abspath(sys.executable))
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
    _fw_cache.update(t=now, port=cache_key, res=dict(res))
    return res


class _SHELLEXECUTEINFOW(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("fMask", ctypes.c_ulong), ("hwnd", wintypes.HWND),
                ("lpVerb", wintypes.LPCWSTR), ("lpFile", wintypes.LPCWSTR), ("lpParameters", wintypes.LPCWSTR),
                ("lpDirectory", wintypes.LPCWSTR), ("nShow", ctypes.c_int), ("hInstApp", wintypes.HINSTANCE),
                ("lpIDList", ctypes.c_void_p), ("lpClass", wintypes.LPCWSTR), ("hkeyClass", wintypes.HKEY),
                ("dwHotKey", wintypes.DWORD), ("hIcon", wintypes.HANDLE), ("hProcess", wintypes.HANDLE)]


def allow_firewall(port=8686, extra_port=0):
    """Prompt once with Windows UAC to add a LAN/VPN-scoped inbound firewall rule for TapDeck's port(s)."""
    import paths

    port = int(port or 8686)
    extra_port = int(extra_port or (port + 1))
    if not (1 <= port <= 65535) or (extra_port and not (1 <= extra_port <= 65535)):
        raise ValueError("Invalid port")
    if os.name != "nt":
        raise RuntimeError("Windows Firewall rules are only supported on Windows")

    rule_name = "TapDeck (TCP %d)" % port
    ports_expr = "@('%d','%d')" % (port, extra_port) if extra_port and extra_port != port else "'%d'" % port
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
        "Get-NetFirewallRule -DisplayName 'TapDeck (TCP *)' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue; "
        "Get-NetFirewallRule -DisplayName '%s' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue; "
        "%s"
        "New-NetFirewallRule -DisplayName '%s' -Direction Inbound -Action Allow -Protocol TCP -LocalPort %s "
        "-RemoteAddress @('LocalSubnet','10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','100.64.0.0/10') "
        "-Profile Any -Description 'Allow TapDeck connections from local LAN and private VPNs only' | Out-Null"
    ) % (rule_name, unblock_ps, rule_name, ports_expr)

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
    return firewall_status(port, fresh=True, extra_port=extra_port)


# ---------------------------------------------------------------- Local self-signed TLS cert (zero external deps)
_TLS_GEN_PS = r"""
$ErrorActionPreference = 'Stop'
$certOut = $env:TD_TLS_CERT
$keyOut  = $env:TD_TLS_KEY
$sanText = $env:TD_TLS_SANS

$cert = New-SelfSignedCertificate -Subject "CN=TapDeck Local" `
    -TextExtension @("2.5.29.17={text}$sanText") `
    -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 `
    -CertStoreLocation "Cert:\CurrentUser\My" `
    -NotAfter (Get-Date).AddYears(3) -KeyExportPolicy Exportable -FriendlyName "TapDeck Local HTTPS"
try {
    $certB64 = [Convert]::ToBase64String($cert.RawData, [Base64FormattingOptions]::InsertLineBreaks)
    Set-Content -Path $certOut -Value ("-----BEGIN CERTIFICATE-----`n$certB64`n-----END CERTIFICATE-----`n") -Encoding ASCII

    $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
    $p = $rsa.ExportParameters($true)
    function DerLen([int]$n) {
        if ($n -lt 128) { return [byte[]]@([byte]$n) }
        $bs = New-Object System.Collections.Generic.List[byte]
        while ($n -gt 0) { $bs.Insert(0, [byte]($n -band 0xFF)); $n = $n -shr 8 }
        $bs.Insert(0, [byte](0x80 -bor $bs.Count))
        return $bs.ToArray()
    }
    function DerInt([byte[]]$v) {
        $i = 0; while ($i -lt ($v.Length - 1) -and $v[$i] -eq 0) { $i++ }
        $b = $v[$i..($v.Length - 1)]
        if ($b[0] -ge 0x80) { $b = [byte[]]@(0) + $b }
        return [byte[]]@(0x02) + (DerLen $b.Length) + $b
    }
    $body = (DerInt ([byte[]]@(0))) + (DerInt $p.Modulus) + (DerInt $p.Exponent) + (DerInt $p.D) + (DerInt $p.P) + (DerInt $p.Q) + (DerInt $p.DP) + (DerInt $p.DQ) + (DerInt $p.InverseQ)
    $der = [byte[]]@(0x30) + (DerLen $body.Length) + $body
    $keyB64 = [Convert]::ToBase64String($der, [Base64FormattingOptions]::InsertLineBreaks)
    Set-Content -Path $keyOut -Value ("-----BEGIN RSA PRIVATE KEY-----`n$keyB64`n-----END RSA PRIVATE KEY-----`n") -Encoding ASCII
} finally {
    Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -Force -ErrorAction SilentlyContinue
}
"""


def ensure_tls_cert(data_dir):
    """Create (or reuse) a local self-signed TLS cert+key in data_dir\\tls covering this PC's IPs & hostname."""
    tls_dir = os.path.join(data_dir, "tls")
    os.makedirs(tls_dir, exist_ok=True)
    cert_path = os.path.join(tls_dir, "cert.pem")
    key_path = os.path.join(tls_dir, "key.pem")
    sans_path = os.path.join(tls_dir, "sans.txt")

    ips = sorted({"127.0.0.1"} | {ip for _, ip in addresses() if ip and ":" not in ip})
    dns = {"localhost"}
    try:
        hn = socket.gethostname()
        if hn:
            dns.add(hn)
            dns.add(hn + ".local")
    except Exception:
        pass
    san_parts = ["DNS=" + d for d in sorted(dns)] + ["IPAddress=" + ip for ip in ips]
    san_text = "&".join(san_parts)

    if os.path.isfile(cert_path) and os.path.isfile(key_path) and os.path.isfile(sans_path):
        try:
            age = time.time() - os.path.getmtime(cert_path)
            saved = open(sans_path, "r", encoding="utf-8").read().strip()
            if saved == san_text and age < 300 * 86400:
                return cert_path, key_path
        except OSError:
            pass

    if os.name != "nt":
        raise RuntimeError("Automatic local HTTPS certificate generation requires Windows")
    env = dict(os.environ, TD_TLS_CERT=cert_path, TD_TLS_KEY=key_path, TD_TLS_SANS=san_text)
    r = subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", _TLS_GEN_PS],
        capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=20, env=env, stdin=subprocess.DEVNULL
    )
    if r.returncode != 0 or not (os.path.isfile(cert_path) and os.path.isfile(key_path)):
        err = (r.stderr or r.stdout or b"").decode("utf-8", "replace").strip().splitlines()
        raise RuntimeError((err[-1] if err else "Could not create local HTTPS certificate")[:200])
    with open(sans_path, "w", encoding="utf-8") as f:
        f.write(san_text)
    return cert_path, key_path
