$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$applicationRoot=Split-Path $PSScriptRoot -Parent
$pin=Get-Content -LiteralPath (Join-Path $applicationRoot 'config/dotnet-sdk.json') -Raw | ConvertFrom-Json
if($pin.rid -ne 'win-x64' -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64'){throw 'This bootstrap supports Windows x64 only.'}
if($pin.version -notmatch '^\d+\.\d+\.\d+$' -or $pin.sha512 -notmatch '^[a-f0-9]{128}$'){throw 'Invalid SDK pin.'}
$expectedUrl='https://builds.dotnet.microsoft.com/dotnet/Sdk/'+$pin.version+'/dotnet-sdk-'+$pin.version+'-win-x64.zip'
if($pin.url -ne $expectedUrl){throw 'Unexpected SDK download source.'}
$runtime=Join-Path $applicationRoot 'runtime'
$target=Join-Path $runtime 'dotnet'
$sdk=Join-Path $target 'dotnet.exe'
$env:DOTNET_CLI_TELEMETRY_OPTOUT='1'
$env:DOTNET_CLI_HOME=Join-Path $runtime 'dotnet-home'
if(Test-Path -LiteralPath $target){
    if(!(Test-Path -LiteralPath $sdk)){throw 'Existing SDK directory is incomplete; it has been retained.'}
    $installed=& $sdk --list-sdks
    if($LASTEXITCODE -ne 0 -or !($installed | Where-Object {$_ -match ('^'+[regex]::Escape($pin.version)+'\s')})){throw 'Existing SDK does not contain the pinned version; no files were replaced.'}
    Write-Output ('Pinned SDK '+$pin.version+' is already installed.');return
}
$null=New-Item -ItemType Directory -Path $runtime -Force
$stage=Join-Path $runtime ('sdk-stage-'+[guid]::NewGuid().ToString('N'))
$archive=Join-Path $runtime ('sdk-'+[guid]::NewGuid().ToString('N')+'.zip')
Add-Type -AssemblyName System.Net.Http
$client=New-Object System.Net.Http.HttpClient
$client.Timeout=[TimeSpan]::FromMinutes(10)
$response=$null;$stream=$null;$file=$null
try{
    $response=$client.GetAsync($pin.url,[System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
    $null=$response.EnsureSuccessStatusCode()
    $stream=$response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    $file=[IO.File]::Open($archive,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
    $cancel=New-Object System.Threading.CancellationTokenSource
    try{$cancel.CancelAfter([TimeSpan]::FromMinutes(10));$stream.CopyToAsync($file,81920,$cancel.Token).GetAwaiter().GetResult()}finally{$cancel.Dispose()}
}finally{if($file){$file.Dispose()};if($stream){$stream.Dispose()};if($response){$response.Dispose()};$client.Dispose()}
if((Get-FileHash -LiteralPath $archive -Algorithm SHA512).Hash.ToLowerInvariant() -ne $pin.sha512){throw 'SDK archive checksum mismatch; archive retained for inspection and not executed.'}
Expand-Archive -LiteralPath $archive -DestinationPath $stage
$versions=& (Join-Path $stage 'dotnet.exe') --list-sdks
if($LASTEXITCODE -ne 0 -or !($versions | Where-Object {$_ -match ('^'+[regex]::Escape($pin.version)+'\s')})){throw 'Extracted SDK verification failed; staging files retained.'}
$boundary=[IO.Path]::GetFullPath($runtime)+[IO.Path]::DirectorySeparatorChar
foreach($candidate in @($stage,$target)){if(![IO.Path]::GetFullPath($candidate).StartsWith($boundary,[StringComparison]::OrdinalIgnoreCase)){throw 'SDK path is outside application runtime.'}}
if(Test-Path -LiteralPath $target){throw 'SDK destination appeared during installation; staging files retained.'}
Move-Item -LiteralPath $stage -Destination $target
[ordered]@{version=$pin.version;url=$pin.url;sha512=$pin.sha512;installedAt=[DateTime]::UtcNow.ToString('o');archive=$archive} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $target 'magarr-install.json') -Encoding utf8
Write-Output ('Installed verified private SDK '+$pin.version+'. No system PATH or registry settings changed.')
