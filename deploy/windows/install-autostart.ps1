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

$firewallName = 'Project Showcase (TCP 4173)'
Get-NetFirewallRule -DisplayName $firewallName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule `
    -DisplayName $firewallName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort 4173 `
    -Action Allow | Out-Null

Start-ScheduledTask -TaskName 'ProjectShowcase'
Write-Host 'Готово: задача ProjectShowcase добавлена в автозапуск Windows и запущена.'
Write-Host "Лог сервера: $root\data\logs\server.log"
Write-Host 'Проверить статус: Get-ScheduledTask -TaskName ProjectShowcase | Get-ScheduledTaskInfo'
