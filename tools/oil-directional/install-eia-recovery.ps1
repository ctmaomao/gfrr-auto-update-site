#Requires -Version 5.1
# Default is a dry run. Only copy files from the reviewed commit.
[CmdletBinding()]
param([switch]$Register)
$ErrorActionPreference = 'Stop'
$name = 'GFRR-EIA-WPSR-Recovery'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$commit = git -C $root rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $commit -notmatch '^[0-9a-f]{40}$') { throw 'Missing source commit' }
$files = @(
  'tools/oil-directional/collect-eia-wpsr.mjs',
  'tools/oil-directional/replay-eia-dnav-weekly.mjs',
  'scripts/oil-directional/eia-weekly-fallback.mjs',
  'scripts/oil-directional/eia-wpsr.mjs',
  'scripts/oil-directional/eia-recovery-window.mjs'
)
$destination = Join-Path $env:LOCALAPPDATA "GFRR\EiaWeekly\$commit"
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$github = 'C:\Program Files\GitHub CLI\gh.exe'
if ((& $github api user --jq .login) -ne 'ctmaomao') { throw 'Owner login required' }
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { throw 'Task already exists' }
git -C $root diff --exit-code HEAD -- $files 'tools/oil-directional/install-eia-recovery.ps1'
if ($LASTEXITCODE -ne 0) { throw 'Collector differs from the reviewed commit' }
foreach ($file in $files) {
  git -C $root cat-file -e ($commit + ':' + $file)
  if ($LASTEXITCODE -ne 0) { throw 'Missing tracked collector source' }
}
# UTC instants. The collector checks the EIA release calendar again before any I/O.
$triggers = foreach ($slot in @('06T16:15','06T18:00','06T22:00','07T17:45','07T19:30','07T23:30')) {
  $instant = [DateTimeOffset]::Parse('2027-01-' + $slot + ':00Z')
  $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $instant.UtcDateTime.DayOfWeek -At $instant.LocalDateTime
  $trigger.StartBoundary = $instant.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
  $trigger.EndBoundary = '2027-12-31T23:59:59Z'
  $trigger
}
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 3) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$action = New-ScheduledTaskAction -Execute $node -Argument 'tools/oil-directional/collect-eia-wpsr.mjs --recover' -WorkingDirectory $destination
Write-Output "$name $commit, triggers $($triggers.Count), interactive user only"
if (-not $Register) { return }
if (Test-Path -LiteralPath $destination) { throw 'Target already exists' }
foreach ($file in $files) {
  $target = Join-Path $destination $file
  [void][System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($target))
  [System.IO.File]::Copy((Join-Path $root $file),$target,$false)
}
& $node (Join-Path $destination $files[0]) --check
if ($LASTEXITCODE -ne 0) { throw 'Installed collector failed dry run' }
Register-ScheduledTask -TaskName $name -Action $action -Trigger $triggers -Principal $principal -Settings $settings -Description 'GFRR EIA Table 2 only. Skip completed weeks. No stored credentials.'
