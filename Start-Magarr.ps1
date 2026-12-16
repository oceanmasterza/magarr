param([string]$PdfInfo,[switch]$CheckOnly)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'scripts/Background-Process.ps1')
if(!$CheckOnly){
    $launchRoot=Get-MagarrLaunchRoot $PSScriptRoot
    if(!(Test-MagarrSamePath $launchRoot $PSScriptRoot)){
        & (Join-Path $launchRoot 'Start-Magarr.ps1') @PSBoundParameters
        exit 0
    }
    $service=Get-MagarrInstalledService $PSScriptRoot
    if($service){if($service.Status -eq 'Running'){Write-Output 'Magarr is already running as a Windows service. Open its configured local or LAN address.';exit 0};throw 'Start the installed Magarr service in Windows Services; no duplicate instance was launched.'}
    if(Get-MagarrBackgroundProcess $PSScriptRoot){throw 'The Magarr background process is already running.'}
    Assert-MagarrInstallTarget $PSScriptRoot Magarr 8787
}
$node=Join-Path $PSScriptRoot 'runtime/service-node/node.exe'
if(!(Test-Path -LiteralPath $node)){$node=(Get-Command node -ErrorAction Stop).Source}
$nodeVersion=& $node --version
if($LASTEXITCODE -ne 0 -or [version]$nodeVersion.TrimStart('v') -lt [version]'24.14'){throw 'Magarr requires Node.js 24.14 or newer.'}
if($PdfInfo){
    $resolved=(Resolve-Path -LiteralPath $PdfInfo).Path
    $env:MAGARR_PDFINFO=$resolved
}
$check=& $node scripts/check-install.mjs 2>&1 | Out-String
if($LASTEXITCODE -ne 0){throw ("Magarr prerequisites are incomplete.`n"+$check.Trim())}
if($CheckOnly){Write-Output $check.Trim();return}
Write-Host 'Starting Magarr on its configured interfaces. Press Ctrl+C to stop the app; qBittorrent continues seeding.'
& $node scripts/start-server.mjs
exit $LASTEXITCODE
