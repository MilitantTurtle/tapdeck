"""TapDeck: a stream-deck style web panel for the iPad, served from this PC.

Run with the venv's pythonw:  .venv\\Scripts\\pythonw.exe server.py
"""
import base64
import copy
import functools
import hashlib
import hmac
import ipaddress
import json
import logging
import logging.handlers
import os
import re
import secrets
import shutil
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import dictate
import layoutmerge
import micfx
import paths
import soundpack
import onvif
import stream
import winactions as wa
from defaults import DEFAULT_CONFIG, DEFAULT_SETTINGS
from stats import Stats

ROOT = paths.APP
WEB = paths.WEB
DATA = paths.DATA  # data\ next to the code, or %LOCALAPPDATA%\TapDeck for TapDeck.exe (see paths.py)
ICONS = os.path.join(DATA, "icons")
CONFIG_PATH = os.path.join(DATA, "config.json")
SETTINGS_PATH = os.path.join(DATA, "settings.json")
os.makedirs(ICONS, exist_ok=True)

log = logging.getLogger("tapdeck")
log.setLevel(logging.INFO)
_h = logging.handlers.RotatingFileHandler(os.path.join(DATA, "tapdeck.log"), maxBytes=512 * 1024, backupCount=2,
                                          encoding="utf-8")
_h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
log.addHandler(_h)
if sys.stdout:
    log.addHandler(logging.StreamHandler(sys.stdout))

_file_lock = threading.Lock()


def load_json(path, default):
    if not os.path.exists(path):
        save_json(path, default)
        return copy.deepcopy(default)
    for p in (path, path + ".bak"):
        try:
            with open(p, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict) or not all(isinstance(data.get(k), type(default[k])) for k in ("pages", "theme") if k in default):
                raise ValueError("it isn't complete")
        except (OSError, ValueError) as e:  # not JSON (cut short by a power cut, say)
            log.error("Can't read %s: %s", os.path.basename(p), e)
            continue
        if p != path:
            log.error("Using the previous %s instead", os.path.basename(path))
            _keep_damaged(path)
            save_json(path, data)
        return data
    log.error("Starting with a fresh %s", os.path.basename(path))
    _keep_damaged(path)
    save_json(path, default)
    return copy.deepcopy(default)


def _keep_damaged(path):
    """Set a file that can't be read aside, for repairing it by hand."""
    try:
        os.replace(path, path + ".damaged")
    except OSError as e:
        log.warning("Couldn't set %s aside: %s", os.path.basename(path), e)


def save_json(path, data, backup=False):
    with _file_lock:
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())  # on the disk before it replaces the old one
        if backup and os.path.exists(path):  # a copy, so there's never a moment without the file
            shutil.copyfile(path, path + ".bak.tmp")
            os.replace(path + ".bak.tmp", path + ".bak")
        os.replace(tmp, path)


FIRST_RUN = not os.path.exists(CONFIG_PATH)
settings = load_json(SETTINGS_PATH, DEFAULT_SETTINGS)
for k, v in DEFAULT_SETTINGS.items():
    settings.setdefault(k, v)
if settings["allow"] == ["192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12", "127.0.0.0/8"]:  # the list before 1.1.22, never changed
    settings["allow"] = list(DEFAULT_SETTINGS["allow"])  # adds Tailscale
    save_json(SETTINGS_PATH, settings, backup=True)
if "setupDone" not in settings:  # installs from before the setup wizard count as set up
    settings["setupDone"] = not FIRST_RUN
    save_json(SETTINGS_PATH, settings, backup=True)
config = load_json(CONFIG_PATH, DEFAULT_CONFIG)
config_lock = threading.RLock()  # held while the layout is changed and saved
LAST_TABLET = {}  # the last device (not this PC) that opened the deck, for the setup wizard
MONITOR_ON = True  # updated by tray.py via Win32 GUID_CONSOLE_DISPLAY_STATE notifications


def set_monitors_on(on):
    global MONITOR_ON
    on = bool(on)
    if on != MONITOR_ON:
        MONITOR_ON = on
        log.info("PC monitors %s", "on" if on else "off")
# Bumped on every save; open decks compare it while polling and reload when another device changed something.
config_rev = int(time.time() * 1000)
stats = Stats()
stats.source_pref = settings.get("statsSource", "auto")
ALLOW = [ipaddress.ip_network(n, strict=False) for n in settings["allow"]]
# Entities that can never be shown or controlled, whatever the config says.
HA_BLOCKLIST = {str(e).strip().lower() for e in settings.get("haBlocklist") or []}


def ha_blocked(entity):
    """Whether this names a blocked entity, however it's written (Home Assistant ignores case and takes lists)."""
    return any(e.strip().lower() in HA_BLOCKLIST for e in str(entity or "").split(","))


# ---------------------------------------------------------------- optional password auth
AUTH_COOKIE = "td_auth"
AUTH_MAX_AGE = 365 * 24 * 3600  # 1 year cookie/token lifetime
_AUTH_ITERS = 260000
_auth_lock = threading.Lock()
_auth_fails = {}  # ip -> [monotonic timestamps]


def has_password():
    return bool(settings.get("passwordHash"))


def _hash_password(pw):
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), salt, _AUTH_ITERS)
    return "pbkdf2$%d$%s$%s" % (_AUTH_ITERS, salt.hex(), dk.hex())


def _verify_password(pw):
    stored = str(settings.get("passwordHash") or "")
    parts = stored.split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2":
        return False
    try:
        iters = int(parts[1])
        salt = bytes.fromhex(parts[2])
        want = bytes.fromhex(parts[3])
    except ValueError:
        return False
    got = hashlib.pbkdf2_hmac("sha256", str(pw or "").encode("utf-8"), salt, iters)
    return hmac.compare_digest(got, want)


def _auth_secret():
    sec = str(settings.get("authSecret") or "")
    if len(sec) < 32:
        sec = secrets.token_hex(32)
        settings["authSecret"] = sec
        save_json(SETTINGS_PATH, settings, backup=True)
    return sec


def _make_token():
    ts = str(int(time.time()))
    sig = hmac.new(bytes.fromhex(_auth_secret()), ("td1:" + ts).encode("ascii"), "sha256").hexdigest()
    return ts + "." + sig


def _verify_token(tok):
    if not tok or "." not in tok:
        return False
    sec = str(settings.get("authSecret") or "")
    if len(sec) < 32:
        return False
    ts_s, sig = tok.split(".", 1)
    try:
        ts = int(ts_s)
    except ValueError:
        return False
    age = time.time() - ts
    if age < -300 or age > AUTH_MAX_AGE:
        return False
    try:
        want = hmac.new(bytes.fromhex(sec), ("td1:" + ts_s).encode("ascii"), "sha256").hexdigest()
    except ValueError:
        return False
    return hmac.compare_digest(sig, want)


def _cookie_get(header, name):
    for part in str(header or "").split(";"):
        k, sep, v = part.strip().partition("=")
        if sep and k.strip() == name:
            return v.strip()
    return ""


def _cookie_header(tok, remember=True):
    if not tok:
        return "%s=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" % AUTH_COOKIE
    base = "%s=%s; Path=/; HttpOnly; SameSite=Lax" % (AUTH_COOKIE, tok)
    return (base + "; Max-Age=%d" % AUTH_MAX_AGE) if remember else base


def is_local_ip(addr):
    try:
        ip = ipaddress.ip_address(addr)
        if ip.version == 6 and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        return ip.is_loopback
    except ValueError:
        return False


def _auth_wait(ip):
    """Seconds this IP must wait after too many wrong passwords, or 0."""
    now = time.monotonic()
    with _auth_lock:
        hist = [t for t in _auth_fails.get(ip, []) if now - t < 60]
        if hist:
            _auth_fails[ip] = hist
        else:
            _auth_fails.pop(ip, None)
        if len(hist) >= 5:
            wait = 30 - (now - hist[-1])
            if wait > 0:
                return int(wait) + 1
            _auth_fails.pop(ip, None)
    return 0


def _auth_fail(ip):
    now = time.monotonic()
    with _auth_lock:
        hist = [t for t in _auth_fails.get(ip, []) if now - t < 60]
        hist.append(now)
        _auth_fails[ip] = hist[-10:]


def _auth_clear_fail(ip):
    with _auth_lock:
        _auth_fails.pop(ip, None)
# TapDeck Mic + soundboard (micfx.py); settings in data/mic.json, sounds in data/sounds
mic = micfx.MicEngine(DATA)
mic.default_out = wa.default_output_name  # so the soundboard follows Windows' default speakers
dictation = dictate.Dictation(mic, DATA)  # voice typing (optional, see dictate.py)


# ---------------------------------------------------------------- Home Assistant
class HA:
    def __init__(self):
        self.cache = None
        self.cache_t = 0
        self.job = None  # the fetch under way
        self.last_err = None
        self.lock = threading.Lock()

    def ready(self):
        return bool(settings.get("haUrl") and settings.get("haToken"))

    def req(self, method, path, body=None, timeout=5):
        if not self.ready():
            raise RuntimeError("Home Assistant isn't set up (Settings > Home Assistant)")
        url = settings["haUrl"].rstrip("/") + path
        data = json.dumps(body).encode() if body is not None else None
        r = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": "Bearer " + settings["haToken"], "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(r, timeout=timeout) as resp:
                return json.loads(resp.read() or b"null")
        except urllib.error.HTTPError as e:
            if e.code == 401:
                raise RuntimeError("Home Assistant rejected the token")
            raise RuntimeError("Home Assistant said %d" % e.code)
        except urllib.error.URLError as e:
            raise RuntimeError("Can't reach Home Assistant (%s)" % e.reason)
        except TimeoutError:
            raise RuntimeError("Home Assistant isn't answering")

    def reset(self, forget=False):
        """Ask again next time, and ignore a fetch that started before now (forget: another address or token)."""
        with self.lock:
            self.cache_t = 0
            self.job = None
            if forget:
                self.cache = self.last_err = None

    def _fetch(self, job):
        try:
            data = {s["entity_id"]: s for s in self.req("GET", "/api/states") if s["entity_id"] not in HA_BLOCKLIST}
            job["data"] = data
        except Exception as e:
            job["err"] = str(e) or type(e).__name__
        with self.lock:
            if self.job is job:
                self.job = None
                self.last_err = job.get("err")
                if "data" in job:
                    self.cache, self.cache_t = job["data"], time.monotonic()
        job["done"].set()

    def states(self, max_age=2.0, wait=12.0):
        """Every entity's state. One fetch at a time runs in the background, and callers wait for it up to `wait`
        seconds, so a Home Assistant that hangs can't hold up the decks."""
        with self.lock:
            if self.cache is not None and time.monotonic() - self.cache_t < max_age:
                return self.cache
            job, failing = self.job, self.last_err
            if not job:
                job = self.job = {"done": threading.Event()}
                threading.Thread(target=self._fetch, args=(job,), daemon=True).start()
        job["done"].wait(wait)
        if "data" in job:
            return job["data"]
        if job.get("err") or failing or self.cache is None:
            raise RuntimeError(job.get("err") or failing or "Home Assistant isn't answering")
        return self.cache  # slow this once: the last known states

    def call(self, entity, service):
        entity = str(entity or "").strip().lower()
        if ha_blocked(entity):
            raise RuntimeError("%s is blocked on this deck" % entity)
        if not re.match(r"^[a-z0-9_]+\.[a-z0-9_]+$", entity):  # a list, or "all", could include a blocked one
            raise RuntimeError("That key needs one Home Assistant entity, such as light.desk")
        domain = entity.split(".", 1)[0]
        if service == "info":
            return None  # display-only key
        if "." in service:
            sdomain, sname = service.split(".", 1)
        else:
            sdomain, sname = domain, service
            if service == "toggle" and domain in ("button", "input_button"):
                sname = "press"
            elif service == "toggle" and domain in ("scene",):
                sname = "turn_on"
        self.req("POST", "/api/services/%s/%s" % (sdomain, sname), {"entity_id": entity}, timeout=8)
        self.reset()  # fresh state on the next poll
        return None


ha = HA()


