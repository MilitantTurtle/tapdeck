# Adds (or with -Remove, deletes) a "TapDeck" shortcut in the Startup folder so TapDeck (tray icon +
# server) starts at logon. The tray menu's "Start with Windows" runs this too.
param([switch]$Remove)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'TapDeck.lnk'
if ($Remove) { Remove-Item $lnk -ErrorAction SilentlyContinue; 'Startup shortcut removed.'; return }
$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut($lnk)
$own = Join-Path $root '.venv\Scripts\TapDeck.exe'  # with install.ps1 -OwnName
$s.TargetPath = $(if (Test-Path $own) { $own } else { Join-Path $root '.venv\Scripts\pythonw.exe' })
$s.Arguments = '"' + (Join-Path $root 'tray.py') + '"'
$s.WorkingDirectory = $root
$s.IconLocation = Join-Path $root 'web\icon.ico'
$s.Description = 'TapDeck tablet control deck'
$s.Save()
"Startup shortcut created: $lnk"
