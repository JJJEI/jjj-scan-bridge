# JJJ Scan Bridge - the script installer. One line in PowerShell installs (or updates) the bridge for the Windows user
# who runs it. No administrator rights, no .exe installer: the files come from GitHub.
#
#   irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1 | iex
#
# With options (a script block takes parameters; "| iex" does not):
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1))) -Sources feeder,duplex
#
# What it does:
#   1. It asks GitHub for the latest release, downloads jjj-scan-bridge-<version>.zip and its .sha256, and compares the
#      SHA-256. A zip that does not match is never used.
#   2. It finds Node.js 20 or later, or downloads a portable one (setup\get-node.ps1: SHA-256 checked, run once).
#   3. It runs the setup program, as the installer does: install, then the portable NAPS2, then start.
#   4. It deletes its temporary folder. The bridge lives in %LOCALAPPDATA%\JJJ Scan Bridge, as after setup.cmd.
# To update, run the same line again: the settings and the logs stay.
# Read this file before you run it. It is short, and it changes nothing outside the folder of the bridge, the start at
# sign-in of the user (HKCU Run) and a temporary folder.
param(
  [string]$Version = '',        # a release, for example 0.4.1 (default: the latest release)
  [string]$Ref = '',            # a branch or tag of the repository, for example main: NO SHA-256 check (a test of a change)
  [string]$From = '',           # a zip file or a folder of the bridge on this PC: no download (offline PC, tests)
  [string]$Sources = '',        # feeder,duplex,glass | feeder,duplex (a feeder only) | glass (a flatbed only)
  [switch]$NoNaps2,             # do not download the portable NAPS2
  [switch]$NoStart,             # do not start the bridge
  [switch]$NoAutostart,         # do not save the start at sign-in
  [string]$Repo = 'JJJEI/jjj-scan-bridge'
)

# "| iex" cannot take parameters: the same choices as environment variables.
if (-not $Version -and $env:JJJ_VERSION) { $Version = $env:JJJ_VERSION }
if (-not $Sources -and $env:JJJ_SOURCES) { $Sources = $env:JJJ_SOURCES }
if ($env:JJJ_NO_NAPS2 -eq '1') { $NoNaps2 = [switch]$true }
if ($env:JJJ_NO_START -eq '1') { $NoStart = [switch]$true }
if ($env:JJJ_NO_AUTOSTART -eq '1') { $NoAutostart = [switch]$true }

