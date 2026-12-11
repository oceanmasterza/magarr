param([Parameter(Mandatory=$true)][string]$ApplicationRoot,[switch]$InstallService,[switch]$InstallTelegram,[ValidatePattern('^Magarr(?:-[A-Za-z0-9_-]{1,40})?$')][string]$ServiceName='Magarr',[ValidateRange(1024,65535)][int]$Port=8787)
$ErrorActionPreference='Stop'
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
  if($entry.Name -ne '.magarr-installer' -or !($entry.Attributes -band [IO.FileAttributes]::Directory) -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Choose an empty folder. Existing unregistered installations are retained.'}
  foreach($file in Get-ChildItem -LiteralPath $entry.FullName -Force){if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Name -notmatch '^unins[0-9]{3}\.(exe|dat|msg)$'){throw 'Unregistered installer state has been retained.'}}
 }
}
if($InstallService -and (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) -and !(Get-MagarrInstalledService $ApplicationRoot)){throw 'The selected service name belongs to another installation.'}
New-Item -ItemType Directory -Path $ApplicationRoot -Force | Out-Null
if(!$upgrading){
 $operator=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $acl=[Security.AccessControl.DirectorySecurity]::new();$acl.SetOwner($operator);$acl.SetAccessRuleProtection($true,$false)
 foreach($identity in @($operator,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))){$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
 Set-Acl -LiteralPath $ApplicationRoot -AclObject $acl
}
$oldService=Get-MagarrInstalledService $ApplicationRoot
$wasServiceRunning=$oldService -and $oldService.Status -ne 'Stopped'
if($wasServiceRunning){Stop-Service -Name $oldService.Name;$oldService.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}
$wasBackgroundRunning=$false
if($upgrading -and !$oldService){$wasBackgroundRunning=[bool](Get-MagarrBackgroundProcess $ApplicationRoot);if($wasBackgroundRunning){& (Join-Path $ApplicationRoot 'scripts/Stop-MagarrBackground.ps1')}}
$node=Join-Path $packageRoot 'runtime/service-node/node.exe'
$installed=$false;$snapshotReady=$false
New-Item -ItemType Directory -Path (Join-Path $ApplicationRoot '.magarr-installer') -Force | Out-Null
Start-Transcript -LiteralPath (Join-Path $ApplicationRoot ('.magarr-installer/setup-'+[DateTime]::UtcNow.ToString('yyyyMMddHHmmss')+'.log')) | Out-Null
try{
 if($upgrading){Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'upgrade-state.mjs'),'backup',$ApplicationRoot);$snapshotReady=$true}
 Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'install-package.mjs'),'install',$packageRoot,$ApplicationRoot)
 $installed=$true
 if(!(Test-Path -LiteralPath (Join-Path $ApplicationRoot 'runtime/settings.json'))){
  $pdf=& (Join-Path $PSScriptRoot 'Prepare-InstallerPdf.ps1') -ApplicationRoot $ApplicationRoot
  Invoke-NativeChecked $node @((Join-Path $PSScriptRoot 'initialize-package.mjs'),$ApplicationRoot,$pdf,[string]$Port)
 }
 if($InstallTelegram){& (Join-Path $PSScriptRoot "Install-TelegramSupport.ps1") -ApplicationRoot $ApplicationRoot}
 if($wasServiceRunning){Start-Service -Name $oldService.Name;$oldService.WaitForStatus('Running',[TimeSpan]::FromSeconds(70))}
 elseif($wasBackgroundRunning){& (Join-Path $ApplicationRoot 'scripts/Start-MagarrBackground.ps1')}
 elseif($InstallService -and !$oldService){& (Join-Path $ApplicationRoot 'scripts/Install-MagarrService.ps1') -NodePath (Join-Path $ApplicationRoot 'runtime/service-node/node.exe') -ServiceName $ServiceName}
 [ordered]@{passed=$true;upgraded=$upgrading;serviceInstalled=[bool]($oldService -or $InstallService);checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $ApplicationRoot 'runtime/setup-result.json') -Encoding utf8
}catch{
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
