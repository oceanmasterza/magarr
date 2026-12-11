param([string]$OutputDirectory)
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
if(!$OutputDirectory){$OutputDirectory=Join-Path $applicationRoot 'runtime/service-host'}
$OutputDirectory=[IO.Path]::GetFullPath($OutputDirectory)
$boundary=[IO.Path]::GetFullPath((Join-Path $applicationRoot 'runtime'))+[IO.Path]::DirectorySeparatorChar
if(!$OutputDirectory.StartsWith($boundary,[StringComparison]::OrdinalIgnoreCase)){throw 'Service build output must be inside application runtime.'}
$env:DOTNET_CLI_HOME=Join-Path $applicationRoot 'runtime/dotnet-home'
$env:NUGET_PACKAGES=Join-Path $applicationRoot 'runtime/nuget'
$env:DOTNET_CLI_TELEMETRY_OPTOUT='1'
& (Join-Path $applicationRoot 'runtime/dotnet/dotnet.exe') restore (Join-Path $applicationRoot 'dotnet/ServiceHost/ServiceHost.csproj') --configfile (Join-Path $applicationRoot 'dotnet/ServiceHost/NuGet.Config') --nologo -v minimal
if($LASTEXITCODE -ne 0){throw 'Windows service host restore failed.'}
& (Join-Path $applicationRoot 'runtime/dotnet/dotnet.exe') publish (Join-Path $applicationRoot 'dotnet/ServiceHost/ServiceHost.csproj') -c Release --no-restore --self-contained false -o $OutputDirectory --nologo -v minimal
if($LASTEXITCODE -ne 0){throw 'Windows service host build failed.'}
$files=@(Get-ChildItem -LiteralPath $OutputDirectory -Recurse -File | Where-Object Name -ne 'files.sha256.json' | ForEach-Object {[ordered]@{path=$_.FullName.Substring($OutputDirectory.Length+1);sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}})
$files | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $OutputDirectory 'files.sha256.json') -Encoding utf8