# ---------------------------------------------------------------- actions
BUILTINS = {
    "play_pause": lambda: (wa.send_combo("playpause"), "Play / pause")[1],
    "next": lambda: (wa.send_combo("nexttrack"), "Next track")[1],
    "prev": lambda: (wa.send_combo("prevtrack"), "Previous track")[1],
    "stop_media": lambda: (wa.send_combo("stop"), "Stopped")[1],
    "vol_up": lambda: "Volume %d%%" % wa.audio("step", step=5)["vol"],
    "vol_down": lambda: "Volume %d%%" % wa.audio("step", step=-5)["vol"],
    "mute": lambda: "Speakers muted" if wa.audio("toggle")["muted"] else "Speakers on",
    "mic": lambda: "Mic muted" if wa.audio("toggle", mic=True)["muted"] else "Mic live",
    "topmost": wa.toggle_topmost,
    "unpin_all": wa.unpin_all,
    "vram_auto": lambda: wa.vram_cleaner("auto", settings.get("vramCleaner")),
    "vram_restore": lambda: wa.vram_cleaner("restore", settings.get("vramCleaner")),
    "vram_open": lambda: wa.vram_cleaner("open", settings.get("vramCleaner")),
    "lock": wa.lock_pc,
    "monitors_off": wa.monitors_off,
    "show_desktop": lambda: (wa.send_combo("win+d"), "Desktop")[1],
    "task_manager": lambda: (wa.send_combo("ctrl+shift+esc"), "Task Manager")[1],
    "taskdeck_manager": lambda: "TaskDeck Manager opens on the deck",
    "app_mixer": lambda: "Volume Mixer opens on the deck",
    "clipboard_sharer": lambda: "Clipboard opens on the deck",
    "screen_ocr": lambda: "Screen OCR opens on the deck",
    "phone_mic": lambda: "Phone / Tablet Mic opens on the deck",
    "stop_sounds": lambda: (mic.stop_sounds(), "Sounds stopped")[1],
    "mic_on": lambda: mic_toggle("enabled"),
    "mic_fx": lambda: mic_toggle("bypass"),
}


def mic_toggle(key):
    if not micfx.HAVE:
        raise RuntimeError(micfx.WHY)
    mic.update({key: not mic.s[key]})
    if key == "enabled":
        if not mic.s["enabled"]:
            return "TapDeck Mic off"
        if not mic.wait_started():
            raise RuntimeError("TapDeck Mic isn't working: %s" % (mic.err or "still starting"))
        return "TapDeck Mic on: pick it as the input in Discord"
    return "Mic effects off" if mic.s["bypass"] else "Mic effects on"


SOUND_COLORS = [("#ffcf5c", "#d98b12"), ("#5b9cf6", "#2456b8"), ("#ff8fb8", "#d63a74"), ("#6ee7c8", "#14967a"),
                ("#ff9f5a", "#d9531e"), ("#c3ef5b", "#6a9b14"), ("#8fd3ff", "#3a8fd6"), ("#ff6b6b", "#c0262d")]
MAX_PAGES = 50
MAX_KEYS = 64  # on one page, counting keys hidden past a smaller grid
SOUND_CTRL_IDS = ("snd-mic", "snd-fx", "snd-stop")
SOUND_CTRL_BUILTINS = ("mic_on", "mic_fx", "stop_sounds")


def layout_change(fn):
    """For functions that change the layout and save it: one at a time, and not while a deck is saving."""
    @functools.wraps(fn)
    def locked(*a, **k):
        with config_lock:
            return fn(*a, **k)
    return locked


def _is_sb_page(p):
    pid = str(p.get("id") or "")
    return pid == "sounds" or pid.startswith("sounds-")


def _sb_ctrl_rank(btn):
    """Return 0/1/2 for TapDeck Mic / Mic effects / Stop sounds control buttons, else -1."""
    if not btn:
        return -1
    a = btn.get("action") or {}
    if a.get("type") == "builtin" and a.get("name") in SOUND_CTRL_BUILTINS:
        return SOUND_CTRL_BUILTINS.index(a["name"])
    bid = str(btn.get("id") or "")
    if bid == "snd-mic":
        return 0
    if bid == "snd-fx":
        return 1
    if bid == "snd-stop" or bid.startswith("snd-stop-"):
        return 2
    return -1


def _page_grid(p):
    t = config["theme"]
    return int(p.get("cols") or t.get("cols", 5)), int(p.get("rows") or t.get("rows", 3))


def _fit_grid(need, cur_c, cur_r, max_c=8, max_r=5):
    """Pick a balanced (cols, rows) >= (cur_c, cur_r) up to (max_c, max_r) that holds at least `need` keys."""
    cur_c, cur_r = max(1, int(cur_c)), max(1, int(cur_r))
    max_c, max_r = max(cur_c, max_c), max(cur_r, max_r)
    if cur_c * cur_r >= need:
        return cur_c, cur_r
    best = None
    for c in range(cur_c, max_c + 1):
        for r in range(cur_r, max_r + 1):
            if c * r >= need:
                score = (c * r - need, abs(c / r - 1.6), r)
                if best is None or score < best[0]:
                    best = (score, (c, r))
    return best[1] if best else (max_c, max_r)


def _make_sound_page(index, cols, rows, first=False):
    """Create a Soundboard page (index 1 -> 'sounds'/'Soundboard', index 2+ -> 'sounds-2'/'Soundboard 2')."""
    used_ids = {p.get("id") for p in config["pages"]}
    if first and "sounds" not in used_ids:
        pid, name = "sounds", "Soundboard"
    else:
        n = max(2, index)
        while ("sounds-%d" % n) in used_ids:
            n += 1
        pid, name = "sounds-%d" % n, "Soundboard %d" % n
    total = cols * rows
    page = {"id": pid, "name": name, "buttons": [None] * total}
    t = config["theme"]
    if cols != int(t.get("cols", 5)) or rows != int(t.get("rows", 3)):
        page["cols"], page["rows"] = cols, rows
    if total >= 1:
        stop_id = "snd-stop" if first else "snd-stop-" + pid
        page["buttons"][total - 1] = {"id": stop_id, "label": "Stop sounds", "icon": {"type": "svg", "value": "stop"},
                                      "action": {"type": "builtin", "name": "stop_sounds"}}
    if first and total >= 3:
        page["buttons"][total - 2] = {"id": "snd-fx", "label": "Mic effects", "icon": {"type": "svg", "value": "sparkle"},
                                      "action": {"type": "builtin", "name": "mic_fx"}}
        page["buttons"][total - 3] = {"id": "snd-mic", "label": "TapDeck Mic", "icon": {"type": "svg", "value": "wave"},
                                      "action": {"type": "builtin", "name": "mic_on"}}
    return page


def _seed_custom_order_from_deck():
    """Seed mic.s['soundsOrder'] from the current Soundboard key layout when switching to Custom order."""
    if not micfx.HAVE or mic.s.get("soundsOrder"):
        return
    sb_files = []
    for p in config["pages"]:
        if not _is_sb_page(p):
            continue
        for b in p["buttons"]:
            if b and (b.get("action") or {}).get("type") == "sound":
                f = b["action"].get("file")
                if f and f not in sb_files:
                    sb_files.append(f)
    mic.set_sounds_order(sb_files, set_mode=False)


@layout_change
def sync_soundboard(add_new=True):
    """Manage Soundboard page(s): optionally add new sounds, apply sort order, refresh icon colours,
    and keep TapDeck Mic / Mic effects / Stop sounds pinned as the last buttons on their page(s).
    Returns (added, left, resized_grid, new_pages, updated)."""
    global config_rev
    all_sounds = mic.sounds() if micfx.HAVE else []
    sb_pages = [p for p in config["pages"] if _is_sb_page(p)]
    if not add_new and not sb_pages:
        return 0, 0, None, 0, False

    before = json.dumps(config["pages"], sort_keys=True)
    on_other_pages = set()
    for p in config["pages"]:
        if _is_sb_page(p):
            continue
        for b in p["buttons"]:
            if b and (b.get("action") or {}).get("type") == "sound":
                f = b["action"].get("file")
                if f:
                    on_other_pages.add(f)

    existing_btns = {}
    page_extras, page_ctrls = [], []
    for p in sb_pages:
        extras, ctrls = [], []
        for b in p["buttons"]:
            if not b:
                continue
            rank = _sb_ctrl_rank(b)
            if rank >= 0:
                ctrls.append((rank, len(ctrls), b))
            elif (b.get("action") or {}).get("type") == "sound":
                f = b["action"].get("file")
                if f and f not in existing_btns:
                    existing_btns[f] = b
            else:
                extras.append(b)
        ctrls.sort(key=lambda x: (x[0], x[1]))
        page_extras.append(extras)
        page_ctrls.append([x[2] for x in ctrls])

    existing_files = set(existing_btns.keys())
    if add_new:
        candidates = [s for s in all_sounds if (s["file"] in existing_files) or (s["file"] not in on_other_pages)]
    else:
        candidates = [s for s in all_sounds if s["file"] in existing_files]

    if add_new and not sb_pages and (not candidates or len(config["pages"]) >= MAX_PAGES):
        return 0, len(candidates), None, 0, False

    mode = mic.s.get("soundsOverflow", "fit") if micfx.HAVE else "fit"
    if mode not in ("fit", "page", "stop"):
        mode = "fit"

    t = config["theme"]
    def_c, def_r = int(t.get("cols", 5)), int(t.get("rows", 3))
    resized_grid, new_pages = None, 0

    if add_new and not sb_pages:
        first_c, first_r = _fit_grid(len(candidates) + 3, def_c, def_r) if mode == "fit" else (def_c, def_r)
        page = _make_sound_page(1, first_c, first_r, first=True)
        config["pages"].append(page)
        sb_pages = [page]
        page_extras = [[]]
        page_ctrls = [[b for b in page["buttons"] if b is not None]]
        if mode == "fit" and (first_c != def_c or first_r != def_r):
            resized_grid = (first_c, first_r)

    def _page_cap(i):
        c, r = _page_grid(sb_pages[i])
        return max(0, c * r - len(page_extras[i]) - len(page_ctrls[i]))

    def _total_cap():
        return sum(_page_cap(i) for i in range(len(sb_pages)))

    if add_new and mode == "fit" and len(candidates) > _total_cap() and sb_pages:
        last = sb_pages[-1]
        cur_c, cur_r = _page_grid(last)
        if cur_c < 8 or cur_r < 5:
            before_last = sum(_page_cap(i) for i in range(len(sb_pages) - 1))
            need_last = max(0, len(candidates) - before_last) + len(page_extras[-1]) + len(page_ctrls[-1])
            new_c, new_r = _fit_grid(need_last, cur_c, cur_r)
            if new_c * new_r > cur_c * cur_r:
                last["cols"], last["rows"] = new_c, new_r
                resized_grid = (new_c, new_r)

    if add_new and mode in ("fit", "page"):
        while len(candidates) > _total_cap() and len(config["pages"]) < MAX_PAGES:
            rem = len(candidates) - _total_cap()
            base_c, base_r = _page_grid(sb_pages[0]) if mode == "page" else _fit_grid(rem + 1, def_c, def_r)
            np_ = _make_sound_page(len(sb_pages) + 1, base_c, base_r, first=False)
            insert_at = config["pages"].index(sb_pages[-1]) + 1
            config["pages"].insert(insert_at, np_)
            sb_pages.append(np_)
            page_extras.append([])
            page_ctrls.append([b for b in np_["buttons"] if b is not None])
            new_pages += 1

    cap = _total_cap()
    if len(candidates) <= cap:
        placed = candidates
        left = 0
    else:
        # Never drop sounds already on the Soundboard; fill remaining slots with new ones in sort order
        keep_files = {s["file"] for s in candidates if s["file"] in existing_files}
        room_for_new = max(0, cap - len(keep_files))
        added_new = set()
        for s in candidates:
            if s["file"] not in keep_files and len(added_new) < room_for_new:
                added_new.add(s["file"])
        chosen = keep_files | added_new
        placed = [s for s in candidates if s["file"] in chosen][:cap]
        left = max(0, len(candidates) - len(placed))

    added = sum(1 for s in placed if s["file"] not in existing_files)
    # Keys that don't fit the grid any more are kept past its end, where a bigger grid shows them again
    placed_files = {s["file"] for s in placed}
    hidden = [existing_btns[s["file"]] for s in candidates if s["file"] in existing_files - placed_files]

    cursor = 0
    for i, p in enumerate(sb_pages):
        c, r = _page_grid(p)
        total = c * r
        tail = page_extras[i] + page_ctrls[i]
        sound_cap = max(0, total - len(tail))
        chunk = placed[cursor:cursor + sound_cap]
        cursor += len(chunk)
        btns = []
        for slot_idx, s in enumerate(chunk):
            ca, cb = SOUND_COLORS[slot_idx % len(SOUND_COLORS)]
            if s["file"] in existing_btns:
                btn = copy.deepcopy(existing_btns[s["file"]])
                btn["color"] = {"a": ca, "b": cb}
                if not btn.get("label"):
                    btn["label"] = s["name"]
            else:
                btn = {"id": "snd" + hashlib.sha1(s["file"].encode()).hexdigest()[:10], "label": s["name"],
                       "icon": {"type": "svg", "value": "wave"}, "color": {"a": ca, "b": cb},
                       "action": {"type": "sound", "file": s["file"]}}
            btns.append(btn)
        pad_n = max(0, total - len(btns) - len(tail))
        btns.extend([None] * pad_n)
        btns.extend(tail)
        room = MAX_KEYS - len(btns)
        btns.extend(hidden[:room])
        hidden = hidden[room:]
        p["buttons"] = btns

    after = json.dumps(config["pages"], sort_keys=True)
    updated = after != before
    if updated:
        config_rev += 1
        save_json(CONFIG_PATH, config, backup=True)
    return added, left, resized_grid, new_pages, updated


