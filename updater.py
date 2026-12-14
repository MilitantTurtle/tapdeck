"""Check GitHub Releases for a newer TapDeck and install it in place (packaged Windows installs)."""
import hashlib
import json
import logging
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

import paths
import version

log = logging.getLogger("tapdeck")

REPO = "MilitantTurtle/tapdeck"
API_URL = "https://api.github.com/repos/%s/releases/latest" % REPO
RELEASES_URL = "https://github.com/%s/releases/latest" % REPO
UA = "TapDeck/%s" % version.VERSION
SHA_RE = re.compile(r"SHA-?256[^\n`]*?`([0-9a-fA-F]{64})`")
CREATE_NO_WINDOW = 0x08000000
DETACHED_PROCESS = 0x00000008
MAX_INSTALLER_BYTES = 250 * 1024 * 1024
CHECK_INTERVAL_S = 6 * 3600


def parse_version(v):
    nums = [int(x) for x in re.findall(r"\d+", str(v or ""))]
    return tuple(nums) if nums else (0,)


def is_newer(latest, current=version.VERSION):
    a, b = parse_version(latest), parse_version(current)
    n = max(len(a), len(b))
    a = a + (0,) * (n - len(a))
    b = b + (0,) * (n - len(b))
    return a > b


def _extract_sha(body):
    m = SHA_RE.search(body or "")
    return m.group(1).lower() if m else ""


