param([string]$NodePath,[ValidatePattern('^Magarr(?:-[A-Za-z0-9_-]{1,40})?$')][string]$ServiceName='Magarr')
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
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
 # Sonarr/Radarr/Prowlarr ServiceProvider.Uninstall: stop, then sc delete, then create the same name.
 $existing=Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
 if($existing){
  if($existing.Status -ne 'Stopped'){Stop-Service -Name $ServiceName;$existing.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(60))}
  & (Join-Path $env:SystemRoot 'System32/sc.exe') 'delete' $ServiceName | Out-Null
 }
 $settings=Get-Content -LiteralPath (Join-Path $applicationRoot 'runtime/settings.json') -Raw | ConvertFrom-Json
 $library=if($settings.libraryRoot){$settings.libraryRoot}else{Join-Path $applicationRoot 'library'}
 $downloads=if($settings.downloadRoot){$settings.downloadRoot}else{Join-Path $applicationRoot 'downloads/magazines'}
 # Validate configured roots using the same rules as the server before changing ACLs.
 $servicePaths=& $NodePath (Join-Path $PSScriptRoot 'service-paths.mjs')
 if($LASTEXITCODE -ne 0){throw 'Invalid application configuration.'}
 $servicePaths=$servicePaths | ConvertFrom-Json
 $serviceIdentity='NT SERVICE\'+$ServiceName
 $binary='"'+$dotnet+'" "'+$hostDll+'" "'+$applicationRoot+'" "'+$NodePath+'" "--service-name='+$ServiceName+'"'
 Invoke-NativeChecked (Join-Path $env:SystemRoot 'System32/sc.exe') @('create',$ServiceName,'DisplayName=',$ServiceName,'binPath=',$binary,'start=','auto','depend=','EventLog/Tcpip/http','obj=',$serviceIdentity)
 & (Join-Path $env:SystemRoot 'System32/sc.exe') 'description' $ServiceName 'Magarr Application Server' | Out-Null
 if($LASTEXITCODE -ne 0){throw 'Failed to install service'}
 $sid=([Security.Principal.NTAccount]::new($serviceIdentity)).Translate([Security.Principal.SecurityIdentifier])
 function Grant-MagarrAccess([string]$Target,[string]$Rights,[bool]$Inherit=$true){
  if(!(Test-Path -LiteralPath $Target)){throw 'A required service path is missing.'}
  $acl=Get-Acl -LiteralPath $Target
  if((Test-Path -LiteralPath $Target -PathType Container) -and $Inherit){$rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,$Rights,'ContainerInherit,ObjectInherit','None','Allow')}
  else{$rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,$Rights,'Allow')}
  $acl.AddAccessRule($rule);Set-Acl -LiteralPath $Target -AclObject $acl
 }
 # Inherit so package.json, node_modules and other app files are readable by the service account.
 Grant-MagarrAccess $applicationRoot 'ReadAndExecute'
 foreach($directory in @('src','web','scripts','config','schemas','data','node_modules','licenses','dotnet','distribution','test','assets')){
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
 Grant-MagarrAccess $library 'Modify'
 # Original download paths retain their existing ACLs and content.
 Grant-MagarrAccess $servicePaths.telegram 'Modify'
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

 # A service must not take over the running background instance. Stop it gracefully first.
 & (Join-Path $PSScriptRoot 'Stop-MagarrBackground.ps1')
 [ordered]@{name=$ServiceName} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $applicationRoot 'runtime/service-registration.json') -Encoding utf8
 Start-Service -Name $ServiceName
 $service=Get-Service -Name $ServiceName;$service.WaitForStatus('Running',[TimeSpan]::FromSeconds(70))
 [ordered]@{installed=$true;status='Running';identity=$serviceIdentity;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $reportPath -Encoding utf8
} catch {
 [ordered]@{installed=$false;status='Failed';message=$_.Exception.Message;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $reportPath -Encoding utf8
 throw
}
