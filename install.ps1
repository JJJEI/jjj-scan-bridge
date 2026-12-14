# JJJ Scan Bridge - one line of PowerShell: a menu to install, update, check, start, stop and change the bridge.
# No administrator rights, no .exe installer: the files come from GitHub.
#
#   irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1 | iex
#
# That opens a menu: move with the arrow keys and press Enter, or press a number (1 = Install or update, 2 = Check status, ...).
# In a small window, in a pipe, or with -Plain, it is a numbered list. To skip the menu, name what to do:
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
  [switch]$KeepSettings,        # -Action uninstall -Yes: keep the settings and the logs (the question keeps them by default)
  [switch]$Plain,               # the numbered menu, not the one with the arrow keys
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
if ($env:JJJ_KEEP_SETTINGS -eq '1') { $KeepSettings = [switch]$true }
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
        # Windows PowerShell 5.1 gives the .sha256 file as bytes (a release file has no text type): decode it, then take the first word.
        $sumContent = (Invoke-WebRequest -Uri $sumAsset.browser_download_url @api).Content
        $sumText = if ($sumContent -is [byte[]]) { [Text.Encoding]::ASCII.GetString($sumContent) } else { [string]$sumContent }
        $want = $sumText.Trim().Split()[0].ToLower()
        if ($want -notmatch '^[0-9a-f]{64}$') { throw "The .sha256 file of the release is not a SHA-256 ($want). Nothing was installed." }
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

# `Default`: the answer for Enter alone. The question shows it in capitals: (y/N) or (Y/n).
function Confirm-JJJ([string]$Question, [bool]$Default = $false) {
  $hint = if ($Default) { '(Y/n)' } else { '(y/N)' }
  try { $a = Read-Host "  $Question $hint" } catch { return $Default }
  if ($a -match '^\s*$') { return $Default }
  return ($a -match '^\s*y')
}

