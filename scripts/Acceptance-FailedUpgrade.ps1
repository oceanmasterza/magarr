param([Parameter(Mandatory=$true)][string]$Payload,[Parameter(Mandatory=$true)][string]$Target)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$boundary=[IO.Path]::GetFullPath((Join-Path $root 'output'))+[IO.Path]::DirectorySeparatorChar
foreach($directory in @($Payload,$Target)){if(![IO.Path]::GetFullPath($directory).StartsWith($boundary,[StringComparison]::OrdinalIgnoreCase)){throw 'Acceptance paths must be within output.'}}
if((Split-Path $Target -Leaf) -notlike 'installer acceptance *' -or !(Test-Path (Join-Path $Target '.magarr-installer/acceptance-baseline.json'))){throw 'Isolated acceptance target required.'}
$failure=$null
try { & (Join-Path $Payload 'scripts/Setup-Package.ps1') -ApplicationRoot $Target -ServiceName 'Magarr-InstallerAcceptance' -Port 18787 } catch {$failure=$_.Exception.Message}
$service=Get-Service 'Magarr-InstallerAcceptance'
$token=(Get-Content (Join-Path $Target 'runtime/api-token') -Raw).Trim()
$status=Invoke-RestMethod 'http://127.0.0.1:18787/api/v1/system-status' -Headers @{Authorization="Bearer $token"}
$baseline=Get-Content (Join-Path $Target '.magarr-installer/acceptance-baseline.json') -Raw | ConvertFrom-Json
$report=[ordered]@{expectedFailure=$failure;serviceStatus=[string]$service.Status;mainServiceStatus=[string](Get-Service 'Magarr').Status;apiResponding=[bool]$status;checkedAt=[DateTime]::UtcNow.ToString('o')}
$report | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $root 'tmp/failed-upgrade-acceptance.json') -Encoding utf8
if(!$failure -or $service.Status -ne 'Running' -or !$status){throw 'Failed upgrade did not recover.'}
