"""Addresses a tablet can reach this PC on (for the tray menu and the setup wizard), plus Windows Firewall helpers."""
import ctypes
import ipaddress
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
# Rules are read through the firewall's COM interface: Get-NetFirewallRule needs administrator rights on some PCs.
# Store apps' and services' own rules don't apply to TapDeck, so they're left out.
_FW_CHECK_PS = r"""
$ErrorActionPreference = 'Stop'
$exe = [string]$env:TD_FW_EXE
$fw = New-Object -ComObject HNetCfg.FwPolicy2
$profiles = @{}
foreach ($p in 1, 2, 4) {
    $profiles["$p"] = @{ on = [bool]$fw.FirewallEnabled($p); in = [int]$fw.DefaultInboundAction($p); out = [int]$fw.DefaultOutboundAction($p) }
}
$rules = foreach ($r in $fw.Rules) {
    if (-not $r.Enabled -or ($r.Protocol -ne 6 -and $r.Protocol -ne 256)) { continue }
    $app = [string]$r.ApplicationName
    if ($app -and [Environment]::ExpandEnvironmentVariables($app) -ine $exe) { continue }
    if ($r.serviceName -or $r.LocalAppPackageId) { continue }
    @{ name = [string]$r.Name; dir = [int]$r.Direction; allow = ($r.Action -eq 1); profiles = [int64]$r.Profiles; app = [bool]$app
       lports = [string]$r.LocalPorts; rports = [string]$r.RemotePorts; laddr = [string]$r.LocalAddresses; raddr = [string]$r.RemoteAddresses }
}
$nets = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | ForEach-Object { @{ name = [string]$_.InterfaceAlias; cat = [int]$_.NetworkCategory } })
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
@{ current = [int]$fw.CurrentProfileTypes; profiles = $profiles; nets = $nets; rules = @($rules) } | ConvertTo-Json -Compress -Depth 4
"""


def _fw_port(spec, port):
    """Whether a rule's port list ("*", "8686,8687", "8000-9000") has this port."""
    for part in (spec or "*").split(","):
        lo, _, hi = part.strip().partition("-")
        if lo == "*" or lo.isdigit() and int(lo) <= port <= int(hi if hi.isdigit() else lo):
            return True
    return False


def _fw_addr(spec, ip):
    """Whether a rule's address list has this address. For remote addresses this PC's own address stands in for a
    device on the same network."""
    me = ipaddress.ip_address(ip)
    for part in (spec or "*").split(","):
        part = part.strip()
        if part == "*" or part.lower() == "localsubnet":
            return True
        try:
            lo, dash, hi = part.partition("-")
            if dash:
                if ipaddress.ip_address(lo) <= me <= ipaddress.ip_address(hi):
                    return True
            elif me in ipaddress.ip_network(part, strict=False):
                return True
        except (ValueError, TypeError):  # DNS, WINS, an IPv6 range and so on
            pass
    return False


def _fw_judge(d, ports, adapter, ip):
    """What the dumped firewall rules mean for a tablet on this adapter's network, and for TapDeck connecting out."""
    current = d.get("current") or 0
    prof = next(({0: 4, 1: 2, 2: 1}.get(n["cat"], 0) for n in d.get("nets") or [] if n["name"] == adapter), 0) or current
    bits = [b for b in (1, 2, 4) if prof & b]
    rules = d.get("rules") or []
    conf = {b: d["profiles"][str(b)] for b in (1, 2, 4)}
    ok, blocked, name = True, False, ""
    for port in ports:
        mine = [r for r in rules if r["dir"] == 1 and _fw_port(r["lports"], port) and _fw_port(r["rports"], 0)
                and _fw_addr(r["laddr"], ip) and _fw_addr(r["raddr"], ip)]
        for b in bits:
            if not conf[b]["on"]:
                continue
            if any(not r["allow"] and r["profiles"] & b for r in mine):
                ok, blocked = False, True
                continue
            hit = next((r for r in mine if r["allow"] and r["profiles"] & b), None)
            if hit:
                name = name or hit["name"]
            elif conf[b]["in"] != 1:
                ok = False
    # most PCs let every program connect out; where that's blocked, Home Assistant keys, cameras and updates need a rule
    out = [r for r in rules if r["dir"] == 2 and _fw_port(r["lports"], 0) and _fw_port(r["rports"], 0)
           and _fw_addr(r["laddr"], ip) and (r["raddr"] or "*") == "*"]
    out_blocked = any(
        conf[b]["on"] and (any(not r["allow"] and r["profiles"] & b for r in out) or
                           conf[b]["out"] != 1 and not any(r["allow"] and r["profiles"] & b for r in out))
        for b in (1, 2, 4) if (current or prof) & b)
    return {"checked": True, "ok": ok and not out_blocked, "blocked": blocked, "outBlocked": out_blocked,
            "publicNet": not ok and not blocked and prof == 4, "ruleName": name}