def sounds_to_deck():
    """Put every sound not yet on a key onto Soundboard page(s) and sync order, colours & control buttons."""
    return sync_soundboard(add_new=True)


def run_action(a):
    t = a.get("type")
    if t == "builtin":
        fn = BUILTINS.get(a.get("name"))
        if not fn:
            raise ValueError("Unknown built-in action")
        return fn()
    if t == "hotkey":
        wa.send_combo(a.get("keys", ""))
        return "Sent " + a.get("keys", "")
    if t == "launch":
        return wa.launch(a.get("target", ""), a.get("args", ""))
    if t == "url":
        url = a.get("url", "")
        if not re.match(r"^[a-z][a-z0-9+.-]*:", url, re.I):
            url = "https://" + url
        os.startfile(url)
        return "Opened on PC"
    if t == "ha":
        ha.call(a.get("entity", ""), a.get("service") or "toggle")
        return None
    if t == "command":
        return wa.run_powershell(a.get("cmd", ""), wait=bool(a.get("wait")))
    if t == "sound":
        return mic.play(a.get("file", ""))
    if t == "micpreset":
        if not micfx.HAVE:
            raise RuntimeError(micfx.WHY)
        return mic.apply_mic_preset(a.get("preset", ""))
    if t == "voice":
        if not micfx.HAVE:
            raise RuntimeError(micfx.WHY)
        return mic.set_voice(a.get("preset") or "off")
    if t == "dictate":  # the key's own settings ride along in the action
        return dictation.press(a.get("do"), {k: a[k] for k in dictate.PER_USE if k in a})
    if t == "macro":
        steps = a.get("steps") or []
        if not isinstance(steps, list) or not steps:
            raise ValueError("Macro has no steps")
        if len(steps) > 20:
            raise ValueError("Macro can have at most 20 steps")
        ran = 0
        for step in steps:
            if not isinstance(step, dict):
                continue
            st = step.get("type")
            if st == "delay":
                ms = max(0, min(30000, int(step.get("ms") or 0)))
                if ms:
                    time.sleep(ms / 1000.0)
                continue
            if st in ("macro", "page", "none", "stream", "screensaver", ""):
                continue
            run_action(step)
            ran += 1
        return "Macro done (%d step%s)" % (ran, "" if ran == 1 else "s")
    if t == "page":
        return None
    raise ValueError("Unknown action type '%s'" % t)


