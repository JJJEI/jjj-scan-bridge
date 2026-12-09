# JJJ Scan Bridge: is paper in the feeder of the scanner? Prints one word: ready, empty or unknown.
# It reads the WIA property 3087 (Document Handling Status); bit 1 is FEED_READY. It changes nothing.
# The scanner name comes in the environment variable JJJ_SCAN_DEVICE (empty: the first scanner).
$ErrorActionPreference = 'Stop'
try {
  $want = $env:JJJ_SCAN_DEVICE
  $manager = New-Object -ComObject WIA.DeviceManager
  foreach ($info in $manager.DeviceInfos) {
    if ($info.Type -ne 1) { continue }
    $name = ''
    foreach ($p in $info.Properties) { if ($p.Name -eq 'Name') { $name = [string]$p.Value } }
    if ($want -and ($name -ne $want)) { continue }
    $device = $info.Connect()
    foreach ($p in $device.Properties) {
      if ($p.PropertyID -eq 3087) {
        if (([int]$p.Value) -band 1) { 'ready' } else { 'empty' }
        exit 0
      }
    }
    'unknown'
    exit 0
  }
  'unknown'
} catch {
  'unknown'
}
