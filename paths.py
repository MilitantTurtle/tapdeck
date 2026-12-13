"""Where TapDeck's files are, both when run from source and as the packaged TapDeck.exe.

From source:  code, web\\ and data\\ sit together in the folder you run it from.
Packaged:     code and web\\ are inside the install folder (read-only for the app); your pages, settings,
              sounds and log live in %LOCALAPPDATA%\\TapDeck so updates and uninstalls never touch them.
Set TAPDECK_DATA to use another data folder (handy for testing).
"""
import os
import sys

FROZEN = bool(getattr(sys, "frozen", False))
APP = getattr(sys, "_MEIPASS", None) if FROZEN else os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(APP, "web")
if os.environ.get("TAPDECK_DATA"):
    DATA = os.path.abspath(os.environ["TAPDECK_DATA"])
elif FROZEN:
    DATA = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "TapDeck")
else:
    DATA = os.path.join(APP, "data")
os.makedirs(DATA, exist_ok=True)


def launch_command():
    """[program, args...] that starts the TapDeck tray app (for shortcuts and restarts)."""
    if FROZEN:
        return [sys.executable]
    pyw = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
    return [pyw if os.path.exists(pyw) else sys.executable, os.path.join(APP, "tray.py")]
