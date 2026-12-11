param([Parameter(Mandatory=$true)][string]$Payload,[Parameter(Mandatory=$true)][string]$Target)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$boundary=[IO.Path]::GetFullPath((Join-Path $root 'output'))+[IO.Path]::DirectorySeparatorChar
foreach($directory in @($Payload,$Target)){if(![IO.Path]::GetFullPath($directory).StartsWith($boundary,[StringComparison]::OrdinalIgnoreCase)){throw 'Acceptance paths must be within output.'}}
if((Split-Path $Target -Leaf) -notlike 'installer acceptance *'){throw 'Isolated acceptance target required.'}
$baseline=Get-Content (Join-Path $Target '.magarr-installer/acceptance-baseline.json') -Raw | ConvertFrom-Json
function Verify-Retention { foreach($file in $baseline.retained){if((Get-FileHash -LiteralPath (Join-Path $Target $file.name) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $file.sha256){throw ('Preservation check failed: '+$file.name)}} }
Verify-Retention
& (Join-Path $Payload 'scripts/Setup-Package.ps1') -ApplicationRoot $Target -ServiceName 'Magarr-InstallerAcceptance' -Port 18787
Verify-Retention
$uninstaller=Join-Path $Target '.magarr-installer/unins000.exe'
$process=Start-Process $uninstaller -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait -PassThru
if($process.ExitCode -ne 0){throw 'Uninstaller failed.'}
Verify-Retention
if(Get-Service 'Magarr-InstallerAcceptance' -ErrorAction SilentlyContinue){throw 'Test service was not removed.'}
if((Get-Service 'Magarr').Status -ne 'Running'){throw 'Original service is not running.'}
[ordered]@{passed=$true;retainedFiles=$baseline.retained.Count;testServiceRemoved=$true;mainService='Running';uninstallerExitCode=$process.ExitCode;checkedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content (Join-Path $root 'tmp/uninstall-acceptance.json') -Encoding utf8
