$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=Split-Path $PSScriptRoot -Parent
$files=@()
$sources=@(
 @{archive='runtime/node-v24.22.3-win-x64.zip';algorithm='SHA256';hash='e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f';prefix='node-v24.22.3-win-x64/';directory='runtime/node-v24.22.3-win-x64';only=@('node.exe','LICENSE')},
 @{archive='runtime/core-runtime-10.0.15-win-x64.zip';algorithm='SHA512';hash='06f0bedd59ae4ac722ada805a6d6bbf605bcdc790c71f59b7003878072902b5cde5dec8c40c0baa81192660d4748e9d79afdbdcb0c0ea9d6b821d0a044c4c6dd';prefix='';directory='runtime/distribution-core-runtime-10.0.15';only=@()}
)
foreach($source in $sources){
 $archive=Join-Path $root $source.archive
 if((Get-FileHash -LiteralPath $archive -Algorithm $source.algorithm).Hash.ToLowerInvariant() -ne $source.hash){throw 'Vendor archive checksum mismatch.'}
 $zip=[IO.Compression.ZipFile]::OpenRead($archive)
 try{foreach($entry in $zip.Entries){
  if(!$entry.Name -or !$entry.FullName.StartsWith($source.prefix)){continue}
  $name=$entry.FullName.Substring($source.prefix.Length)
  if($source.only.Count -and $name -notin $source.only){continue}
  $directory=[IO.Path]::GetFullPath((Join-Path $root $source.directory))
  $destination=[IO.Path]::GetFullPath((Join-Path $directory $name))
  if(!$destination.StartsWith($directory+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Unsafe runtime archive path.'}
  for($ancestor=$destination;$ancestor -ne $directory;$ancestor=Split-Path $ancestor -Parent){if((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked runtime input.'}}
  $stream=$entry.Open();$hasher=[Security.Cryptography.SHA256]::Create()
  try{$expected=([BitConverter]::ToString($hasher.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$hasher.Dispose()}
  if((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected){throw 'Extracted runtime differs from its verified vendor archive.'}
  $files+=@{name=$source.directory+'/'+$name;sha256=$expected}
 }}finally{$zip.Dispose()}
}
@{schemaVersion=1;sources=$sources;files=$files;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $root 'runtime/bundled-dependency-verification.json') -Encoding utf8
Write-Output ('Verified '+$files.Count+' runtime files against pinned vendor archives.')
