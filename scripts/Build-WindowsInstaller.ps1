param(
    [string]$PayloadDir,
    [string]$SourceCandidate,
    [switch]$SkipPayloadBuild,
    [switch]$SkipIconBuild
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $root

if (!$SkipIconBuild) {
    & (Join-Path $PSScriptRoot 'Build-MagarrIcon.ps1') | Out-Null
}

if (!$PayloadDir) {
    if (!$SkipPayloadBuild) {
        if (!$SourceCandidate) {
            $audit = node (Join-Path $PSScriptRoot 'stage-public-source.mjs') --audit-local | ConvertFrom-Json
            $SourceCandidate = $audit.destination
        }
        $payloadInfo = node (Join-Path $PSScriptRoot 'build-windows-payload.mjs') $SourceCandidate | ConvertFrom-Json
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
& $iscc ("/DPayloadDir=$payloadDirFull") $iss
if ($LASTEXITCODE -ne 0) {
    throw "ISCC failed with exit code $LASTEXITCODE"
}

$installer = Join-Path $root 'output\Magarr-0.1.0-windows-x64-beta.exe'
$hash = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
$hashFile = $installer + '.sha256'
"$hash  $(Split-Path -Leaf $installer)" | Set-Content -LiteralPath $hashFile -Encoding ascii -NoNewline
[ordered]@{
    installer    = $installer
    sha256       = $hash
    payloadDir   = $payloadDirFull
    builtAt      = [DateTime]::UtcNow.ToString('o')
} | ConvertTo-Json