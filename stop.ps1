# Stops TapDeck (the tray app or a server started with -NoTray). Quit from the tray icon does the same.
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$p = Get-CimInstance Win32_Process -Filter "Name='TapDeck.exe' OR Name='pythonw.exe' OR Name='python.exe'" |
    Where-Object { $_.CommandLine -like "*$(Join-Path $root 'tray.py')*" -or $_.CommandLine -like "*$(Join-Path $root 'server.py')*" }
if (-not $p) { 'TapDeck is not running.'; return }
$p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
'TapDeck stopped.'
