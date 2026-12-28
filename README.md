# TapDeck

A stream-deck style control panel for a Windows PC, used from a phone/tablet or any other
device that can use a web browser. It was built for an old iPad Air and works on iOS 12 Safari, so the front-end is
plain ES2017 and runs on almost anything.

It needs nothing but Windows and Python: a tray icon runs it, and everything else is set up from the
phone/tablet. Home Assistant support is there if you want it, and stays out of the way if you don't.

![TapDeck on a tablet: PC page](docs/pc-silver.png)

- Media keys, volume, mute speakers / microphone (keys light up when muted)
- **Keep on top**: pin the front window above everything (the key shows which app), unpin all
- Lock PC, monitors off, show desktop, Task Manager, **TaskDeck Manager** (focus, close, or kill running windows), any keyboard shortcut
- **Mouse & Keyboard page**: full-screen trackpad with scroll/click/drag, live tablet typing, and a toggleable 6-row PC keyboard (with `Esc` and `F1–F12`) guarded by Enable/Lock
- **Per-app Volume Mixer**, **Clipboard sharer** (PC ↔ phone/tablet with recent history), and **Screen OCR** (drag over any area of the PC's screen like Snipping Tool, or take the active window or full screen; Windows' built-in OCR reads the text and copies it to PC or tablet)
- **Multi-action Macros** (chain PC actions, hotkeys, apps, URLs, Home Assistant calls, delays, sounds, and page jumps on one key) and **Auto-switch pages** (automatically jump to a deck page when a chosen PC app comes to the front)
- **Optional Password lock**: protect TapDeck with a password (saved per device in a cookie; this PC on `localhost` never needs it)
- Open apps (searchable Start-menu list, or **drag & drop Windows `.lnk`/`.url` shortcuts, games, or links** straight onto a page in TapDeck Launcher or a PC browser — the app's own icon is grabbed automatically), files,
  websites (opened on the PC) or run a PowerShell command
- **Home Assistant** (optional): toggle lights, switches, fans, covers, scenes, scripts, with live on/off state
- **Info keys** from Home Assistant sensors (optional): bin days (a bin's calendar lights up the day before and on
  the day), energy prices and costs, power use, weather, dates and anything else with a state
- Live stats bar: CPU, RAM, VRAM, GPU load and temperatures (from AIDA64 if it's running,
  otherwise read directly, and only while the deck is open); reorder, hide items or move it left/right
- **Voice changer** (with TapDeck Mic): Deep, Monster, High, Chipmunk, Alien, Robot, Radio, Cave, or your own
  mix of pitch, ring modulation, echo, grit and radio saved as your own presets; a Voice changer page switches
  them from the phone/tablet
- **Soundboard and TapDeck Mic** (optional): sound keys that play on your speakers and, through a virtual
  cable, into Discord or any voice chat, mixed with your own mic after a boost, noise gate, compressor,
  normaliser and limiter. A mixer window (tray > Mic & Soundboard) has meters, sliders and presets. **No PC microphone?** Use your **phone or tablet as your PC's microphone over Wi-Fi** (guided one-click setup in the Setup Wizard)
- **Voice typing** (optional): click into any text box on the PC, tap a key and talk; Whisper turns it into
  text on the PC itself (offline, on the graphics card if there is one) and types it where the cursor is
- **Camera keys**: show an RTSP stream (an IP camera) full screen on the phone/tablet; the PC converts it with ffmpeg
  while you watch
- **Special days** (optional): pick the days you'd like a surprise on, and an animated screen opens by itself on the day:
  birthdays, Pancake Day, Valentine's Day, Mother's Day, St Patrick's Day, April Fools' Day, Easter, Star Wars Day,
  Father's Day, Halloween, Bonfire Night and New Year's Eve. There's a Christmas screensaver in December too, and any of
  them can be shown any time from Settings. Names and birthdays stay on your own devices
- Multiple pages, swipe left/right between them
- Everything is edited on the phone/tablet: long-press a key, pick an action, an icon (built-in symbols,
  emoji, a photo, or the app's icon) and colours
- Themes: Silver, Titanium, Graphite, Ocean, Forest, Ember, Sunrise, Midnight or your own
  3-colour gradient; Metal, Glass or Solid keys; any grid size

| | |
|---|---|
| ![Home Assistant page](docs/home-graphite.png) | ![Apps page](docs/apps-ocean.png) |
| Home Assistant page (Graphite theme) | Apps page (Ocean theme, Glass keys) |
| ![Settings](docs/settings.png) | ![Editing a key](docs/editor.png) |
| Settings: themes, colours and layout | Editing a key on the phone/tablet |
| ![Soundboard page](docs/soundboard-midnight.png) | ![Voice changer page](docs/voice-ember.png) |
| Soundboard page (Midnight theme) | Voice changer page (Ember theme) |

<sub>Screenshots use demo data.</sub>

## Requirements
- Windows 10 or 11
- A phone/tablet, or any device that can use a browser (iOS 12 or later on an iPad/iPhone), on the same network (or a VPN like ZeroTier/Tailscale)

## Install (Windows)
1. Download **TapDeck-Setup.exe** from the [latest release](https://github.com/MilitantTurtle/tapdeck/releases/latest)
   and run it. It installs just for you, no admin rights needed. The installer isn't code-signed, so Windows
   SmartScreen may say *Windows protected your PC*: click **More info > Run anyway**.
2. The **setup wizard** opens and walks you through it:
   - **Your phone/tablet**: scan the QR code (or type the address), then *Add to Home Screen* for a full-screen app.
     The wizard shows when the phone/tablet has connected.
   - **Microphone & soundboard** (optional): installs [VB-CABLE](https://vb-audio.com/Cable/) for you (downloaded
     from VB-Audio, signature checked; you click *Yes* and *Install Driver*), picks your mic, sets the sound,
     removes whine and tells you what to choose in Discord.
   - **Home Assistant** (optional), **special day surprises** (optional: birthdays, Halloween, New Year's Eve and
     more; names and dates stay on your own devices) and **Start with Windows**.

   Untick what you don't want to go through on the first page (this only skips the page, it turns nothing off), or press *Skip* on a step. TapDeck remembers what you left out
   and lists it in the Launcher's **Setup** tab for later.
3. On the **Connect your tablet** step, TapDeck checks Windows Firewall automatically and offers a one-click
   **Allow TapDeck in Windows Firewall** button if needed (asks Windows once for administrator permission and
   only allows port `8686` from your local Wi-Fi/LAN and private VPNs — never the public internet).

TapDeck then lives in the notification area (it may be under the ^ arrow). Double-click it for the
**TapDeck Launcher** (the mixer, tablet address, setup, data folder and log), or right-click it for updates,
**Start with Windows**, **Restart** and **Quit**. Your pages, settings and sounds are in `%LOCALAPPDATA%\TapDeck`;
uninstall from Windows Settings > Apps (it asks before deleting them).

If the phone/tablet can't connect and Windows never asked, allow the port once in an **admin** PowerShell:
```powershell
New-NetFirewallRule -DisplayName "TapDeck" -Direction Inbound -Protocol TCP -LocalPort 8686 -RemoteAddress LocalSubnet -Profile Private -Action Allow
```

## Run from source
Needs Python 3.9 or newer.
```powershell
git clone https://github.com/MilitantTurtle/tapdeck.git
cd tapdeck
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.\start.ps1
```
From source, settings live in the `data` folder next to the code, and the setup wizard opens on the first start.
`.\build.ps1` builds `dist\TapDeck\TapDeck.exe` (PyInstaller) and, with [Inno Setup 6](https://jrsoftware.org/isdl.php)
installed, `dist\TapDeck-Setup-<version>.exe`.

## Optional extras

### Home Assistant
In Home Assistant, open your profile > Security > **Long-lived access tokens** > Create token. On
the deck, open Settings (gear) > Home Assistant, enter your HA address and the token, and press
**Save & test**. The token stays on the PC in `data/settings.json` and is only sent to the
phone/tablet if you turn on PC-off mode (below). Then long-press an empty slot on any page and choose *Home Assistant* to add entities.

### AIDA64 (optional)
If AIDA64 is running, TapDeck can read its sensor values instead of polling the hardware itself:
Preferences > Hardware Monitoring > External Applications > tick *Enable shared memory*, and tick
CPU Utilization, Memory Utilization, Used Memory, Free Memory, GPU Utilization and the GPU
dedicated/used memory items. Settings > PC stats shows which source is in use. Without AIDA64,
TapDeck uses psutil and NVIDIA's NVML.

### Soundboard and TapDeck Mic (optional)
Sound keys play on your speakers straight away. To make them (and your voice, with effects) reach
Discord or other voice chat, TapDeck needs a virtual cable to act as a microphone: Windows only lets a
driver create one, and TapDeck doesn't install drivers.

1. Get a virtual cable from [vb-audio.com/Cable](https://vb-audio.com/Cable/) and run its setup as
   administrator, then reboot. The free **VB-CABLE** works if you don't use it for anything else: pick
   "CABLE Input" under Devices > Cable in the mixer. If you do, get **VB-CABLE A+B** (donationware), which
   adds separate cables; TapDeck finds "CABLE-A Input" by itself.
2. Optional: in Control Panel > Sound, rename the cable's playback side to **TapDeck Feed** and its
   recording side to **TapDeck Mic**, so it's easy to spot. Check your real speakers and microphone are
   still the defaults (installers sometimes take over).
3. Tray > **Mic & Soundboard...** opens the mixer: switch TapDeck Mic on, pick a preset, and add sounds
   (drop files in, or put them in `data/sounds`: wav, mp3, ogg, flac, opus; m4a/aac too if
   [ffmpeg](https://ffmpeg.org) is on the PATH). **Import from Discord** copies soundboard sounds from the
   Discord app's cache on this PC (play or preview them in Discord first; built-in sounds keep their names).
   **Put new sounds on the deck** fills the Soundboard page.
   **Export to zip** saves the sounds you pick, already trimmed, to your Downloads folder to share; they're ordinary
   audio files, so they also play without TapDeck. **Import zip** (or dropping the zip in) adds only the ones you don't have.
4. In Discord: User Settings > Voice & Video > Input Device: the cable's recording side (the mixer
   names it, e.g. "CABLE Output" or "TapDeck Mic").

**Voice changer:** the *Natural* voices move the pitch and the size of the voice separately, so they don't sound like a
chipmunk or a slowed-down tape (30 ms of extra delay). TapDeck can also run **VST3 voice plugins** as voices: install
one on the PC, then **Look for plugins on this PC** in the mixer. It looks in the usual VST3 folders and in
`data/plugins`. Each plugin runs in its own process with its own licence, and TapDeck comes with none. While one is
loading, or if it stops, your mic is silent rather than sending your real voice. Needs `pedalboard` (in `requirements.txt`).

![Mixer: levels, mic presets, clean-up and soundboard](docs/mixer.png)

![Mixer: effects, voice changer and devices](docs/mixer-voice.png)

<sub>The mixer window (tray > Mic & Soundboard), with demo sounds and devices.</sub>

Your mic first goes through clean-up filters (**AI noise remover** powered by DPDFNet-2 — Apache 2.0, 10 MB one-time download on first enable, with *Keep quiet speech* and *Keep word endings* options — or built-in **noise reduction** with **Find background noise** to learn a steady fan in 5 quiet seconds, low cut for rumble, a **whine filter** and an optional high cut), then gain, noise gate, compressor (with **Reset to default**) and normaliser; then sounds are mixed in and a limiter stops
clipping (about 20 ms of extra delay; +50 ms with AI noise remover). For a mic that whines (USB mics often pick up a tone every 1 kHz),
press **Find whine** in the mixer while you're quiet: it listens for 2.5 s and puts narrow notch filters
on every tone it hears, filling in the rest of a harmonic series. **My mic presets** saves all of that
(clean-up, boost, gate, compressor, normaliser, limiter) under a name, and a *Mic preset* key switches to it. Your voice only reaches TapDeck Mic while TapDeck is
running; the *TapDeck Mic* and *Mic effects* keys switch it and the effects on and off. Settings live in
`data/mic.json`. It needs `numpy`, `sounddevice`, `soundfile`, `scipy` and (for AI noise removal) `onnxruntime` (in `requirements.txt`); without
them the rest of TapDeck works as before.

### Mouse & Keyboard page and TaskDeck Manager
- **Mouse & Keyboard page:** included by default (or add one from Edit > *New page* > *Mouse & Keyboard*). It starts
  guarded behind an **Enable** button so swiping left still flips back to your other pages; tap **Enable** to use the
  trackpad (move, tap-click, double-tap-drag, two-finger right-click & scroll, right scroll strip, Left/Mid/Right/Drag-lock,
  live tablet typing and PC shortcut bar) or toggle to a full 6-row built-in **PC Keyboard** with `Esc` and `F1–F12` along
  the top. Tap **Lock** (or switch pages via the clickable top dots / header swipe) to re-engage the guard.
- **TaskDeck Manager:** a built-in *PC action* key (included on the default PC page) that opens a popup listing your
  visible running windows with search, sort (open order / RAM / name), **Focus**, graceful **Close**, and two-tap
  confirmed **Kill** (`taskkill /F`). TapDeck itself and Windows system processes are protected.

### Voice typing (optional)
A *Voice typing* key records the PC's microphone (the one picked in the mixer, through the same clean-up
filters), turns it into text with [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and types it
into whatever has focus on the PC. Tapping the phone/tablet doesn't move the PC's focus, so click into a text box,
tap the key, talk, and stop talking (or tap again). Nothing goes online except the one-time model download.

Install it into TapDeck's Python environment (from source; the packaged TapDeck.exe doesn't include it yet):
```powershell
.venv\Scripts\python -m pip install -r requirements-dictation.txt
```
or `.\install.ps1 -Dest <folder> -Dictation`. With an NVIDIA card it runs on the GPU (the requirements bring
the CUDA libraries, about 1 GB); otherwise on the CPU, where the *Small* or *Base* model is the better pick.
Long-press a key > *Voice typing (dictation)* to add one; the same sheet picks the model (Large v3 Turbo by
default, 1.6 GB, downloaded to `data/models` on first use or with *Download it now*), language, when to stop,
what to type after the text (a space, nothing, or Enter to send a chat message) and when to free the model's
memory (10 idle minutes by default). Whisper runs in its own process (`dictate_worker.py`), so loading it never
slows the deck and freeing it gives all its memory back. Text can't be typed into windows running as
administrator, and some games ignore typed text.

To decide yourself when the model is in memory, use separate keys: under *This key* in the same sheet pick
*Loads and unloads the speech model* (or two keys, *Only loads* and *Only unloads*) and *Only listens*. A model loaded
this way stays until you unload it (the idle timer doesn't apply); the listening key starts at once, stops when tapped again, types as
you talk, and never loads the model by itself.

### Camera keys
Long-press a key > *Camera (RTSP stream)* and paste the camera's `rtsp://` address. Tapping the key shows the camera
full screen on the phone/tablet, without sound; *Back* returns to the deck. Browsers can't play RTSP, so ffmpeg on the PC turns
it into pictures, once per camera however many devices watch, and stops a few seconds after the last one closes it.
*Size* sets how big a picture that phone/tablet or PC gets, up to all the camera sends; each one remembers its own. Bigger
pictures need better Wi-Fi.
*Record* saves the camera's own picture and sound, not the converted one, to `Videos\TapDeck` on the PC, or the folder you
set on the key. It starts with the 30 seconds before you tapped it: while someone watches, the PC keeps those in memory
(never on disk). It uses the connection you're already watching over, and carries on when you close the camera, until you tap *Stop* (or for two hours). If the camera can pan and tilt over ONVIF, using the login in its
address, arrows move it a step at a time (there's a setting on the key for cameras that turn the wrong way).
Windows may ask once to let ffmpeg through the firewall. The address, with any login in it, is saved in
`data/config.json` and any device on the `allow` list can read it.

### PC-off mode (optional)
Normally the phone/tablet loads TapDeck from the PC, so when the PC is off there's nothing to show. PC-off
mode hosts the page on Home Assistant instead: the phone/tablet loads the full deck from the PC as usual,
and when the PC doesn't answer it switches by itself to a Home Assistant-only deck (your layout, with
the Home Assistant keys working and the PC keys dimmed), then back again when the PC returns.

1. Build the files, giving the PC's address as the phone/tablet reaches it:
   `.\make-ha-bundle.ps1 -PcUrl http://<pc-ip>:8686` (writes `ha-bundle\tapdeck`). If you also reach Home Assistant and
   the PC over a VPN such as ZeroTier or Tailscale, pass `-PcByHost @{ '<ha-vpn-ip>' = 'http://<pc-vpn-ip>:8686' }`.
2. Copy that `tapdeck` folder into Home Assistant's `config/www/` (Home Assistant serves `www` at
   `/local`; if `www` didn't exist before, restart Home Assistant once).
3. On the phone/tablet open `http://<home-assistant>:8123/local/tapdeck/index.html` and add *that* to the
   home screen (it replaces the old icon).
4. With the PC on, open Settings > *Home Assistant when the PC is off* > **Set up on this tablet**.
   This copies the Home Assistant token from the PC to the phone/tablet (stored in the browser there), so
   the phone/tablet can talk to Home Assistant itself. **Forget** removes it.

Entities in `haBlocklist` stay blocked in PC-off mode too. Re-run steps 1-2 after updating TapDeck so
the PC-off deck matches. Pictures uploaded as key icons live on the PC, so they don't show while it's off.

## Running
- `start.ps1` starts TapDeck with its tray icon; `start.ps1 -Restart` restarts it; `stop.ps1` stops it
  (or use the tray menu). `start.ps1 -NoTray` runs just the server, with no icon.
- Run from source, TapDeck shows in Windows as `pythonw.exe`. `install.ps1 -Dest <folder> -OwnName` makes it
  `TapDeck.exe` instead (Task Manager, volume mixer, microphone use). Firewall rules made for `pythonw.exe` don't
  cover it, so allow it again if Windows asks.
- To run it from another folder (keeping the clone as a working copy): `install.ps1 -Dest D:\Programs\TapDeck`
  copies the app there, sets up its Python environment and starts it. Add `-CopyData` the first time to
  bring your pages and settings along; run it again after `git pull` to update. The target's `data\` is
  never overwritten.
- `install-startup.ps1` adds a Startup-folder shortcut so it starts at logon
  (`install-startup.ps1 -Remove` deletes it); the tray's **Start with Windows** does the same.
- Log: `data/tapdeck.log`.
- After an update, open decks pick up the new version by themselves within a few seconds. The page you
  open (`/`) is a small shell that never reloads; the deck runs inside it, so a home-screen app on an
  iPad updates without going blank. If the PC can't be reached it says so and keeps retrying.

## Using it
- Swipe left/right to change page (arrow keys on a PC browser).
- **Long-press any key** to edit it, or long-press an empty slot to add one.
- The **pencil** turns on edit mode: tap keys to edit them, and rename, add, delete or reorder pages.
  **Grid** gives the current page its own number of columns and rows (otherwise it uses Settings > Layout).
  In a key's editor, **Move** lets you tap another slot, on any page, to swap with it.

### Language

TapDeck speaks English and German. Switch with **English | Deutsch** at the top of the mixer, the launcher and the setup
wizard, or in the deck's Settings. It applies to every device, and to the tray menu. Names you chose yourself (keys, pages,
sounds) stay as they are, and the special day screens are in English. The German texts are in `web/lang.js`; a text that is
missing there shows in English.

## Settings file
`data/settings.json` is created on first run. Things you may want to change:

| Key | Default | What it does |
|---|---|---|
| `port` | `8686` | Port the deck is served on |
| `allow` | private ranges, Tailscale + localhost | Networks allowed to connect (CIDR list). Narrow it to your LAN/VPN subnets. |
| `haBlocklist` | `[]` | Home Assistant entities that can never be shown or controlled from the deck, e.g. a plug that powers the PC itself |
| `hosts` | `[]` | Other names you open TapDeck by, such as `tapdeck.example.com` on a reverse proxy. IP addresses, PC names and home network or Tailscale names work without this |
| `statsSource` | `auto` | `auto` (AIDA64 if available) or `builtin` |
| `vramCleaner` | `""` | Optional: folder of a VRAM Cleaner install (`VramCleaner.ps1`); enables its keys |

Restart TapDeck after editing it (tray > Restart). Your pages and keys are in `data/config.json` (the previous
save is kept as `config.json.bak`).

## Security
Anyone who can reach the port can press any key, including *PowerShell command* keys. Set an optional
**Password** in deck Settings (no username needed): the server stores only a PBKDF2 hash and remembers
unlocked devices via a signed `HttpOnly` cookie (with a token fallback for cross-origin Home Assistant
frames), rate-limits wrong guesses, and lets you sign out all devices at any time. Requests from this PC
itself (`localhost`) skip the password so the Launcher keeps working and you can never lock yourself out.
Still keep it on a trusted network: leave the firewall rule limited to your local subnet and keep `allow` narrow.

## Files
`tray.py` (tray icon; runs the server), `server.py` (HTTP server and API), `winactions.py` (audio, keys, windows, app list),
`micfx.py` (TapDeck Mic: mic effects, voice changer, soundboard mixing), `denoise_ai.py` (optional AI noise remover, DPDFNet-2), `voiceshift.py` (natural voices), `plugins.py` + `pluginhost.py` (VST3 voice plugins), `dictate.py` + `dictate_worker.py` (voice typing), `stream.py` (camera keys), `discordcache.py` (sounds from Discord's cache), `vbcable.py` (VB-CABLE installer), `paths.py` (where files live, source or exe), `netinfo.py`, `startup.py`,
`web/setup.html` + `web/setup.js` (setup wizard), `build.ps1` + `packaging/` (exe and installer), `web/mixer.html` + `web/mixer.js` (the mixer),
`stats.py` (AIDA64 shared memory/registry, fallback psutil + NVML), `appicons.py` (shell icons to
PNG), `defaults.py` (first-run pages and settings), `web/index.html` + `web/shell.js` (the shell),
`web/app.html` + `web/app.js` (the deck), `web/lang.js` (the German texts and the language switch), `web/specialdays.js` (which days, and when), `web/days.html` + `web/days.js` (their screens), `make-ha-bundle.ps1` (PC-off mode files), `web/` (front-end, plain ES2017 for iOS 12
Safari: no `?.`, `??` or flex `gap`), `tools/make_icons.py` (home-screen icon).

## License
GPL-3.0. See [LICENSE](LICENSE).

The birthday and special day screens' lettering is [Dancing Script](https://github.com/googlefonts/DancingScript), under the
[SIL Open Font License](web/birthday-font-OFL.txt).
