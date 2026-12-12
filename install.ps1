# JJJ Scan Bridge - one line of PowerShell: a menu to install, update, check, start, stop and change the bridge.
# No administrator rights, no .exe installer: the files come from GitHub.
#
#   irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1 | iex
#
# That opens a menu (1 = Install or update, 2 = Check status, ...). To skip the menu, name what to do:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1))) -Action status
# -Action: install | status | start | stop | deps | deps-install | receipts | settings | logs | uninstall | menu
# Any install option (-Version, -Sources, -NoNaps2, ...) without -Action installs at once, without the menu.
#
# Install or update:
#   1. It asks GitHub for the latest release, downloads jjj-scan-bridge-<version>.zip and its .sha256, and compares the
#      SHA-256. A zip that does not match is never used.
#   2. It finds Node.js 20 or later, or downloads a portable one (setup\get-node.ps1: SHA-256 checked, run once).
#   3. It runs the setup program, as the installer does: install, then the portable NAPS2, then start.
#   4. It deletes its temporary folder. The bridge lives in %LOCALAPPDATA%\JJJ Scan Bridge, as after setup.cmd.
# Every other action runs the setup program that is already installed there: nothing is downloaded.
# To update, choose Install again: the settings and the logs stay.
# Read this file before you run it. It is short, and it changes nothing outside the folder of the bridge, the start at
# sign-in of the user (HKCU Run) and a temporary folder.
param(
  [string]$Action = '',         # menu | install | status | start | stop | deps | deps-install | receipts | settings | logs | uninstall
  [string]$SetupArgs = '',      # more flags for the setup program, for example: -Action settings -SetupArgs "--backup on --keep-days 30"
  [switch]$Yes,                 # -Action uninstall: do not ask
  [string]$Version = '',        # install: a release, for example 0.4.1 (default: the latest release)
  [string]$Ref = '',            # install: a branch or tag of the repository, for example main: NO SHA-256 check (a test of a change)
  [string]$From = '',           # install: a zip file or a folder of the bridge on this PC: no download (offline PC, tests)
  [string]$Sources = '',        # install: feeder,duplex,glass | feeder,duplex (a feeder only) | glass (a flatbed only)
  [switch]$NoNaps2,             # install: do not download the portable NAPS2
  [switch]$NoStart,             # install: do not start the bridge
  [switch]$NoAutostart,         # install: do not save the start at sign-in
  [string]$Repo = 'JJJEI/jjj-scan-bridge'
)

# "| iex" cannot take parameters: the same choices as environment variables.
if (-not $Action -and $env:JJJ_ACTION) { $Action = $env:JJJ_ACTION }
if (-not $SetupArgs -and $env:JJJ_SETUP_ARGS) { $SetupArgs = $env:JJJ_SETUP_ARGS }
if (-not $Version -and $env:JJJ_VERSION) { $Version = $env:JJJ_VERSION }
if (-not $Sources -and $env:JJJ_SOURCES) { $Sources = $env:JJJ_SOURCES }
if ($env:JJJ_YES -eq '1') { $Yes = [switch]$true }
if ($env:JJJ_NO_NAPS2 -eq '1') { $NoNaps2 = [switch]$true }
if ($env:JJJ_NO_START -eq '1') { $NoStart = [switch]$true }
if ($env:JJJ_NO_AUTOSTART -eq '1') { $NoAutostart = [switch]$true }

function Say([string]$Text) { Write-Host "  $Text" }
function Get-JJJHome { if ($env:JJJ_SCAN_BRIDGE_HOME) { $env:JJJ_SCAN_BRIDGE_HOME } else { Join-Path $env:LOCALAPPDATA 'JJJ Scan Bridge' } }

function Test-JJJNode([string]$Exe) {
  try { $m = & $Exe -e "process.stdout.write(String(Number(process.versions.node.split('.')[0]) >= 20))" 2>$null; return ($LASTEXITCODE -eq 0 -and "$m" -eq 'true') } catch { return $false }
}
# Node.js 20 or later: the portable one of the bridge, then the PATH, then the usual folder. '' when there is none.
function Find-JJJNode([string]$Deps) {
  $portable = Join-Path $Deps 'node\node.exe'
  if ((Test-Path $portable) -and (Test-JJJNode $portable)) { return $portable }
  $c = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($c -and (Test-JJJNode $c.Source)) { return $c.Source }
  if ($env:ProgramFiles) { $pf = Join-Path $env:ProgramFiles 'nodejs\node.exe'; if ((Test-Path $pf) -and (Test-JJJNode $pf)) { return $pf } }
  return ''
}

