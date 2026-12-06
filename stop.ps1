# Stops the TapDeck server.
$server = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'server.py'
$p = Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" | Where-Object { $_.CommandLine -like "*$server*" }
if (-not $p) { 'TapDeck is not running.'; return }
$p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
'TapDeck stopped.'
