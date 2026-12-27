"""First-run config. Copied to data/config.json once; after that the iPad edits that file."""


def b(id, label, icon, action, live=None, color=None, glow=None):
    d = {"id": id, "label": label, "icon": icon, "action": action}
    if live:
        d["live"] = live
    if color:
        d["color"] = color
    if glow:
        d["glow"] = glow
    return d


def svg(name):
    return {"type": "svg", "value": name}


def bi(name):
    return {"type": "builtin", "name": name}


def ha(entity, service="toggle"):
    return {"type": "ha", "entity": entity, "service": service}


def pad(buttons, n=15):
    return buttons + [None] * (n - len(buttons))


DEFAULT_CONFIG = {
    "version": 1,
    "theme": {
        "preset": "silver",
        "custom": {"c1": "#dfe3e8", "c2": "#9aa3ad", "c3": "#5d6670", "angle": 160},
        "accent": "#22a6c9",
        "buttonStyle": "metal",
        "cols": 5,
        "rows": 3,
        "showStats": True,
        "showLabels": True,
        "sleepSec": 0,
        "sleepWithMonitors": False,
    },
    "pages": [
        {"id": "pc", "name": "PC", "buttons": pad([
            b("b1", "Play / Pause", svg("playpause"), bi("play_pause")),
            b("b2", "Previous", svg("prev"), bi("prev")),
            b("b3", "Next", svg("next"), bi("next")),
            b("b4", "Volume -", svg("voldown"), bi("vol_down"), live="vol"),
            b("b5", "Volume +", svg("volup"), bi("vol_up"), live="vol"),
            b("b6", "Speakers", svg("speaker"), bi("mute"), live="vol"),
            b("b7", "Microphone", svg("mic"), bi("mic")),
            b("b8", "Keep on top", svg("pin"), bi("topmost"), live="fg"),
            b("b9", "Unpin all", svg("unpin"), bi("unpin_all")),
            b("b10", "Lock PC", svg("lock"), bi("lock")),
            b("b11", "Show desktop", svg("desktop"), bi("show_desktop")),
            b("b12", "Task Manager", svg("pulse"), bi("task_manager"), live="cpu"),
            b("b13", "TaskDeck Manager", svg("window"), bi("taskdeck_manager")),
            b("b14", "Snip", svg("crop"), {"type": "hotkey", "keys": "win+shift+s"}),
            b("b15", "Monitors off", svg("moon"), bi("monitors_off")),
        ])},
        # Home Assistant keys are added from the iPad once a token is set (long-press an empty slot).
        {"id": "home", "name": "Home", "buttons": pad([])},
        {"id": "apps", "name": "Apps", "buttons": pad([])},
        # Sounds are added in the mixer (tray > Mic & Soundboard), then "Put new sounds on the deck" fills this page.
        {"id": "sounds", "name": "Soundboard", "buttons": pad([None] * 12 + [
            b("snd-mic", "TapDeck Mic", svg("wave"), bi("mic_on")),
            b("snd-fx", "Mic effects", svg("sparkle"), bi("mic_fx")),
            b("snd-stop", "Stop sounds", svg("stop"), bi("stop_sounds")),
        ])},
        {"id": "pad", "name": "Mouse & Keyboard", "kind": "pad", "buttons": []},
    ],
}

DEFAULT_SETTINGS = {
    "port": 8686,
    "bind": "0.0.0.0",
    # Only these networks may use the deck: private (LAN/VPN) ranges and this PC.
    # 100.64.0.0/10 is what Tailscale gives out.
    "allow": ["192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12", "127.0.0.0/8", "100.64.0.0/10"],
    "haUrl": "",
    "haToken": "",
    # Home Assistant entities that can never be shown or controlled from the deck, e.g. ["switch.pc_power"].
    "haBlocklist": [],
    "hosts": [],  # other names TapDeck is opened by, such as a reverse proxy's
    "statsSource": "auto",
    # Optional: folder of a VRAM Cleaner install (VramCleaner.ps1) to enable its keys. Empty = hidden.
    "vramCleaner": "",
    # Parts of the setup wizard that were skipped, so Setup can offer them later (ids: SETUP_PARTS in server.py).
    "setupSkipped": [],
    # Optional password lock (PBKDF2 hash + random HMAC secret; set in Settings > Password).
    # Empty = no password; localhost (this PC) never needs it.
    "passwordHash": "",
    "authSecret": "",
    # Local HTTPS listener (default port + 1, auto-picks a free port if busy) for Phone/Tablet as Microphone.
    "phoneMicHttps": False,
    "httpsPort": 0,
}