class Updater:
    def __init__(self, data_dir):
        self.dir = os.path.join(data_dir, "downloads")
        self.lock = threading.Lock()
        self.thread = None
        self.notified = set()
        self.state = {
            "current": version.VERSION,
            "frozen": paths.FROZEN,
            "state": "idle",
            "latest": "",
            "tag": "",
            "url": RELEASES_URL,
            "assetName": "",
            "assetUrl": "",
            "assetSize": 0,
            "sha256": "",
            "notes": "",
            "progress": 0,
            "msg": "",
            "checkedAt": 0,
        }

    def info(self):
        with self.lock:
            return dict(self.state)

    def _set(self, **kw):
        with self.lock:
            self.state.update(kw)

    def check(self, force=False, silent=False, _internal=False):
        with self.lock:
            busy = (not _internal) and self.state["state"] in ("downloading", "verifying", "installing")
            recent = self.state["checkedAt"] and (time.time() - self.state["checkedAt"] < 300)
            if busy or (not force and recent and self.state["state"] in ("available", "uptodate")):
                return dict(self.state)
            if not silent and not _internal:
                self.state["state"] = "checking"
                self.state["msg"] = "Checking GitHub for updates…"
        try:
            req = urllib.request.Request(API_URL, headers={
                "User-Agent": UA,
                "Accept": "application/vnd.github+json",
            })
            with urllib.request.urlopen(req, timeout=15) as r:
                rel = json.loads(r.read(2 * 1024 * 1024).decode("utf-8", "replace"))
            tag = str(rel.get("tag_name") or "").strip()
            latest = tag.lstrip("vV")
            html_url = str(rel.get("html_url") or RELEASES_URL)
            body = str(rel.get("body") or "")
            asset = None
            for a in rel.get("assets") or []:
                name = str(a.get("name") or "")
                if name.lower().startswith("tapdeck-setup-") and name.lower().endswith(".exe"):
                    asset = a
                    break
            newer = bool(latest) and is_newer(latest, version.VERSION)
            sha = _extract_sha(body)
            self._set(
                state="available" if newer else "uptodate",
                latest=latest or version.VERSION,
                tag=tag,
                url=html_url,
                assetName=str(asset.get("name") or "") if asset else "",
                assetUrl=str(asset.get("browser_download_url") or "") if asset else "",
                assetSize=int(asset.get("size") or 0) if asset else 0,
                sha256=sha,
                notes=body[:800],
                progress=0,
                msg=("TapDeck v%s is available" % latest) if newer else ("TapDeck is up to date (v%s)" % version.VERSION),
                checkedAt=int(time.time()),
            )
            return self.info()
        except Exception as e:
            log.warning("Update check failed: %s", e)
            if not silent:
                self._set(state="error", msg="Couldn't check for updates: %s" % e)
            return self.info()

    def start_background(self, on_available=None):
        """Check quietly shortly after startup and every few hours."""
        def loop():
            time.sleep(15)
            while True:
                st = self.check(force=True, silent=True)
                if st["state"] == "available" and st["latest"] and st["latest"] not in self.notified:
                    self.notified.add(st["latest"])
                    if on_available:
                        try:
                            on_available(st)
                        except Exception:
                            pass
                time.sleep(CHECK_INTERVAL_S)
        threading.Thread(target=loop, name="updater-bg", daemon=True).start()

    def start_install(self, on_quit=None):
        """Download, verify and silently run the latest installer, then relaunch TapDeck."""
        if not paths.FROZEN:
            raise RuntimeError("Auto-update is for the installed Windows app; pull from git or download from GitHub")
        with self.lock:
            if self.thread and self.thread.is_alive():
                return dict(self.state)
            self.state["state"] = "downloading"
            self.state["progress"] = 0
            self.state["msg"] = "Starting update…"
        self.thread = threading.Thread(target=self._install_worker, args=(on_quit,), name="updater", daemon=True)
        self.thread.start()
        return self.info()

    def _install_worker(self, on_quit):
        part = ""
        try:
            st = self.info()
            if not st["assetUrl"] or not is_newer(st["latest"], version.VERSION):
                st = self.check(force=True, _internal=True)
            if not is_newer(st["latest"], version.VERSION):
                self._set(state="uptodate", progress=0, msg="TapDeck is already up to date (v%s)" % version.VERSION)
                return
            url = st["assetUrl"]
            name = os.path.basename(st["assetName"] or ("TapDeck-Setup-%s.exe" % st["latest"]))
            if not url or not url.startswith("https://"):
                raise RuntimeError("No Windows installer found on release %s" % (st["tag"] or st["latest"]))
            os.makedirs(self.dir, exist_ok=True)
            dest = os.path.join(self.dir, name)
            part = dest + ".part"
            self._set(state="downloading", progress=0, msg="Downloading %s…" % name)
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            h = hashlib.sha256()
            got = 0
            with urllib.request.urlopen(req, timeout=60) as r, open(part, "wb") as fh:
                total = int(r.headers.get("Content-Length") or st["assetSize"] or 0)
                while True:
                    chunk = r.read(65536)
                    if not chunk:
                        break
                    got += len(chunk)
                    if got > MAX_INSTALLER_BYTES:
                        raise RuntimeError("The downloaded installer was larger than expected")
                    fh.write(chunk)
                    h.update(chunk)
                    pct = int(got * 100 / total) if total > 0 else 0
                    self._set(progress=min(99, pct),
                              msg="Downloading %s (%d%%)…" % (name, min(99, pct)) if total > 0
                              else "Downloading %s (%.1f MB)…" % (name, got / 1048576.0))
            self._set(state="verifying", progress=100, msg="Verifying installer…")
            with open(part, "rb") as fh:
                if fh.read(2) != b"MZ":
                    raise RuntimeError("The downloaded file is not a valid Windows installer")
            expected = st["sha256"]
            actual = h.hexdigest().lower()
            if expected and actual != expected:
                raise RuntimeError("Installer checksum didn't match the release (download may be corrupted)")
            os.replace(part, dest)
            part = ""
            self._set(state="installing", progress=100, msg="Installing TapDeck v%s — restarting…" % st["latest"])
            log.info("Launching silent update to v%s: %s", st["latest"], dest)
            self._launch_and_relaunch(dest, sys.executable)
            # Give the HTTP response a moment to reach the browser before exiting
            time.sleep(0.8)
            if on_quit:
                on_quit()
            else:
                os._exit(0)
        except Exception as e:
            log.warning("Update install failed: %s", e)
            if part and os.path.exists(part):
                try:
                    os.remove(part)
                except OSError:
                    pass
            self._set(state="error", msg=str(e))

    @staticmethod
    def _launch_and_relaunch(installer_path, app_exe):
        """Run the Inno Setup installer silently in a detached helper and start TapDeck again once it finishes."""
        def q(s):
            return "'" + str(s).replace("'", "''") + "'"
        ps = (
            "Start-Sleep -Milliseconds 1200; "
            "$p = Start-Process -FilePath %s -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/CLOSEAPPLICATIONS' -Wait -PassThru; "
            "if ($p.ExitCode -eq 0 -and (Test-Path %s)) { Start-Process -FilePath %s -ArgumentList '--restarted' }"
            % (q(installer_path), q(app_exe), q(app_exe))
        )
        subprocess.Popen(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
            creationflags=CREATE_NO_WINDOW | DETACHED_PROCESS,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            close_fds=True,
        )
