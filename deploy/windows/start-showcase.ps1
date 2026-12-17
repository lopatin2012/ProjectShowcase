param(
    [string]$NodeExe = 'node'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root

$logDir = Join-Path $root 'data\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'server.log'

if (-not (Test-Path (Join-Path $root 'dist\index.html'))) {
    & npm run build 2>&1 | ForEach-Object { "$_" } | Add-Content -Path $logFile -Encoding UTF8
}

$env:HOST = if ($env:HOST) { $env:HOST } else { '0.0.0.0' }
$env:PORT = if ($env:PORT) { $env:PORT } else { '4173' }
if (-not $env:SHOWCASE_DB_PATH) {
    $env:SHOWCASE_DB_PATH = Join-Path $root 'data\showcase.sqlite'
}

while ($true) {
    $timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    "[$timestamp] Starting Project Showcase..." | Out-File -FilePath $logFile -Append -Encoding utf8
    & $NodeExe (Join-Path $root 'server\index.mjs') 2>&1 | ForEach-Object { "$_" } | Add-Content -Path $logFile -Encoding UTF8
    Start-Sleep -Seconds 5
}