# ---- install or update ----
function Install-JJJScanBridge {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # a progress bar makes downloads in Windows PowerShell 5.1 very slow
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

  $home_ = Get-JJJHome
  $deps = Join-Path $home_ 'deps'
  $work = Join-Path ([IO.Path]::GetTempPath()) ("jjj-scan-bridge-install-" + [guid]::NewGuid().ToString('N'))
  Write-Host ''
  Write-Host '  JJJ Scan Bridge - install or update'

  try {
    if ($Sources -and $Sources -notmatch '^(feeder|duplex|glass)(,(feeder|duplex|glass))*$') { throw '-Sources must be a list of feeder, duplex, glass. For example: feeder,duplex' }
    New-Item -ItemType Directory -Force -Path $work | Out-Null

    function Unpack([string]$Zip, [string]$Dest) {
      New-Item -ItemType Directory -Force -Path $Dest | Out-Null
      $tar = if ($env:SystemRoot) { Join-Path $env:SystemRoot 'System32\tar.exe' } else { '' }
      if ($tar -and (Test-Path $tar)) { & $tar -xf $Zip -C $Dest | Out-Null; if ($LASTEXITCODE -ne 0) { throw "tar.exe did not unpack $Zip." } }
      else { Expand-Archive -Path $Zip -DestinationPath $Dest -Force }
    }

    # ---- the files of the bridge ----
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

    # ---- Node.js 20 or later ----
    $node = Find-JJJNode $deps
    if (-not $node) {
      Say 'This PC has no Node.js 20 or later. Getting a portable Node.js from nodejs.org ...'
      & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $source 'setup\get-node.ps1') -Dest $deps | Out-Host
      $node = Join-Path $deps 'node\node.exe'
      if ($LASTEXITCODE -ne 0 -or -not (Test-Path $node)) { throw 'Node.js was not installed. Install Node.js (the LTS version) from https://nodejs.org, then run this again.' }
    }
    Say "Node.js: $node"

    # ---- the setup program ----
    $setupArgs = @((Join-Path $source 'setup\setup.mjs'), 'install', '--no-start')
    if ($Sources) { $setupArgs += @('--sources', $Sources) }
    if ($NoAutostart) { $setupArgs += '--no-autostart' }
    Say 'Installing the bridge ...'
    & $node @setupArgs | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'The setup program did not install the bridge. Read its lines above.' }

    $installed = Join-Path $home_ 'app\setup\setup.mjs'
    if (-not $NoNaps2) {
      Say 'Checking NAPS2 and the scanner ...'
      & $node $installed deps --install | Out-Host
      if ($LASTEXITCODE -ne 0) { Write-Host '  [ !! ] NAPS2 is not ready. Choose "Install or repair dependencies" in the menu, or install NAPS2 from naps2.com.' }
    }
    if (-not $NoStart) {
      & $node $installed start | Out-Host
      if ($LASTEXITCODE -ne 0) { throw 'The bridge did not start. Choose "Check logs" in the menu.' }
    }
    Write-Host ''
    Say 'Done. JJJ Scan Bridge is installed.'
    Say 'Status page:  http://127.0.0.1:47826/'
    Say 'To check, start, stop or change it, run this script again and use the menu.'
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

