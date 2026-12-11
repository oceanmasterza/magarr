param([string]$ResumeTarget)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
$target=Join-Path $root ('output/installer acceptance '+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
$installer=Join-Path $root 'output/Magarr-0.1.0-windows-x64-candidate.exe'
$report=Join-Path $root 'tmp/full-installer-acceptance.json'
$result=[ordered]@{passed=$false;target=$target;installerSha256=(Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()}
try{
 if($ResumeTarget){
  $target=[IO.Path]::GetFullPath($ResumeTarget)
  if(!$target.StartsWith((Join-Path $root 'output')+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path $target -Leaf) -notlike 'installer acceptance *'){throw 'Invalid resume target.'}
  $result.target=$target;$result.resumedAcceptance=$true
 }else{
 if(Get-Service 'Magarr-InstallerAcceptance' -ErrorAction SilentlyContinue){throw 'Previous isolated service still exists.'}
 Set-Location -LiteralPath $root
 Invoke-NativeChecked $installer @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/DIR='+$target),'/PORT=18787','/SERVICENAME=Magarr-InstallerAcceptance','/TASKS=service,telegram',('/LOG='+(Join-Path $root 'tmp/full-installer.log')))
 }
 Set-Location -LiteralPath $root
 $node=Join-Path $target 'runtime/service-node/node.exe'
 if(!(Test-Path -LiteralPath (Join-Path $target '.magarr-installer/acceptance-baseline.json'))){Invoke-NativeChecked $node @((Join-Path $root 'scripts/acceptance-installed.mjs'),$target)}
 $result.dependencies='Parser, PDF inspection/rendering, private Python and Telegram'
 Invoke-NativeChecked (Join-Path $target 'runtime/telegram-python/python.exe') @('-I','-c','import telethon,pyaes,pyasn1,rsa,ssl,sqlite3; assert telethon.__version__ == "1.45.0"')
 Push-Location -LiteralPath $target
 try{Invoke-NativeChecked $node @('--test','test/arr-bridge.test.mjs')}finally{Pop-Location}
 $baseline=Get-Content (Join-Path $target '.magarr-installer/acceptance-baseline.json') -Raw | ConvertFrom-Json
 $result.securityChecks=$baseline.securityChecks
 Invoke-NativeChecked (Join-Path $target '.magarr-installer/unins000.exe') @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART')
 foreach($file in $baseline.retained){if((Get-FileHash -LiteralPath (Join-Path $target $file.name) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $file.sha256){throw ('Retained file changed: '+$file.name)}}
 if(Get-Service 'Magarr-InstallerAcceptance' -ErrorAction SilentlyContinue){throw 'Test service was not removed.'}
 if((Get-Service 'Magarr').Status -ne 'Running'){throw 'Original service is not running.'}
 $result.passed=$true;$result.preservedFiles=$baseline.retained.Count;$result.testServiceRemoved=$true;$result.originalService='Running'
}catch{$result.error=$_.Exception.Message;throw}finally{$result.checkedAt=[DateTime]::UtcNow.ToString('o');$result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $report -Encoding utf8}