function Install-JJJScanBridge {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # a progress bar makes downloads in Windows PowerShell 5.1 very slow
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
  function Say([string]$Text) { Write-Host "  $Text" }

  $home_ = if ($env:JJJ_SCAN_BRIDGE_HOME) { $env:JJJ_SCAN_BRIDGE_HOME } else { Join-Path $env:LOCALAPPDATA 'JJJ Scan Bridge' }
  $deps = Join-Path $home_ 'deps'
  $work = Join-Path ([IO.Path]::GetTempPath()) ("jjj-scan-bridge-install-" + [guid]::NewGuid().ToString('N'))
  Write-Host ''
  Write-Host '  JJJ Scan Bridge - script installer'

  try {
    if ($env:OS -ne 'Windows_NT') { throw 'JJJ Scan Bridge is for Windows 10 and 11.' }
    if ($Sources -and $Sources -notmatch '^(feeder|duplex|glass)(,(feeder|duplex|glass))*$') { throw '-Sources must be a list of feeder, duplex, glass. For example: feeder,duplex' }
    New-Item -ItemType Directory -Force -Path $work | Out-Null

    function Unpack([string]$Zip, [string]$Dest) {
      New-Item -ItemType Directory -Force -Path $Dest | Out-Null
      $tar = if ($env:SystemRoot) { Join-Path $env:SystemRoot 'System32\tar.exe' } else { '' }
      if ($tar -and (Test-Path $tar)) { & $tar -xf $Zip -C $Dest | Out-Null; if ($LASTEXITCODE -ne 0) { throw "tar.exe did not unpack $Zip." } }
      else { Expand-Archive -Path $Zip -DestinationPath $Dest -Force }
    }

    # ---- 1. the files of the bridge ----
    $source = ''
    if ($From) {
      if (-not (Test-Path $From)) { throw "-From: $From does not exist." }
      if ((Get-Item $From).PSIsContainer) { $source = (Resolve-Path $From).Path }
      else { Say "Unpacking $From ..."; Unpack (Resolve-Path $From).Path (Join-Path $work 'src') }
    } else {
      $zip = Join-Path $work 'bridge.zip'
      $api = @{ Headers = @{ 'User-Agent' = 'jjj-scan-bridge-install'; 'Accept' = 'application/vnd.github+json' }; UseBasicParsing = $true }
      if ($Ref) {
        Say "Downloading the files of '$Ref' from GitHub. There is NO SHA-256 check for a branch or tag: use this to test a change only."
        Invoke-WebRequest -Uri "https://github.com/$Repo/archive/$Ref.zip" -OutFile $zip @api
      } else {
        Say 'Asking GitHub for the release ...'
        $url = if ($Version) { "https://api.github.com/repos/$Repo/releases/tags/v$($Version.TrimStart('v'))" } else { "https://api.github.com/repos/$Repo/releases/latest" }
        $release = Invoke-RestMethod -Uri $url @api
        $v = ([string]$release.tag_name).TrimStart('v')
        $zipAsset = $release.assets | Where-Object { $_.name -eq "jjj-scan-bridge-$v.zip" } | Select-Object -First 1
        $sumAsset = $release.assets | Where-Object { $_.name -eq "jjj-scan-bridge-$v.zip.sha256" } | Select-Object -First 1
        if (-not $zipAsset -or -not $sumAsset) { throw "The release $v has no jjj-scan-bridge-$v.zip with its .sha256 (releases before 0.4.1 have none). Use a newer release, or the installer .exe from https://github.com/$Repo/releases" }
        $want = ([string](Invoke-WebRequest -Uri $sumAsset.browser_download_url @api).Content).Trim().Split()[0].ToLower()
        Say "Downloading $($zipAsset.name) ..."
        Invoke-WebRequest -Uri $zipAsset.browser_download_url -OutFile $zip @api
        $got = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash.ToLower()
        if ($got -ne $want) { throw "The download is not correct (SHA-256 $got, expected $want). Nothing was installed. Try again." }
        Say "SHA-256 is correct: $got"
      }
      Unpack $zip (Join-Path $work 'src')
    }
    if (-not $source) {
      $source = Join-Path $work 'src'
      if (-not (Test-Path (Join-Path $source 'setup\setup.mjs'))) {
        $inner = Get-ChildItem -Path $source -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'setup\setup.mjs') } | Select-Object -First 1
        if (-not $inner) { throw 'The download has no setup\setup.mjs. It is not JJJ Scan Bridge.' }
        $source = $inner.FullName
      }
    }
    if (-not (Test-Path (Join-Path $source 'setup\setup.mjs'))) { throw "$source has no setup\setup.mjs. It is not the folder of JJJ Scan Bridge." }

    # ---- 2. Node.js 20 or later ----
    function NodeOk([string]$Exe) {
      try { $m = & $Exe -e "process.stdout.write(String(Number(process.versions.node.split('.')[0]) >= 20))" 2>$null; return ($LASTEXITCODE -eq 0 -and "$m" -eq 'true') } catch { return $false }
    }
    $node = ''
    $portable = Join-Path $deps 'node\node.exe'
    if ((Test-Path $portable) -and (NodeOk $portable)) { $node = $portable }
    if (-not $node) { $c = Get-Command node.exe -ErrorAction SilentlyContinue; if ($c -and (NodeOk $c.Source)) { $node = $c.Source } }
    if (-not $node -and $env:ProgramFiles) { $pf = Join-Path $env:ProgramFiles 'nodejs\node.exe'; if ((Test-Path $pf) -and (NodeOk $pf)) { $node = $pf } }
    if (-not $node) {
      Say 'This PC has no Node.js 20 or later. Getting a portable Node.js from nodejs.org ...'
      & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $source 'setup\get-node.ps1') -Dest $deps | Out-Host
      if ($LASTEXITCODE -ne 0 -or -not (Test-Path $portable)) { throw 'Node.js was not installed. Install Node.js (the LTS version) from https://nodejs.org, then run this line again.' }
      $node = $portable
    }
    Say "Node.js: $node"

    # ---- 3. the setup program ----
    $setup = Join-Path $source 'setup\setup.mjs'
    $setupArgs = @($setup, 'install', '--no-start')
    if ($Sources) { $setupArgs += @('--sources', $Sources) }
    if ($NoAutostart) { $setupArgs += '--no-autostart' }
    Say 'Installing the bridge ...'
    & $node @setupArgs | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'The setup program did not install the bridge. Read its lines above.' }

    $installed = Join-Path $home_ 'app\setup\setup.mjs'
    if (-not $NoNaps2) {
      Say 'Checking NAPS2 and the scanner ...'
      & $node $installed deps --install | Out-Host
      if ($LASTEXITCODE -ne 0) { Write-Host '  [ !! ] NAPS2 is not ready. Run "Check or install dependencies" in the setup menu, or install NAPS2 from naps2.com.' }
    }
    if (-not $NoStart) {
      & $node $installed start | Out-Host
      if ($LASTEXITCODE -ne 0) { throw 'The bridge did not start. Run: setup.cmd logs (in the folder app of the bridge).' }
    }
    Write-Host ''
    Say 'Done. JJJ Scan Bridge is installed.'
    Say 'Status page:  http://127.0.0.1:47826/'
    Say "Setup menu:   $(Join-Path $home_ 'app\setup.cmd')"
    Say 'Update:       run the same line again.'
    return 0
  }
  catch {
    Write-Host ''
    Write-Host "  JJJ Scan Bridge was not installed: $($_.Exception.Message)" -ForegroundColor Red
    return 1
  }
  finally {
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

$code = Install-JJJScanBridge
# "exit" would close the window of a person who pasted the line: only a file run (-File) sets the exit code.
if ($PSCommandPath) { exit $code }
