# PyInstaller spec for TapDeck.exe (the tray app with the server + WebView2 launcher inside). Built by build.ps1.
# One folder (dist\TapDeck): TapDeck.exe + _internal\ (Python, packages, web\, bin\ffmpeg*.exe). No console window.
import os

import imageio_ffmpeg
from PyInstaller.utils.hooks import collect_all, copy_metadata

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()

wv_datas, wv_bins, wv_hidden = [], [], []
for pkg in ("webview", "pythonnet", "clr_loader", "onnxruntime"):
    d, b, h = collect_all(pkg)
    wv_datas += d
    wv_bins += b
    wv_hidden += h

a = Analysis(
    [os.path.join(ROOT, "tray.py")],
    pathex=[ROOT],
    binaries=wv_bins,
    datas=[(os.path.join(ROOT, "web"), "web"), (FFMPEG, "bin")] + wv_datas +
    copy_metadata("pedalboard"),  # with its licence (GPL-3.0, like TapDeck)
    hiddenimports=["server", "layoutmerge", "stream", "onvif", "micfx", "denoise_ai", "voiceshift", "soundpack", "plugins", "pluginhost", "pedalboard", "pedalboard_native", "discordcache", "vbcable", "updater", "nettls", "truststore", "netinfo", "startup", "appicons", "stats",
                   "winactions", "defaults", "paths", "version", "launcher", "dictate", "dictate_worker", "qrcode.image.svg", "scipy.signal",
                   "pycaw.pycaw", "comtypes.stream", "yt_dlp", "yt_dlp.extractor.youtube",
                   "yt_dlp.downloader.http", "yt_dlp.downloader.fragment", "yt_dlp.downloader.hls",
                   "yt_dlp.downloader.dash"] + wv_hidden,
    # voice typing (faster-whisper + CUDA, 1.5 GB+) isn't bundled yet: keep it out even when the .venv has it
    excludes=["tkinter", "matplotlib", "PIL", "IPython", "pytest", "PyInstaller", "faster_whisper", "ctranslate2",
              "nvidia", "av", "tokenizers", "huggingface_hub"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="TapDeck", console=False,
          icon=os.path.join(ROOT, "web", "icon.ico"), version=os.path.join(SPECPATH, "version_info.txt"))
coll = COLLECT(exe, a.binaries, a.datas, name="TapDeck")
