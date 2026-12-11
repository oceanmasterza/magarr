param([Parameter(Mandatory=$true)][string]$StagingDirectory)
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
$runtime=[IO.Path]::GetFullPath((Join-Path $applicationRoot 'runtime'))
$stage=[IO.Path]::GetFullPath($StagingDirectory)
$target=Join-Path $runtime 'service-host'
$backup=Join-Path $runtime ('service-host-backup-'+[guid]::NewGuid().ToString('N'))
$failed=Join-Path $runtime ('service-host-failed-'+[guid]::NewGuid().ToString('N'))
foreach($directory in @($stage,$target,$backup,$failed)){if(!$directory.StartsWith($runtime+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Service host paths must stay inside application runtime.'}}
if($stage -eq $target -or (Split-Path $stage -Parent) -ne $runtime -or !(Split-Path $stage -Leaf).StartsWith('service-host-stage-')){throw 'Select a dedicated service host staging directory.'}
foreach($directory in @($stage,$target)){if((Get-Item -LiteralPath $directory).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked service directories are not allowed.'}}
$image=(Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\Magarr').ImagePath
if(!$image.Contains((Join-Path $target 'ServiceHost.dll'))){throw 'Registered service belongs to another installation.'}
$manifest=Get-Content -LiteralPath (Join-Path $stage 'files.sha256.json') -Raw | ConvertFrom-Json
foreach($entry in $manifest){$file=[IO.Path]::GetFullPath((Join-Path $stage $entry.path));if(!$file.StartsWith($stage+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.sha256){throw 'Staged service host checksum failed.'}}
$service=Get-Service Magarr
if($service.Status -ne 'Stopped'){Stop-Service Magarr;$service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}
Move-Item -LiteralPath $target -Destination $backup
try{
 Move-Item -LiteralPath $stage -Destination $target
 Start-Service Magarr;$service=Get-Service Magarr;$service.WaitForStatus('Running',[TimeSpan]::FromSeconds(70))
 [ordered]@{passed=$true;backup=$backup;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtime 'service-host-deploy-result.json') -Encoding utf8
}catch{
 $service=Get-Service Magarr;if($service.Status -ne 'Stopped'){Stop-Service Magarr;$service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}
 if(Test-Path -LiteralPath $target){Move-Item -LiteralPath $target -Destination $failed}
 Move-Item -LiteralPath $backup -Destination $target
 Start-Service Magarr
 throw 'New host failed; previous service host restored. Staging evidence retained.'
}
