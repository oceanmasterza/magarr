$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
$report=Join-Path $applicationRoot 'runtime/service-restart-result.json'
try{
 $image=(Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\Magarr').ImagePath
 $expected=Join-Path $applicationRoot 'runtime/service-host/ServiceHost.dll'
 if(!$image.Contains($expected)){throw 'Registered Magarr service belongs to another installation; no service was changed.'}
 # A signed-in user's Magarr process holds the runtime lock for this folder.
 # The service would start, find the lock and fail. Leave both as they are.
 . (Join-Path $PSScriptRoot 'Background-Process.ps1')
 if(Get-MagarrBackgroundProcess $applicationRoot){throw 'Magarr is already running for this folder as the signed-in user. Stop it from the tray first. The service was not changed.'}
 $service=Get-Service -Name Magarr
 if($service.Status -ne 'Stopped'){Stop-Service -Name Magarr;$service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}
 Start-Service -Name Magarr
 $service=Get-Service -Name Magarr;$service.WaitForStatus('Running',[TimeSpan]::FromSeconds(70))
 [ordered]@{passed=$true;status='Running';checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $report -Encoding utf8
}catch{
 [ordered]@{passed=$false;message=$_.Exception.Message;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $report -Encoding utf8
 throw
}
