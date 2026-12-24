param(
 [Parameter(Mandatory=$true)][string]$ApplicationRoot,
 [switch]$ServiceOnly,
 [switch]$RemoveInstallDirectory,
 [string[]]$ShortcutDirectory,
 [string[]]$StartupRegistryKey,
 # Only the uninstaller passes this. It removes the Windows Firewall rules Magarr's own scripts made.
 [switch]$RemoveFirewallRules,
 # The uninstaller shows the sentence written here when something could not be removed.
 [string]$ErrorFile
)
$ErrorActionPreference='Stop'
try{
$ApplicationRoot=[IO.Path]::GetFullPath($ApplicationRoot)
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')

function Test-MagarrUninstallCommand([string]$Command,[string]$Root){
 if([string]::IsNullOrWhiteSpace($Command)){return $false}
 $rootPath=ConvertTo-MagarrComparablePath $Root
 if(!$rootPath){return $false}
 $candidates=New-Object System.Collections.Generic.List[string]
 [void]$candidates.Add($Command)
 foreach($match in [regex]::Matches($Command,'"([^"]+)"')){[void]$candidates.Add($match.Groups[1].Value)}
 foreach($candidate in $candidates){
  $path=ConvertTo-MagarrComparablePath $candidate
  if($path -and ((Test-MagarrSamePath $path $rootPath) -or (Test-MagarrPathUnder $path $rootPath))){return $true}
 }
 $escaped=[regex]::Escape($rootPath)
 return [bool]($Command -match ('(?i)(^|[\s"=])'+$escaped+'(\\|"|\s|$)'))
}
function Assert-MagarrUninstallRoot([string]$Root){
 $full=ConvertTo-MagarrComparablePath $Root
 if(!$full -or !(Test-Path -LiteralPath $full)){throw 'Magarr installation folder was not found. Nothing was removed.'}
 if($full -eq [IO.Path]::GetPathRoot($full)){throw 'Cannot uninstall a drive root. Nothing was removed.'}
 if($full -match '(?i)(^|[\\])qBittorrent([\\]|$)'){throw 'Uninstall will not change qBittorrent.'}
 $current=$full
 while($current){
  if((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked installation paths are not removed.'}
  $parent=Split-Path $current -Parent
  if(!$parent -or $parent -eq $current){break}
  $current=$parent
 }
 if(Test-Path -LiteralPath (Join-Path $full '.git')){throw 'This folder is a source checkout. Uninstall will not remove it, and Add/Remove Programs will not list it.'}
 if(Test-MagarrSourceCheckout $full){throw 'This folder is a source checkout. Uninstall will not remove it, and Add/Remove Programs will not list it.'}
 $receipt=Test-Path -LiteralPath (Join-Path $full '.magarr-installer\receipt.json')
 $unins=@(Get-ChildItem -LiteralPath $full -Force -ErrorAction Stop | Where-Object { $_.Name -match '^unins[0-9]{3}\.(exe|dat)$' })
 if(!$receipt -and !$unins){throw 'This folder is not a Magarr installation. Nothing was removed.'}
 return $full
}
function Remove-MagarrOwnedService([string]$Root){
 $service=Get-MagarrInstalledService $Root
 if(!$service){return $false}
 if($service.Name -ne 'Magarr'){throw 'Uninstall will not remove a second Magarr service. No service was changed.'}
 if($service.Status -ne 'Stopped'){Stop-Service -Name $service.Name;$service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}
 Invoke-NativeChecked (Join-Path $env:SystemRoot 'System32/sc.exe') @('delete',$service.Name)
 return $true
}
function Stop-MagarrOwnedBackground([string]$Root){
 # Asks every Magarr server of this folder to shut down, the recorded one and one that outlived
 # its service or tray. A server that does not answer is ended, so its files can be removed.
 $null=Stop-MagarrFolderServers $Root
}
function Get-MagarrKeptLibrary([string]$Root){
 # Radarr, Lidarr and Prowlarr delete only {app}\bin. config, database and logs
 # stay in the data directory, and media is never inside that delete. Magarr
 # keeps the same split: program runtimes go, application data and magazines stay.
 $keep=New-Object System.Collections.Generic.List[string]
 function Add-Keep([string]$Candidate){
  if([string]::IsNullOrWhiteSpace($Candidate)){return}
  $path=ConvertTo-MagarrComparablePath $Candidate
  if(!$path -or (Test-MagarrSamePath $path $Root) -or !(Test-MagarrPathUnder $path $Root)){return}
  if($path -match '(?i)(^|[\\])qBittorrent([\\]|$)'){return}
  if(!$keep.Contains($path)){[void]$keep.Add($path)}
 }
 foreach($name in 'library','downloads','telegram-downloads','.magarr-installer'){Add-Keep (Join-Path $Root $name)}
 $runtime=Join-Path $Root 'runtime'
 if(Test-Path -LiteralPath $runtime){
  foreach($entry in @(Get-ChildItem -LiteralPath $runtime -Force)){
   # Programs go: the bundled runtimes, and the PDF tools and Telegram support that Setup downloaded.
   if($entry.Name -notin @('service-node','dotnet','service-host','service-host-installer-stage','arr-bridge','launcher','telegram-python','telegram-install-downloads') -and $entry.Name -notmatch '^(?:pdf-tools-|telegram-python-stage-)'){Add-Keep $entry.FullName}
  }
 }
 $settingsPath=Join-Path $Root 'runtime\settings.json'
 if(Test-Path -LiteralPath $settingsPath){
  $settings=Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json
  if($settings.libraryRoot){Add-Keep ([string]$settings.libraryRoot)}
 }
 $rootsPath=Join-Path $Root 'runtime\connection-secrets\root-folders.json'
 if(Test-Path -LiteralPath $rootsPath){
  $record=Get-Content -LiteralPath $rootsPath -Raw | ConvertFrom-Json
  foreach($item in @($record.items)){if($item.path){Add-Keep ([string]$item.path)}}
 }
 return @($keep)
}
function Get-MagarrKeepRelation([string]$Path,[string[]]$Keep){
 $path=ConvertTo-MagarrComparablePath $Path
 $contains=$false
 foreach($item in $Keep){
  if((Test-MagarrSamePath $path $item) -or (Test-MagarrPathUnder $path $item)){return 'keep'}
  if(Test-MagarrPathUnder $item $path){$contains=$true}
 }
 if($contains){return 'recurse'}
 return 'remove'
}
function Assert-MagarrNoReparse([string]$Path){
 $item=Get-Item -LiteralPath $Path -Force
 if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked installation paths are not removed.'}
 if($item.PSIsContainer){foreach($child in @(Get-ChildItem -LiteralPath $Path -Force)){Assert-MagarrNoReparse $child.FullName}}
}
function Remove-MagarrOwnedDirectory([string]$Path){
 $empty=Join-Path $env:TEMP ('magarr-empty-'+[guid]::NewGuid().ToString('n'))
 New-Item -ItemType Directory -Path $empty | Out-Null
 try{
  $held='Magarr could not remove '+$Path+'. A program still has a file in it open. Close that program, then remove the folder.'
  & (Join-Path $env:SystemRoot 'System32\robocopy.exe') $empty $Path /MIR /XJ /R:3 /W:2 /NFL /NDL /NJH /NJS /NC /NS | Out-Null
  if($LASTEXITCODE -ge 8){throw $held}
  try{Remove-Item -LiteralPath $Path -Recurse -Force}catch{throw $held}
 }finally{Remove-Item -LiteralPath $empty -Recurse -Force -ErrorAction SilentlyContinue}
}
function Remove-MagarrInstallTree([string]$Path,[string]$Root,[string[]]$Keep){
 if(!(Test-MagarrSamePath $Path $Root) -and !(Test-MagarrPathUnder $Path $Root)){throw 'Uninstall refused a path outside the installation folder.'}
 $item=Get-Item -LiteralPath $Path -Force
 if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked installation paths are not removed.'}
 if(Test-MagarrSamePath $Path $Root){
  foreach($child in @(Get-ChildItem -LiteralPath $Path -Force)){Remove-MagarrInstallTree $child.FullName $Root $Keep}
  return
 }
 if($item.Name -match '^unins[0-9]{3}\.(exe|dat|msg)$' -and (Test-MagarrSamePath (Split-Path $item.FullName -Parent) $Root)){return}
 switch(Get-MagarrKeepRelation $Path $Keep){
  'keep'{return}
  'recurse'{
   foreach($child in @(Get-ChildItem -LiteralPath $Path -Force)){Remove-MagarrInstallTree $child.FullName $Root $Keep}
   return
  }
 }
 if($item.PSIsContainer){Remove-MagarrOwnedDirectory $item.FullName}
 else{
  try{Remove-Item -LiteralPath $item.FullName -Force}
  catch{throw ('Magarr could not remove '+$item.FullName+'. A program still has it open. Close that program, then remove the file.')}
 }
}
function Remove-MagarrSetupCopies([string]$Root){
 # Program files an upgrade kept for undoing it. The receipt, the Setup logs and the database
 # snapshot stay: with them a later Setup continues this installation.
 $state=Join-Path $Root '.magarr-installer'
 if(!(Test-Path -LiteralPath $state)){return}
 foreach($entry in @(Get-ChildItem -LiteralPath $state -Force)){
  if(!$entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)){continue}
  if($entry.Name -match '^(?:transaction|state-restore)-[a-f0-9-]{36}$'){Remove-MagarrOwnedDirectory $entry.FullName}
 }
}
function Remove-MagarrOwnedShortcuts([string]$Root,[string[]]$Directories){
 $shell=New-Object -ComObject WScript.Shell
 foreach($directory in $Directories){
  if(!$directory -or !(Test-Path -LiteralPath $directory)){continue}
  foreach($file in @(Get-ChildItem -LiteralPath $directory -Filter '*.lnk' -ErrorAction SilentlyContinue)){
   $link=$shell.CreateShortcut($file.FullName)
   $command=(($link.TargetPath+' '+$link.Arguments+' '+$link.WorkingDirectory).Trim())
   if(Test-MagarrUninstallCommand $command $Root){Remove-Item -LiteralPath $file.FullName -Force}
  }
 }
}
function Remove-MagarrOwnedStartup([string]$Root,[string[]]$Keys){
 foreach($key in $Keys){
  if(!(Test-Path -LiteralPath $key)){continue}
  $item=Get-Item -LiteralPath $key
  foreach($name in @($item.GetValueNames())){
   if([string]::IsNullOrWhiteSpace($name)){continue}
   $value=[string]$item.GetValue($name)
   if(Test-MagarrUninstallCommand $value $Root){Remove-ItemProperty -LiteralPath $key -Name $name}
  }
 }
}

$ApplicationRoot=Assert-MagarrUninstallRoot $ApplicationRoot
if($ServiceOnly -and $RemoveInstallDirectory){throw 'Service removal does not delete the installation folder or library.'}
$removedService=Remove-MagarrOwnedService $ApplicationRoot
Stop-MagarrOwnedBackground $ApplicationRoot
if($ServiceOnly){
 if($removedService){Write-Output 'The Magarr service for this folder was removed. The installation folder was not changed. qBittorrent was not changed.'}
 else{Write-Output 'No Magarr service was registered for this folder. No service was changed. qBittorrent was not changed.'}
 return
}
if(!$PSBoundParameters.ContainsKey('ShortcutDirectory')){
 $ShortcutDirectory=@(
  [Environment]::GetFolderPath('CommonDesktopDirectory'),
  [Environment]::GetFolderPath('DesktopDirectory'),
  $(if([Environment]::GetFolderPath('CommonPrograms')){Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Magarr'}),
  $(if([Environment]::GetFolderPath('Programs')){Join-Path ([Environment]::GetFolderPath('Programs')) 'Magarr'}),
  [Environment]::GetFolderPath('CommonStartup'),
  [Environment]::GetFolderPath('Startup')
 ) | Where-Object {$_}
}
if(!$PSBoundParameters.ContainsKey('StartupRegistryKey')){
 $StartupRegistryKey=@(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run',
  'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
 )
}
Set-Location -LiteralPath $env:TEMP
Remove-MagarrOwnedShortcuts $ApplicationRoot $ShortcutDirectory
Remove-MagarrOwnedStartup $ApplicationRoot $StartupRegistryKey
if($RemoveFirewallRules){
 # A rule that stays is not a reason to keep the program.
 try{$null=Remove-MagarrFirewallRules $ApplicationRoot}catch{Write-Output ('Windows Firewall rules were not removed: '+$_.Exception.Message)}
}
Assert-MagarrNoReparse $ApplicationRoot
$keep=@(Get-MagarrKeptLibrary $ApplicationRoot)
Remove-MagarrSetupCopies $ApplicationRoot
Remove-MagarrInstallTree $ApplicationRoot $ApplicationRoot $keep
$remaining=@(Get-ChildItem -LiteralPath $ApplicationRoot -Force -ErrorAction SilentlyContinue)
if(!$remaining){Remove-Item -LiteralPath $ApplicationRoot -Force}
Write-Output 'Magarr program files, the service and shortcuts for this folder were removed. Settings, databases, logs and magazines were kept. qBittorrent was not changed.'
}catch{
 if($ErrorFile){try{[IO.File]::WriteAllText($ErrorFile,(([string]$_.Exception.Message) -replace '[\r\n]+',' ').Trim(),[Text.Encoding]::Default)}catch{}}
 throw
}