# ---- every other action: the setup program that is installed ----
# `Words`: what goes after setup.mjs, for example 'status' or 'deps --install'. It runs in this console, so that the
# colours and the questions of the setup program work.
function Invoke-JJJSetup([string]$Words) {
  $home_ = Get-JJJHome
  $setup = Join-Path $home_ 'app\setup\setup.mjs'
  if (-not (Test-Path $setup)) { Write-Host '  JJJ Scan Bridge is not installed on this PC. Choose "Install or update" first.' -ForegroundColor Red; return 1 }
  $node = Find-JJJNode (Join-Path $home_ 'deps')
  if (-not $node) { Write-Host '  This PC has no Node.js 20 or later. Choose "Install or update": it gets a portable one.' -ForegroundColor Red; return 1 }
  # Not Start-Process -Wait: it also waits for the bridge that "start" leaves running. The setup program shares this console.
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $node
  $psi.Arguments = "`"$setup`" $Words $SetupArgs"
  $psi.UseShellExecute = $false
  $p = [System.Diagnostics.Process]::Start($psi)
  $p.WaitForExit()
  return [int]$p.ExitCode
}

function Confirm-JJJ([string]$Question) {
  try { $a = Read-Host "  $Question (y/N)" } catch { return $false }
  return ($a -match '^\s*y')
}

function Invoke-JJJUninstall {
  $words = 'uninstall --yes'
  if (-not $Yes) {
    if ([Console]::IsInputRedirected) { Write-Host '  To uninstall without a question, add -Yes.' -ForegroundColor Red; return 1 }
    if (-not (Confirm-JJJ 'Remove JJJ Scan Bridge from this PC?')) { Say 'Nothing was removed.'; return 0 }
    if (Confirm-JJJ 'Keep the settings and the logs?') { $words += ' --keep-settings' }
  }
  return Invoke-JJJSetup $words
}

$ACTIONS = @{
  status = 'status'; start = 'start'; stop = 'stop'; deps = 'deps'; 'deps-install' = 'deps --install'
  receipts = 'receipts'; settings = 'settings'; logs = 'logs'
}

function Invoke-JJJAction([string]$Name) {
  switch ($Name) {
    'install' { return (Install-JJJScanBridge) }
    'uninstall' { return (Invoke-JJJUninstall) }
    default { return (Invoke-JJJSetup $ACTIONS[$Name]) }
  }
}

function Show-JJJMenu {
  $items = [ordered]@{
    '1' = @('Install or update', 'install'); '2' = @('Check status', 'status'); '3' = @('Start the bridge', 'start')
    '4' = @('Stop the bridge', 'stop'); '5' = @('Check dependencies (Node.js, NAPS2, the scanner)', 'deps')
    '6' = @('Install or repair dependencies (portable NAPS2, receipt settings)', 'deps-install')
    '7' = @('Receipt settings only', 'receipts'); '8' = @('Show or change the settings', 'settings')
    '9' = @('Check logs', 'logs'); 'U' = @('Uninstall', 'uninstall')
  }
  $code = 0
  while ($true) {
    Write-Host ''
    Write-Host '  JJJ Scan Bridge' -ForegroundColor Cyan
    Write-Host '  ---------------'
    foreach ($k in $items.Keys) { Write-Host ("   {0}   {1}" -f $k, $items[$k][0]) }
    Write-Host '   0   Exit'
    Write-Host ''
    try { $pick = (Read-Host '  Type a number, then press Enter').Trim().ToUpper() } catch { break }
    if (-not $pick -or $pick -eq '0' -or $pick -eq 'Q') { break }
    if (-not $items.Contains($pick)) { Say 'Choose a number from the list.'; continue }
    $code = Invoke-JJJAction $items[$pick][1]
    try { [void](Read-Host '  Press Enter to go back to the menu') } catch { break }
  }
  return $code
}

# ---- what to do ----
$VALID = @('menu', 'install', 'uninstall') + $ACTIONS.Keys
$installOptions = [bool]($Version -or $Ref -or $From -or $Sources -or $NoNaps2 -or $NoStart -or $NoAutostart)
if (-not $Action) { $Action = if ($installOptions -or [Console]::IsInputRedirected) { 'install' } else { 'menu' } }
$Action = $Action.ToLower()

if ($env:OS -ne 'Windows_NT') { Write-Host '  JJJ Scan Bridge is for Windows 10 and 11.' -ForegroundColor Red; $code = 1 }
elseif ($VALID -notcontains $Action) { Write-Host "  -Action must be one of: $($VALID -join ', ')" -ForegroundColor Red; $code = 1 }
elseif ($Action -eq 'menu') { $code = Show-JJJMenu }
else { $code = Invoke-JJJAction $Action }
# "exit" would close the window of a person who pasted the line: only a file run (-File) sets the exit code.
if ($PSCommandPath) { exit $code }
