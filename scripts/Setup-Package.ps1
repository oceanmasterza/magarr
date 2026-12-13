param([Parameter(Mandatory=$true)][string]$ApplicationRoot,[switch]$InstallService,[switch]$InstallTelegram,[ValidatePattern('^Magarr(?:-[A-Za-z0-9_-]{1,40})?$')][string]$ServiceName='Magarr',[ValidateRange(1024,65535)][int]$Port=8787,[string]$ProgressFile)
function Write-SetupProgress([string]$Phase,[int]$Current,[int]$Total,[string]$Message){
 if(!$ProgressFile){return}
 # Windows PowerShell 5.1 Split-Path -LiteralPath has no -Parent parameter set.
 $parent=[IO.Path]::GetDirectoryName($ProgressFile)
 if($parent -and !(Test-Path -LiteralPath $parent)){New-Item -ItemType Directory -Path $parent -Force | Out-Null}
 $Message=(($Message -replace '\|','/') -replace '[\r\n]+',' ')
 $line="${Phase}|${Current}|${Total}|${Message}"
 # The wizard reads this file with a deny-write share. Retry, then continue.
 for($attempt=0;$attempt -lt 8;$attempt++){try{[IO.File]::WriteAllText($ProgressFile,$line);return}catch{Start-Sleep -Milliseconds 40}}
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
 try{ [IO.File]::WriteAllText(($ProgressFile+'.done'),[string]$Code) }catch{}
}
$ErrorActionPreference='Stop'
$script:setupExitCode=1
$script:setupError=''
try{
if($ProgressFile){
 foreach($suffix in @('.error','.notice','.done')){if(Test-Path -LiteralPath ($ProgressFile+$suffix)){Remove-Item -LiteralPath ($ProgressFile+$suffix) -Force -ErrorAction SilentlyContinue}}
}
$packageRoot=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$ApplicationRoot=[IO.Path]::GetFullPath($ApplicationRoot)
if($ApplicationRoot -eq [IO.Path]::GetPathRoot($ApplicationRoot)){throw 'Cannot install into a drive root.'}
for($current=$ApplicationRoot;$current;$current=Split-Path $current -Parent){if((Test-Path -LiteralPath $current) -and ((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Linked installation paths are not allowed.'};if($current -eq [IO.Path]::GetPathRoot($current)){break}}
$receipt=Join-Path $ApplicationRoot '.magarr-installer/receipt.json'
$upgrading=Test-Path -LiteralPath $receipt
if(!$upgrading -and (Test-Path -LiteralPath $ApplicationRoot)){
 foreach($entry in Get-ChildItem -LiteralPath $ApplicationRoot -Force){
  if($entry.Name -eq '.magarr-installer' -and ($entry.Attributes -band [IO.FileAttributes]::Directory) -and !($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)){
   foreach($file in Get-ChildItem -LiteralPath $entry.FullName -Force){if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Name -notmatch '^unins[0-9]{3}\.(exe|dat|msg)$'){throw 'Unregistered installer state has been retained.'}}
   continue
  }
  # Allow leftover Inno uninstall stubs from a failed prior attempt in this empty target.
  if(!$entry.PSIsContainer -and $entry.Name -match '^unins[0-9]{3}\.(exe|dat|msg)$'){continue}
  throw 'Choose an empty folder. Existing unregistered installations are retained.'
 }
}
$oldService=Get-MagarrInstalledService $ApplicationRoot
New-Item -ItemType Directory -Path $ApplicationRoot -Force | Out-Null
if(!$upgrading){
 $operator=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $acl=[Security.AccessControl.DirectorySecurity]::new();$acl.SetOwner($operator);$acl.SetAccessRuleProtection($true,$false)
 foreach($identity in @($operator,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))){$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
 Set-Acl -LiteralPath $ApplicationRoot -AclObject $acl
}
$wasServiceRunning=$oldService -and $oldService.Status -ne 'Stopped'
if($wasServiceRunning){Stop-Service -Name $oldService.Name;$oldService.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}
$wasBackgroundRunning=$false
if($upgrading -and !$oldService){$wasBackgroundRunning=[bool](Get-MagarrBackgroundProcess $ApplicationRoot);if($wasBackgroundRunning){& (Join-Path $ApplicationRoot 'scripts/Stop-MagarrBackground.ps1')}}
$node=Join-Path $packageRoot 'runtime/service-node/node.exe'
$installed=$false;$snapshotReady=$false
New-Item -ItemType Directory -Path (Join-Path $ApplicationRoot '.magarr-installer') -Force | Out-Null
Start-Transcript -LiteralPath (Join-Path $ApplicationRoot ('.magarr-installer/setup-'+[DateTime]::UtcNow.ToString('yyyyMMddHHmmss')+'.log')) | Out-Null
try{
 Write-SetupProgress 'prepare' 0 1 'Preparing installation…'
 if($upgrading){Write-SetupProgress 'backup' 0 1 'Backing up your existing configuration…';Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'upgrade-state.mjs'),'backup',$ApplicationRoot);$snapshotReady=Test-Path -LiteralPath (Join-Path $ApplicationRoot '.magarr-installer\last-state-backup.json')}
 $manifest=Get-Content -LiteralPath (Join-Path $packageRoot 'source-manifest.json') -Raw | ConvertFrom-Json
 Write-SetupProgress 'files' 0 $manifest.files.Count 'Copying application files…'
 $installArgs=@((Join-Path $PSScriptRoot 'install-package.mjs'),'install',$packageRoot,$ApplicationRoot)
 if($ProgressFile){$installArgs+=$ProgressFile}
 Invoke-NativeChecked $node $installArgs
 $installed=$true
 if(!(Test-Path -LiteralPath (Join-Path $ApplicationRoot 'runtime/settings.json'))){
  Write-SetupProgress 'settings' 0 1 'Creating first-run configuration…'
  $pdf=& (Join-Path $PSScriptRoot 'Prepare-InstallerPdf.ps1') -ApplicationRoot $ApplicationRoot
  Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'initialize-package.mjs'),$ApplicationRoot,$pdf,[string]$Port)
 }
 if($InstallTelegram){Write-SetupProgress 'telegram' 0 1 'Installing Telegram support (download may take several minutes)…';& (Join-Path $PSScriptRoot "Install-TelegramSupport.ps1") -ApplicationRoot $ApplicationRoot}
 if($InstallService){
  Write-SetupProgress 'service' 0 1 'Installing Windows Service'
  & (Join-Path $ApplicationRoot 'scripts/Install-MagarrService.ps1') -NodePath (Join-Path $ApplicationRoot 'runtime/service-node/node.exe') -ServiceName $ServiceName
  $fresh=Get-Service -Name $ServiceName -ErrorAction Stop
  if($fresh.Status -ne 'Running'){Start-Service -Name $ServiceName;$fresh.WaitForStatus('Running',[TimeSpan]::FromSeconds(60))}
 }
 elseif($wasServiceRunning){Write-SetupProgress 'service' 0 1 'Starting Magarr service…';Start-Service -Name $oldService.Name;$oldService.WaitForStatus('Running',[TimeSpan]::FromSeconds(60))}
 elseif($wasBackgroundRunning){Write-SetupProgress 'service' 0 1 'Starting Magarr…';& (Join-Path $ApplicationRoot 'scripts/Start-MagarrBackground.ps1')}
 elseif(!$oldService){
  Write-SetupProgress 'service' 0 1 'Starting Magarr in the background…'
  & (Join-Path $ApplicationRoot 'scripts/Start-MagarrBackground.ps1')
 }
 $settingsPath=Join-Path $ApplicationRoot 'runtime/settings.json'
 if(Test-Path -LiteralPath $settingsPath){
  $configuredPort=[int]((Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json).port)
  if(($configuredPort -ge 1024) -and ($configuredPort -le 65535)){$Port=$configuredPort}
 }
 Write-SetupProgress 'ready' 0 1 'Waiting for Magarr web UI…'
 $readyUrl='http://127.0.0.1:'+$Port+'/'
 $deadline=[DateTime]::UtcNow.AddSeconds(60)
 $ready=$false
 while([DateTime]::UtcNow -lt $deadline){
  try{
   $req=[System.Net.HttpWebRequest]::Create($readyUrl);$req.Method='GET';$req.Timeout=2500;$req.ReadWriteTimeout=2500
   $resp=$req.GetResponse();$code=[int]$resp.StatusCode;$resp.Close()
   if($code -ge 200 -and $code -lt 500){$ready=$true;break}
  }catch{
   $web=$_.Exception.InnerException
   if($web -is [System.Net.WebException] -and $web.Response){$code=[int]$web.Response.StatusCode;if($code -ge 200 -and $code -lt 500){$ready=$true;break}}
  }
  Start-Sleep -Milliseconds 500
 }
 if(!$ready){throw ('Magarr installed but the web UI did not respond at '+$readyUrl+' within 60 seconds. Check the Magarr service and setup log.')}
 Write-SetupProgress 'done' 1 1 'Magarr is ready'
 [ordered]@{passed=$true;upgraded=$upgrading;serviceInstalled=[bool]$InstallService;serviceName=$ServiceName;port=$Port;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $ApplicationRoot 'runtime/setup-result.json') -Encoding utf8
 $script:setupExitCode=0
}catch{
 $script:setupExitCode=1
 if($upgrading -and $installed){
  if($oldService){$service=Get-Service $oldService.Name;if($service.Status -ne 'Stopped'){Stop-Service $oldService.Name;$service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}}
  elseif($wasBackgroundRunning){& (Join-Path $ApplicationRoot 'scripts/Stop-MagarrBackground.ps1')}
  $result=Get-Content -LiteralPath (Join-Path $ApplicationRoot '.magarr-installer/last-install.json') -Raw | ConvertFrom-Json
  Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'install-package.mjs'),'rollback',$ApplicationRoot,(Split-Path $result.transaction -Leaf))
  if($snapshotReady){Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'upgrade-state.mjs'),'restore',$ApplicationRoot)}
 }
 if($wasServiceRunning -and (Get-Service $oldService.Name).Status -eq 'Stopped'){Start-Service $oldService.Name -ErrorAction SilentlyContinue}
 elseif($wasBackgroundRunning){& (Join-Path $ApplicationRoot 'scripts/Start-MagarrBackground.ps1')}
 throw
}finally{Stop-Transcript | Out-Null}
}catch{
 $script:setupExitCode=1
 $script:setupError=[string]$_.Exception.Message
 if(!$script:setupError){$script:setupError=[string]$_}
 throw
}finally{
 if($script:setupExitCode -ne 0){Write-SetupSidecar '.error' $script:setupError}
 Write-SetupDone ([int]$script:setupExitCode)
 if($script:setupExitCode -ne 0){exit $script:setupExitCode}
}
