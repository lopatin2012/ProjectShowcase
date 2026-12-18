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
$logFile = Join-Path $logDir 'backup.log'
$timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

if (-not $env:SHOWCASE_DB_PATH) {
    $env:SHOWCASE_DB_PATH = Join-Path $root 'data\showcase.sqlite'
}
if (-not $env:SHOWCASE_BACKUP_DIR) {
    $env:SHOWCASE_BACKUP_DIR = Join-Path $root 'data\backups'
}

"[$timestamp] Запуск резервного копирования (база: $env:SHOWCASE_DB_PATH, каталог: $env:SHOWCASE_BACKUP_DIR)" |
    Add-Content -Path $logFile -Encoding UTF8

$output = & $NodeExe (Join-Path $root 'scripts\backup-db.mjs') 2>&1
$code = $LASTEXITCODE
$output | ForEach-Object { "$_" } | Add-Content -Path $logFile -Encoding UTF8
"[$((Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))] Код завершения: $code" |
    Add-Content -Path $logFile -Encoding UTF8
exit $code
