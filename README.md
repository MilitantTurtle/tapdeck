# TapDeck

A stream-deck style control panel for a Windows PC, used from a tablet's web browser. It was built
for an old iPad Air (iOS 12 Safari), so the front-end is plain ES2017 and runs on almost anything.

![TapDeck on a tablet: PC page](docs/pc-silver.png)

- Media keys, volume, mute speakers / microphone (keys light up when muted)
- **Keep on top**: pin the front window above everything (the key shows which app), unpin all
- Lock PC, monitors off, show desktop, Task Manager, any keyboard shortcut
- Open apps (searchable Start-menu list, and the app's own icon is grabbed automatically), files,
  websites (opened on the PC) or run a PowerShell command
- **Home Assistant**: toggle lights, switches, fans, covers, scenes, scripts, with live on/off state
- **Info keys** from Home Assistant sensors: bin days (a bin's calendar lights up the day before and on
  the day), energy prices and costs, power use, weather, dates and anything else with a state
- Live stats bar: CPU, RAM, VRAM, GPU load and temperatures (from AIDA64 if it's running,
  otherwise read directly, and only while the deck is open); reorder, hide items or move it left/right
- Multiple pages, swipe left/right between them
- Everything is edited on the tablet: long-press a key, pick an action, an icon (built-in symbols,
  emoji, a photo, or the app's icon) and colours
- Themes: Silver, Titanium, Graphite, Ocean, Forest, Ember, Sunrise, Midnight or your own
  3-colour gradient; Metal, Glass or Solid keys; any grid size

| | |
|---|---|
| ![Home Assistant page](docs/home-graphite.png) | ![Apps page](docs/apps-ocean.png) |
| Home Assistant page (Graphite theme) | Apps page (Ocean theme, Glass keys) |
| ![Settings](docs/settings.png) | ![Editing a key](docs/editor.png) |
| Settings: themes, colours and layout | Editing a key on the tablet |

<sub>Screenshots use demo data.</sub>

## Requirements
- Windows 10 or 11
- Python 3.9 or newer
- A tablet or phone on the same network (or a VPN like ZeroTier/Tailscale)

## Install
```powershell
git clone https://github.com/MilitantTurtle/tapdeck.git
cd tapdeck
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.\start.ps1
```
Then open `http://<your-PC's-IP>:8686` on the tablet. On an iPad: Share > **Add to Home Screen**
for a full-screen app with its own icon.

### Firewall
Windows blocks incoming connections by default. In an **admin** PowerShell:
```powershell
New-NetFirewallRule -DisplayName "TapDeck" -Direction Inbound -Protocol TCP -LocalPort 8686 -RemoteAddress LocalSubnet -Profile Private -Action Allow
```

### Home Assistant
In Home Assistant, open your profile > Security > **Long-lived access tokens** > Create token. On
the deck, open Settings (gear) > Home Assistant, enter your HA address and the token, and press
**Save & test**. The token stays on the PC in `data/settings.json` and is only sent to the
tablet if you turn on PC-off mode (below). Then long-press an empty slot on any page and choose *Home Assistant* to add entities.

### AIDA64 (optional)
If AIDA64 is running, TapDeck can read its sensor values instead of polling the hardware itself:
Preferences > Hardware Monitoring > External Applications > tick *Enable shared memory*, and tick
CPU Utilization, Memory Utilization, Used Memory, Free Memory, GPU Utilization and the GPU
dedicated/used memory items. Settings > PC stats shows which source is in use. Without AIDA64,
TapDeck uses psutil and NVIDIA's NVML.

### PC-off mode (optional)
Normally the tablet loads TapDeck from the PC, so when the PC is off there's nothing to show. PC-off
mode hosts the page on Home Assistant instead: the tablet loads the full deck from the PC as usual,
and when the PC doesn't answer it switches by itself to a Home Assistant-only deck (your layout, with
the Home Assistant keys working and the PC keys dimmed), then back again when the PC returns.

1. Build the files, giving the PC's address as the tablet reaches it:
   `.\make-ha-bundle.ps1 -PcUrl http://<pc-ip>:8686` (writes `ha-bundle\tapdeck`).
2. Copy that `tapdeck` folder into Home Assistant's `config/www/` (Home Assistant serves `www` at
   `/local`; if `www` didn't exist before, restart Home Assistant once).
3. On the tablet open `http://<home-assistant>:8123/local/tapdeck/index.html` and add *that* to the
   home screen (it replaces the old icon).
4. With the PC on, open Settings > *Home Assistant when the PC is off* > **Set up on this tablet**.
   This copies the Home Assistant token from the PC to the tablet (stored in the browser there), so
   the tablet can talk to Home Assistant itself. **Forget** removes it.

Entities in `haBlocklist` stay blocked in PC-off mode too. Re-run steps 1-2 after updating TapDeck so
the PC-off deck matches. Pictures uploaded as key icons live on the PC, so they don't show while it's off.

## Running
- `start.ps1` starts the server hidden; `start.ps1 -Restart` restarts it; `stop.ps1` stops it.
- To run it from another folder (keeping the clone as a working copy): `install.ps1 -Dest D:\Programs\TapDeck`
  copies the app there, sets up its Python environment and starts it. Add `-CopyData` the first time to
  bring your pages and settings along; run it again after `git pull` to update. The target's `data\` is
  never overwritten.
- `install-startup.ps1` adds a Startup-folder shortcut so it starts at logon
  (`install-startup.ps1 -Remove` deletes it).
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

## Settings file
`data/settings.json` is created on first run. Things you may want to change:

| Key | Default | What it does |
|---|---|---|
| `port` | `8686` | Port the deck is served on |
| `allow` | private ranges + localhost | Networks allowed to connect (CIDR list). Narrow it to your LAN/VPN subnets. |
| `haBlocklist` | `[]` | Home Assistant entities that can never be shown or controlled from the deck, e.g. a plug that powers the PC itself |
| `statsSource` | `auto` | `auto` (AIDA64 if available) or `builtin` |
| `vramCleaner` | `""` | Optional: folder of a VRAM Cleaner install (`VramCleaner.ps1`); enables its keys |

Restart the server after editing it. Your pages and keys are in `data/config.json` (the previous
save is kept as `config.json.bak`).

## Security
Anyone who can reach the port can press any key, including *PowerShell command* keys, and there is
no login. Keep it on a trusted network: leave the firewall rule limited to your local subnet and
keep `allow` narrow.

## Files
`server.py` (HTTP server and API), `winactions.py` (audio, keys, windows, app list),
`stats.py` (AIDA64 shared memory/registry, fallback psutil + NVML), `appicons.py` (shell icons to
PNG), `defaults.py` (first-run pages and settings), `web/index.html` + `web/shell.js` (the shell),
`web/app.html` + `web/app.js` (the deck), `make-ha-bundle.ps1` (PC-off mode files), `web/` (front-end, plain ES2017 for iOS 12
Safari: no `?.`, `??` or flex `gap`), `tools/make_icons.py` (home-screen icon).

## License
GPL-3.0. See [LICENSE](LICENSE).
