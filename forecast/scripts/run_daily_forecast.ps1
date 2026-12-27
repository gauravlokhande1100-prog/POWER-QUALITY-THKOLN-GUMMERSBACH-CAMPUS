# Rebuilds hourly_dataset.parquet from the common_*.db files and writes a
# fresh forecast.csv. Run once a day by a Windows scheduled task (see
# README.md), after the previous local day's data has finished syncing.
#
# This script lives in forecast/scripts/; its outputs and log are written to
# forecast/ itself, next to the scripts folder, which is what config.py in
# the dashboard backend expects.

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ForecastDir = Split-Path -Parent $ScriptDir
Set-Location $ForecastDir

$Python = "C:\Users\KRISHNAPRIYA\AppData\Local\Python\bin\python3.exe"
$LogFile = Join-Path $ForecastDir "daily_forecast_log.txt"
$ArchiveDir = "C:\Users\KRISHNAPRIYA\Nextcloud\Power Quality -group 3-2026_27 winter\Lab Data for power quality"

function Log($message) {
    $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') | $message"
    Add-Content -Path $LogFile -Value $line
}

Log "Run started"

& $Python "scripts\data_pipeline.py" $ArchiveDir --cache "hourly_dataset.parquet" 2>&1 |
    ForEach-Object { Log $_ }
if ($LASTEXITCODE -ne 0) {
    Log "Run FAILED: data_pipeline.py exited with code $LASTEXITCODE"
    exit 1
}

& $Python "scripts\lgbm_forecast.py" "hourly_dataset.parquet" --test-days 7 --horizon-days 7 2>&1 |
    ForEach-Object { Log $_ }
if ($LASTEXITCODE -ne 0) {
    Log "Run FAILED: lgbm_forecast.py exited with code $LASTEXITCODE"
    exit 1
}

Log "Run finished OK"
