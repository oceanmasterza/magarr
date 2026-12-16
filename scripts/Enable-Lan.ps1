param([ValidateRange(1024,65535)][int]$Port=8786)
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSHOME 'Modules/NetSecurity/NetSecurity.psd1') -ErrorAction Stop
$name='Magarr LAN TCP '+$Port
if($Port -ne 8787){
 $stale=Get-NetFirewallRule -DisplayName 'Magarr LAN TCP 8787' -ErrorAction SilentlyContinue
 if($stale){$stale | Remove-NetFirewallRule}
}
$existing=Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue
if($existing){$existing | Set-NetFirewallRule -Enabled True -Direction Inbound -Action Allow -Profile Any; $existing | Get-NetFirewallAddressFilter | Set-NetFirewallAddressFilter -RemoteAddress LocalSubnet; $existing | Get-NetFirewallPortFilter | Set-NetFirewallPortFilter -Protocol TCP -LocalPort $Port -RemotePort Any}
else{New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress LocalSubnet -Profile Any | Out-Null}
Get-NetFirewallRule -DisplayName $name | Get-NetFirewallAddressFilter | Select-Object RemoteAddress
