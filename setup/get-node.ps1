# JJJ Scan Bridge - gets a portable Node.js for the bridge. No winget, no administrator rights.
# setup.cmd runs it when this PC has no Node.js 20 or later:
#   powershell -NoProfile -ExecutionPolicy Bypass -File setup\get-node.ps1 -Dest "%LOCALAPPDATA%\JJJ Scan Bridge\deps"
# 1. It asks nodejs.org for the newest LTS version (dist/index.json) that has a zip for Windows on this PC.
# 2. It downloads the zip and its SHA256SUMS.txt from nodejs.org, and compares the SHA-256 of the zip.
# 3. It unpacks the zip, runs the new node.exe once, and only then puts it at <Dest>\node\node.exe.
# Nothing changes when a step fails. The exit code is 0 when Node.js is ready, else 1.
param(
  [Parameter(Mandatory = $true)][string]$Dest,
  [string]$Arch = '',
  [string]$Base = 'https://nodejs.org/dist',
  [switch]$NoRun # tests on a system that cannot run node.exe: every step but the run
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # a progress bar makes the download in Windows PowerShell 5.1 very slow
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch { }

function Say([string]$Text) { Write-Host "  $Text" }

try {
  if (-not $Arch) { $Arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' } }
  Say "Asking nodejs.org for the newest LTS version of Node.js ..."
  $index = Invoke-RestMethod -Uri "$Base/index.json" -UseBasicParsing
  $pick = $index | Where-Object { $_.lts -and ([int]($_.version.TrimStart('v').Split('.')[0]) -ge 20) -and ($_.files -contains "win-$Arch-zip") } | Select-Object -First 1
  if (-not $pick) { throw "nodejs.org lists no LTS version of Node.js with a zip for Windows $Arch." }
  $v = $pick.version
  $name = "node-$v-win-$Arch.zip"

  $sums = [string](Invoke-WebRequest -Uri "$Base/$v/SHASUMS256.txt" -UseBasicParsing).Content
  $line = ($sums -split "`n") | Where-Object { $_ -match ('\s' + [regex]::Escape($name) + '\s*$') } | Select-Object -First 1
  if (-not $line) { throw "SHASUMS256.txt of Node.js $v has no line for $name." }
  $want = ($line.Trim() -split '\s+')[0].ToLower()

  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  $zip = Join-Path $Dest $name
  $fresh = Join-Path $Dest 'node.new'
  Say "Downloading $name ..."
  Invoke-WebRequest -Uri "$Base/$v/$name" -OutFile $zip -UseBasicParsing
  $got = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash.ToLower()
  if ($got -ne $want) { Remove-Item $zip -Force; throw "The download of $name is not correct (SHA-256 $got, expected $want). Nothing was installed. Try again." }
  Say "SHA-256 is correct: $got"

  if (Test-Path $fresh) { Remove-Item $fresh -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $fresh | Out-Null
  $tar = if ($env:SystemRoot) { Join-Path $env:SystemRoot 'System32\tar.exe' } else { '' }
  if ($tar -and (Test-Path $tar)) { & $tar -xf $zip -C $fresh; if ($LASTEXITCODE -ne 0) { throw "tar.exe did not unpack $name." } }
  else { Expand-Archive -Path $zip -DestinationPath $fresh -Force }
  $inner = Join-Path $fresh ($name -replace '\.zip$', '')
  $exe = Join-Path $inner 'node.exe'
  if (-not (Test-Path $exe)) { throw "$name has no node.exe." }
  if (-not $NoRun) {
    $ran = & $exe --version
    if ($LASTEXITCODE -ne 0 -or "$ran".Trim() -ne $v) { throw "The new node.exe does not run (it said: $ran)." }
  }
  $final = Join-Path $Dest 'node'
  if (Test-Path $final) { Remove-Item $final -Recurse -Force }
  Move-Item -Path $inner -Destination $final
  Remove-Item $fresh -Recurse -Force
  Remove-Item $zip -Force
  Say "Node.js $v is ready: $(Join-Path $final 'node.exe')"
  exit 0
} catch {
  Write-Host ""
  Write-Host "  Node.js was not installed: $($_.Exception.Message)"
  if ($fresh -and (Test-Path $fresh)) { Remove-Item $fresh -Recurse -Force -ErrorAction SilentlyContinue }
  if ($zip -and (Test-Path $zip)) { Remove-Item $zip -Force -ErrorAction SilentlyContinue }
  exit 1
}
