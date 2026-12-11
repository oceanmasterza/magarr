param([switch]$Publish)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
& (Join-Path $PSScriptRoot 'Prepare-ArrSource.ps1') -VerifyOnly
$env:DOTNET_CLI_HOME = Join-Path $root 'runtime/dotnet-home'
$env:NUGET_PACKAGES = Join-Path $root 'runtime/nuget'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$sdk = Join-Path $root 'runtime/dotnet/dotnet.exe'
$solution = (Join-Path $root 'runtime/sonarr-spike/src') + '\'
if($Publish){
    $target=Join-Path $root 'runtime/arr-bridge'
    if(Test-Path -LiteralPath $target){throw 'Release target already exists. Preserve and inspect it before selecting another deployment.'}
    $stage=Join-Path $root ('runtime/arr-bridge-stage-'+[guid]::NewGuid().ToString('N'))
    & $sdk publish (Join-Path $root 'dotnet/ArrBridge/ArrBridge.csproj') -c Release --nologo -v minimal --self-contained false -o $stage "-p:SolutionDir=$solution"
    if($LASTEXITCODE -ne 0){throw 'ArrBridge release publish failed; staging evidence retained.'}
    foreach($name in @('ArrBridge.dll','ArrBridge.deps.json','ArrBridge.runtimeconfig.json')){if(!(Test-Path -LiteralPath (Join-Path $stage $name))){throw 'Release output incomplete.'}}
    $manifest=@(Get-ChildItem -LiteralPath $stage -Recurse -File | ForEach-Object {[ordered]@{path=$_.FullName.Substring($stage.Length+1);size=$_.Length;sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}})
    $manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $stage 'files.sha256.json') -Encoding utf8
    $runtimeRoot=[IO.Path]::GetFullPath((Join-Path $root 'runtime'))+[IO.Path]::DirectorySeparatorChar
    foreach($candidate in @($stage,$target)){if(![IO.Path]::GetFullPath($candidate).StartsWith($runtimeRoot,[StringComparison]::OrdinalIgnoreCase)){throw 'Release path is outside the workspace runtime.'}}
    Move-Item -LiteralPath $stage -Destination $target
    Write-Output 'Release bridge published to runtime/arr-bridge.'
}else{
    & $sdk build (Join-Path $root 'dotnet/ArrBridge/ArrBridge.csproj') -c Debug --nologo -v minimal "-p:SolutionDir=$solution"
    if ($LASTEXITCODE -ne 0) { throw 'ArrBridge build failed' }
}
