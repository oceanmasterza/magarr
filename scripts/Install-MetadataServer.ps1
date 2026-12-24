# Run once from an elevated PowerShell on the PC that hosts the metadata server.
# Adds one inbound firewall rule for the server's port and starts the server at every
# Windows start, as the current user. -Remove undoes both.
#   -RemoteAddress  who may connect: LocalSubnet (default) or Any for internet access
param([string[]]$RemoteAddress = @('LocalSubnet'), [switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = 'Magarr metadata server'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if (!([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this from an elevated PowerShell window.' }
$root = Split-Path $PSScriptRoot -Parent
# Checked before anything is removed, so a mistake here leaves the running server and its rule as they were.
if (!$Remove) {
    $node = Join-Path $root 'runtime\service-node\node.exe'
    $settingsFile = Join-Path $root 'runtime\metadata-server\settings.json'
    if (!(Test-Path -LiteralPath $node)) { throw "Node was not found at $node." }
    if (!(Test-Path -LiteralPath $settingsFile)) { throw 'Run scripts\Setup-MetadataServer.ps1 first: runtime\metadata-server\settings.json is missing.' }
    try { $settings = Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json } catch { throw 'runtime\metadata-server\settings.json is not valid JSON.' }
    $port = $settings.port -as [int]
    if (!$port -or $port -lt 1024 -or $port -gt 65535) { throw 'runtime\metadata-server\settings.json has no usable port.' }
}

Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $name
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
}
if ($Remove) { "$name removed."; return }

New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $settings.port -Program $node -RemoteAddress $RemoteAddress -Profile Any | Out-Null
$action = New-ScheduledTaskAction -Execute $node -Argument 'scripts/start-metadata-server.mjs' -WorkingDirectory $root
$options = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
$user = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType S4U -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Settings $options -Principal $user | Out-Null
$busy = Get-NetTCPConnection -State Listen -LocalPort $settings.port -ErrorAction SilentlyContinue
if ($busy) { "Firewall rule added. Port $($settings.port) is already in use (process $($busy[0].OwningProcess)), so the server starts at the next Windows start."; return }
Start-ScheduledTask -TaskName $name
"$name is running on port $($settings.port) and starts with Windows. Allowed: $($RemoteAddress -join ', ')"
