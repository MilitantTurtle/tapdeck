"""Addresses a tablet can reach this PC on (for the tray menu and the setup wizard)."""
import re
import socket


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
