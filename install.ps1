# Installs or updates TapDeck in another folder and runs it from there, so the folder you cloned can stay
# a working copy. The target's data\ folder (your pages, keys and settings) is never overwritten.
#
#   .\install.ps1 -Dest D:\Programs\TapDeck             # install or update, then (re)start it from there
#   .\install.ps1 -Dest D:\Programs\TapDeck -CopyData   # first install: also bring this folder's data\
#
# To start it at logon, run install-startup.ps1 in the target folder once.
param(
    [Parameter(Mandatory = $true)][string]$Dest,
    [switch]$CopyData
)
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$Dest = [IO.Path]::GetFullPath($Dest)
if ($Dest.TrimEnd('\') -ieq $src.TrimEnd('\')) { throw 'Dest is this folder; pick another one.' }
New-Item -ItemType Directory -Force $Dest | Out-Null

# app files
$files = 'server.py', 'micfx.py', 'discordcache.py', 'paths.py', 'netinfo.py', 'startup.py', 'vbcable.py', 'updater.py', 'version.py', 'winactions.py', 'stats.py', 'appicons.py', 'defaults.py', 'launcher.py', 'requirements.txt',
         'tray.py', 'start.ps1', 'stop.ps1', 'install-startup.ps1', 'make-ha-bundle.ps1', 'LICENSE', 'README.md'
foreach ($f in $files) { Copy-Item (Join-Path $src $f) (Join-Path $Dest $f) -Force }
# web\ is mirrored, so files removed here go there too
robocopy (Join-Path $src 'web') (Join-Path $Dest 'web') /MIR /NJH /NJS /NP /NFL /NDL | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copying web\ failed (robocopy exit $LASTEXITCODE)" }

# data\ (only copied on request, and never over an existing setup)
$data = Join-Path $Dest 'data'
if ($CopyData) {
    if (Test-Path (Join-Path $data 'config.json')) {
        Write-Warning "$data already has a config.json; leaving it alone."
    } elseif (Test-Path (Join-Path $src 'data')) {
        robocopy (Join-Path $src 'data') $data /E /XF *.log *.bundle /NJH /NJS /NP /NFL /NDL | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "Copying data\ failed (robocopy exit $LASTEXITCODE)" }
        "Copied data\ (pages, keys, icons, settings)."
    }
}

# Python environment
$venvPy = Join-Path $Dest '.venv\Scripts\python.exe'
if (-not (Test-Path $venvPy)) {
    $base = Get-Command python -ErrorAction SilentlyContinue
    if ($base) { & $base.Source -m venv (Join-Path $Dest '.venv') } else { & py -3 -m venv (Join-Path $Dest '.venv') }
    if (-not (Test-Path $venvPy)) { throw "Couldn't create the Python environment in $Dest\.venv" }
}
& $venvPy -m pip install --quiet --disable-pip-version-check -r (Join-Path $Dest 'requirements.txt')
if ($LASTEXITCODE) { throw "pip install failed (exit $LASTEXITCODE)" }

"Installed to $Dest"
& (Join-Path $Dest 'start.ps1') -Restart
