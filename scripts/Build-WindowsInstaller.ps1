param(
    [string]$PayloadDir,
    [string]$SourceCandidate,
    [switch]$SkipPayloadBuild,
    [switch]$SkipIconBuild,
    [switch]$LocalCandidate
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $root
$node=Join-Path $root 'runtime\service-node\node.exe'
if(!(Test-Path -LiteralPath $node)){$node=(Get-Command node -ErrorAction Stop).Source}
$out=Join-Path $root 'output'
if($LocalCandidate){
    # Keep the published beta and its checksum intact while testing a rebuild.
    $out=Join-Path $out ('windows-candidate-'+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
    New-Item -ItemType Directory -Path $out | Out-Null
}

if (!$SkipIconBuild) {
    & (Join-Path $PSScriptRoot 'Build-MagarrIcon.ps1') | Out-Null
}

if (!$PayloadDir) {
    & (Join-Path $PSScriptRoot 'Build-MagarrLauncher.ps1') | Out-Null
    if (!$SkipPayloadBuild) {
        # The payload takes the service host from this folder as it is, so it is built from the current source every time.
        & (Join-Path $PSScriptRoot 'Build-ServiceHost.ps1') -OutputDirectory (Join-Path $root 'runtime\service-host-installer-stage') | Out-Null
    }
    if (!$SkipPayloadBuild) {
        if (!$SourceCandidate) {
            $audit = & $node (Join-Path $PSScriptRoot 'stage-public-source.mjs') --windows --audit-local | ConvertFrom-Json
            if($LASTEXITCODE -ne 0 -or !$audit.credentialAudit){throw 'Source audit failed.'}
            $SourceCandidate = $audit.destination
        }
        $payloadInfo = & $node (Join-Path $PSScriptRoot 'build-windows-payload.mjs') $SourceCandidate | ConvertFrom-Json
        if($LASTEXITCODE -ne 0 -or !$payloadInfo.output){throw 'Windows payload build failed.'}
        $PayloadDir = $payloadInfo.output
    }
    else {
        throw 'PayloadDir is required when -SkipPayloadBuild is set.'
    }
}

$payloadDirFull = [IO.Path]::GetFullPath($PayloadDir)
if (!(Test-Path -LiteralPath (Join-Path $payloadDirFull 'source-manifest.json'))) {
    throw "Payload is missing source-manifest.json: $payloadDirFull"
}

$iscc = Join-Path $root 'runtime\inno-setup\ISCC.exe'
if (!(Test-Path -LiteralPath $iscc)) {
    throw "Inno Setup compiler not found at $iscc"
}

$iss = Join-Path $root 'distribution\Magarr.iss'
$manifestHash=& $node (Join-Path $PSScriptRoot 'build-windows-payload.mjs') --verify $payloadDirFull
if($LASTEXITCODE -ne 0 -or $manifestHash -notmatch '^[0-9a-f]{64}$'){throw 'Windows payload verification failed.'}
$name = 'Magarr-0.1.0-windows-x64-beta'
# Apps > Installed apps shows this as the size of Magarr.
$payloadBytes = [long](Get-ChildItem -LiteralPath $payloadDirFull -Recurse -File -Force | Measure-Object -Property Length -Sum).Sum
$isccArgs = @('/Q', "/O$out", "/DPayloadDir=$payloadDirFull", "/DPayloadBytes=$payloadBytes")
if($LocalCandidate){
    # Two test installers must never share a file name or look alike in the wizard.
    $label = 'test ' + (Get-Date -Format 'yyyyMMdd-HHmm')
    $name = 'Magarr-0.1.0-' + $label.Replace(' ','-')
    $isccArgs += "/DBuildLabel= $label"
}
$isccArgs += "/F$name"
& $iscc @isccArgs $iss | Out-Host
if ($LASTEXITCODE -ne 0) {
    throw "ISCC failed with exit code $LASTEXITCODE"
}

$installer = Join-Path $out ($name + '.exe')
$hash = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
$hashFile = $installer + '.sha256'
"$hash  $(Split-Path -Leaf $installer)" | Set-Content -LiteralPath $hashFile -Encoding ascii -NoNewline
$report=[ordered]@{
    installer    = $installer
    sha256       = $hash
    payloadDir   = $payloadDirFull
    manifestSha256 = $manifestHash
    builtAt      = [DateTime]::UtcNow.ToString('o')
} | ConvertTo-Json
if($LocalCandidate){
    # Private local recovery evidence, never part of the public package.
    $report | Set-Content -LiteralPath (Join-Path $out 'candidate.json') -Encoding utf8
}
$report