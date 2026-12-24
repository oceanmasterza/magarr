param([string]$NodePath,[ValidatePattern('^Magarr$')][string]$ServiceName='Magarr',[ref]$Created,[switch]$PreparedService)
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
Set-Location -LiteralPath $applicationRoot
$reportPath=Join-Path $applicationRoot 'runtime/service-install-result.json'
try {
 $principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
 if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Run this installer as Administrator.'}
 if(!$NodePath){$NodePath=(Get-Command node -ErrorAction Stop).Source}
 $NodePath=(Resolve-Path -LiteralPath $NodePath).Path
 $dotnet=Join-Path $applicationRoot 'runtime/dotnet/dotnet.exe'
 $hostDll=Join-Path $applicationRoot 'runtime/service-host/ServiceHost.dll'
 foreach($file in @($dotnet,$hostDll,(Join-Path $applicationRoot 'runtime/settings.json'),(Join-Path $applicationRoot 'runtime/connections.json'))){if(!(Test-Path -LiteralPath $file -PathType Leaf)){throw 'Build the service host and configure Magarr connections before installing the service.'}}
 # Normal upgrades restart the owned service in Setup-Package. A prepared
 # service needs fresh directory permissions but not a new registration.
 Assert-MagarrInstallTarget $applicationRoot $ServiceName 8786
 if($PreparedService){
  Assert-MagarrPreparedService $applicationRoot
  if($NodePath -ne (Join-Path $applicationRoot 'runtime\service-node\node.exe')){throw 'Expected the installed Node runtime.'}
 }elseif(Get-Service -Name $ServiceName -ErrorAction SilentlyContinue){throw 'The Magarr service is already registered. Use the original installation to upgrade it.'}
 $settings=Get-Content -LiteralPath (Join-Path $applicationRoot 'runtime/settings.json') -Raw | ConvertFrom-Json
 $library=if($settings.libraryRoot){$settings.libraryRoot}else{Join-Path $applicationRoot 'library'}
 # Validate configured roots using the same rules as the server before changing ACLs.
 $servicePaths=& $NodePath (Join-Path $PSScriptRoot 'service-paths.mjs')
 if($LASTEXITCODE -ne 0){throw 'Invalid application configuration.'}
 $servicePaths=$servicePaths | ConvertFrom-Json
 if(Get-MagarrBackgroundProcess $applicationRoot){throw 'Stop the existing Magarr background instance before registering the service.'}
 $serviceIdentity='NT SERVICE\'+$ServiceName
 if(!$PreparedService){
  $binary=Get-MagarrServiceImage $applicationRoot $NodePath
  Invoke-NativeChecked (Join-Path $env:SystemRoot 'System32/sc.exe') @('create',$ServiceName,'DisplayName=',$ServiceName,'binPath=',$binary,'start=','auto','depend=','EventLog/Tcpip/http','obj=',$serviceIdentity)
  if($null -ne $Created){$Created.Value=$true}
  & (Join-Path $env:SystemRoot 'System32/sc.exe') 'description' $ServiceName 'Magarr Application Server' | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Failed to install service'}
 }
 $sid=([Security.Principal.NTAccount]::new($serviceIdentity)).Translate([Security.Principal.SecurityIdentifier])
 function Grant-MagarrAccess([string]$Target,[string]$Rights,[bool]$Inherit=$true){
  if(!(Test-Path -LiteralPath $Target)){throw 'A required service path is missing.'}
  $acl=Get-Acl -LiteralPath $Target
  if((Test-Path -LiteralPath $Target -PathType Container) -and $Inherit){$rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,$Rights,'ContainerInherit,ObjectInherit','None','Allow')}
  else{$rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,$Rights,'Allow')}
  $acl.AddAccessRule($rule);Set-Acl -LiteralPath $Target -AclObject $acl
 }
 # New top-level files must remain readable after an atomic upgrade. Do not
 # propagate this grant through unrelated subtrees (including media).
 $rootAcl=Get-Acl -LiteralPath $applicationRoot
 $rootAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'ReadAndExecute','ObjectInherit','NoPropagateInherit','Allow'))
 Set-Acl -LiteralPath $applicationRoot -AclObject $rootAcl
 foreach($directory in @('src','web','scripts','config','schemas','data','node_modules','licenses','dotnet','distribution','test','assets','site')){
  $path=Join-Path $applicationRoot $directory
  if(Test-Path -LiteralPath $path){Grant-MagarrAccess $path 'ReadAndExecute'}
 }
 foreach($name in @('package.json','package-lock.json','Start-Magarr.ps1','global.json','LICENSE','THIRD-PARTY-NOTICES.txt','README.md')){
  $path=Join-Path $applicationRoot $name
  if(Test-Path -LiteralPath $path){Grant-MagarrAccess $path 'ReadAndExecute' $false}
 }
 Grant-MagarrAccess $NodePath 'ReadAndExecute'
 if($settings.sslEnabled){
  Grant-MagarrAccess $settings.sslCertificatePath 'Read' $false
  Grant-MagarrAccess $settings.sslKeyPath 'Read' $false
 }
 Grant-MagarrAccess (Join-Path $applicationRoot 'runtime') 'Modify'
 # Only provision empty, installer-created defaults. Existing media trees and
 # external paths keep their ACLs; their owner manages service access.
 foreach($folder in @('library','telegram-downloads')){
  $target=Join-Path $applicationRoot $folder
  $configured=if($folder -eq 'library'){$library}else{$servicePaths.telegram}
  if($configured -ne $target -or !(Test-Path -LiteralPath $target -PathType Container)){continue}
  if((Get-Item -LiteralPath $target -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked content folders are not supported.'}
  if(!(Get-ChildItem -LiteralPath $target -Force | Select-Object -First 1)){Grant-MagarrAccess $target 'Modify'}
 }
 # The service must read the default download folder to list and copy it.
 # An external download root keeps its own ACL.
 $defaultDownloads=Join-Path $applicationRoot 'downloads\magazines'
 if($servicePaths.downloads -eq $defaultDownloads -and (Test-Path -LiteralPath $defaultDownloads -PathType Container)){
  foreach($target in @((Join-Path $applicationRoot 'downloads'),$defaultDownloads)){
   if((Get-Item -LiteralPath $target -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked content folders are not supported.'}
   Grant-MagarrAccess $target 'ReadAndExecute'
  }
 }
 # Provision private stores as the installing operator before the service first runs.
 # This keeps local recovery available without granting access to other users.
 $tokenFile=Join-Path $applicationRoot 'runtime/api-token'
 $newToken=!(Test-Path -LiteralPath $tokenFile)
 if($newToken){[IO.File]::Open($tokenFile,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None).Dispose()}
 $sessionsFile=Join-Path $applicationRoot 'runtime/sessions.sqlite'
 if(!(Test-Path -LiteralPath $sessionsFile)){[IO.File]::Open($sessionsFile,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None).Dispose()}
 foreach($name in @('telegram','connection-secrets')){New-Item -ItemType Directory -Path (Join-Path $applicationRoot ('runtime/'+$name)) -Force | Out-Null}
 foreach($name in @('api-token','sessions.sqlite','telegram','connection-secrets')){$target=Join-Path $applicationRoot ('runtime/'+$name);if(Test-Path -LiteralPath $target){Grant-MagarrAccess $target 'Modify'}}
 & (Join-Path $PSScriptRoot 'Protect-ServiceSecrets.ps1') -ServiceName $ServiceName
 if($newToken){
  $bytes=New-Object byte[] 32;$random=[Security.Cryptography.RandomNumberGenerator]::Create()
  try{$random.GetBytes($bytes)}finally{$random.Dispose()}
  $token=([BitConverter]::ToString($bytes)).Replace('-','').ToLowerInvariant()
  try{[IO.File]::WriteAllText($tokenFile,$token,[Text.UTF8Encoding]::new($false))}finally{[Array]::Clear($bytes,0,$bytes.Length);$token=$null}
 }

 [ordered]@{name=$ServiceName} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $applicationRoot 'runtime/service-registration.json') -Encoding utf8
 if($PreparedService){Assert-MagarrPreparedService $applicationRoot}
 Start-Service -Name $ServiceName
 $service=Get-Service -Name $ServiceName;$service.WaitForStatus('Running',[TimeSpan]::FromSeconds(70))
 [ordered]@{installed=$true;status='Running';identity=$serviceIdentity;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $reportPath -Encoding utf8
} catch {
 [ordered]@{installed=$false;status='Failed';message=$_.Exception.Message;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $reportPath -Encoding utf8
 throw
}