# ---------------------------------------------------------------- HTTP
MIME = {".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml",
        ".json": "application/json", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon",
        ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8"}


def lang():
    """TapDeck's own language, "en" or "de" (web/lang.js has the German); "" until someone picks one."""
    return settings.get("lang") if settings.get("lang") in ("en", "de") else ""


def web_version():
    m = 0
    for n in os.listdir(WEB):
        m = max(m, int(os.path.getmtime(os.path.join(WEB, n))))
    return str(m)


# Names only a home network or a VPN gives out. Any other name could be a website's, pointed at this PC.
LOCAL_NAMES = (".local", ".lan", ".home", ".home.arpa", ".internal", ".localdomain", ".localhost", ".fritz.box", ".ts.net")


def _hostname(url):
    try:
        return (urllib.parse.urlsplit(url).hostname or "").rstrip(".").lower()
    except ValueError:
        return ""


def extra_hosts():
    return [str(x).strip().lower() for x in settings.get("hosts") or []]


def known_host(name):
    """Whether this is a name TapDeck or Home Assistant can have at home: an IP address, a plain PC name, a home
    network or VPN name, or one listed in settings.json ("hosts")."""
    if not name:
        return False
    try:
        ipaddress.ip_address(name)
        return True
    except ValueError:
        pass
    return "." not in name or name.endswith(LOCAL_NAMES) or name in extra_hosts() or \
        name == _hostname(settings.get("haUrl") or "")


class Handler(BaseHTTPRequestHandler):
    server_version = "TapDeck"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    # ---- helpers
    def allowed(self):
        try:
            ip = ipaddress.ip_address(self.client_address[0])
            if ip.version == 6 and ip.ipv4_mapped:
                ip = ip.ipv4_mapped
            return any(ip in n for n in ALLOW)
        except ValueError:
            return False

    def is_local(self):
        return is_local_ip(self.client_address[0])

    def is_authed(self):
        if not has_password() or self.is_local():
            return True
        tok = (self.headers.get("X-TapDeck-Auth") or "").strip()
        if tok and _verify_token(tok):
            return True
        ctok = _cookie_get(self.headers.get("Cookie"), AUTH_COOKIE)
        return bool(ctok and _verify_token(ctok))

    def foreign(self):
        """Why this request looks like it was sent by some other website open in a browser here, or None.
        (Programs such as Home Assistant or the Discord button don't send an Origin.)"""
        host = (self.headers.get("Host") or "").strip().lower()
        if host and not known_host(_hostname("//" + host)):  # a website's name pointed at this PC
            return ("TapDeck doesn't know the name %s. Open it by this PC's address, or add the name to \"hosts\" in "
                    "data/settings.json" % (_hostname("//" + host) or "in that address"))
        if not self.path.startswith("/api/"):
            return None
        origin = (self.headers.get("Origin") or "").strip().lower()
        if origin:
            if urllib.parse.urlsplit(origin).netloc != host and _hostname(origin) not in extra_hosts():
                return "Not allowed from another website"
        elif (self.headers.get("Sec-Fetch-Site") or "").lower() in ("cross-site", "same-site"):
            return "Not allowed from another website"
        return None

    def send(self, code, body, ctype="application/json", headers=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.drop_body()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        if self.close_connection:
            self.send_header("Connection", "close")
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        if "Cache-Control" not in (headers or {}):
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def drop_body(self):
        """Read away a body nobody asked for: left there, it would be taken for the next request."""
        if self.got_body:
            return
        self.got_body = True
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = -1
        if self.headers.get("Transfer-Encoding") or n < 0 or n > 1024 * 1024:
            self.close_connection = True
        elif n:
            self.rfile.read(n)

    def body(self, limit=8 * 1024 * 1024):
        self.got_body = True
        if "chunked" in (self.headers.get("Transfer-Encoding") or "").lower():  # e.g. BetterDiscord's fetch
            raw = b""
            while True:
                size = int(self.rfile.readline().split(b";")[0].strip() or b"0", 16)
                if not size:
                    while self.rfile.readline().strip():  # trailers, then the blank line
                        pass
                    break
                raw += self.rfile.read(size)
                self.rfile.readline()
                if len(raw) > limit:
                    self.close_connection = True
                    raise ValueError("Too big")
            return json.loads(raw or b"{}")
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            self.close_connection = True
            raise ValueError("Too big")
        raw = self.rfile.read(n) if n else b""
        return json.loads(raw or b"{}")

    def body_file(self, limit):
        """The request's body as an open temporary file (for uploads too big to keep in memory)."""
        self.got_body = True
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > limit:
            self.close_connection = True
            raise ValueError("Too big (%d MB max)" % (limit // 1048576) if n > 0 else "Nothing was sent")
        f = tempfile.TemporaryFile()
        try:
            while n:
                part = self.rfile.read(min(n, 1024 * 1024))
                if not part:
                    self.close_connection = True
                    raise ValueError("The upload stopped halfway")
                f.write(part)
                n -= len(part)
            f.seek(0)
            return f
        except Exception:
            f.close()
            raise

    def err(self, code, msg):
        self.send(code, {"ok": False, "error": msg})

    def file(self, path, cache=None):
        ext = os.path.splitext(path)[1].lower()
        with open(path, "rb") as f:
            data = f.read()
        if path.endswith(".html"):
            data = data.replace(b"{{v}}", web_version().encode()).replace(b"{{lang}}", (lang() or "unset").encode())
        self.send(200, data, MIME.get(ext, "application/octet-stream"),
                  {"Cache-Control": cache} if cache else None)

    # ---- routing
    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def do_PUT(self):
        self.route("PUT")

    def route(self, method):
        self.got_body = False
        if not self.allowed():
            log.warning("refused %s", self.client_address[0])
            return self.err(403, "Not allowed from this address")
        why = self.foreign()
        if why:
            log.warning("refused %s %s from %s: %s", method, self.path.split("?")[0][:80], self.client_address[0], why)
            return self.err(403, why)
        u = urllib.parse.urlsplit(self.path)
        path, q = u.path, urllib.parse.parse_qs(u.query)
        try:
            if path == "/ws/phonemic" and method == "GET":
                return self.handle_phonemic_ws(q)
            if path.startswith("/api/"):
                return self.api(method, path[5:], q)
            if method != "GET":
                return self.err(405, "Method not allowed")
            if path in ("/", "/index.html"):  # the shell; the deck itself is app.html, loaded inside it
                log.info("page load from %s (%s) %s", self.client_address[0], self.path,
                         (self.headers.get("User-Agent") or "")[:90])
                if not self.client_address[0].startswith(("127.", "::1", "::ffff:127.")):
                    LAST_TABLET.update(ip=self.client_address[0], ua=(self.headers.get("User-Agent") or "")[:200],
                                       t=time.time())
                    _setup_skipped(clear=["tablet"])
                return self.file(os.path.join(WEB, "index.html"))
            if path == "/app.html":
                shell = q.get("shell", [""])[0]  # the page that shows the deck: it's sent the layout, so not just any site
                if shell and not known_host(_hostname(shell)):
                    return self.err(403, "%s can't show the deck. If it's yours, add its name to \"hosts\" in data/settings.json"
                                    % (_hostname(shell) or "That page"))
                return self.file(os.path.join(WEB, "app.html"))
            if path == "/shell-config.js":  # only exists in the Home Assistant copy (make-ha-bundle.ps1)
                return self.send(200, b"/* served by the PC: no shell settings */\n", "application/javascript; charset=utf-8")
            if path.startswith("/icons/"):
                name = os.path.basename(path)
                p = os.path.join(ICONS, name)
                if re.match(r"^[\w.-]+\.png$", name) and os.path.isfile(p):
                    return self.file(p, "public, max-age=31536000, immutable")
                return self.err(404, "No such icon")
            name = path.lstrip("/")
            p = os.path.normpath(os.path.join(WEB, name))
            if p.startswith(WEB + os.sep) and os.path.isfile(p):
                return self.file(p, "no-cache")
            return self.err(404, "Not found")
        except Exception as e:
            log.exception("error on %s %s", method, path)
            try:
                return self.err(500, str(e))
            except Exception:
                pass

    def _ws_read_exact(self, n):
        buf = bytearray()
        while len(buf) < n:
            chunk = self.rfile.read(n - len(buf))
            if not chunk:
                return None
            buf.extend(chunk)
        return bytes(buf)

    def _ws_send(self, opcode, payload):
        n = len(payload)
        head = bytearray([0x80 | (opcode & 0x0F)])
        if n < 126:
            head.append(n)
        elif n < 65536:
            head.append(126)
            head.extend(struct.pack("!H", n))
        else:
            head.append(127)
            head.extend(struct.pack("!Q", n))
        self.wfile.write(bytes(head) + payload)
        self.wfile.flush()

    def handle_phonemic_ws(self, q):
        """RFC 6455 binary WebSocket receiving mono int16 PCM from a phone/tablet browser."""
        # Auth check (cookie, header, or ?token= for WebSocket)
        if not self.is_authed():
            qtok = (q.get("token", [""])[0] or "").strip()
            if not (qtok and _verify_token(qtok)):
                return self.err(401, "Password required")
        key = (self.headers.get("Sec-WebSocket-Key") or "").strip()
        if not key or "websocket" not in (self.headers.get("Upgrade") or "").lower():
            return self.err(400, "Expected WebSocket upgrade")
        accept = base64.b64encode(
            hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")).digest()
        ).decode("ascii")
        resp = (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            "Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
        ).encode("ascii")
        self.wfile.write(resp)
        self.wfile.flush()
        self.close_connection = True
        ip = self.client_address[0]
        ua = (self.headers.get("User-Agent") or "")[:200]
        log.info("Phone Mic WebSocket connected from %s", ip)
        import numpy as np
        last_reply = 0.0
        muted = False
        sr = micfx.RATE
        try:
            self.connection.settimeout(15.0)
            while True:
                h2 = self._ws_read_exact(2)
                if not h2:
                    break
                op = h2[0] & 0x0F
                masked = bool(h2[1] & 0x80)
                plen = h2[1] & 0x7F
                if plen == 126:
                    ext = self._ws_read_exact(2)
                    if not ext:
                        break
                    plen = struct.unpack("!H", ext)[0]
                elif plen == 127:
                    ext = self._ws_read_exact(8)
                    if not ext:
                        break
                    plen = struct.unpack("!Q", ext)[0]
                if plen > 262144:
                    break
                mask = self._ws_read_exact(4) if masked else None
                if masked and not mask:
                    break
                data = self._ws_read_exact(plen) if plen else b""
                if plen and data is None:
                    break
                if masked and data:
                    m = np.frombuffer(mask, dtype=np.uint8)
                    a = np.frombuffer(data, dtype=np.uint8)
                    data = np.bitwise_xor(a, m[np.arange(len(a)) & 3]).tobytes()
                if op == 0x8:  # close
                    break
                if op == 0x9:  # ping
                    self._ws_send(0xA, data[:125])
                    continue
                pk = -90.0
                if op == 0x1:  # text control JSON
                    try:
                        msg = json.loads(data.decode("utf-8", "replace"))
                        if "muted" in msg:
                            muted = bool(msg["muted"])
                        if "sr" in msg:
                            sr = int(msg["sr"] or micfx.RATE)
                        pk = mic.push_phone_audio(b"", sr=sr, ip=ip, ua=ua, muted=muted)
                    except Exception:
                        pass
                elif op == 0x2 and len(data) >= 4:  # binary: <I sample_rate + int16 mono PCM
                    sr = struct.unpack_from("<I", data, 0)[0] or micfx.RATE
                    pcm = data[4:]
                    pk = mic.push_phone_audio(pcm, sr=sr, ip=ip, ua=ua, muted=muted)
                now = time.monotonic()
                if now - last_reply >= 0.2:
                    last_reply = now
                    st = mic.status()
                    reply = json.dumps({
                        "ok": True, "pk": round(float(pk), 1),
                        "micOn": bool(st["on"]),
                        "using": bool(mic.s["input"] == micfx.PHONE_INPUT),
                    }).encode("utf-8")
                    self._ws_send(0x1, reply)
        except Exception:
            pass
        finally:
            log.info("Phone Mic WebSocket closed (%s)", ip)

    def stream_frame(self, q):
        """The next picture of a camera key's stream (see stream.py). Asked for by key, so the address stays out of URLs."""
        key = q.get("key", [""])[0]
        b = camera_key(key)
        if not b:
            return self.err(404, "That camera key isn't on the deck any more")
        a = b["action"]
        try:
            got = stream.get(a, q.get("size", [""])[0]).next(int(q.get("after", ["0"])[0]), 5)
        except Exception as e:
            msg = stream.clean(str(e), str(a.get("url") or ""))
            log.warning("stream for key %s: %s", key[:40], msg)
            return self.err(502, msg)
        if not got:
            return self.send(204, b"")
        try:
            self.send(200, got[1], "image/jpeg", {"X-Seq": str(got[0])})
        except OSError:
            self.close_connection = True  # the tablet closed the camera mid-picture

    def stream_control(self, method, ep, q):
        """Recording and moving a camera key's camera. Like the pictures, asked for by key."""
        b = self.body() if method == "POST" else {}
        key = str(b.get("key") or q.get("key", [""])[0])
        cam = camera_key(key)
        if ep == "stream/record" and method == "POST" and not b.get("on"):  # works even if the key has gone
            path = stream.record_stop(key)
            return self.send(200, {"ok": True, "file": os.path.basename(path) if path else "",
                                   "folder": os.path.dirname(path) if path else ""})
        if not cam:
            return self.err(404, "That camera key isn't on the deck any more")
        url = str(cam["action"].get("url") or "").strip()
        try:
            if ep == "stream/info" and method == "GET":
                secs, ended = stream.recording(key)
                return self.send(200, {"ok": True, "rec": secs, "ended": ended,
                                       "move": onvif.can_move(url) if q.get("move") else None})
            if ep == "stream/record" and method == "POST":
                rec = stream.record(key, cam["action"], str(cam.get("label") or ""))
                return self.send(200, {"ok": True, "before": int(rec.before)})
            if ep == "stream/move" and method == "POST":
                way = str(b.get("way") or "")
                if cam["action"].get("swapX"):  # some cameras take left for right
                    way = {"left": "right", "right": "left"}.get(way, way)
                onvif.move(url, way)
                return self.send(200, {"ok": True})
        except Exception as e:
            msg = stream.clean(str(e), url)
            log.warning("%s for key %s: %s", ep, key[:40], msg)
            return self.send(200, {"ok": False, "error": msg})
        return self.err(404, "Unknown API")

    def api(self, method, ep, q):
        global config_rev
        # Auth status / login / logout are always reachable so the unlock prompt can work
        if ep == "auth" and method == "GET":
            return self.send(200, {"ok": True, "enabled": has_password(), "authed": self.is_authed(), "local": self.is_local()})
        if ep == "auth/login" and method == "POST":
            ip = self.client_address[0]
            wait = _auth_wait(ip)
            if wait:
                return self.send(429, {"ok": False, "error": "Too many wrong passwords — wait %d s" % wait})
            b = self.body()
            pw = str(b.get("password") or "")
            remember = b.get("remember", True) is not False
            if not has_password():
                return self.send(200, {"ok": True, "token": "", "remember": remember})
            if not _verify_password(pw):
                _auth_fail(ip)
                log.warning("wrong password from %s", ip)
                return self.send(401, {"ok": False, "auth": True, "error": "Wrong password"})
            _auth_clear_fail(ip)
            tok = _make_token()
            log.info("unlocked from %s", ip)
            return self.send(200, {"ok": True, "token": tok, "remember": remember},
                             headers={"Set-Cookie": _cookie_header(tok, remember)})
        if ep == "auth/logout" and method == "POST":
            return self.send(200, {"ok": True}, headers={"Set-Cookie": _cookie_header("")})

        if not self.is_authed():
            return self.send(401, {"ok": False, "auth": True, "error": "Password required"})

        if ep == "auth/password" and method == "POST":
            b = self.body()
            new_pw = str(b.get("password") or "")
            cur_pw = str(b.get("current") or "")
            if has_password() and not self.is_local() and not _verify_password(cur_pw):
                return self.send(400, {"ok": False, "error": "Current password is wrong"})
            if new_pw:
                if len(new_pw) > 200:
                    return self.send(400, {"ok": False, "error": "Password is too long"})
                settings["passwordHash"] = _hash_password(new_pw)
                settings["authSecret"] = secrets.token_hex(32)
                save_json(SETTINGS_PATH, settings, backup=True)
                tok = _make_token()
                log.info("password set/changed from %s", self.client_address[0])
                return self.send(200, {"ok": True, "hasPassword": True, "token": tok, "msg": "Password saved"},
                                 headers={"Set-Cookie": _cookie_header(tok, True)})
            settings["passwordHash"] = ""
            settings["authSecret"] = ""
            save_json(SETTINGS_PATH, settings, backup=True)
            log.info("password removed from %s", self.client_address[0])
            return self.send(200, {"ok": True, "hasPassword": False, "token": "", "msg": "Password removed"},
                             headers={"Set-Cookie": _cookie_header("")})
        if ep == "auth/signout-all" and method == "POST":
            if not has_password():
                return self.send(200, {"ok": True, "msg": "No password is set"})
            settings["authSecret"] = secrets.token_hex(32)
            save_json(SETTINGS_PATH, settings, backup=True)
            log.info("signed out all devices from %s", self.client_address[0])
            if self.is_local():
                return self.send(200, {"ok": True, "msg": "Signed out all remote devices"})
            tok = _make_token()
            return self.send(200, {"ok": True, "token": tok, "msg": "Signed out all other devices"},
                             headers={"Set-Cookie": _cookie_header(tok, True)})

        if ep == "config" and method == "GET":
            return self.send(200, {"config": config, "rev": config_rev, "ha": ha.ready(),
                                   "vram": bool(settings.get("vramCleaner")), "haBlocklist": sorted(HA_BLOCKLIST)})
        if ep == "ha/handoff" and method == "GET":
            # PC-off mode: a deck running inside a shell hosted on Home Assistant asks for the token so the
            # tablet can talk to HA itself while the PC is off (Settings > "Set up on this tablet").
            if not ha.ready():
                return self.send(200, {"ok": False, "error": "Set up Home Assistant in Settings first"})
            log.info("HA token handed to %s for PC-off mode", self.client_address[0])
            return self.send(200, {"ok": True, "url": settings["haUrl"].rstrip("/"), "token": settings["haToken"],
                                   "blocklist": sorted(HA_BLOCKLIST)})
        if ep == "config" and method == "PUT":
            b = self.body()
            new, base, merged = b, None, False
            if isinstance(b, dict) and "pages" not in b and "config" in b:
                new, base = b["config"], b.get("base")
            check_config(new)
            with config_lock:
                if base and b.get("rev") != config_rev:  # something else was saved since this device loaded the layout
                    check_config(base)
                    new, merged = layoutmerge.merge(base, new, config), True
                    check_config(new)
                config.update(new)
                for k in [k for k in config if k not in new]:
                    del config[k]
                config_rev += 1
                save_json(CONFIG_PATH, config, backup=True)
                rev = config_rev
            return self.send(200, {"ok": True, "rev": rev, "merged": merged})
        if ep == "run" and method == "POST":
            a = self.body().get("action") or {}
            if a.get("type") == "stream":  # shown by the tablet; kept out of the log below, as its address can hold a login
                return self.send(200, {"ok": False, "error": "Cameras open on the tablet"})
            t0 = time.time()
            try:
                msg = run_action(a)
                log.info("run [%s] %s -> %s (%.0f ms)", self.client_address[0], json.dumps(a)[:120], msg, (time.time() - t0) * 1000)
                return self.send(200, {"ok": True, "msg": msg})
            except Exception as e:
                log.warning("run [%s] %s failed: %s", self.client_address[0], json.dumps(a)[:120], e)
                return self.send(200, {"ok": False, "error": str(e)})
        if ep == "state" and method == "GET":
            return self.send(200, get_state(q))
        if ep == "apps" and method == "GET":
            return self.send(200, {"apps": wa.start_apps()})
        if ep == "appicon" and method == "POST":
            target = self.body().get("target", "")
            import appicons
            png = appicons.icon_png(target)
            return self.send(200, {"ok": True, "url": save_icon(png)})
        if ep == "shortcut/resolve" and method == "POST":
            b = self.body()
            raw = b.get("data") or ""
            if "," in raw:
                raw = raw.split(",", 1)[1]
            data_bytes = base64.b64decode(raw) if raw else None
            try:
                res = wa.resolve_shortcut(
                    name=b.get("name", ""),
                    data_bytes=data_bytes,
                    full_path=b.get("path", ""),
                    url=b.get("url", ""),
                )
            except Exception as e:
                return self.send(200, {"ok": False, "error": str(e)})
            icon = {"type": "svg", "value": res.get("fallbackIcon") or "app"}
            if res.get("iconPng"):
                try:
                    icon = {"type": "img", "value": save_icon(res["iconPng"])}
                except Exception:
                    pass
            return self.send(200, {"ok": True, "label": res["label"], "action": res["action"], "icon": icon})
        if ep == "icon" and method == "POST":
            data = self.body().get("data", "")
            if "," in data:
                data = data.split(",", 1)[1]
            png = base64.b64decode(data)
            if not png.startswith(b"\x89PNG"):
                return self.err(400, "Expected a PNG")
            return self.send(200, {"ok": True, "url": save_icon(png)})
        if ep == "ha/entities" and method == "GET":
            try:
                st = ha.states(max_age=10)
            except Exception as e:
                return self.send(200, {"ok": False, "error": str(e), "entities": []})
            keep = ("light", "switch", "fan", "cover", "button", "input_button", "input_boolean", "script",
                    "scene", "media_player", "lock", "climate", "automation", "vacuum", "humidifier", "siren",
                    # display-only ("Show info") keys
                    "sensor", "binary_sensor", "calendar", "weather", "input_number", "input_text", "input_select",
                    "input_datetime", "number", "select", "counter", "sun", "person", "device_tracker", "todo")
            ents = []
            for k, v in st.items():
                if k.split(".")[0] not in keep:
                    continue
                attrs = v.get("attributes", {})
                e = {"id": k, "name": attrs.get("friendly_name") or k, "state": v.get("state")}
                if attrs.get("unit_of_measurement"):
                    e["unit"] = attrs["unit_of_measurement"]
                if attrs.get("message"):
                    e["msg"] = attrs["message"]
                if attrs.get("device_class"):
                    e["dc"] = attrs["device_class"]
                ents.append(e)
            ents.sort(key=lambda e: (e["id"].split(".")[0], e["name"].lower()))
            return self.send(200, {"ok": True, "entities": ents})
        if ep == "lang" and method == "PUT":
            b = self.body()
            if not isinstance(b, dict) or b.get("lang") not in ("en", "de"):
                return self.err(400, "Unknown option")
            settings["lang"] = b["lang"]
            save_json(SETTINGS_PATH, settings, backup=True)
            return self.send(200, {"ok": True, "lang": lang()})
        if ep == "settings" and method == "GET":
            aida = stats.raw_aida()
            return self.send(200, {"haUrl": settings.get("haUrl", ""), "haToken": bool(settings.get("haToken")),
                                   "statsSource": settings.get("statsSource", "auto"),
                                   "aida": {"source": aida["source"], "items": len(aida["items"])},
                                   "port": settings["port"], "allow": settings["allow"],
                                   "hasPassword": has_password(), "isLocal": self.is_local()})
        if ep == "settings" and method == "PUT":
            b = self.body()
            if "haUrl" in b:
                settings["haUrl"] = str(b["haUrl"]).strip()
            if b.get("haToken"):
                settings["haToken"] = str(b["haToken"]).strip()
            if b.get("clearToken"):
                settings["haToken"] = ""
            if b.get("statsSource") in ("auto", "builtin"):
                settings["statsSource"] = b["statsSource"]
                stats.source_pref = b["statsSource"]
            save_json(SETTINGS_PATH, settings, backup=True)
            ha.reset(forget=True)
            ok, msg = True, "Saved"
            if "haUrl" in b and settings["haUrl"] and not settings.get("haToken"):
                ok, msg = False, "The address is saved, but Home Assistant needs a token too"
            if ha.ready():
                try:
                    n = len(ha.states(max_age=0))
                    msg = "Connected to Home Assistant (%d entities)" % n
                except Exception as e:
                    ok, msg = False, str(e)
            return self.send(200, {"ok": ok, "msg": msg, "ha": ha.ready()})
        if ep.startswith("setup") or ep == "qr":
            return self.api_setup(method, ep, q)
        if ep == "launcher" or ep.startswith("launcher/"):
            return self.api_launcher(method, ep)
        if ep == "update" or ep.startswith("update/"):
            return self.api_update(method, ep)
        if ep.startswith("mic") or ep.startswith("sounds"):
            return self.api_mic(method, ep, q)
        if ep == "dictate" or ep.startswith("dictate/"):
            return self.api_dictate(method, ep)
        if ep.startswith("input/"):
            return self.api_input(method, ep)
        if ep == "windows" or ep.startswith("windows/"):
            return self.api_windows(method, ep)
        if ep == "audio/sessions" and method == "GET":
            return self.send(200, dict(wa.audio_sessions(), ok=True))
        if ep == "audio/session" and method == "POST":
            b = self.body()
            try:
                res = wa.set_app_audio(b.get("key"), vol=b.get("vol"), mute=b.get("mute"))
                return self.send(200, dict(res, ok=True))
            except Exception as e:
                return self.send(200, {"ok": False, "error": str(e)})
        if ep == "clipboard" and method == "GET":
            return self.send(200, dict(wa.get_clipboard(), ok=True))
        if ep == "clipboard" and method == "POST":
            b = self.body()
            try:
                res = wa.set_clipboard(b.get("text", ""), paste=bool(b.get("paste")))
                msg = "Pasted on PC" if b.get("paste") else "Copied to PC clipboard"
                return self.send(200, dict(res, ok=True, msg=msg))
            except Exception as e:
                return self.send(200, {"ok": False, "error": str(e)})
        if ep == "ocr" and method == "POST":
            b = self.body()
            try:
                peer = self.client_address[0]
                on_pc = _is_local_ip(peer) or peer == self.connection.getsockname()[0]
                res = wa.ocr_screen(mode=b.get("mode", "window"), copy_to_pc=b.get("copy", True), on_pc=on_pc)
                log.info("ocr [%s] mode=%s len=%d", self.client_address[0], res["mode"], len(res["text"]))
                return self.send(200, dict(res, ok=True))
            except Exception as e:
                log.warning("ocr [%s] failed: %s", self.client_address[0], e)
                return self.send(200, {"ok": False, "error": str(e)})
        if ep == "phonemic/push" and method == "POST":
            # HTTPS POST fallback when WebSocket on a self-signed cert is blocked (e.g. iOS 12 Safari)
            n = int(self.headers.get("Content-Length", "0") or "0")
            if n > 262144:
                return self.err(413, "Audio chunk too large")
            raw = self.rfile.read(n) if n > 0 else b""
            self.got_body = True
            sr = int(self.headers.get("X-Sample-Rate") or q.get("sr", [str(micfx.RATE)])[0] or micfx.RATE)
            muted = (self.headers.get("X-Muted") == "1") or (q.get("muted", ["0"])[0] == "1")
            pk = mic.push_phone_audio(raw, sr=sr, ip=self.client_address[0],
                                      ua=(self.headers.get("User-Agent") or "")[:200], muted=muted)
            st = mic.status()
            return self.send(200, {"ok": True, "pk": round(float(pk), 1), "micOn": bool(st["on"]),
                                   "using": bool(mic.s["input"] == micfx.PHONE_INPUT)})
        if ep == "phonemic/status" and method == "GET":
            return self.send(200, dict(phonemic_info(), ok=True))
        if ep == "stream/frame" and method == "GET":
            return self.stream_frame(q)
        if ep.startswith("stream/"):
            return self.stream_control(method, ep, q)
        if ep == "aida" and method == "GET":
            r = stats.raw_aida()
            return self.send(200, {"source": r["source"], "items": [
                {"id": k, "label": v["label"], "value": v["value"]} for k, v in r["items"].items()]})
        return self.err(404, "Unknown API")


@layout_change
def sound_keys(f, fn):
    """Apply fn to every deck key that plays sound file f (fn=None removes those keys); saves if anything changed."""
    global config_rev
    changed = False
    for p in config["pages"]:
        for i, b in enumerate(p["buttons"]):
            if b and (b.get("action") or {}).get("type") == "sound" and b["action"].get("file") == f:
                before = json.dumps(b, sort_keys=True)
                if fn is None:
                    p["buttons"][i] = None
                else:
                    fn(b)
                changed = changed or fn is None or json.dumps(b, sort_keys=True) != before
    if changed:
        config_rev += 1
        save_json(CONFIG_PATH, config, backup=True)


def mic_info():
    return {"available": micfx.HAVE, "why": micfx.WHY, "settings": mic.settings(), "status": mic.status(),
            "devices": mic.devices(), "sounds": mic.sounds(), "winMic": _win_mic(), "voices": voice_list(),
            "micPresets": mic.mic_presets() if micfx.HAVE else [], "micPreset": mic.s.get("micPreset", ""),
            "plugin": mic.plugin_info(),
            "aiNoise": bool(micfx.HAVE and mic.ai and mic.ai.available())}


def voice_list():
    return [{"id": "off", "name": "Normal voice", "emoji": "\U0001F642", "settings": None, "custom": False}] + \
        (mic.voices() if micfx.HAVE else [])


def voice_key(v):
    return {"id": "vc-" + v["id"], "label": v["name"], "icon": {"type": "emoji", "value": v["emoji"]},
            "action": {"type": "voice", "preset": v["id"]}}


@layout_change
def bump_config():
    global config_rev
    config_rev += 1
    save_json(CONFIG_PATH, config, backup=True)


@layout_change
def voice_keys_remove(vid):
    global config_rev
    changed = False
    for p in config["pages"]:
        for i, b in enumerate(p["buttons"]):
            if b and (b.get("action") or {}).get("type") == "voice" and b["action"].get("preset") == vid:
                p["buttons"][i] = None
                changed = True
    if changed:
        config_rev += 1
        save_json(CONFIG_PATH, config, backup=True)


@layout_change
def voices_to_deck():
    """Adds a "Voice changer" page with a key per voice (only once)."""
    global config_rev
    if any(p.get("id") == "voice" for p in config["pages"]):
        return False
    if len(config["pages"]) >= MAX_PAGES:
        raise RuntimeError("The deck is full (%d pages). Delete one first" % MAX_PAGES)
    t = config["theme"]
    def_c, def_r = int(t.get("cols", 5)), int(t.get("rows", 3))
    keys = [voice_key(v) for v in voice_list()][:MAX_KEYS]
    c, r = _fit_grid(len(keys), def_c, def_r)
    page = {"id": "voice", "name": "Voice changer", "buttons": keys + [None] * (c * r - len(keys))}
    if (c, r) != (def_c, def_r):  # room for every voice
        page["cols"], page["rows"] = c, r
    idx = next((i + 1 for i, p in enumerate(config["pages"]) if p.get("id") == "sounds"), len(config["pages"]))
    config["pages"].insert(idx, page)
    config_rev += 1
    save_json(CONFIG_PATH, config, backup=True)
    return True


def _win_mic():
    try:
        return wa.audio_state().get("mic")
    except Exception:
        return None


def _api_mic(self, method, ep, q=None):
    if ep == "mic" and method == "GET":
        return self.send(200, mic_info())
    if ep == "mic/levels" and method == "GET":
        return self.send(200, mic.levels())
    if not micfx.HAVE:
        return self.send(200, {"ok": False, "error": micfx.WHY})
    if ep == "mic" and method == "PUT":
        body = self.body()
        old_sort = mic.s.get("soundsSort", "alpha")
        if body.get("soundsSort") == "custom" and not mic.s.get("soundsOrder"):
            _seed_custom_order_from_deck()
        mic.update(body)
        sb_synced = False
        if mic.s.get("soundsSort", "alpha") != old_sort:
            sb_synced = sync_soundboard(add_new=False)[4]
        return self.send(200, dict(mic_info(), ok=True, sbSynced=sb_synced))
    if ep == "mic/findwhine" and method == "POST":
        r = mic.find_whine()
        log.info("find whine: base %s, %d notches", r["base"], len(r["notches"]))
        return self.send(200, dict(mic_info(), ok=True, whine=r))
    if ep == "mic/findnoise" and method == "POST":
        r = mic.find_noise()
        log.info("find background noise: %s dB, reduced by %s dB, %d notches", r["level"], r["cut"], r["tones"])
        return self.send(200, dict(mic_info(), ok=True, noise=r))
    if ep == "mic/rescan" and method == "POST":
        mic.rescan()
        return self.send(200, dict(mic_info(), ok=True))
    if ep == "mic/winlevel" and method == "POST":
        return self.send(200, {"ok": True, "mic": wa.audio("set", mic=True, value=float(self.body().get("value", 0)))})
    if ep == "sounds/play" and method == "POST":
        return self.send(200, {"ok": True, "msg": mic.play(self.body().get("file", ""))})
    if ep == "sounds/peaks" and method == "GET":
        f = ((q or {}).get("file") or [""])[0]
        rate = ((q or {}).get("rate") or ["0"])[0]
        return self.send(200, mic.sound_peaks(f, rate=int(rate) if rate.isdigit() else 0))
    if ep == "sounds/preview" and method == "POST":
        b = self.body()
        mic.preview_sound(b.get("file", ""), b.get("start"), b.get("end"))
        return self.send(200, {"ok": True})
    if ep == "sounds/stop" and method == "POST":
        mic.stop_sounds(self.body().get("file") or None)  # no file: all of them
        return self.send(200, {"ok": True})
    if ep == "sounds/upload" and method == "POST":
        b = self.body(limit=48 * 1024 * 1024)
        f = mic.add_sound(b.get("name", ""), b.get("data", ""))
        log.info("sound added: %s (from %s)", f, self.client_address[0])
        return self.send(200, {"ok": True, "file": f, "sounds": mic.sounds()})
    if ep == "sounds/meta" and method == "PUT":
        b = self.body()
        f = b.get("file", "")
        old = next((x["name"] for x in mic.sounds() if x["file"] == f), None)
        mic.set_sound(f, b.get("name"), b.get("vol"), b.get("start"), b.get("end"), bool(b.get("clearTrim")))
        if b.get("name") is not None and old is not None:
            new = next((x["name"] for x in mic.sounds() if x["file"] == f), old)
            sound_keys(f, lambda k: k.__setitem__("label", new) if k.get("label") == old else None)
            if mic.s.get("soundsSort", "alpha") == "alpha":
                sync_soundboard(add_new=False)
        return self.send(200, {"ok": True, "sounds": mic.sounds()})
    if ep == "sounds/order" and method == "POST":
        b = self.body()
        mic.set_sounds_order(b.get("order") or [], set_mode=True)
        _, _, _, _, updated = sync_soundboard(add_new=False)
        return self.send(200, {"ok": True, "sounds": mic.sounds(), "settings": mic.settings(),
                               "rev": config_rev, "synced": updated})
    if ep == "sounds/delete" and method == "POST":
        f = self.body().get("file", "")
        mic.delete_sound(f)
        sound_keys(f, None)  # its keys go too
        sync_soundboard(add_new=False)
        return self.send(200, {"ok": True, "sounds": mic.sounds()})
    if ep == "sounds/todeck" and method == "POST":
        added, left, resized, new_pages, updated = sounds_to_deck()
        if added:
            msg = "Added %d sound%s to the Soundboard" % (added, "" if added == 1 else "s")
            extra = []
            if resized:
                extra.append("resized grid to %d×%d" % resized)
            if new_pages:
                extra.append("added %d new page%s" % (new_pages, "" if new_pages == 1 else "s"))
            if extra:
                msg += " (%s)" % ", ".join(extra)
        elif updated:
            msg = "Soundboard synced (order, colours & controls updated)"
        else:
            msg = "Soundboard is already up to date" if mic.sounds() else "No sounds yet: add some in the mixer first"
        if left:
            msg += "; %d didn't fit (change 'When page is full' to Auto-fit or New page)" % left
        return self.send(200, {"ok": True, "msg": msg, "rev": config_rev, "updated": updated})
    if ep == "mic/presetsave" and method == "POST":
        b = self.body()
        pid = mic.save_mic_preset(b.get("name"), b.get("emoji"))
        return self.send(200, dict(mic_info(), ok=True, id=pid, msg="Saved mic preset \"%s\"" % b.get("name", "").strip()))
    if ep == "mic/presetapply" and method == "POST":
        msg = mic.apply_mic_preset(self.body().get("id", ""))
        return self.send(200, dict(mic_info(), ok=True, msg=msg))
    if ep == "mic/presetdelete" and method == "POST":
        pid = self.body().get("id", "")
        mic.delete_mic_preset(pid)
        for p in config["pages"]:  # its deck keys go too
            for i, k in enumerate(p["buttons"]):
                if k and (k.get("action") or {}).get("type") == "micpreset" and k["action"].get("preset") == pid:
                    p["buttons"][i] = None
        bump_config()
        return self.send(200, dict(mic_info(), ok=True))
    if ep == "mic/voicesave" and method == "POST":
        b = self.body()
        vid = mic.save_voice(b.get("name"), b.get("emoji"), b.get("settings"), b.get("select", True))
        v = next(x for x in mic.voices() if x["id"] == vid)
        msg = "Saved \"%s\"" % v["name"]
        # put it on the Voice changer page too, if there's one with room and no key for it yet
        page = next((p for p in config["pages"] if p.get("id") == "voice"), None)
        if page is not None:
            have = any(k and (k.get("action") or {}).get("preset") == vid for k in page["buttons"])
            if have:
                for k in page["buttons"]:
                    if k and (k.get("action") or {}).get("preset") == vid:
                        k["label"], k["icon"] = v["name"], {"type": "emoji", "value": v["emoji"]}
            elif None in page["buttons"]:
                page["buttons"][page["buttons"].index(None)] = voice_key(v)
                msg += " and added it to the Voice changer page"
            bump_config()
        return self.send(200, dict(mic_info(), ok=True, msg=msg, id=vid))
    if ep == "mic/voicedelete" and method == "POST":
        vid = self.body().get("id", "")
        mic.delete_voice(vid)
        voice_keys_remove(vid)
        return self.send(200, dict(mic_info(), ok=True))
    if ep == "mic/plugins" and method == "POST":  # look for plugins on this PC
        mic.find_plugins()
        return self.send(200, dict(mic_info(), ok=True))
    if ep == "mic/pluginadd" and method == "POST":
        name = mic.add_plugin(self.body().get("id", ""))
        return self.send(200, dict(mic_info(), ok=True, msg="Added %s to the voices" % name))
    if ep == "mic/pluginedit" and method == "POST":
        mic.edit_plugin(self.body().get("id", ""))
        return self.send(200, dict(mic_info(), ok=True, msg="Opened on the PC"))
    if ep == "mic/voicepage" and method == "POST":
        added = voices_to_deck()
        return self.send(200, {"ok": True, "msg": "Added a Voice changer page to the deck" if added else
                               "The deck already has a Voice changer page"})
    if ep == "sounds/discord" and method == "POST":
        r = mic.import_discord()
        n = len(r["added"])
        msg = ("Imported %d sound%s from Discord" % (n, "" if n == 1 else "s")) if n else \
            ("Nothing new in Discord's cache (%d already imported). Play or preview sounds in Discord first." % r["found"]
             if r["found"] else "No soundboard sounds in Discord's cache yet: play or preview them in Discord first")
        return self.send(200, {"ok": True, "msg": msg, "added": r["added"], "sounds": mic.sounds()})
    if ep == "sounds/youtube" and method == "POST":
        b = self.body()
        r = mic.import_youtube(b.get("url", ""), b.get("name", ""), b.get("start"), b.get("end"))
        return self.send(200, {"ok": True, "file": r["file"], "name": r["name"],
                               "msg": "Added \"%s\" from YouTube" % r["name"], "sounds": mic.sounds()})
    if ep == "sounds/export" and method == "POST":
        r = soundpack.export(mic, self.body().get("files"))
        if self.client_address[0].startswith(("127.", "::1", "::ffff:127.")):  # show it, ready to send
            subprocess.Popen('explorer /select,"%s"' % r["path"])
        n = r["count"]
        msg = "Exported %d sound%s to %s" % (n, "" if n == 1 else "s", r["path"])
        if r["failed"]:
            msg += ". Couldn't read: " + ", ".join(r["failed"][:5])
        return self.send(200, {"ok": True, "msg": msg, "count": n, "failed": r["failed"], "path": r["path"]})
    if ep == "sounds/import" and method == "POST":
        with self.body_file(soundpack.MAX_ZIP) as f:
            r = soundpack.import_zip(mic, f)
        n, k = len(r["added"]), r["skipped"]
        msg = "Added %d sound%s" % (n, "" if n == 1 else "s") if n else "No new sounds"
        if k:
            msg += ", skipped %d you already have" % k
        if r["failed"]:
            msg += ". Couldn't add: " + ", ".join(r["failed"][:5])
        return self.send(200, {"ok": True, "msg": msg, "added": r["added"], "skipped": k, "failed": r["failed"],
                               "sounds": mic.sounds()})
    if ep == "sounds/folder" and method == "POST":
        os.startfile(mic.dir)
        return self.send(200, {"ok": True})
    if ep == "sounds/renamefiles" and method == "POST":
        renamed = mic.rename_sound_files()
        if renamed:
            changed = False
            for p in config["pages"]:
                for b in p["buttons"]:
                    if b and (b.get("action") or {}).get("type") == "sound":
                        old = b["action"].get("file")
                        if old in renamed:
                            b["action"]["file"] = renamed[old]
                            changed = True
            if changed:
                bump_config()
        if mic.s.get("soundsSort", "alpha") == "alpha":
            sync_soundboard(add_new=False)
        n = len(renamed)
        msg = ("Renamed %d sound file%s" % (n, "" if n == 1 else "s")) if n else \
            ("All sound files already match their names" if mic.sounds() else "No sounds yet")
        return self.send(200, {"ok": True, "renamed": renamed, "msg": msg, "sounds": mic.sounds()})
    return self.err(404, "Unknown API")


Handler.api_mic = _api_mic  # the mic & soundboard part of Handler.api


# ---------------------------------------------------------------- setup wizard (web/setup.html)
VB = None  # the VB-CABLE installer (vbcable.py), made on first use
_vb_lock = threading.Lock()


def _finish_vb_pending(is_resume=False):
    """If TapDeck itself installed VB-CABLE, rename its stereo pair, disable 16ch, and restore defaults once."""
    with _vb_lock:
        pending = settings.get("vbPending")
        if not isinstance(pending, dict) or not pending.get("configure"):
            return None
        import vbcable
        res = vbcable.configure_vbcable(prev_defaults=pending.get("prevDefaults"))
        if res.get("found"):
            if res.get("renamed") or res.get("disabled") or res.get("restored"):
                log.info("Configured VB-CABLE: renamed=%s disabled=%s restored=%s",
                         res["renamed"], res["disabled"], res["restored"])
            if res.get("errors"):
                log.warning("VB-CABLE configure warnings: %s", res["errors"])
            if is_resume:
                settings.pop("vbPending", None)
            elif res.get("hasStandard"):
                # Defaults are restored at most once; drop prevDefaults immediately and keep only the
                # configure flag until post-reboot resume in case Windows registers an endpoint after restart.
                settings["vbPending"] = {"configure": True}
            save_json(SETTINGS_PATH, settings, backup=True)
        elif is_resume:
            settings.pop("vbPending", None)
            save_json(SETTINGS_PATH, settings, backup=True)
        return res


def _vb_clear_if_absent():
    with _vb_lock:
        if "vbPending" in settings:
            import vbcable
            if not vbcable.has_vbcable_endpoints():
                settings.pop("vbPending", None)
                save_json(SETTINGS_PATH, settings, backup=True)


def _vb():
    global VB
    if VB is None:
        import vbcable
        VB = vbcable.Installer(DATA, mic.devices, mic.rescan,
                               on_installed=lambda: _finish_vb_pending(is_resume=False),
                               on_error=_vb_clear_if_absent)
    return VB


SETUP_PARTS = ("tablet", "mic", "phonemic", "mixer", "deck", "ha", "birthday")  # the wizard steps that can be left out (PARTS in setup.js)
_skip_lock = threading.Lock()


def _setup_skipped(add=(), clear=()):
    """The wizard parts still left out, after noting newly skipped ones and dropping picked-up ones."""
    with _skip_lock:
        old = settings.get("setupSkipped")
        old = old if isinstance(old, list) else []
        new = [p for p in SETUP_PARTS if (p in old or p in add) and p not in clear]
        if new != old:
            settings["setupSkipped"] = new
            save_json(SETTINGS_PATH, settings, backup=True)
        return new


def setup_info():
    import netinfo
    import startup
    import vbcable
    port = int(settings["port"])
    addrs = [{"name": n, "ip": ip, "url": "http://%s:%d" % (ip, port)} for n, ip in netinfo.addresses()]
    dev = mic.devices() if micfx.HAVE else {}
    st = mic.status()
    # set up elsewhere since (the mixer, the deck's Settings): no longer left out
    have = [p for p, on in (("mic", micfx.HAVE and mic.s["enabled"]),
                            ("phonemic", micfx.HAVE and mic.s["input"] == micfx.PHONE_INPUT and mic.s["enabled"]),
                            ("ha", ha.ready()),
                            ("birthday", config.get("birthdays") or (config.get("days") or {}).get("on"))) if on]
    return {"setupSkipped": _setup_skipped(clear=have), "setupDone": bool(settings.get("setupDone")), "setupStep": settings.get("setupStep") or "",
            "setupResume": bool(settings.get("setupResume")), "firstRun": FIRST_RUN, "port": port, "addresses": addrs,
            "startup": startup.is_on(), "frozen": paths.FROZEN, "dataDir": DATA,
            "tablet": dict(LAST_TABLET, ago=round(time.time() - LAST_TABLET["t"])) if LAST_TABLET else None,
            "ha": ha.ready(), "haUrl": settings.get("haUrl", ""),
            "mic": {"available": micfx.HAVE, "why": micfx.WHY, "freeCable": vbcable.cable_devices(dev),
                    "cables": dev.get("cables", []), "listen": dev.get("listen", {}), "inputs": dev.get("inputs", []),
                    "cableInputs": dev.get("cableInputs", []), "defaultIn": dev.get("defaultIn", ""),
                    "enabled": bool(mic.s["enabled"]) if micfx.HAVE else False,
                    "output": mic.s["output"] if micfx.HAVE else "", "input": mic.s["input"] if micfx.HAVE else "",
                    "on": st["on"], "error": st["error"], "using": st["output"]},
            "vb": _vb().state if micfx.HAVE else {"state": "idle", "msg": ""},
            "phonemic": phonemic_info()}


_https_lock = threading.Lock()
_https_srv = None
_https_err = ""
PORT_SWITCHED = None        # (old_port, new_port) if main HTTP port auto-switched on startup
HTTPS_PORT_SWITCHED = None  # (old_port, new_port) if HTTPS port auto-switched on startup


def find_free_port(bind, start, skip=(), limit=40):
    """Find the first TCP port >= start that can actually be bound on this PC (skips busy & Hyper-V excluded ports)."""
    skip_set = {int(x) for x in (skip or ()) if x}
    p = max(1024, int(start))
    for cand in range(p, min(65535, p + limit)):
        if cand in skip_set:
            continue
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            s.bind((bind or "0.0.0.0", cand))
            return cand
        except OSError:
            continue
        finally:
            s.close()
    return None


def https_port():
    main_p = int(settings["port"])
    hp = int(settings.get("httpsPort") or 0)
    if 1024 <= hp <= 65535 and hp != main_p:
        return hp
    return main_p + 1


def resolve_https_port():
    """Return the HTTPS port, pre-probing for a free port if not yet running/saved."""
    if _https_srv is None and not int(settings.get("httpsPort") or 0):
        main_p = int(settings["port"])
        free_hp = find_free_port(settings["bind"], main_p + 1, skip=(main_p,))
        if free_hp and free_hp != main_p + 1:
            settings["httpsPort"] = free_hp
            save_json(SETTINGS_PATH, settings, backup=True)
    return https_port()


def ensure_https():
    """Start the local HTTPS mirror (default port + 1, auto-picking another free port if busy)."""
    global _https_srv, _https_err, HTTPS_PORT_SWITCHED
    with _https_lock:
        if _https_srv is not None:
            return True
        import netinfo
        try:
            cert, key = netinfo.ensure_tls_cert(DATA)
            main_p = int(settings["port"])
            pref = https_port()
            cands = [pref] + [p for p in range(main_p + 1, min(65535, main_p + 40)) if p != main_p and p != pref]
            srv = None
            chosen = pref
            last_err = None
            for cand in cands:
                try:
                    srv = ThreadingHTTPServer((settings["bind"], cand), Handler)
                    chosen = cand
                    break
                except OSError as e:
                    last_err = e
                    continue
            if srv is None:
                raise last_err or OSError("No free HTTPS port found")
            srv.daemon_threads = True
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(cert, key)
            srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
            threading.Thread(target=srv.serve_forever, name="tapdeck-https", daemon=True).start()
            _https_srv = srv
            _https_err = ""
            if int(settings.get("httpsPort") or 0) != chosen:
                settings["httpsPort"] = chosen
                save_json(SETTINGS_PATH, settings, backup=True)
            if chosen != pref:
                HTTPS_PORT_SWITCHED = (pref, chosen)
                netinfo._fw_cache["t"] = 0.0
                log.info("Port %d was busy; TapDeck HTTPS (Phone Mic) listening on %s:%d", pref, settings["bind"], chosen)
            else:
                log.info("TapDeck HTTPS (Phone Mic) listening on %s:%d", settings["bind"], chosen)
            return True
        except Exception as e:
            _https_err = str(e)
            log.warning("TapDeck HTTPS failed to start: %s", e)
            return False


def phonemic_info():
    import netinfo
    hp = https_port()
    addrs = [{"name": n, "ip": ip, "url": "https://%s:%d/phonemic.html" % (ip, hp)} for n, ip in netinfo.addresses()]
    st = mic.status() if micfx.HAVE else {"on": False, "output": "", "error": ""}
    ps = mic.phone_status() if micfx.HAVE else {"connected": False, "using": False, "ip": "", "ua": "", "muted": False, "pk": -90.0}
    return {
        "httpPort": int(settings["port"]),
        "httpsPort": hp,
        "httpsOn": _https_srv is not None,
        "httpsError": _https_err,
        "urls": addrs,
        "micOn": bool(st["on"]),
        "usingPhone": bool(micfx.HAVE and mic.s["input"] == micfx.PHONE_INPUT),
        "phone": ps,
    }


def _api_setup(self, method, ep, q):
    import startup
    if ep == "setup" and method == "GET":
        return self.send(200, setup_info())
    if ep == "qr" and method == "GET":
        text = (q.get("text", [""])[0])[:300]
        try:
            import qrcode
            import qrcode.image.svg
            img = qrcode.make(text, image_factory=qrcode.image.svg.SvgPathFillImage, border=2, box_size=10)
            return self.send(200, img.to_string(), "image/svg+xml", {"Cache-Control": "max-age=3600"})
        except ImportError:
            return self.err(404, "QR codes need the qrcode package")
    if ep == "setup/startup" and method == "POST":
        on = startup.set_on(bool(self.body().get("on")))
        return self.send(200, {"ok": True, "startup": on})
    if ep == "setup/firewall" and method == "GET":
        import netinfo
        fresh = q.get("fresh", [""])[0] == "1"
        extra = https_port() if (_https_srv is not None or settings.get("phoneMicHttps") or q.get("https", [""])[0] == "1") else 0
        return self.send(200, {"ok": True, "firewall": netinfo.firewall_status(settings["port"], fresh=fresh, extra_port=extra), "local": self.is_local()})
    if ep == "setup/firewall" and method == "POST":
        if not self.is_local():
            return self.err(403, "Firewall setup can only be run from this PC")
        import netinfo
        try:
            main_p = int(settings["port"])
            hp = resolve_https_port()
            fw = netinfo.allow_firewall(main_p, extra_port=hp, programs=[micfx.MicEngine._ffmpeg()])
            log.info("Windows Firewall rule added for TCP %d & %d", main_p, hp)
            return self.send(200, {"ok": True, "firewall": fw, "msg": "Windows Firewall now allows TapDeck"})
        except Exception as e:
            log.warning("Windows Firewall setup failed: %s", e)
            return self.send(200, {"ok": False, "error": str(e)})
    if ep == "setup/phonemic" and method == "GET":
        return self.send(200, dict(phonemic_info(), ok=True, setup=setup_info()))
    if ep == "setup/phonemic/enable" and method == "POST":
        b = self.body()
        settings["phoneMicHttps"] = True
        save_json(SETTINGS_PATH, settings, backup=True)
        ok_tls = ensure_https()
        if not ok_tls:
            return self.send(200, {"ok": False, "error": _https_err or "Could not start local HTTPS server", "phonemic": phonemic_info()})
        mic_err = ""
        if micfx.HAVE and b.get("selectInput", True):
            patch = {"input": micfx.PHONE_INPUT}
            if b.get("enableMic", True):
                dev = mic.devices()
                if mic.s["output"] or mic._auto_out(dev.get("outputs", [])):
                    patch["enabled"] = True
            mic.update(patch)
            if patch.get("enabled"):
                if not mic.wait_started():
                    mic_err = mic.err or ""
        _setup_skipped(clear=["phonemic"])
        return self.send(200, {"ok": True, "phonemic": phonemic_info(), "setup": setup_info(), "micError": mic_err})
    if ep == "setup/phonemic/disable" and method == "POST":
        if micfx.HAVE and mic.s["input"] == micfx.PHONE_INPUT:
            mic.update({"input": ""})
        return self.send(200, {"ok": True, "phonemic": phonemic_info(), "setup": setup_info()})
    if ep == "setup/vbcable" and method == "POST":
        if not micfx.HAVE:
            return self.send(200, {"ok": False, "error": micfx.WHY})
        vb = _vb()
        if vb.running():
            return self.send(200, {"ok": True})
        import vbcable
        with _vb_lock:
            if not vbcable.has_vbcable_endpoints():
                settings["vbPending"] = {"configure": True, "prevDefaults": vbcable.snapshot_defaults()}
            else:
                settings.pop("vbPending", None)
            settings["setupStep"] = "mic"
            settings["setupResume"] = True
            save_json(SETTINGS_PATH, settings, backup=True)
        startup.set_resume_once(True)
        vb.start()
        return self.send(200, {"ok": True})
    if ep == "setup/step" and method == "POST":
        b = self.body()
        step = str(b.get("step") or "").strip()[:30]
        if step:
            settings["setupStep"] = step
        if b.get("clearResume"):
            settings["setupResume"] = False
            startup.set_resume_once(False)
            if not (VB and VB.running()):
                with _vb_lock:
                    settings.pop("vbPending", None)
        save_json(SETTINGS_PATH, settings, backup=True)
        return self.send(200, {"ok": True})
    if ep == "setup/skip" and method == "POST":
        b = self.body()
        return self.send(200, {"ok": True, "setupSkipped": _setup_skipped(b.get("add") or [], b.get("clear") or [])})
    if ep == "setup/restartpc" and method == "POST":
        settings["setupStep"] = "mic"
        settings["setupResume"] = True
        save_json(SETTINGS_PATH, settings, backup=True)
        startup.set_resume_once(True)
        import subprocess
        subprocess.Popen(["shutdown", "/r", "/t", "5", "/c",
                          "Restarting to finish VB-CABLE setup. TapDeck will resume after sign-in."],
                         creationflags=0x08000000)
        return self.send(200, {"ok": True})
    if ep == "setup/usecable" and method == "POST":
        if not micfx.HAVE:
            return self.send(200, {"ok": False, "error": micfx.WHY})
        b = self.body()
        mic.update({"output": b.get("device", ""), "input": b.get("input", mic.s["input"]), "enabled": True})
        ok = mic.wait_started()
        return self.send(200, {"ok": ok, "error": "" if ok else (mic.err or "TapDeck Mic didn't start"),
                               "setup": setup_info()})
    if ep == "setup/done" and method == "POST":
        settings["setupDone"] = True
        settings["setupStep"] = ""
        settings["setupResume"] = False
        if not (VB and VB.running()):
            with _vb_lock:
                settings.pop("vbPending", None)
        save_json(SETTINGS_PATH, settings, backup=True)
        startup.set_resume_once(False)
        return self.send(200, {"ok": True})
    return self.err(404, "Unknown API")


Handler.api_setup = _api_setup


def _is_local_ip(addr):
    return str(addr or "").startswith(("127.", "::1", "::ffff:127."))


def _api_launcher(self, method, ep):
    import netinfo
    import startup
    import version
    if ep == "launcher" and method == "GET":
        port = int(settings["port"])
        addrs = [{"name": n, "ip": ip, "url": "http://%s:%d" % (ip, port)} for n, ip in netinfo.addresses()]
        st = mic.status() if micfx.HAVE else {"available": False, "on": False, "enabled": False, "error": micfx.WHY}
        return self.send(200, {
            "version": version.VERSION,
            "port": port,
            "addresses": addrs,
            "startup": startup.is_on(),
            "frozen": paths.FROZEN,
            "dataDir": DATA,
            "logPath": os.path.join(DATA, "tapdeck.log"),
            "local": _is_local_ip(self.client_address[0]),
            "mic": {
                "available": micfx.HAVE,
                "on": bool(st.get("on")),
                "enabled": bool(mic.s.get("enabled")) if micfx.HAVE else False,
                "bypass": bool(mic.s.get("bypass")) if micfx.HAVE else False,
                "input": st.get("input") or "",
                "output": st.get("output") or "",
                "error": st.get("error") or "",
                "soundsCount": len(mic.sounds()) if micfx.HAVE else 0,
            },
            "update": _updater().info(),
        })
    if not _is_local_ip(self.client_address[0]):
        return self.err(403, "Desktop actions are only allowed from this PC")
    if ep == "launcher/data" and method == "POST":
        os.startfile(DATA)
        return self.send(200, {"ok": True})
    if ep == "launcher/log" and method == "POST":
        lp = os.path.join(DATA, "tapdeck.log")
        if os.path.isfile(lp):
            os.startfile(lp)
            return self.send(200, {"ok": True})
        return self.send(200, {"ok": False, "error": "Log file hasn't been created yet"})
    if ep == "launcher/browser" and method == "POST":
        import webbrowser
        page = str(self.body().get("page") or "").lstrip("/")
        if page not in ("", "mixer.html", "setup.html", "launcher.html", "app.html"):
            page = ""
        webbrowser.open("http://127.0.0.1:%d/%s" % (int(settings["port"]), page))
        return self.send(200, {"ok": True})
    if ep == "launcher/restart" and method == "POST":
        import subprocess
        subprocess.Popen(paths.launch_command() + ["--restarted"], cwd=ROOT,
                         creationflags=0x00000008, close_fds=True)
        if ON_QUIT:
            threading.Timer(0.15, ON_QUIT).start()
        return self.send(200, {"ok": True, "msg": "Restarting TapDeck…"})
    if ep == "launcher/quit" and method == "POST":
        if ON_QUIT:
            threading.Timer(0.15, ON_QUIT).start()
        return self.send(200, {"ok": True, "msg": "Closing TapDeck…"})
    return self.err(404, "Unknown API")


Handler.api_launcher = _api_launcher


# ---------------------------------------------------------------- self-updater (updater.py)
UPDATER = None
ON_QUIT = None  # set by tray.py so silent update exits cleanly


def _updater():
    global UPDATER
    if UPDATER is None:
        import updater
        UPDATER = updater.Updater(DATA)
    return UPDATER


def _api_update(self, method, ep):
    u = _updater()
    if ep == "update" and method == "GET":
        return self.send(200, u.info())
    if ep == "update/check" and method == "POST":
        return self.send(200, u.check(force=True))
    if ep == "update/install" and method == "POST":
        try:
            st = u.start_install(on_quit=ON_QUIT)
            return self.send(200, dict(st, ok=True))
        except Exception as e:
            return self.send(400, {"ok": False, "error": str(e)})
    return self.err(404, "Unknown API")


Handler.api_update = _api_update


def _api_dictate(self, method, ep):
    if ep == "dictate" and method == "GET":
        return self.send(200, dictation.info())
    try:
        if ep == "dictate" and method == "PUT":
            return self.send(200, dict(dictation.update(self.body()), ok=True))
        if ep == "dictate/toggle" and method == "POST":  # body: settings for this recording (the Discord button's)
            b = self.body()
            return self.send(200, {"ok": True, "msg": dictation.toggle(b if isinstance(b, dict) else {})})
        if ep == "dictate/prepare" and method == "POST":  # load (and the first time download) the model now
            if not dictate.HAVE:
                raise RuntimeError(dictate.WHY)
            dictation.ensure_model()
            return self.send(200, dict(dictation.info(), ok=True))
        if ep == "dictate/unload" and method == "POST":
            dictation.unload()
            return self.send(200, dict(dictation.info(), ok=True))
    except Exception as e:
        return self.send(400, {"ok": False, "error": str(e)})
    return self.err(404, "Unknown API")


Handler.api_dictate = _api_dictate


def _api_input(self, method, ep):
    if method != "POST":
        return self.err(405, "Method not allowed")
    b = self.body()
    if not isinstance(b, dict):
        return self.err(400, "Bad input")
    try:
        if ep == "input/mouse":
            op = b.get("op")
            if op == "move":
                wa.mouse_move(float(b.get("dx", 0)), float(b.get("dy", 0)))
            elif op in ("click", "double", "down", "up"):
                wa.mouse_button(b.get("button", "left"), op)
            elif op == "scroll":
                wa.mouse_scroll(float(b.get("dx", 0)), float(b.get("dy", 0)))
            else:
                return self.err(400, "Unknown mouse action")
            return self.send(200, {"ok": True})
        if ep == "input/key":
            wa.send_input_key(text=b.get("text"), key=b.get("key"), mods=b.get("mods"), combo=b.get("combo"))
            return self.send(200, {"ok": True})
    except Exception as e:
        return self.send(200, {"ok": False, "error": str(e)})
    return self.err(404, "Unknown API")


Handler.api_input = _api_input


def _api_windows(self, method, ep):
    try:
        if ep == "windows" and method == "GET":
            return self.send(200, {"ok": True, "windows": wa.list_windows()})
        if ep == "windows/action" and method == "POST":
            b = self.body()
            op = (b.get("op") or "").lower()
            if op == "focus":
                msg = wa.focus_window(b["hwnd"])
            elif op == "close":
                msg = wa.close_window(b["hwnd"])
                time.sleep(0.18)
            elif op in ("kill", "killtree"):
                msg = wa.kill_process(b["pid"], tree=(op == "killtree"))
                time.sleep(0.18)
            else:
                return self.err(400, "Unknown window action")
            log.info("windows [%s] %s -> %s", self.client_address[0], op, msg)
            return self.send(200, {"ok": True, "msg": msg, "windows": wa.list_windows()})
    except Exception as e:
        return self.send(200, {"ok": False, "error": str(e), "windows": wa.list_windows()})
    return self.err(404, "Unknown API")


Handler.api_windows = _api_windows


def save_icon(png):
    name = hashlib.sha1(png).hexdigest()[:16] + ".png"
    p = os.path.join(ICONS, name)
    if not os.path.exists(p):
        with open(p, "wb") as f:
            f.write(png)
    return "/icons/" + name


def check_config(c):
    if not isinstance(c, dict) or not isinstance(c.get("pages"), list) or not isinstance(c.get("theme"), dict):
        raise ValueError("Bad config")
    if not c["pages"] or len(c["pages"]) > MAX_PAGES:
        raise ValueError("Need 1-50 pages")
    for p in c["pages"]:
        if not isinstance(p, dict) or not isinstance(p.get("buttons"), list) or len(p["buttons"]) > MAX_KEYS:
            raise ValueError("Bad page")
        for b in p["buttons"]:
            if b is None:
                continue
            a = b.get("action") or {}
            if a.get("type") == "ha" and ha_blocked(a.get("entity")):
                raise ValueError("%s can't be put on the deck" % a.get("entity"))


HA_ATTRS = (("unit_of_measurement", "unit"), ("device_class", "dc"), ("start_time", "start"), ("message", "msg"),
            ("temperature", "temp"), ("temperature_unit", "tunit"))


def ha_brief(entity, s):
    """The bits of an entity's state a key needs to show it."""
    attrs = s.get("attributes", {})
    d = {"state": s["state"], "name": attrs.get("friendly_name", entity)}
    for src, dst in HA_ATTRS:
        if attrs.get(src) is not None:
            d[dst] = attrs[src]
    return d


def get_state(q):
    out = {"t": time.time(), "rev": config_rev, "web": web_version(), "lang": lang()}
    try:
        out["stats"] = stats.get()
    except Exception as e:
        out["stats"] = {"error": str(e)}
    try:
        out["audio"] = wa.audio_state()
    except Exception as e:
        out["audio"] = {"error": str(e)}
    try:
        out["fg"] = wa.foreground()
    except Exception as e:
        out["fg"] = {"error": str(e)}
    wa.poll_clipboard_change()
    out["mic"] = mic.brief()
    out["dictate"] = dictation.brief()
    out["monitorsOn"] = bool(MONITOR_ON)
    want = [e for e in (q.get("ha", [""])[0]).split(",") if e]
    if want:
        try:
            st = ha.states(wait=0.2 if ha.last_err else 1.0)
            out["ha"] = {e: ha_brief(e, st[e]) for e in want if e in st}
        except Exception as e:
            out["haError"] = str(e)
    return out


def camera_key(key):
    """The deck key with this id if it shows a camera."""
    return next((b for p in config["pages"] for b in p["buttons"]
                 if b and b.get("id") == key and (b.get("action") or {}).get("type") == "stream"), None)


def make_server(auto_port=False):
    """The HTTP server, bound but not yet serving (tray.py runs it in a thread).

    On first-time setup (before setupDone) or when auto_port=True, automatically switches to the next
    free port if the configured port is already in use or reserved by Windows (Hyper-V/WSL).
    """
    global PORT_SWITCHED
    want = int(settings["port"])
    try:
        srv = ThreadingHTTPServer((settings["bind"], want), Handler)
    except OSError:
        if not (auto_port or not settings.get("setupDone")):
            raise
        alt = find_free_port(settings["bind"], want + 1, skip=(want,))
        if alt is None:
            raise
        srv = ThreadingHTTPServer((settings["bind"], alt), Handler)
        settings["port"] = alt
        if int(settings.get("httpsPort") or 0) == alt:
            settings["httpsPort"] = 0
        save_json(SETTINGS_PATH, settings, backup=True)
        PORT_SWITCHED = (want, alt)
        log.info("Port %d was busy; switched TapDeck to port %d", want, alt)
    srv.daemon_threads = True
    log.info("TapDeck listening on %s:%s", settings["bind"], settings["port"])
    if micfx.HAVE and settings.get("vbPending"):
        try:
            _finish_vb_pending(is_resume=True)
        except Exception as e:
            log.warning("Pending VB-CABLE setup failed on startup: %s", e)
    mic.run()
    if settings.get("phoneMicHttps") or (micfx.HAVE and mic.s.get("input") == micfx.PHONE_INPUT):
        ensure_https()
    return srv


def main():
    make_server().serve_forever()


if __name__ == "__main__":
    main()
