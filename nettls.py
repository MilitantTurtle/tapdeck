"""HTTPS requests checked the way Windows itself checks certificates.

Python loads every root and intermediate from the Windows stores into OpenSSL in a random order. When the stores
hold two certificates with the same name (such as USERTrust ECC as a root, and as an intermediate signed by the old
Comodo "AAA Certificate Services"), OpenSSL may follow the one that leads nowhere and refuse a good site. It also
can't fetch a root Windows hasn't needed yet. truststore hands the check to Windows, which does both.
"""
import logging
import ssl
import urllib.request

try:
    import truststore
except ImportError:  # not installed: Python's own check, which is just as strict but can refuse good sites
    truststore = None

log = logging.getLogger("tapdeck")


def context():
    if truststore:
        try:
            return truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        except Exception as e:
            log.warning("Windows certificate check unavailable (%s); using Python's", e)
    return ssl.create_default_context()


def urlopen(req, timeout):
    return urllib.request.urlopen(req, timeout=timeout, context=context())
