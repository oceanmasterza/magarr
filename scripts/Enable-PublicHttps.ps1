# Run after configuring native HTTPS, restarting Magarr, and setting Public HTTPS URL.
# Router forwarding remains under the user's control. Only the HTTPS listener is exposed.
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$settings=Get-Content -LiteralPath (Join-Path $applicationRoot 'runtime/settings.json') -Raw | ConvertFrom-Json
if(!$settings.sslEnabled -or $settings.bindAddress -ne '0.0.0.0'){throw 'Enable native HTTPS and LAN binding in General settings, then restart Magarr first.'}
$public=[uri]$settings.publicUrl
if(!$public.IsAbsoluteUri -or $public.Scheme -ne 'https' -or $public.UserInfo){throw 'Configure a public HTTPS URL first.'}
$port=if($settings.port){[int]$settings.port}else{8787}
$sslPort=if($settings.sslPort){[int]$settings.sslPort}else{8788}
if($port -lt 1024 -or $port -gt 65535 -or $sslPort -lt 1024 -or $sslPort -gt 65535 -or $sslPort -eq $port){throw 'Invalid listener ports.'}
$urlBase=Get-MagarrUrlBase $settings.urlBase
$token=(Get-Content -LiteralPath (Join-Path $applicationRoot 'runtime/api-token') -Raw).Trim()
try{$status=Invoke-RestMethod -Uri ('http://127.0.0.1:'+$port+$urlBase+'/api/v1/system-status') -Headers @{Authorization=('Bearer '+$token)} -TimeoutSec 10}finally{$token=$null}
Import-Module (Join-Path $PSHOME 'Modules/NetTCPIP/NetTCPIP.psd1') -ErrorAction Stop
Import-Module (Join-Path $PSHOME 'Modules/NetSecurity/NetSecurity.psd1') -ErrorAction Stop
$listener=Get-NetTCPConnection -LocalPort $sslPort -State Listen -ErrorAction Stop | Where-Object OwningProcess -eq $status.processId
if(!$listener){throw 'The authenticated Magarr process is not listening on the HTTPS port. No firewall access was added.'}
$program=(Get-Process -Id $status.processId -ErrorAction Stop).Path
if(!$program -or !(Test-Path -LiteralPath $program -PathType Leaf)){throw 'Cannot verify the Magarr process executable.'}
$name='Magarr HTTPS TCP '+$sslPort
$existing=Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue
if($existing){
 $existing | Set-NetFirewallRule -Enabled True -Direction Inbound -Action Allow -Profile Any
 $existing | Get-NetFirewallAddressFilter | Set-NetFirewallAddressFilter -RemoteAddress Any
 $existing | Get-NetFirewallPortFilter | Set-NetFirewallPortFilter -Protocol TCP -LocalPort $sslPort -RemotePort Any
 $existing | Get-NetFirewallApplicationFilter | Set-NetFirewallApplicationFilter -Program $program
}else{New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $sslPort -RemoteAddress Any -Program $program -Profile Any | Out-Null}
Write-Output ('Enabled inbound HTTPS on TCP '+$sslPort+' for the Magarr process executable. HTTP firewall rules were not broadened. Configure your router separately.')
