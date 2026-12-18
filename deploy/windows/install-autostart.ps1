$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $isAdmin) {
    Write-Error 'Запустите PowerShell от имени администратора: powershell -ExecutionPolicy Bypass -File deploy\windows\install-autostart.ps1'
    exit 1
}

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$startScript = Join-Path $PSScriptRoot 'start-showcase.ps1'
$backupScript = Join-Path $PSScriptRoot 'run-backup.ps1'
$healthScript = Join-Path $PSScriptRoot 'run-healthcheck.ps1'
$nodeCommand = Get-Command node -ErrorAction Stop
$nodeExe = $nodeCommand.Source

if (-not (Test-Path (Join-Path $root 'dist\index.html'))) {
    Push-Location $root
    try {
        npm run build
    } finally {
        Pop-Location
    }
}

$arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -NodeExe "{1}"' -f $startScript, $nodeExe
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries

Register-ScheduledTask `
    -TaskName 'ProjectShowcase' `
    -Description 'Project Showcase web app with SQLite (auto-start at boot)' `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Force | Out-Null

$backupAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument (
    '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -NodeExe "{1}"' -f $backupScript, $nodeExe
) -WorkingDirectory $root
$backupTrigger = New-ScheduledTaskTrigger -Daily -At '03:00'
$backupSettings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask `
    -TaskName 'ProjectShowcaseBackup' `
    -Description 'Project Showcase daily SQLite backup with integrity check and offsite copy' `
    -Action $backupAction `
    -Trigger $backupTrigger `
    -Principal $principal `
    -Settings $backupSettings `
    -Force | Out-Null

$healthAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument (
    '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -NodeExe "{1}"' -f $healthScript, $nodeExe
) -WorkingDirectory $root
$healthTrigger = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) `
    -RepetitionInterval (New-TimeSpan -Minutes 5) `
    -RepetitionDuration (New-TimeSpan -Days 3650)
$healthSettings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask `
    -TaskName 'ProjectShowcaseHealthCheck' `
    -Description 'Project Showcase health and backup freshness checks with email alerting' `
    -Action $healthAction `
    -Trigger $healthTrigger `
    -Principal $principal `
    -Settings $healthSettings `
    -Force | Out-Null

$firewallName = 'Project Showcase (TCP 4173)'
Get-NetFirewallRule -DisplayName $firewallName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule `
    -DisplayName $firewallName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort 4173 `
    -Action Allow | Out-Null

Start-ScheduledTask -TaskName 'ProjectShowcase'
Start-ScheduledTask -TaskName 'ProjectShowcaseBackup'
Start-ScheduledTask -TaskName 'ProjectShowcaseHealthCheck'
Write-Host 'Готово: задачи ProjectShowcase, ProjectShowcaseBackup и ProjectShowcaseHealthCheck добавлены в автозапуск Windows и запущены.'
Write-Host "Лог сервера: $root\data\logs\server.log"
Write-Host "Лог бэкапов: $root\data\logs\backup.log"
Write-Host "Лог проверок: $root\data\logs\health.log"
Write-Host 'Проверить статус: Get-ScheduledTask -TaskName ProjectShowcase* | Get-ScheduledTaskInfo'
