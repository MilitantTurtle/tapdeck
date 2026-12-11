"""TapDeck: a stream-deck style web panel for the iPad, served from this PC.

Run with the venv's pythonw:  .venv\\Scripts\\pythonw.exe server.py
"""
import base64
import copy
import hashlib
import ipaddress
import json
import logging
import logging.handlers
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import winactions as wa
from defaults import DEFAULT_CONFIG, DEFAULT_SETTINGS
from stats import Stats

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(ROOT, "web")
DATA = os.path.join(ROOT, "data")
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
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        save_json(path, default)
        return copy.deepcopy(default)


def save_json(path, data, backup=False):
    with _file_lock:
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
        if backup and os.path.exists(path):
            os.replace(path, path + ".bak")
        os.replace(tmp, path)


settings = load_json(SETTINGS_PATH, DEFAULT_SETTINGS)
for k, v in DEFAULT_SETTINGS.items():
    settings.setdefault(k, v)
config = load_json(CONFIG_PATH, DEFAULT_CONFIG)
# Bumped on every save; open decks compare it while polling and reload when another device changed something.
config_rev = int(time.time() * 1000)
stats = Stats()
stats.source_pref = settings.get("statsSource", "auto")
ALLOW = [ipaddress.ip_network(n, strict=False) for n in settings["allow"]]
# Entities that can never be shown or controlled, whatever the config says.
HA_BLOCKLIST = set(settings.get("haBlocklist") or [])


# ---------------------------------------------------------------- Home Assistant
class HA:
    def __init__(self):
        self.cache = None
        self.cache_t = 0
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

    def states(self, max_age=2.0):
        with self.lock:
            if self.cache is not None and time.monotonic() - self.cache_t < max_age:
                return self.cache
            data = self.req("GET", "/api/states")
            self.cache = {s["entity_id"]: s for s in data if s["entity_id"] not in HA_BLOCKLIST}
            self.cache_t = time.monotonic()
            return self.cache

    def call(self, entity, service):
        if entity in HA_BLOCKLIST:
            raise RuntimeError("%s is blocked on this deck" % entity)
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
        with self.lock:
            self.cache_t = 0  # force fresh state on the next poll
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
}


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
    if t == "page":
        return None
    raise ValueError("Unknown action type '%s'" % t)


# ---------------------------------------------------------------- HTTP
MIME = {".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml",
        ".json": "application/json", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon"}


def web_version():
    m = 0
    for n in os.listdir(WEB):
        m = max(m, int(os.path.getmtime(os.path.join(WEB, n))))
    return str(m)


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

    def send(self, code, body, ctype="application/json", headers=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        if "Cache-Control" not in (headers or {}):
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 8 * 1024 * 1024:
            raise ValueError("Too big")
        raw = self.rfile.read(n) if n else b""
        return json.loads(raw or b"{}")

    def err(self, code, msg):
        self.send(code, {"ok": False, "error": msg})

    def file(self, path, cache=None):
        ext = os.path.splitext(path)[1].lower()
        with open(path, "rb") as f:
            data = f.read()
        if path.endswith(".html"):
            data = data.replace(b"{{v}}", web_version().encode())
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
        if not self.allowed():
            log.warning("refused %s", self.client_address[0])
            return self.err(403, "Not allowed from this address")
        u = urllib.parse.urlsplit(self.path)
        path, q = u.path, urllib.parse.parse_qs(u.query)
        try:
            if path.startswith("/api/"):
                return self.api(method, path[5:], q)
            if method != "GET":
                return self.err(405, "Method not allowed")
            if path in ("/", "/index.html"):  # the shell; the deck itself is app.html, loaded inside it
                log.info("page load from %s (%s) %s", self.client_address[0], self.path,
                         (self.headers.get("User-Agent") or "")[:90])
                return self.file(os.path.join(WEB, "index.html"))
            if path == "/app.html":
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

    def api(self, method, ep, q):
        global config_rev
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
            new = self.body()
            check_config(new)
            config.clear()
            config.update(new)
            config_rev += 1
            save_json(CONFIG_PATH, config, backup=True)
            return self.send(200, {"ok": True, "rev": config_rev})
        if ep == "run" and method == "POST":
            a = self.body().get("action") or {}
            t0 = time.time()
            try:
                msg = run_action(a)
                log.info("run %s -> %s (%.0f ms)", json.dumps(a)[:120], msg, (time.time() - t0) * 1000)
                return self.send(200, {"ok": True, "msg": msg})
            except Exception as e:
                log.warning("run %s failed: %s", json.dumps(a)[:120], e)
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
        if ep == "settings" and method == "GET":
            aida = stats.raw_aida()
            return self.send(200, {"haUrl": settings.get("haUrl", ""), "haToken": bool(settings.get("haToken")),
                                   "statsSource": settings.get("statsSource", "auto"),
                                   "aida": {"source": aida["source"], "items": len(aida["items"])},
                                   "port": settings["port"], "allow": settings["allow"]})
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
            save_json(SETTINGS_PATH, settings)
            ha.cache = None
            ok, msg = True, "Saved"
            if ha.ready():
                try:
                    n = len(ha.states(max_age=0))
                    msg = "Connected to Home Assistant (%d entities)" % n
                except Exception as e:
                    ok, msg = False, str(e)
            return self.send(200, {"ok": ok, "msg": msg})
        if ep == "aida" and method == "GET":
            r = stats.raw_aida()
            return self.send(200, {"source": r["source"], "items": [
                {"id": k, "label": v["label"], "value": v["value"]} for k, v in r["items"].items()]})
        return self.err(404, "Unknown API")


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
    if not c["pages"] or len(c["pages"]) > 50:
        raise ValueError("Need 1-50 pages")
    for p in c["pages"]:
        if not isinstance(p, dict) or not isinstance(p.get("buttons"), list) or len(p["buttons"]) > 64:
            raise ValueError("Bad page")
        for b in p["buttons"]:
            if b is None:
                continue
            a = b.get("action") or {}
            if a.get("type") == "ha" and a.get("entity") in HA_BLOCKLIST:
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
    out = {"t": time.time(), "rev": config_rev, "web": web_version()}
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
    want = [e for e in (q.get("ha", [""])[0]).split(",") if e]
    if want:
        try:
            st = ha.states()
            out["ha"] = {e: ha_brief(e, st[e]) for e in want if e in st}
        except Exception as e:
            out["haError"] = str(e)
    return out


def make_server():
    """The HTTP server, bound but not yet serving (tray.py runs it in a thread)."""
    srv = ThreadingHTTPServer((settings["bind"], int(settings["port"])), Handler)
    srv.daemon_threads = True
    log.info("TapDeck listening on %s:%s", settings["bind"], settings["port"])
    return srv


def main():
    make_server().serve_forever()


if __name__ == "__main__":
    main()
