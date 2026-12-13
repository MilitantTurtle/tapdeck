# Builds dist\TapDeck\TapDeck.exe (PyInstaller) and, if Inno Setup 6 is installed, dist\TapDeck-Setup-<version>.exe.
#   .\build.ps1            # needs the .venv (run install.ps1 or: python -m venv .venv; .venv\Scripts\pip install -r requirements.txt)
param([switch]$NoInstaller, [string]$Iscc)
$ErrorActionPreference = 'Continue'  # native tools log to stderr; exit codes are checked instead
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
$py = Join-Path $root '.venv\Scripts\python.exe'
if (-not (Test-Path $py)) { throw 'No .venv here: python -m venv .venv; .venv\Scripts\pip install -r requirements.txt' }
& $py -m pip install --quiet --disable-pip-version-check -r requirements.txt pyinstaller
if ($LASTEXITCODE) { throw 'pip install failed' }
$version = (& $py -c "import version; print(version.VERSION)").Trim()

# Windows file version info for TapDeck.exe
$parts = ($version.Split('.') + @('0', '0', '0'))[0..3] -join ', '
@"
VSVersionInfo(ffi=FixedFileInfo(filevers=($parts), prodvers=($parts)), kids=[
 StringFileInfo([StringTable('040904B0', [StringStruct('ProductName', 'TapDeck'), StringStruct('FileDescription', 'TapDeck tablet control deck'),
  StringStruct('FileVersion', '$version'), StringStruct('ProductVersion', '$version'), StringStruct('OriginalFilename', 'TapDeck.exe'),
  StringStruct('LegalCopyright', 'GPL-3.0')])]), VarFileInfo([VarStruct('Translation', [1033, 1200])])])
"@ | Set-Content -Encoding utf8 (Join-Path $root 'packaging\version_info.txt')

& $py -m PyInstaller --noconfirm --clean --distpath (Join-Path $root 'dist') --workpath (Join-Path $root 'build') (Join-Path $root 'packaging\TapDeck.spec')
if ($LASTEXITCODE) { throw 'PyInstaller failed' }
"Built dist\TapDeck\TapDeck.exe ($version)"

if ($NoInstaller) { return }
$iscc = @($Iscc, "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
    Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $iscc) { Write-Warning 'Inno Setup 6 not found, so no installer was made (get it from https://jrsoftware.org/isdl.php).'; return }
& $iscc /Qp "/DAppVersion=$version" (Join-Path $root 'packaging\TapDeck.iss')
if ($LASTEXITCODE) { throw 'Inno Setup failed' }
"Built dist\TapDeck-Setup-$version.exe"
