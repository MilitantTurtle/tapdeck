"""Moving a camera (pan and tilt) from its camera key, over ONVIF.

Uses the camera and login in the key's rtsp:// address, on the local network. Every move is one small step that ends by
itself, so a lost connection can't leave the camera turning. The login is never logged or put in an error.
"""
import base64
import datetime
import hashlib
import os
import re
import socket
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import unquote, urlsplit
from xml.sax.saxutils import escape

PORTS = (2020, 80, 8000, 8080, 8899)  # 2020 is Tapo; the others are common elsewhere
STEP = 0.1        # of the camera's whole range
NUDGE_S = 0.4     # for cameras that can only be told to start and stop
RETRY_S = 60      # look again this long after finding nothing
WAYS = {"left": (-1, 0), "right": (1, 0), "up": (0, 1), "down": (0, -1)}
WSSE = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-"
DEVICE = 'xmlns="http://www.onvif.org/ver10/device/wsdl"'
MEDIA = 'xmlns="http://www.onvif.org/ver10/media/wsdl"'
PTZ = 'xmlns="http://www.onvif.org/ver20/ptz/wsdl"'
TT = 'xmlns="http://www.onvif.org/ver10/schema"'

_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class Camera:
    def __init__(self, url):
        u = urlsplit(url)
        self.host, self.user, self.pw = u.hostname, unquote(u.username or ""), unquote(u.password or "")
        self.skew = 0.0
        self.lock = threading.Lock()
        self.found = time.monotonic()
        self.profile = None  # stays None if this camera can't be moved
        for port in PORTS:
            if self._open(port):
                self.port = port
                try:
                    if self._look():
                        return
                except (OSError, ValueError):
                    pass

    def _open(self, port):
        try:
            socket.create_connection((self.host, port), 1).close()
            return True
        except OSError:
            return False

    def _call(self, path, body, auth=True):
        head = ""
        if auth and self.user:
            nonce = os.urandom(16)
            at = datetime.datetime.fromtimestamp(time.time() + self.skew, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            digest = base64.b64encode(hashlib.sha1(nonce + at.encode() + self.pw.encode()).digest()).decode()
            head = ('<s:Header><Security xmlns="%swssecurity-secext-1.0.xsd"><UsernameToken><Username>%s</Username>'
                    '<Password Type="%susername-token-profile-1.0#PasswordDigest">%s</Password><Nonce>%s</Nonce>'
                    '<Created xmlns="%swssecurity-utility-1.0.xsd">%s</Created></UsernameToken></Security></s:Header>'
                    % (WSSE, escape(self.user), WSSE, digest, base64.b64encode(nonce).decode(), WSSE, at))
        xml = '<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">%s<s:Body>%s</s:Body></s:Envelope>' % (head, body)
        host = "[%s]" % self.host if ":" in self.host else self.host
        req = urllib.request.Request("http://%s:%d%s" % (host, self.port, path), xml.encode(),
                                     {"Content-Type": "application/soap+xml; charset=utf-8"})
        with _opener.open(req, timeout=5) as r:
            return r.read(1 << 20).decode("utf-8", "replace")

    @staticmethod
    def _service(xml, tag):
        m = re.search(r"<(?:\w+:)?%s>.*?<(?:\w+:)?XAddr>\s*https?://[^/<]+(/[^<\s]*)" % tag, xml, re.S)
        return m.group(1) if m else None

    def _look(self):
        dev = "/onvif/device_service"
        try:  # logins are refused if the clocks differ, so go by the camera's
            m = re.search(r"UTCDateTime>(.*?)</(?:\w+:)?UTCDateTime>", self._call(dev, "<GetSystemDateAndTime %s/>" % DEVICE, False), re.S)
            v = [int(re.search(r"%s>(\d+)<" % k, m.group(1)).group(1)) for k in ("Year", "Month", "Day", "Hour", "Minute", "Second")]
            self.skew = datetime.datetime(*v, tzinfo=datetime.timezone.utc).timestamp() - time.time()
        except (AttributeError, ValueError, OSError):
            self.skew = 0.0
        caps = self._call(dev, "<GetCapabilities %s><Category>All</Category></GetCapabilities>" % DEVICE)
        self.ptz, media = self._service(caps, "PTZ"), self._service(caps, "Media")
        if not self.ptz or not media:
            return False
        for p in re.split(r"(?=<(?:\w+:)?Profiles[\s>])", self._call(media, "<GetProfiles %s/>" % MEDIA))[1:]:
            m = re.search(r'token="([^"]+)"', p)
            if m and "PTZConfiguration" in p:
                nodes = self._call(self.ptz, "<GetNodes %s/>" % PTZ)
                self.steps = "RelativePanTiltTranslationSpace" in nodes
                if not self.steps and "ContinuousPanTiltVelocitySpace" not in nodes:
                    return False
                self.profile = m.group(1)
                return True
        return False

    def move(self, way):
        x, y = WAYS[way]
        token = "<ProfileToken>%s</ProfileToken>" % self.profile
        with self.lock:
            if self.steps:
                self._call(self.ptz, '<RelativeMove %s>%s<Translation><PanTilt %s x="%g" y="%g"/></Translation></RelativeMove>'
                           % (PTZ, token, TT, x * STEP, y * STEP))
                return
            try:
                self._call(self.ptz, '<ContinuousMove %s>%s<Velocity><PanTilt %s x="%g" y="%g"/></Velocity><Timeout>PT1S</Timeout></ContinuousMove>'
                           % (PTZ, token, TT, x * 0.5, y * 0.5))
                time.sleep(NUDGE_S)
            finally:
                self._call(self.ptz, "<Stop %s>%s<PanTilt>true</PanTilt></Stop>" % (PTZ, token))


_cams = {}
_lock = threading.Lock()


def get(url):
    """The Camera behind an rtsp:// address; its profile is None if it can't be moved."""
    with _lock:
        c = _cams.get(url)
        if c is None or (c.profile is None and time.monotonic() - c.found > RETRY_S):
            c = _cams[url] = Camera(url)
        return c


def can_move(url):
    try:
        return get(url).profile is not None
    except (OSError, ValueError, TypeError):
        return False


def move(url, way):
    if way not in WAYS:
        raise ValueError("Unknown direction")
    c = get(url)
    if c.profile is None:
        raise RuntimeError("This camera can't be moved from TapDeck")
    try:
        c.move(way)
    except urllib.error.HTTPError as e:
        if e.code in (400, 500):  # what cameras answer at the end of their range
            raise RuntimeError("The camera can't go further that way")
        raise RuntimeError("The camera refused to move")
    except OSError:
        raise RuntimeError("Can't reach the camera")
