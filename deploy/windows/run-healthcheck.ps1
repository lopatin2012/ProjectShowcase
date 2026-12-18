param(
    [string]$NodeExe = 'node'
)

$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root
$Root = $root
. (Join-Path $PSScriptRoot 'load-env.ps1')

$logDir = Join-Path $root 'data\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'health.log'
$timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

if (-not $env:HEALTHCHECK_URL) {
    $env:HEALTHCHECK_URL = 'http://127.0.0.1:4173/api/health'
}
if (-not $env:BACKUP_DIR -and -not $env:SHOWCASE_BACKUP_DIR) {
    $env:BACKUP_DIR = Join-Path $root 'data\backups'
}
if (-not $env:ALERT_STATE_FILE) {
    $env:ALERT_STATE_FILE = Join-Path $root 'data\alert-state.json'
}

"[$timestamp] Проверка health и свежести резервных копий" |
    Add-Content -Path $logFile -Encoding UTF8

$exitCode = 0
foreach ($scriptName in @('scripts\check-health.mjs', 'scripts\check-backup-age.mjs', 'scripts\check-system.mjs')) {
    $output = & $NodeExe (Join-Path $root $scriptName) 2>&1
    $code = $LASTEXITCODE
    $output | ForEach-Object { "$_" } | Add-Content -Path $logFile -Encoding UTF8
    if ($code -ne 0) {
        $exitCode = $code
    }
}
"[$((Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))] Код завершения: $exitCode" |
    Add-Content -Path $logFile -Encoding UTF8
exit $exitCode
