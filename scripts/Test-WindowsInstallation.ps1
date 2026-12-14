[CmdletBinding(DefaultParameterSetName='Running')]
param(
    [Parameter(Mandatory=$true)][string]$Target,
    [Parameter(Mandatory=$true)][string]$Manifest,
    [Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ExpectedManifestSha256,
    [Parameter(Mandatory=$true,ParameterSetName='Running')][datetime]$StartedUtc,
    [Parameter(ParameterSetName='Running')][switch]$RequireHealthy,
    [Parameter(Mandatory=$true,ParameterSetName='Offline')][switch]$FilesOnly
)
# Read-only post-install verification. Trust the independently recorded hash,
# not the installer's version string or the installed receipt alone.
$ErrorActionPreference='Stop'
if(![Environment]::Is64BitProcess){throw 'Use 64-bit PowerShell.'}
. (Join-Path $PSScriptRoot 'Windows-InstallState.ps1')
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$Target=[IO.Path]::GetFullPath($Target).TrimEnd('\')
if((Get-FileHash -LiteralPath $Manifest -Algorithm SHA256).Hash -ne $ExpectedManifestSha256){throw 'Unexpected reference manifest.'}
$expected=Get-Content -LiteralPath $Manifest -Raw -Encoding UTF8 | ConvertFrom-Json
$receipt=Get-Content -LiteralPath (Join-Path $Target '.magarr-installer\receipt.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if($expected.type -ne 'windows-package-candidate' -or !$expected.files.Count -or
   $receipt.type -ne $expected.type -or $expected.files.Count -ne $receipt.files.Count -or $expected.createdAt -ne $receipt.createdAt){
    throw 'Missing or inconsistent package receipt.'
}
for($i=0;$i -lt $expected.files.Count;$i++){
    $file=$expected.files[$i]
    if($file.name -cne $receipt.files[$i].name -or $file.sha256 -ne $receipt.files[$i].sha256 -or
       $file.name -match '(^/|\\|:|(^|/)\.\.(/|$))'){throw 'Unexpected package entry.'}
    $installed=Join-Path $Target $file.name
    for($dir=$installed;$dir;$dir=Split-Path $dir -Parent){
        if((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked package file or directory.'}
        if($dir -eq $Target){break}
    }
    if((Get-FileHash -LiteralPath $installed -Algorithm SHA256).Hash -ne $file.sha256){throw ('Installed file differs: '+$file.name)}
}
if($FilesOnly){
    [pscustomobject]@{Scope='Offline package files only';VerifiedFiles=$expected.files.Count;Manifest=$ExpectedManifestSha256;HealthChecked=$false}
    return
}
$inventory=Get-MagarrWindowsInventory (Split-Path $PSScriptRoot -Parent)
Assert-MagarrRegistration $inventory $Target
Assert-MagarrShortcuts $inventory $Target
$setup=Get-Content -LiteralPath (Join-Path $Target 'runtime\setup-result.json') -Raw | ConvertFrom-Json
if(!$setup.passed -or !$setup.serviceInstalled -or $setup.serviceName -ne 'Magarr' -or $setup.port -ne 8787 -or
   $setup.manifestSha256 -ne $ExpectedManifestSha256 -or ([datetime]$setup.checkedAt).ToUniversalTime() -lt $StartedUtc.ToUniversalTime()){
    throw 'Missing, stale or inconsistent installation evidence.'
}
$service=Get-CimInstance Win32_Service -Filter "Name='Magarr'"
if($service.PathName -ne (Get-MagarrServiceImage $Target) -or $service.StartName -ne 'NT SERVICE\Magarr' -or $service.State -ne 'Running'){
    throw 'Service image, account or running state does not match the package.'
}
$settings=Get-Content -LiteralPath (Join-Path $Target 'runtime\settings.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if(($null -ne $settings.port -and $settings.port -ne 8787) -or !(Test-MagarrReady $Target 8787 $settings.urlBase -RequireHealthy:$RequireHealthy)){
    throw 'Check port, owner, authenticated status, UI and health notices in the private logs.'
}
$owner=Get-MagarrListenerOwner $Target 8787
$ports=@(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter "State=2 AND OwningProcess=$owner" | Select-Object -ExpandProperty LocalPort -Unique)
if(!$owner -or $ports.Count -ne 1 -or $ports[0] -ne 8787){throw 'Expected a single Magarr port, 8787.'}
[pscustomobject]@{VerifiedFiles=$expected.files.Count;Manifest=$ExpectedManifestSha256;Service=$service.Name;StartMode=$service.StartMode;Process=$owner;Port=8787;HealthChecked=[bool]$RequireHealthy}
