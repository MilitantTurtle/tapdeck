# Builds the files for PC-off mode, where the tablet keeps its Home Assistant keys working while the PC
# is off. Copy the folder this makes into Home Assistant's config\www\tapdeck (HA serves config\www at
# /local), then open http://<home-assistant>:8123/local/tapdeck/ on the tablet and add it to the home
# screen. See "PC-off mode" in the README.
#
#   .\make-ha-bundle.ps1 -PcUrl http://192.168.1.50:8686             # -> .\ha-bundle\tapdeck
#   .\make-ha-bundle.ps1 -PcUrl http://192.168.1.50:8686 -Out X:\www\tapdeck
#   .\make-ha-bundle.ps1 -PcUrl http://192.168.1.50:8686 -PcByHost @{ '10.0.0.10' = 'http://10.0.0.50:8686' }
#
# Run it again (and copy again) after updating TapDeck, so the PC-off deck matches.
param(
    [Parameter(Mandatory = $true)][string]$PcUrl,   # where TapDeck runs, as the tablet reaches it
    [hashtable]$PcByHost,                            # optional map of HA shell hostname -> alternate PC URL (e.g. VPN)
    [string]$Out
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Out) { $Out = Join-Path $root 'ha-bundle\tapdeck' }
$PcUrl = $PcUrl.TrimEnd('/')
if ($PcUrl -notmatch '^https?://[^/''"]+$') { throw 'PcUrl should look like http://192.168.1.50:8686' }

$pcByHostJs = ''
if ($PcByHost -and $PcByHost.Count -gt 0) {
    $pairs = foreach ($k in ($PcByHost.Keys | Sort-Object)) {
        $hk = ([string]$k).Trim().ToLowerInvariant()
        if ($hk -notmatch '^[a-z0-9._-]+$') { throw "PcByHost key should be a hostname or IP: $k" }
        $hv = ([string]$PcByHost[$k]).Trim().TrimEnd('/')
        if ($hv -notmatch '^https?://[^/''"]+$') { throw "PcByHost value for '$k' should look like http://192.168.1.50:8686" }
        "'$hk': '$hv'"
    }
    $pcByHostJs = ", pcByHost: { $($pairs -join ', ') }"
}

$web = Join-Path $root 'web'
New-Item -ItemType Directory -Force $Out | Out-Null
Get-ChildItem $Out -File | Remove-Item
foreach ($f in 'index.html', 'shell.js', 'app.js', 'lang.js', 'auth.js', 'icons.js', 'style.css', 'christmas.html', 'birthday.html', 'specialdays.js', 'days.html', 'days.js', 'birthday-font.woff2', 'birthday-font-OFL.txt', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest') {
    Copy-Item (Join-Path $web $f) $Out
}
$utf8 = New-Object Text.UTF8Encoding $false
$v = [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
[IO.File]::WriteAllText((Join-Path $Out 'app.html'), [IO.File]::ReadAllText((Join-Path $web 'app.html')).Replace('{{v}}', $v), $utf8)
$cfg = "/* PC-off mode: where the full deck runs. Made by make-ha-bundle.ps1. */`nwindow.TD_SHELL = { pc: '$PcUrl'$pcByHostJs };`n"
[IO.File]::WriteAllText((Join-Path $Out 'shell-config.js'), $cfg, $utf8)
"PC-off bundle ready in $Out (full deck from $PcUrl)"
