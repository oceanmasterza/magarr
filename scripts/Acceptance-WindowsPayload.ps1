param(
    [Parameter(Mandatory=$true)][string]$Payload,
    [string]$PreviousPayload,
    [string]$CachedPdfArchive
)
# Offline package transactions only. No service, listener, setup registration,
# application shutdown, source runtime state or existing installation is used.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
Set-Location -LiteralPath $root
$Payload=(Resolve-Path -LiteralPath $Payload).Path
$node=Join-Path $root 'runtime/service-node/node.exe'
$manifestHash=& $node scripts/build-windows-payload.mjs --verify $Payload
if($LASTEXITCODE -ne 0){throw 'Windows candidate verification failed.'}
if(!$PreviousPayload){$PreviousPayload=$Payload}
$PreviousPayload=(Resolve-Path -LiteralPath $PreviousPayload).Path
if((Split-Path $PreviousPayload -Parent) -ne (Join-Path $root 'output') -or (Split-Path $PreviousPayload -Leaf) -notmatch '^windows-payload-\d+$'){throw 'Select a previous staged payload in output.'}
$target=Join-Path $root ('output/windows acceptance '+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $target | Out-Null
$package=Join-Path $Payload 'scripts/install-package.mjs'
$state=Join-Path $Payload 'scripts/upgrade-state.mjs'
$receipt=Join-Path $target '.magarr-installer/receipt.json'
$progress=Join-Path $target '.magarr-installer/progress'
$verifiedCounts=[Collections.Generic.List[int]]::new()

function Confirm-Installed([string]$Source){
    $expected=Get-Content -LiteralPath (Join-Path $Source 'source-manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $actual=Get-Content -LiteralPath $receipt -Raw -Encoding UTF8 | ConvertFrom-Json
    if($actual.files.Count -ne $expected.files.Count -or $actual.createdAt -ne $expected.createdAt){throw 'Wrong package receipt.'}
    foreach($entry in $expected.files){
        $installed=Join-Path $target $entry.name
        if((Get-FileHash -LiteralPath $installed -Algorithm SHA256).Hash -ne $entry.sha256){throw ('Installed file mismatch: '+$entry.name)}
    }
    foreach($file in $baseline.Keys){
        if((Get-FileHash -LiteralPath (Join-Path $target $file)).Hash -ne $baseline[$file]){throw 'Configuration changed during upgrade.'}
    }
    $verifiedCounts.Add($actual.files.Count)
    Write-Host ('Verified '+$actual.files.Count+' installed files.')
}
$baseline=@{}
Invoke-NativeChecked $node @($package,'install',$PreviousPayload,$target,$progress)
Confirm-Installed $PreviousPayload
$pdf=& (Join-Path $PSScriptRoot 'Prepare-InstallerPdf.ps1') -ApplicationRoot $target -CachedArchive $CachedPdfArchive
Invoke-NativeChecked $node @((Join-Path $Payload 'scripts/initialize-package.mjs'),$target,$pdf,'8786')
foreach($file in @('runtime/settings.json','runtime/connections.json','runtime/connection-secrets/import-lists.json')){
    $baseline[$file]=(Get-FileHash -LiteralPath (Join-Path $target $file)).Hash
}
Invoke-NativeChecked $node @($state,'backup',$target)
Invoke-NativeChecked $node @($package,'install',$Payload,$target,$progress)
Confirm-Installed $Payload
$lastInstall=Get-Content -LiteralPath (Join-Path $target '.magarr-installer/last-install.json') -Raw | ConvertFrom-Json
if(!$lastInstall.upgraded){throw 'Expected an in-place upgrade.'}
Invoke-NativeChecked $node @($package,'rollback',$target,(Split-Path $lastInstall.transaction -Leaf))
Invoke-NativeChecked $node @($state,'restore',$target)
Confirm-Installed $PreviousPayload
Invoke-NativeChecked $node @($package,'install',$Payload,$target,$progress)
Confirm-Installed $Payload
Push-Location -LiteralPath $target
try{
    $installedNode=Join-Path $target 'runtime/service-node/node.exe'
    $proof=& (Join-Path $target 'scripts/Test-WindowsInstallation.ps1') -Target $target -Manifest (Join-Path $Payload 'source-manifest.json') -ExpectedManifestSha256 $manifestHash -FilesOnly
    if($proof.HealthChecked -or $proof.VerifiedFiles -ne $verifiedCounts[3]){throw 'Offline package verification did not match the final receipt.'}
    Invoke-NativeChecked (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') @('-NoProfile','-NonInteractive','-File',(Join-Path $target 'Start-Magarr.ps1'),'-CheckOnly')
    Invoke-NativeChecked $installedNode @('scripts/check-install.mjs')
    Invoke-NativeChecked $installedNode @('--test','test/arr-bridge.test.mjs')
    Invoke-NativeChecked $pdf @('-v')
    Invoke-NativeChecked (Join-Path (Split-Path $pdf -Parent) 'pdftoppm.exe') @('-v')
}finally{Pop-Location}
foreach($unexpected in 'runtime/service-registration.json','runtime/background-process.json','runtime/api-token','runtime/setup-result.json'){
    if(Test-Path -LiteralPath (Join-Path $target $unexpected)){throw 'Unexpected activation evidence in offline test.'}
}
$report=[ordered]@{
    passed=$true;target=$target;manifestSha256=$manifestHash;configurationPreserved=$baseline.Count
    verifiedCounts=$verifiedCounts;verifier=$proof;activated=$false
    scope='Offline install, upgrade, database restore, rollback, retry, packaged launcher, verifier, parser and PDF tools'
} | ConvertTo-Json -Depth 4
$report | Set-Content -LiteralPath (Join-Path $target '.magarr-installer/offline-acceptance.json') -Encoding utf8
$report
