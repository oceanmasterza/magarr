param([string]$PdfInfo)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'scripts/Background-Process.ps1')
$service=Get-MagarrInstalledService $PSScriptRoot
if($service){if($service.Status -eq 'Running'){Write-Output 'Magarr is already running as a Windows service. Open its configured local or LAN address.';exit 0};throw 'Start the installed Magarr service in Windows Services; no duplicate instance was launched.'}
$node=Join-Path $PSScriptRoot 'runtime/service-node/node.exe'
if(!(Test-Path -LiteralPath $node)){$node=(Get-Command node -ErrorAction Stop).Source}
$major=[int]((& $node -p 'process.versions.node.split(".")[0]') | Select-Object -Last 1)
if($major -lt 24){throw 'Magarr requires Node.js 24 or newer.'}
if($PdfInfo){
    $resolved=(Resolve-Path -LiteralPath $PdfInfo).Path
    $env:MAGARR_PDFINFO=$resolved
}
$check=& $node scripts/check-install.mjs 2>&1 | Out-String
if($LASTEXITCODE -ne 0){throw ("Magarr prerequisites are incomplete.`n"+$check.Trim())}
Write-Host 'Starting Magarr on its configured interfaces. Press Ctrl+C to stop the app; qBittorrent continues seeding.'
& $node scripts/start-server.mjs
exit $LASTEXITCODE
