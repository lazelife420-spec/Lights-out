<#
  Lights Out overnight wake test: collect the morning evidence.
  Read-only. It changes no setting, runs no power action and uses no network.

  Run it the morning after the test night, as yourself (no admin needed):
    powershell -NoProfile -ExecutionPolicy Bypass -File collect-wake-evidence.ps1
  Optional: -Hours 16 (how far back to read), -Out <folder>.

  It writes one folder on your Desktop with:
    wakes.txt         Windows' own sleep/wake records (Power-Troubleshooter 1)
                      and power events (Kernel-Power 42, 107, 506, 507) for the night
    lastwake.txt      powercfg /lastwake
    waketimers.txt    powercfg /waketimers (often refused without admin; that is
                      recorded as refused, never as "none")
    wake-armed.txt    powercfg /devicequery wake_armed
    receipts.txt      the newest Lights Out run receipts (names and times only)
    SHA256SUMS.txt    a hash of every file above
#>
param(
  [int]$Hours = 16,
  [string]$Out = (Join-Path ([Environment]::GetFolderPath('Desktop')) ("lights-out-wake-evidence-" + (Get-Date -Format 'yyyyMMdd-HHmm')))
)
$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$since = (Get-Date).AddHours(-$Hours)

function Save($name, [scriptblock]$read) {
  $path = Join-Path $Out $name
  try { & $read 2>&1 | Out-File -Encoding utf8 -FilePath $path }
  catch { "READ FAILED: $($_.Exception.Message)" | Out-File -Encoding utf8 -FilePath $path }
}

Save 'wakes.txt' {
  "Since $since (local time)"
  ''
  '== Power-Troubleshooter 1: when it slept, when it woke, and the wake source =='
  Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Power-Troubleshooter'; Id = 1; StartTime = $since } -ErrorAction SilentlyContinue |
    ForEach-Object {
      $x = [xml]$_.ToXml(); $d = @{}
      foreach ($n in $x.Event.EventData.Data) { $d[$n.Name] = $n.'#text' }
      '{0}  slept {1}  woke {2}  source: {3} {4}' -f $_.TimeCreated, $d['SleepTime'], $d['WakeTime'], $d['WakeSourceText'], $d['WakeTimerOwner']
    }
  ''
  '== Kernel-Power 42 (going to sleep), 107 (resumed), 506/507 (Modern Standby in/out) =='
  Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power'; Id = 42, 107, 506, 507; StartTime = $since } -ErrorAction SilentlyContinue |
    ForEach-Object { '{0}  {1}  {2}' -f $_.TimeCreated, $_.Id, (($_.Message -split "`n")[0]) }
  ''
  '== Windows Update restarts (User32 1074) =='
  Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'User32'; Id = 1074; StartTime = $since } -ErrorAction SilentlyContinue |
    ForEach-Object { '{0}  {1}' -f $_.TimeCreated, (($_.Message -split "`n")[0]) }
}
Save 'lastwake.txt' { powercfg /lastwake }
Save 'waketimers.txt' {
  $r = powercfg /waketimers 2>&1
  if ($LASTEXITCODE -ne 0) { "REFUSED (exit $LASTEXITCODE). Windows shows wake timers only to an administrator. This is not 'none'."; $r } else { $r }
}
Save 'wake-armed.txt' { powercfg /devicequery wake_armed }
Save 'receipts.txt' {
  $dirs = @((Join-Path $env:APPDATA 'Lights Out'), (Join-Path $env:APPDATA 'lights-out'), (Join-Path $env:APPDATA 'LightsOut')) | Where-Object { Test-Path $_ }
  if (-not $dirs) { 'No Lights Out data folder found under %APPDATA%.' }
  foreach ($d in $dirs) {
    "== $d =="
    Get-ChildItem -Path $d -Recurse -File -Include '*receipt*' -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 10 |
      ForEach-Object { '{0}  {1}  {2} bytes' -f $_.LastWriteTime, $_.FullName.Substring($d.Length), $_.Length }
  }
}
Get-ChildItem -Path $Out -File | Where-Object Name -ne 'SHA256SUMS.txt' |
  ForEach-Object { '{0}  {1}' -f (Get-FileHash -Algorithm SHA256 -Path $_.FullName).Hash.ToLower(), $_.Name } |
  Out-File -Encoding utf8 -FilePath (Join-Path $Out 'SHA256SUMS.txt')
"Saved to $Out"
