param([Parameter(Mandatory=$true)][string]$ApplicationRoot,[string]$CachedArchive)
$ErrorActionPreference='Stop'
$ApplicationRoot=[IO.Path]::GetFullPath($ApplicationRoot)
$target=Join-Path $ApplicationRoot 'runtime/pdf-tools-26.09.0'
$pdf=Join-Path $target 'poppler-26.09.0/Library/bin/pdfinfo.exe'
if(Test-Path -LiteralPath $target){if(!(Test-Path -LiteralPath $pdf)){throw 'Existing PDF tools are incomplete and have been retained.'};return $pdf}
$archive=Join-Path $ApplicationRoot ('runtime/pdf-tools-'+[guid]::NewGuid().ToString('N')+'.zip')
$stage=Join-Path $ApplicationRoot ('runtime/pdf-tools-stage-'+[guid]::NewGuid().ToString('N'))
# Download directly from the Windows distributor; these binaries are not redistributed in Magarr Setup.
$url='https://github.com/oschwartz10612/poppler-windows/releases/download/v26.09.0-0/Release-26.09.0-0.zip'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
if($CachedArchive){
 Copy-Item -LiteralPath $CachedArchive -Destination $archive -ErrorAction Stop
}else{
 Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $archive -TimeoutSec 300
}
if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne '7a6f256a0ddf7536182246a5733331bf4677cbcc34f4663774947ad34556c8d0'){throw 'PDF tools checksum mismatch; downloaded file was not executed.'}
Expand-Archive -LiteralPath $archive -DestinationPath $stage
if(!(Test-Path -LiteralPath (Join-Path $stage 'poppler-26.09.0/Library/bin/pdfinfo.exe'))){throw 'PDF tools archive layout is unexpected.'}
$boundary=[IO.Path]::GetFullPath((Join-Path $ApplicationRoot 'runtime'))+[IO.Path]::DirectorySeparatorChar
foreach($candidate in @($stage,$target)){if(![IO.Path]::GetFullPath($candidate).StartsWith($boundary,[StringComparison]::OrdinalIgnoreCase)){throw 'PDF deployment escaped its runtime directory.'}}
Move-Item -LiteralPath $stage -Destination $target
return $pdf