def firewall_status(port=8686, fresh=False, extra_port=0):
    """Read-only check (no admin needed) of whether Windows Firewall lets a tablet reach TapDeck's port(s), and lets
    TapDeck connect out. A rule for another program (such as pythonw.exe, after TapDeck became TapDeck.exe) doesn't count."""
    port = int(port or 8686)
    extra_port = int(extra_port or 0)
    cache_key = (port, extra_port)
    now = time.monotonic()
    if not fresh and _fw_cache["res"] is not None and _fw_cache["port"] == cache_key and now - _fw_cache["t"] < 15.0:
        return dict(_fw_cache["res"])

    res = {"checked": False, "ok": False, "blocked": False, "outBlocked": False, "publicNet": False, "ruleName": "",
           "port": port, "extraPort": extra_port}
    if os.name != "nt":
        return res
    try:
        r = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", _FW_CHECK_PS],
            capture_output=True, creationflags=CREATE_NO_WINDOW, timeout=12, stdin=subprocess.DEVNULL,
            env=dict(os.environ, TD_FW_EXE=_real_exe())
        )
        if r.returncode == 0 and r.stdout.strip():
            adapter, ip = addresses()[0]
            res.update(_fw_judge(json.loads(r.stdout.decode("utf-8", "replace")), [p for p in (port, extra_port) if p], adapter, ip))
    except Exception:
        pass
    _fw_cache.update(t=now, port=cache_key, res=dict(res))
    return res


def _real_exe():
    """The program Windows sees. In a .venv, python.exe and pythonw.exe only start the real one somewhere else."""
    buf = ctypes.create_unicode_buffer(32768)
    k32 = ctypes.WinDLL("kernel32")
    k32.GetModuleFileNameW.argtypes = [wintypes.HMODULE, wintypes.LPWSTR, wintypes.DWORD]
    return buf.value if k32.GetModuleFileNameW(None, buf, len(buf)) else os.path.abspath(sys.executable)


class _SHELLEXECUTEINFOW(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("fMask", ctypes.c_ulong), ("hwnd", wintypes.HWND),
                ("lpVerb", wintypes.LPCWSTR), ("lpFile", wintypes.LPCWSTR), ("lpParameters", wintypes.LPCWSTR),
                ("lpDirectory", wintypes.LPCWSTR), ("nShow", ctypes.c_int), ("hInstApp", wintypes.HINSTANCE),
                ("lpIDList", ctypes.c_void_p), ("lpClass", wintypes.LPCWSTR), ("hkeyClass", wintypes.HKEY),
                ("dwHotKey", wintypes.DWORD), ("hIcon", wintypes.HANDLE), ("hProcess", wintypes.HANDLE)]


def _fw_allow_ps(port, extra_port, programs):
    """The script that adds the rules (run as administrator)."""
    def q(p):
        return "'%s'" % p.replace("'", "''")

    exe = _real_exe()
    ports = ",".join("'%d'" % p for p in dict.fromkeys((port, extra_port)) if p)
    ps = (
        "$ErrorActionPreference = 'Stop'; "
        "foreach ($n in 'TapDeck', 'TapDeck (TCP *)') { "
        "Get-NetFirewallRule -DisplayName $n -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue }; "
        "New-NetFirewallRule -DisplayName 'TapDeck (TCP %d)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort @(%s) "
        "-RemoteAddress @('LocalSubnet','10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','100.64.0.0/10') "
        "-Profile Any -Description 'Allow TapDeck connections from local LAN and private VPNs only' | Out-Null; "
    ) % (port, ports)
    # Where programs may not connect out by default, let TapDeck (and ffmpeg, for cameras) do so
    ps += (
        "if (Get-NetFirewallProfile | Where-Object { $_.DefaultOutboundAction -eq 'Block' }) { "
        "Get-NetFirewallRule -DisplayName 'TapDeck (outbound)' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue; "
        "foreach ($p in @(%s)) { New-NetFirewallRule -DisplayName 'TapDeck (outbound)' -Direction Outbound -Action Allow -Program $p "
        "-Profile Any -Description 'Lets TapDeck reach Home Assistant, cameras and updates' | Out-Null } }; "
    ) % ",".join(q(p) for p in [exe] + [os.path.abspath(p) for p in programs if p])
    # Clear the blocks Windows adds when its own question is declined, for TapDeck.exe only (never generic pythonw.exe)
    if os.path.basename(exe).lower() == "tapdeck.exe":
        ps += (
            "$names = (New-Object -ComObject HNetCfg.FwPolicy2).Rules | Where-Object { $_.Action -eq 0 -and $_.ApplicationName -ieq %s } | "
            "ForEach-Object { $_.Name } | Select-Object -Unique; "
            "foreach ($n in $names) { Get-NetFirewallRule -DisplayName ([WildcardPattern]::Escape($n)) -ErrorAction SilentlyContinue | "
            "Where-Object { $_.Action -eq 'Block' -and ($_ | Get-NetFirewallApplicationFilter).Program -ieq %s } | "
            "Remove-NetFirewallRule -ErrorAction SilentlyContinue }; "
        ) % (q(exe), q(exe))
    return ps + "exit 0"


def allow_firewall(port=8686, extra_port=0, programs=()):
    """Prompt once with Windows UAC to add a LAN/VPN-scoped inbound firewall rule for TapDeck's port(s), and where Windows
    blocks programs from connecting out, a rule that lets TapDeck and these other programs do so."""
    port = int(port or 8686)
    extra_port = int(extra_port or (port + 1))
    if not (1 <= port <= 65535) or (extra_port and not (1 <= extra_port <= 65535)):
        raise ValueError("Invalid port")
    if os.name != "nt":
        raise RuntimeError("Windows Firewall rules are only supported on Windows")
    ps = _fw_allow_ps(port, extra_port, programs)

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
        kernel32.WaitForSingleObject(info.hProcess, 40000)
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
