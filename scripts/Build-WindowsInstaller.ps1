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
& $iscc /Q ("/O$out") ("/DPayloadDir=$payloadDirFull") $iss | Out-Host
if ($LASTEXITCODE -ne 0) {
    throw "ISCC failed with exit code $LASTEXITCODE"
}

$installer = Join-Path $out 'Magarr-0.1.0-windows-x64-beta.exe'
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