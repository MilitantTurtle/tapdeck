# Starts the TapDeck server with no window. Use -Restart to stop a running copy first.
# Started through WMI so the server isn't a child of whatever launched this script
# (so it doesn't close when the window or app that ran this script closes).
param([switch]$Restart)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$pyw = Join-Path $root '.venv\Scripts\pythonw.exe'
$server = Join-Path $root 'server.py'

$running = Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" |
    Where-Object { $_.CommandLine -like "*$server*" }
if ($running) {
    if (-not $Restart) { "TapDeck is already running (PID $($running.ProcessId -join ', '))."; return }
    $running | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Milliseconds 800
}
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine = "`"$pyw`" `"$server`""; CurrentDirectory = $root }
if ($r.ReturnValue -ne 0) { throw "Couldn't start TapDeck (WMI code $($r.ReturnValue))" }
"TapDeck started (PID $($r.ProcessId))."
