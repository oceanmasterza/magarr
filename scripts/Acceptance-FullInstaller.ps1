param([string]$ResumeTarget)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
$stamp=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
# Avoid spaces in the install path; Inno elevation and quoted /DIR have been flaky on this host.
$target=Join-Path $root ('output/installer-acceptance-'+$stamp)
$installer=Join-Path $root 'output/Magarr-0.1.0-windows-x64-beta.exe'
$report=Join-Path $root 'tmp/full-installer-acceptance.json'
# Unique service name so a leftover Stopped Magarr-InstallerAcceptance cannot block a new isolated run.
$serviceName='Magarr-IA'+$stamp.ToString().Substring([Math]::Max(0,$stamp.ToString().Length-8))
$result=[ordered]@{passed=$false;target=$target;serviceName=$serviceName;installerSha256=(Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()}
try{
 if($ResumeTarget){
  $target=[IO.Path]::GetFullPath($ResumeTarget)
  if(!$target.StartsWith((Join-Path $root 'output')+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -or ((Split-Path $target -Leaf) -notlike 'installer acceptance *' -and (Split-Path $target -Leaf) -notlike 'installer-acceptance-*')){throw 'Invalid resume target.'}
  $result.target=$target;$result.resumedAcceptance=$true
  $registration=Join-Path $target 'runtime/service-registration.json'
  if(Test-Path -LiteralPath $registration){$serviceName=(Get-Content -LiteralPath $registration -Raw | ConvertFrom-Json).name;$result.serviceName=$serviceName}
 }else{
 Set-Location -LiteralPath $root
 $log=Join-Path $root 'tmp/full-installer.log'
 # Quote via Native-Arguments so paths with spaces stay intact. Inno may still
 # return a non-zero code after a completed Setup-Package failure path; require artifacts.
 try{
  Invoke-NativeChecked $installer @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/DIR='+$target),('/PORT=18787'),('/SERVICENAME='+$serviceName),'/TASKS=service,desktopicon,launchui',('/LOG='+$log))
 }catch{
  if(!(Test-Path -LiteralPath (Join-Path $target 'runtime/service-install-result.json'))){throw}
  $installResult=Get-Content -LiteralPath (Join-Path $target 'runtime/service-install-result.json') -Raw | ConvertFrom-Json
  if($installResult.installed -ne $true){throw}
  $result.installerExitRecovered=$true
 }
 if(!(Test-Path -LiteralPath (Join-Path $target 'runtime/service-node/node.exe'))){throw 'Installer did not create the isolated Magarr application tree.'}
 $desktopLink=Join-Path $env:Public 'Desktop\Magarr.lnk'
 if(!(Test-Path -LiteralPath $desktopLink)){throw 'Desktop shortcut was not created.'}
 if(!(Test-Path -LiteralPath (Join-Path $target 'assets/magarr.ico'))){throw 'Installer did not ship assets/magarr.ico.'}
 $testService=Get-Service -Name $serviceName -ErrorAction SilentlyContinue
 if(!$testService -or $testService.Status -ne 'Running'){throw 'Test Magarr service is not running after install.'}
 $deadline=[DateTime]::UtcNow.AddSeconds(90)
 do{
  try{$null=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:18787/' -TimeoutSec 3;break}catch{}
  Start-Sleep -Milliseconds 500
 }while([DateTime]::UtcNow -lt $deadline)
 if([DateTime]::UtcNow -ge $deadline){throw 'Magarr web UI did not respond on the test port.'}
 & (Join-Path $target 'scripts/Open-Magarr.ps1') -Quiet
 }
 Set-Location -LiteralPath $root
 $node=Join-Path $target 'runtime/service-node/node.exe'
 if(!(Test-Path -LiteralPath (Join-Path $target '.magarr-installer/acceptance-baseline.json'))){Invoke-NativeChecked $node @((Join-Path $root 'scripts/acceptance-installed.mjs'),$target)}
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
 Invoke-NativeChecked (Join-Path $target '.magarr-installer/unins000.exe') @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART')
 foreach($file in $baseline.retained){if((Get-FileHash -LiteralPath (Join-Path $target $file.name) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $file.sha256){throw ('Retained file changed: '+$file.name)}}
 if($serviceName -and (Get-Service $serviceName -ErrorAction SilentlyContinue)){throw 'Test service was not removed.'}
 if((Get-Service 'Magarr').Status -ne 'Running'){throw 'Original service is not running.'}
 $result.passed=$true;$result.preservedFiles=$baseline.retained.Count;$result.testServiceRemoved=$true;$result.originalService='Running'
}catch{$result.error=$_.Exception.Message;throw}finally{$result.checkedAt=[DateTime]::UtcNow.ToString('o');$result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $report -Encoding utf8}
