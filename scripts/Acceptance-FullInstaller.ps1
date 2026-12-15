param([switch]$CleanMachine,[string]$Installer)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
. (Join-Path $PSScriptRoot 'Windows-InstallState.ps1')
if(!$CleanMachine){throw 'Full installer acceptance requires -CleanMachine on a disposable Windows VM. Use Acceptance-WindowsPayload.ps1 on a live host.'}
if(![Environment]::Is64BitProcess -or !([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Use elevated 64-bit PowerShell on a clean disposable VM.'}
Assert-MagarrCleanMachine (Get-MagarrWindowsInventory $root)
$stamp=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$target=Join-Path $root ('output/installer-acceptance-'+$stamp)
if(Test-Path -LiteralPath $target){throw 'Acceptance target already exists.'}
Assert-MagarrInstallTarget $target Magarr 8787
if(!$Installer){$Installer=Join-Path $root 'output/Magarr-0.1.0-windows-x64-beta.exe'}
$Installer=(Resolve-Path -LiteralPath $Installer).Path
$report=Join-Path $root "output/full-installer-$stamp.json"
$serviceName='Magarr'
$result=[ordered]@{passed=$false;target=$target;serviceName=$serviceName;installerSha256=(Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()}
try{
 Set-Location -LiteralPath $root
 $log=Join-Path $root "output/full-installer-$stamp.log"
 $checksum=(Get-Content -LiteralPath ($Installer+'.sha256') -Raw).Trim()
 if($checksum -ne ($result.installerSha256+'  '+(Split-Path $Installer -Leaf))){throw 'Installer checksum mismatch.'}
 Assert-MagarrCleanMachine (Get-MagarrWindowsInventory $root)
 Invoke-NativeChecked $installer @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/DIR='+$target),'/TASKS=service,desktopicon',('/LOG='+$log))
 if(!(Test-Path -LiteralPath (Join-Path $target 'runtime/service-node/node.exe'))){throw 'Installer did not create the isolated Magarr application tree.'}
 $after=Get-MagarrWindowsInventory $root
 Assert-MagarrRegistration $after $target
 Assert-MagarrShortcuts $after $target
 if(!(Test-Path -LiteralPath (Join-Path $target 'assets/magarr.ico'))){throw 'Installer did not ship assets/magarr.ico.'}
 $testService=Get-MagarrInstalledService $target
 if(!$testService -or $testService.Status -ne 'Running'){throw 'Test Magarr service is not running after install.'}
 $setup=Get-Content -LiteralPath (Join-Path $target 'runtime/setup-result.json') -Raw | ConvertFrom-Json
 if(!$setup.passed -or !$setup.serviceInstalled -or $setup.port -ne 8787 -or !(Test-MagarrReady $target 8787 '')){throw 'Installed service failed readiness.'}
 Set-Location -LiteralPath $root
 $node=Join-Path $target 'runtime/service-node/node.exe'
 $listener=Get-MagarrListenerOwner $target 8787
 if(!$listener){throw 'No owned Magarr listener.'}
 Invoke-NativeChecked $node @((Join-Path $root 'scripts/acceptance-installed.mjs'),$target,[string]$listener)
 $telegramPython=Join-Path $target 'runtime/telegram-python/python.exe'
 if(Test-Path -LiteralPath $telegramPython){
  $result.dependencies='Parser, PDF inspection/rendering, private Python and Telegram'
  Invoke-NativeChecked $telegramPython @('-I','-c','import telethon,pyaes,pyasn1,rsa,ssl,sqlite3; assert telethon.__version__ == "1.45.0"')
 }else{
  $result.dependencies='Parser and PDF inspection/rendering'
 }
 Push-Location -LiteralPath $target
 try{Invoke-NativeChecked $node @('--test','test/arr-bridge.test.mjs')}finally{Pop-Location}
 $baseline=Get-Content (Join-Path $target '.magarr-installer/acceptance-baseline.json') -Raw | ConvertFrom-Json
 $result.securityChecks=$baseline.securityChecks
 Assert-MagarrRegistration (Get-MagarrWindowsInventory $root) $target
 if((Get-MagarrListenerOwner $target 8787) -ne $listener){throw 'Service ownership changed during acceptance.'}
 Invoke-NativeChecked (Join-Path $target 'unins000.exe') @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART')
 foreach($file in $baseline.retained){if((Get-FileHash -LiteralPath (Join-Path $target $file.name) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $file.sha256){throw ('Retained file changed: '+$file.name)}}
 foreach($name in @('Start-Magarr.ps1','runtime\settings.json','runtime\api-token','downloads\magazines\installer-acceptance.pdf')){if(Test-Path -LiteralPath (Join-Path $target $name)){throw ('Uninstall left '+$name)}}
 if(!(Test-Path -LiteralPath (Join-Path $target 'library\installer-acceptance.pdf'))){throw 'Uninstall removed the magazine library.'}
 Assert-MagarrCleanMachine (Get-MagarrWindowsInventory $root)
 $result.passed=$true;$result.preservedFiles=$baseline.retained.Count;$result.testServiceRemoved=$true
}catch{$result.error=$_.Exception.Message;throw}finally{$result.checkedAt=[DateTime]::UtcNow.ToString('o');$result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $report -Encoding utf8}
