param([Parameter(Mandatory=$true)][string]$Target)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$Target=[IO.Path]::GetFullPath($Target)
$boundary=[IO.Path]::GetFullPath((Join-Path $root 'output'))+[IO.Path]::DirectorySeparatorChar
if(!$Target.StartsWith($boundary,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path $Target -Leaf) -notlike 'installer acceptance *'){throw 'Only an isolated acceptance directory is allowed.'}
if(!(Test-Path -LiteralPath (Join-Path $Target '.magarr-installer/acceptance-baseline.json'))){throw 'Installed acceptance baseline is missing.'}
& (Join-Path $Target 'scripts/Install-MagarrService.ps1') -NodePath (Join-Path $Target 'runtime/service-node/node.exe') -ServiceName 'Magarr-InstallerAcceptance'
