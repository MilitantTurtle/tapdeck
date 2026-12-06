# Adds (or with -Remove, deletes) a "TapDeck" shortcut in the Startup folder so the
# server starts hidden at logon.
param([switch]$Remove)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'TapDeck.lnk'
if ($Remove) { Remove-Item $lnk -ErrorAction SilentlyContinue; 'Startup shortcut removed.'; return }
$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut($lnk)
$s.TargetPath = Join-Path $root '.venv\Scripts\pythonw.exe'
$s.Arguments = '"' + (Join-Path $root 'server.py') + '"'
$s.WorkingDirectory = $root
$s.IconLocation = Join-Path $root 'web\icon.ico'
$s.Description = 'TapDeck iPad control deck server'
$s.Save()
"Startup shortcut created: $lnk"
