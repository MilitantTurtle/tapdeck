# Starts TapDeck with its tray icon (tray.py, which runs the server). -NoTray runs just the server.
# -Restart stops a running copy first.
# Started through WMI so TapDeck isn't a child of whatever launched this script
# (so it doesn't close when the window or app that ran this script closes).
param([switch]$Restart, [switch]$NoTray)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$pyw = Join-Path $root '.venv\Scripts\pythonw.exe'
$own = Join-Path $root '.venv\Scripts\TapDeck.exe'  # with install.ps1 -OwnName
$script = Join-Path $root ($(if ($NoTray) { 'server.py' } else { 'tray.py' }))

$running = Get-CimInstance Win32_Process -Filter "Name='TapDeck.exe' OR Name='pythonw.exe' OR Name='python.exe'" |
    Where-Object { $_.CommandLine -like "*$(Join-Path $root 'tray.py')*" -or $_.CommandLine -like "*$(Join-Path $root 'server.py')*" }
if ($running) {
    if (-not $Restart) { "TapDeck is already running (PID $($running.ProcessId -join ', '))."; return }
    $running | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Milliseconds 800
}
if (Test-Path $own) {
    # after a new version or a Python update (while TapDeck isn't running: Windows locks a running exe)
    try { & (Join-Path $root '.venv\Scripts\python.exe') (Join-Path $root 'ownexe.py') | Out-Null } catch { }
    if ($LASTEXITCODE) { Write-Warning "Couldn't refresh $own; using it as it is." }
    $pyw = $own
}
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine = "`"$pyw`" `"$script`""; CurrentDirectory = $root }
if ($r.ReturnValue -ne 0) { throw "Couldn't start TapDeck (WMI code $($r.ReturnValue))" }
"TapDeck started (PID $($r.ProcessId))."
