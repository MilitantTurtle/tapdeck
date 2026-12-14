# PyInstaller spec for TapDeck.exe (the tray app with the server + WebView2 launcher inside). Built by build.ps1.
# One folder (dist\TapDeck): TapDeck.exe + _internal\ (Python, packages, web\, bin\ffmpeg*.exe). No console window.
import os

import imageio_ffmpeg
from PyInstaller.utils.hooks import collect_all

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()

wv_datas, wv_bins, wv_hidden = [], [], []
for pkg in ("webview", "pythonnet", "clr_loader"):
    d, b, h = collect_all(pkg)
    wv_datas += d
    wv_bins += b
    wv_hidden += h

a = Analysis(
    [os.path.join(ROOT, "tray.py")],
    pathex=[ROOT],
    binaries=wv_bins,
    datas=[(os.path.join(ROOT, "web"), "web"), (FFMPEG, "bin")] + wv_datas,
    hiddenimports=["server", "micfx", "discordcache", "vbcable", "updater", "netinfo", "startup", "appicons", "stats",
                   "winactions", "defaults", "paths", "version", "launcher", "qrcode.image.svg", "scipy.signal",
                   "pycaw.pycaw", "comtypes.stream", "yt_dlp", "yt_dlp.extractor.youtube",
                   "yt_dlp.downloader.http", "yt_dlp.downloader.fragment", "yt_dlp.downloader.hls",
                   "yt_dlp.downloader.dash"] + wv_hidden,
    excludes=["tkinter", "matplotlib", "PIL", "IPython", "pytest", "PyInstaller"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="TapDeck", console=False,
          icon=os.path.join(ROOT, "web", "icon.ico"), version=os.path.join(SPECPATH, "version_info.txt"))
coll = COLLECT(exe, a.binaries, a.datas, name="TapDeck")