function Invoke-JJJUninstall {
  $words = 'uninstall --yes'
  if ($Yes) { if ($KeepSettings) { $words += ' --keep-settings' } }
  else {
    if ([Console]::IsInputRedirected) { Write-Host '  To uninstall without a question, add -Yes (and -KeepSettings to keep the settings and the logs).' -ForegroundColor Red; return 1 }
    if (-not (Confirm-JJJ 'Remove JJJ Scan Bridge from this PC?')) { Say 'Nothing was removed.'; return 0 }
    # Enter alone keeps them: an uninstall before a new install must not lose the settings by mistake.
    if (Confirm-JJJ 'Keep the settings and the logs?' $true) { $words += ' --keep-settings' }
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

# ---- the menu ----
$MENU = @(
  [pscustomobject]@{ Key = '1'; Label = 'Install or update'; Action = 'install'; Hint = 'Download the latest release and install it. Keeps your settings.' }
  [pscustomobject]@{ Key = '2'; Label = 'Check status'; Action = 'status'; Hint = 'Installed, on or off, sign-in start, Node.js, NAPS2, the scanners.' }
  [pscustomobject]@{ Key = '3'; Label = 'Start the bridge'; Action = 'start'; Hint = 'Start the bridge without a window.' }
  [pscustomobject]@{ Key = '4'; Label = 'Stop the bridge'; Action = 'stop'; Hint = 'Stop the bridge. It starts again at the next sign-in.' }
  [pscustomobject]@{ Key = '5'; Label = 'Check dependencies'; Action = 'deps'; Hint = 'Look for Node.js, NAPS2 and the scanner. Changes nothing.' }
  [pscustomobject]@{ Key = '6'; Label = 'Install or repair dependencies'; Action = 'deps-install'; Hint = 'Get the portable NAPS2 (SHA-256 checked); save receipt settings.' }
  [pscustomobject]@{ Key = '7'; Label = 'Receipt settings only'; Action = 'receipts'; Hint = 'TWAIN for an Epson DS scanner, a receipt-long page, Auto-crop.' }
  [pscustomobject]@{ Key = '8'; Label = 'Show or change the settings'; Action = 'settings'; Hint = 'Show the settings. Flags change them (-SetupArgs).' }
  [pscustomobject]@{ Key = '9'; Label = 'Check logs'; Action = 'logs'; Hint = 'The last lines of the log of the bridge.' }
  [pscustomobject]@{ Key = 'U'; Label = 'Uninstall'; Action = 'uninstall'; Hint = 'Remove the bridge. It asks; Enter keeps the settings and logs.' }
  [pscustomobject]@{ Key = '0'; Label = 'Exit'; Action = 'exit'; Hint = 'Leave the menu. The bridge stays as it is.' }
)

# The installed version, and if the bridge answers: for the head of the menu. Never throws; takes 2 seconds at most.
function Get-JJJState {
  $home_ = Get-JJJHome
  $version = ''; $port = 47826; $on = $false
  $pkg = Join-Path $home_ 'app\package.json'
  if (Test-Path $pkg) { try { $version = [string](Get-Content $pkg -Raw | ConvertFrom-Json).version } catch { } }
  $cfg = Join-Path $home_ 'config.json'
  if (Test-Path $cfg) { try { $c = ([IO.File]::ReadAllText($cfg)).TrimStart([char]0xFEFF) | ConvertFrom-Json; if ($c.port) { $port = [int]$c.port } } catch { } }
  if ($version) { try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -TimeoutSec 2 -UseBasicParsing; $on = ($h.name -eq 'JJJ Scan Bridge') } catch { } }
  return [pscustomobject]@{ Version = $version; On = $on; Port = $port }
}

# A spinner while a command runs in the background (a runspace). `Functions`: the functions that the command needs.
# Returns what the command returns. A pipe (a test) gets no spinner.
function Invoke-JJJSpinner([string]$Text, [string]$Command, [string[]]$Functions) {
  $defs = ($Functions | ForEach-Object { "function $_ {" + (Get-Command $_).Definition + "}" }) -join "`n"
  $ps = [powershell]::Create()
  [void]$ps.AddScript("$defs`n$Command")
  $h = $ps.BeginInvoke()
  $show = (-not [Console]::IsOutputRedirected) -or ($env:JJJ_SPINNER -eq "1") # JJJ_SPINNER=1: show it in a pipe too (a test)
  try {
    $frames = '|', '/', '-', '\'
    $i = 0
    while (-not $h.IsCompleted) {
      if ($show) { Write-Host -NoNewline ("`r  $($frames[$i % 4]) $Text") -ForegroundColor Cyan }
      $i++
      Start-Sleep -Milliseconds 100
    }
    if ($show) { Write-Host -NoNewline ("`r" + (' ' * ($Text.Length + 6)) + "`r") }
    $result = $ps.EndInvoke($h)
  } finally { $ps.Dispose() }
  return ($result | Select-Object -First 1)
}
function Get-JJJStateWithSpinner { return (Invoke-JJJSpinner 'Loading ...' 'Get-JJJState' @('Get-JJJHome', 'Get-JJJState')) }

# The numbered menu: for a window that is too small, a pipe, or -Plain.
function Show-JJJTextMenu {
  while ($true) {
    Write-Host ''
    Write-Host '  JJJ Scan Bridge' -ForegroundColor Cyan
    Write-Host '  ---------------'
    foreach ($m in $MENU) { Write-Host ("   {0}   {1}" -f $m.Key, $m.Label) }
    Write-Host ''
    try { $pick = (Read-Host '  Type a number, then press Enter').Trim().ToUpper() } catch { break }
    if (-not $pick -or $pick -eq '0' -or $pick -eq 'Q') { break }
    $hit = $MENU | Where-Object { $_.Key -eq $pick } | Select-Object -First 1
    if (-not $hit) { Say 'Choose a number from the list.'; continue }
    [void](Invoke-JJJAction $hit.Action)
    try { [void](Read-Host '  Press Enter to go back to the menu') } catch { break }
  }
  return 0
}

# One key as a word: UP DOWN HOME END ENTER ESC, or the letter or digit in capitals. JJJ_TUI_KEYS (for example
# "DOWN,ENTER,ESC") gives the keys without a keyboard: for tests. When the list is used up, the key is ESC.
$script:JJJKeys = $null
if ($env:JJJ_TUI_KEYS) { $script:JJJKeys = @($env:JJJ_TUI_KEYS -split ',' | ForEach-Object { $_.Trim().ToUpper() }) } # an array, also for one key
function Read-JJJKey {
  if ($null -ne $script:JJJKeys) {
    if ($script:JJJKeys.Count -eq 0) { return 'ESC' }
    $k = $script:JJJKeys[0]; $script:JJJKeys = @($script:JJJKeys | Select-Object -Skip 1); return $k
  }
  $i = [Console]::ReadKey($true)
  switch ($i.Key) {
    'UpArrow' { return 'UP' } 'DownArrow' { return 'DOWN' } 'Home' { return 'HOME' } 'End' { return 'END' }
    'Enter' { return 'ENTER' } 'Escape' { return 'ESC' }
    default { return ("$($i.KeyChar)").ToUpper() }
  }
}

# The menu with the arrow keys. ASCII only, so that every console font draws it.
function Show-JJJTui {
  $w = 72
  $sel = 0; $done = $false
  $canPlace = -not [Console]::IsOutputRedirected # a pipe (a test) gets the lines one after the other
  if ($canPlace) { Clear-Host }
  $state = Get-JJJStateWithSpinner
  $row = {
    param([string]$Text, [string]$Fg = 'Gray', [string]$Bg = '')
    $p = @{ Object = $Text.PadRight($w).Substring(0, $w); ForegroundColor = $Fg }
    if ($Bg) { $p.BackgroundColor = $Bg }
    Write-Host @p
  }
  $frame = {
    $rule = '+' + ('-' * ($w - 2)) + '+'
    $boxed = { param([string]$Text) ('|  ' + $Text).PadRight($w - 1).Substring(0, $w - 1) + '|' }
    & $row $rule 'DarkGray'
    & $row (& $boxed 'JJJ Scan Bridge') 'Cyan'
    $status = if (-not $state.Version) { 'Not installed on this PC' } elseif ($state.On) { "Installed $($state.Version)   Bridge: ON (port $($state.Port))" } else { "Installed $($state.Version)   Bridge: OFF" }
    & $row (& $boxed $status) $(if (-not $state.Version) { 'Yellow' } elseif ($state.On) { 'Green' } else { 'Red' })
    & $row $rule 'DarkGray'
    for ($i = 0; $i -lt $MENU.Count; $i++) {
      $m = $MENU[$i]
      if ($i -eq $sel) { & $row ("  > {0}  {1}" -f $m.Key, $m.Label) 'Black' 'Cyan' } else { & $row ("    {0}  {1}" -f $m.Key, $m.Label) 'Gray' }
    }
    & $row $rule 'DarkGray'
    & $row (& $boxed $MENU[$sel].Hint) 'White'
    & $row $rule 'DarkGray'
    & $row '  Up/Down: move   Enter: select   1-9, U: jump to a choice   Esc: exit' 'DarkGray'
  }
  try {
    if ($canPlace) { [Console]::CursorVisible = $false }
    while (-not $done) {
      if ($canPlace) { [Console]::SetCursorPosition(0, 0) }
      & $frame
      $k = Read-JJJKey
      $run = $null
      switch -Regex ($k) {
        '^UP$' { $sel = ($sel + $MENU.Count - 1) % $MENU.Count }
        '^DOWN$' { $sel = ($sel + 1) % $MENU.Count }
        '^HOME$' { $sel = 0 }
        '^END$' { $sel = $MENU.Count - 1 }
        '^(ESC|Q|0)$' { $done = $true }
        '^ENTER$' { if ($MENU[$sel].Action -eq 'exit') { $done = $true } else { $run = $MENU[$sel] } }
        default { $hit = $MENU | Where-Object { $_.Key -eq $k } | Select-Object -First 1; if ($hit) { $sel = [array]::IndexOf($MENU, $hit); $run = $hit } }
      }
      if ($run) {
        if ($canPlace) { [Console]::CursorVisible = $true; Clear-Host } else { Write-Host '' }
        [void](Invoke-JJJAction $run.Action)
        Write-Host ''
        Write-Host '  Press any key to go back to the menu ...' -ForegroundColor DarkGray
        [void](Read-JJJKey)
        if ($canPlace) { Clear-Host }
        $state = Get-JJJStateWithSpinner
        if ($canPlace) { [Console]::CursorVisible = $false; Clear-Host }
      }
    }
  }
  finally {
    # Leaving the menu (Exit, Esc, or an error) clears the screen: no last frame stays behind.
    if ($canPlace) { Clear-Host; [Console]::CursorVisible = $true }
  }
  if (-not $canPlace) { Write-Host '' }
  return 0
}

# The TUI needs a real console with room for it. -Plain (or JJJ_PLAIN=1) gives the numbered menu; JJJ_TUI=1 forces the TUI (tests).
function Show-JJJMenu {
  $tui = $false
  if (-not $Plain -and $env:JJJ_PLAIN -ne '1') {
    if ($env:JJJ_TUI -eq '1') { $tui = $true }
    else { try { $tui = ($Host.Name -eq 'ConsoleHost' -and -not [Console]::IsInputRedirected -and -not [Console]::IsOutputRedirected -and $Host.UI.RawUI.WindowSize.Height -ge 26 -and $Host.UI.RawUI.WindowSize.Width -ge 76) } catch { $tui = $false } }
  }
  if ($tui) { return (Show-JJJTui) }
  return (Show-JJJTextMenu)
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
