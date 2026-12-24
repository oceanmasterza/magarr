param([Parameter(Mandatory=$true)][string]$ApplicationRoot,[switch]$InstallService,[switch]$InstallTelegram,[ValidatePattern('^Magarr(?:-[A-Za-z0-9_-]{1,40})?$')][string]$ServiceName='Magarr',[ValidateRange(1024,65535)][int]$Port=8786,[string]$ProgressFile,[switch]$PreflightOnly,[switch]$PlanOnly,[string]$PlanFile)
function Write-SetupProgress([string]$Phase,[int]$Current,[int]$Total,[string]$Message){
 if(!$ProgressFile){return}
 # Windows PowerShell 5.1 Split-Path -LiteralPath has no -Parent parameter set.
 $parent=[IO.Path]::GetDirectoryName($ProgressFile)
 if($parent -and !(Test-Path -LiteralPath $parent)){New-Item -ItemType Directory -Path $parent -Force | Out-Null}
 $Message=(($Message -replace '\|','/') -replace '[\r\n]+',' ')
 $line="${Phase}|${Current}|${Total}|${Message}"
 # The wizard reads this file with a deny-write share. Retry, then continue.
 for($attempt=0;$attempt -lt 8;$attempt++){try{[IO.File]::WriteAllText($ProgressFile,$line,[Text.Encoding]::Default);return}catch{Start-Sleep -Milliseconds 40}}
}
function Write-SetupSidecar([string]$Suffix,[string]$Text){
 if(!$ProgressFile -or !$Text){return}
 $flat=((($Text -replace '\|','/') -replace '[\r\n]+',' ').Trim())
 if($flat.Length -gt 1200){$flat=$flat.Substring(0,1200)}
 [IO.File]::WriteAllText(($ProgressFile+$Suffix),$flat,[Text.Encoding]::Default)
}
function Write-SetupDone([int]$Code){
 if(!$ProgressFile){return}
 try{ Write-SetupProgress 'exit' $Code 0 ('Setup finished with exit '+$Code) }catch{}
 # Publish the sentinel only after its exit code is entirely written.
 [IO.File]::WriteAllText(($ProgressFile+'.pending'),[string]$Code)
 [IO.File]::Move(($ProgressFile+'.pending'),($ProgressFile+'.done'))
}
function Get-SetupFailureText($Failure){
 # What the user reads. A helper program's own sentence, without the wrapper around it.
 $text=[string]$Failure.Exception.Message
 if(!$text){$text=[string]$Failure}
 return ($text -replace '^Native command failed with exit code -?\d+\.\s*(?=\S)','').Trim()
}
function Wait-SetupUntil([scriptblock]$Test,[int]$Seconds){
 # Counts its own tries instead of reading the clock, so a PC that sleeps during Setup does not use up the wait.
 for($try=0;$try -lt $Seconds*2;$try++){
  if(& $Test){return $true}
  Start-Sleep -Milliseconds 500
 }
 return [bool](& $Test)
}
$ErrorActionPreference='Stop'
$script:setupExitCode=1
$script:setupError=''
try{
if($ProgressFile){
 foreach($suffix in @('.error','.notice','.done')){if(Test-Path -LiteralPath ($ProgressFile+$suffix)){Remove-Item -LiteralPath ($ProgressFile+$suffix) -Force -ErrorAction SilentlyContinue}}
}
$packageRoot=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$ApplicationRoot=[IO.Path]::GetFullPath($ApplicationRoot)
if($PlanOnly){
 # Read-only. Do not create a folder, register a service, or start Magarr.
 $plan=Get-MagarrInstallPlan $ApplicationRoot
 $script:setupExitCode=0
 $text=$plan.Mode+'|'+[string]$plan.ServiceRoot
 if($PlanFile){[IO.File]::WriteAllText($PlanFile,$text,[Text.Encoding]::Default)}else{Write-Output $text}
 return
}
if($ApplicationRoot -eq [IO.Path]::GetPathRoot($ApplicationRoot)){throw 'Cannot install into a drive root.'}
$link=Get-MagarrLinkInPath $ApplicationRoot
if($link){throw ('Linked installation paths are not allowed: '+$link+' is a link or a OneDrive folder. Choose a normal folder on a local drive.')}
$receipt=Join-Path $ApplicationRoot '.magarr-installer/receipt.json'
$upgrading=Test-Path -LiteralPath $receipt
if(!$upgrading){
 $blocker=Get-MagarrFirstInstallBlocker $ApplicationRoot
 if($blocker){throw ('Choose an empty folder. '+$ApplicationRoot+' already contains '+(Split-Path $blocker -Leaf)+', which Setup did not put there.')}
}
Assert-MagarrInstallTarget $ApplicationRoot $ServiceName $Port
$oldService=Get-MagarrInstalledService $ApplicationRoot
if($oldService -and $oldService.Name -in @(Get-MagarrDeadServices | Select-Object -ExpandProperty Name)){$oldService=$null}
$preparedService=$oldService -and !$upgrading
if($preparedService){
 if(!$InstallService){throw 'A prepared service requires the Windows service task.'}
 Assert-MagarrPreparedService $ApplicationRoot
}
if($PreflightOnly){$script:setupExitCode=0;return}
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
New-Item -ItemType Directory -Path $ApplicationRoot -Force | Out-Null
if(!$upgrading){
 $operator=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $acl=[Security.AccessControl.DirectorySecurity]::new();$acl.SetOwner($operator);$acl.SetAccessRuleProtection($true,$false)
 foreach($identity in @($operator,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))){$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
 Set-Acl -LiteralPath $ApplicationRoot -AclObject $acl
}
$wasServiceRunning=$oldService -and $oldService.Status -ne 'Stopped'
$wasBackgroundRunning=$false
# A registered but stopped service can coexist with a copy the user started; both use this folder.
if($upgrading -and !$wasServiceRunning){$wasBackgroundRunning=[bool]((Get-MagarrBackgroundProcess $ApplicationRoot) -or @(Get-MagarrFolderServers $ApplicationRoot).Count)}
$node=Join-Path $packageRoot 'runtime/service-node/node.exe'
$installed=$false;$snapshotReady=$false;$createdService=$false
New-Item -ItemType Directory -Path (Join-Path $ApplicationRoot '.magarr-installer') -Force | Out-Null
Start-Transcript -LiteralPath (Join-Path $ApplicationRoot ('.magarr-installer/setup-'+[DateTime]::UtcNow.ToString('yyyyMMddHHmmss')+'.log')) | Out-Null
try{
 Write-SetupProgress 'prepare' 0 1 'Preparing installation...'
 if($wasServiceRunning){Stop-Service -Name $oldService.Name;$oldService.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}
 if($upgrading){$null=Stop-MagarrFolderServers $ApplicationRoot}
 # Sonarr and Radarr remove a leftover service before installing. Only a stopped
 # Magarr service whose program folder no longer exists is removed here.
 foreach($dead in @(Get-MagarrDeadServices)){Invoke-NativeChecked (Join-Path $env:SystemRoot 'System32/sc.exe') @('delete',$dead.Name)}
 if($upgrading){
  Write-SetupProgress 'backup' 0 1 'Backing up your existing databases...'
  $pointer=Join-Path $ApplicationRoot '.magarr-installer\last-state-backup.json'
  $previous=if(Test-Path -LiteralPath $pointer){Get-Content -LiteralPath $pointer -Raw}
  Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'upgrade-state.mjs'),'backup',$ApplicationRoot)
  # A failed first install can have a receipt but no databases. Never restore
  # an older snapshot just because its pointer still exists.
  $snapshotReady=(Test-Path -LiteralPath $pointer) -and ((Get-Content -LiteralPath $pointer -Raw) -ne $previous)
 }
 $manifest=Get-Content -LiteralPath (Join-Path $packageRoot 'source-manifest.json') -Raw | ConvertFrom-Json
 Write-SetupProgress 'files' 0 $manifest.files.Count 'Copying application files...'
 $installArgs=@((Join-Path $PSScriptRoot 'install-package.mjs'),'install',$packageRoot,$ApplicationRoot)
 if($ProgressFile){$installArgs+=$ProgressFile}
 Invoke-NativeChecked $node $installArgs
 $installed=$true
 if(!(Test-Path -LiteralPath (Join-Path $ApplicationRoot 'runtime/settings.json'))){
  Write-SetupProgress 'settings' 0 1 'Creating first-run configuration...'
  $pdf=& (Join-Path $PSScriptRoot 'Prepare-InstallerPdf.ps1') -ApplicationRoot $ApplicationRoot
  Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'initialize-package.mjs'),$ApplicationRoot,$pdf,[string]$Port)
 }
 elseif(Test-MagarrPdfToolsMissing $ApplicationRoot){
  # Uninstall took the PDF tools with the program and kept the settings that point at them.
  Write-SetupProgress 'settings' 0 1 'Downloading the PDF tools...'
  $null=& (Join-Path $PSScriptRoot 'Prepare-InstallerPdf.ps1') -ApplicationRoot $ApplicationRoot
 }
 if($InstallTelegram){Write-SetupProgress 'telegram' 0 1 'Installing Telegram support (download may take several minutes)...';& (Join-Path $PSScriptRoot "Install-TelegramSupport.ps1") -ApplicationRoot $ApplicationRoot}
 if($oldService -and !$preparedService -and ($InstallService -or [string]$oldService.StartType -ne 'Disabled')){
  # Sonarr recreates the service as automatic, so one that was disabled runs again.
  if([string]$oldService.StartType -eq 'Disabled'){Set-Service -Name $oldService.Name -StartupType Automatic}
  # Keep the registered image, identity, permissions and recovery options intact.
  # An older Setup registered a longer description; keep it current. Its text never stops an upgrade.
  & (Join-Path $env:SystemRoot 'System32/sc.exe') 'description' $oldService.Name 'Magarr Application Server' | Out-Null
  Write-SetupProgress 'service' 0 1 'Starting the existing Magarr service'
  Start-Service -Name $oldService.Name
  $oldService.WaitForStatus('Running',[TimeSpan]::FromSeconds(70))
 }
 elseif($InstallService){
  Write-SetupProgress 'service' 0 1 'Installing Windows Service'
  & (Join-Path $ApplicationRoot 'scripts/Install-MagarrService.ps1') -NodePath (Join-Path $ApplicationRoot 'runtime/service-node/node.exe') -ServiceName $ServiceName -Created ([ref]$createdService) -PreparedService:$preparedService
  $fresh=Get-Service -Name $ServiceName -ErrorAction Stop
  if($fresh.Status -ne 'Running'){Start-Service -Name $ServiceName;$fresh.WaitForStatus('Running',[TimeSpan]::FromSeconds(60))}
 }
 else{
  Write-SetupProgress 'service' 0 1 'Starting Magarr in the background...'
  & (Join-Path $ApplicationRoot 'scripts/Start-MagarrBackground.ps1')
 }
 $settingsPath=Join-Path $ApplicationRoot 'runtime/settings.json'
 if(Test-Path -LiteralPath $settingsPath){
  $settings=Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json
  $configuredPort=[int]$settings.port
  if(($configuredPort -ge 1024) -and ($configuredPort -le 65535)){$Port=$configuredPort}
 }
 Write-SetupProgress 'ready' 0 1 'Waiting for Magarr web UI...'
 $urlBase=Get-MagarrUrlBase $settings.urlBase
 $readyUrl='http://127.0.0.1:'+$Port+$urlBase+'/'
 if(!(Wait-SetupUntil {Test-MagarrReady $ApplicationRoot $Port $urlBase} 60)){throw ('Magarr installed but the web UI did not respond at '+$readyUrl+' within 60 seconds. Check the Magarr service and setup log.')}
 Write-SetupProgress 'done' 1 1 'Magarr is ready'
 $build=(Get-FileHash -LiteralPath (Join-Path $packageRoot 'source-manifest.json') -Algorithm SHA256).Hash.ToLowerInvariant()
 [ordered]@{passed=$true;upgraded=$upgrading;serviceInstalled=($InstallService -or [bool]$oldService);serviceName=$ServiceName;port=$Port;manifestSha256=$build;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $ApplicationRoot 'runtime/setup-result.json') -Encoding utf8
 $script:setupExitCode=0
 # The new version answers, so the copies kept for undoing this Setup are no longer needed.
 # Tidying up never turns a finished Setup into a failed one.
 try{Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'install-package.mjs'),'prune',$ApplicationRoot)}catch{Write-Output ('Old Setup copies were not removed: '+(Get-SetupFailureText $_))}
}catch{
 $script:setupExitCode=1
 # The first error is the reason. Whatever goes wrong while undoing is added to it, never put in its place.
 $reason=Get-SetupFailureText $_
 $notUndone=New-Object System.Collections.Generic.List[string]
 $manual=$false
 if($installed){
  try{
   $service=Get-MagarrInstalledService $ApplicationRoot
   if($service){
    if(!$oldService -and !$createdService){$manual=$true;throw 'an unexpected Magarr service is registered for this folder and was left alone'}
    if($service.Status -ne 'Stopped'){Stop-Service $service.Name;$service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}
    if($createdService){Invoke-NativeChecked (Join-Path $env:SystemRoot 'System32/sc.exe') @('delete',$service.Name)}
   }
   # This also ends a copy that does not answer yet, so the first error is the one the user sees.
   else{$null=Stop-MagarrFolderServers $ApplicationRoot}
  }catch{$notUndone.Add('stop the new version ('+(Get-SetupFailureText $_)+')')}
 }
 if($upgrading -and $installed -and !$manual){
  try{
   $result=Get-Content -LiteralPath (Join-Path $ApplicationRoot '.magarr-installer/last-install.json') -Raw | ConvertFrom-Json
   Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'install-package.mjs'),'rollback',$ApplicationRoot,(Split-Path $result.transaction -Leaf))
  }catch{$notUndone.Add('put the previous program files back ('+(Get-SetupFailureText $_)+')')}
  if($snapshotReady){
   try{Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'upgrade-state.mjs'),'restore',$ApplicationRoot)}
   catch{$notUndone.Add('put the previous databases back ('+(Get-SetupFailureText $_)+')')}
  }
 }
 if(!$manual){
  try{
   if($wasServiceRunning -and (Get-Service $oldService.Name).Status -eq 'Stopped'){Start-Service $oldService.Name}
   elseif($wasBackgroundRunning){& (Join-Path $ApplicationRoot 'scripts/Start-MagarrBackground.ps1') | Out-Null}
  }catch{$notUndone.Add('start the previous version again ('+(Get-SetupFailureText $_)+')')}
 }
 if($notUndone.Count){$reason+=' Setup could not '+($notUndone -join ', and could not ')+'.'}
 elseif($upgrading){$reason+=' The version that was installed before is still in place.'}
 throw $reason
}finally{Stop-Transcript | Out-Null}
}catch{
 $script:setupExitCode=1
 $script:setupError=Get-SetupFailureText $_
 throw
}finally{
 try{if($script:setupExitCode -ne 0){Write-SetupSidecar '.error' $script:setupError}}
 finally{Write-SetupDone ([int]$script:setupExitCode)}
 if($script:setupExitCode -ne 0){exit $script:setupExitCode}
}
