param([switch]$VerifyOnly)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$source=Join-Path $root 'runtime/sonarr-spike'
$manifest=Get-Content -Raw (Join-Path $root 'assessment/upstream-manifest.json') | ConvertFrom-Json
$commits=@($manifest | Where-Object repo -eq 'Sonarr/Sonarr' | Select-Object -ExpandProperty commit -Unique)
if($commits.Count -ne 1 -or $commits[0] -notmatch '^[a-f0-9]{40}$'){throw 'Expected one pinned Sonarr commit in the manifest.'}
$commit=$commits[0]
if(!(Test-Path -LiteralPath (Join-Path $source '.git'))){
    if($VerifyOnly){throw 'Pinned Sonarr source is not installed.'}
    if(Test-Path -LiteralPath $source){throw 'Source destination already exists without Git metadata; inspect it manually.'}
    New-Item -ItemType Directory -Path $source | Out-Null
    & git -C $source init --quiet
    if($LASTEXITCODE -ne 0){throw 'Git initialization failed.'}
    & git -C $source remote add origin https://github.com/Sonarr/Sonarr.git
    if($LASTEXITCODE -ne 0){throw 'Git remote setup failed.'}
    & git -C $source fetch --depth 1 origin $commit
    if($LASTEXITCODE -ne 0){throw 'Pinned source fetch failed.'}
    & git -C $source checkout --detach $commit
    if($LASTEXITCODE -ne 0){throw 'Pinned source checkout failed.'}
}
$head=& git -c "safe.directory=$source" -C $source rev-parse HEAD
if($LASTEXITCODE -ne 0 -or $head -ne $commit){throw 'Existing source does not match the pinned commit. No automatic reset is performed.'}
$dirty=& git -c "safe.directory=$source" -C $source status --porcelain --untracked-files=no
if($LASTEXITCODE -ne 0 -or $dirty){throw 'Pinned upstream source has tracked modifications.'}
if(!(Test-Path -LiteralPath (Join-Path $source 'LICENSE.md'))){throw 'Upstream license file missing.'}
Write-Output "Verified Sonarr source at $commit"
