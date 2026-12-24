param([Parameter(Mandatory=$true)][string]$ApplicationRoot,[string]$CachedArchive,[string]$DownloadUrl='https://github.com/oschwartz10612/poppler-windows/releases/download/v26.09.0-0/Release-26.09.0-0.zip',[ValidateRange(1,10)][int]$Attempts=3)
$ErrorActionPreference='Stop'
# The progress bar of Invoke-WebRequest makes a download many times slower in Windows PowerShell.
$ProgressPreference='SilentlyContinue'
$ApplicationRoot=[IO.Path]::GetFullPath($ApplicationRoot)
$runtime=Join-Path $ApplicationRoot 'runtime'
$target=Join-Path $runtime 'pdf-tools-26.09.0'
$pdf=Join-Path $target 'poppler-26.09.0/Library/bin/pdfinfo.exe'
if(Test-Path -LiteralPath $target){if(!(Test-Path -LiteralPath $pdf)){throw 'Existing PDF tools are incomplete and have been retained.'};return $pdf}
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
# What an earlier Setup that failed here left behind.
foreach($old in @(Get-ChildItem -LiteralPath $runtime -Force | Where-Object {$_.Name -match '^pdf-tools-(?:stage-)?[a-f0-9]{32}(?:\.zip)?$'})){
 if(!($old.Attributes -band [IO.FileAttributes]::ReparsePoint)){Remove-Item -LiteralPath $old.FullName -Recurse -Force -ErrorAction SilentlyContinue}
}
$archive=Join-Path $runtime ('pdf-tools-'+[guid]::NewGuid().ToString('N')+'.zip')
$stage=Join-Path $runtime ('pdf-tools-stage-'+[guid]::NewGuid().ToString('N'))
try{
 # Downloaded from the Windows distributor of Poppler; these programs are not part of Magarr Setup.
 # Whatever arrives is only used when it is exactly the file with this checksum.
 if($CachedArchive){
  Copy-Item -LiteralPath $CachedArchive -Destination $archive -ErrorAction Stop
 }else{
  [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
  $server=([Uri]$DownloadUrl).Host
  for($attempt=1;;$attempt++){
   try{Invoke-WebRequest -UseBasicParsing -Uri $DownloadUrl -OutFile $archive -TimeoutSec 300;break}
   catch{
    if($attempt -ge $Attempts){throw ('Setup could not download the PDF tools (Poppler) from '+$server+': '+$_.Exception.Message+' Connect this PC to the internet, then run Setup again.')}
    Start-Sleep -Seconds (2*$attempt)
   }
  }
 }
 if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne '7a6f256a0ddf7536182246a5733331bf4677cbcc34f4663774947ad34556c8d0'){throw 'PDF tools checksum mismatch; downloaded file was not executed.'}
 Expand-Archive -LiteralPath $archive -DestinationPath $stage
 if(!(Test-Path -LiteralPath (Join-Path $stage 'poppler-26.09.0/Library/bin/pdfinfo.exe'))){throw 'PDF tools archive layout is unexpected.'}
 $boundary=[IO.Path]::GetFullPath($runtime)+[IO.Path]::DirectorySeparatorChar
 foreach($candidate in @($stage,$target)){if(![IO.Path]::GetFullPath($candidate).StartsWith($boundary,[StringComparison]::OrdinalIgnoreCase)){throw 'PDF deployment escaped its runtime directory.'}}
 Move-Item -LiteralPath $stage -Destination $target
}finally{
 # The archive is 40 MB and is not needed again; a stage that was not moved is half a download.
 foreach($leftover in @($archive,$stage)){if(Test-Path -LiteralPath $leftover){Remove-Item -LiteralPath $leftover -Recurse -Force -ErrorAction SilentlyContinue}}
}
return $pdf
