$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
& (Join-Path $PSScriptRoot 'Prepare-ArrSource.ps1') -VerifyOnly
$manifest=Get-Content -Raw (Join-Path $root 'assessment/upstream-manifest.json') | ConvertFrom-Json
$commit=@($manifest | Where-Object repo -eq 'Sonarr/Sonarr' | Select-Object -ExpandProperty commit -Unique)[0]
if($commit -notmatch '^[a-f0-9]{40}$'){throw 'Invalid source commit'}
$source=Join-Path $root 'runtime/sonarr-spike'
$output=Join-Path $root 'output'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$archive=Join-Path $output ('Sonarr-'+$commit+'-source.zip')
if(Test-Path -LiteralPath $archive){throw 'Source archive already exists; no overwrite performed.'}
& git -c "safe.directory=$source" -C $source archive --format=zip "--output=$archive" $commit
if($LASTEXITCODE -ne 0){throw 'Source archive failed'}
$evidence=[ordered]@{repository='https://github.com/Sonarr/Sonarr';commit=$commit;archive=[IO.Path]::GetFileName($archive);sha256=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant();scope='Exact tracked upstream source; excludes local build outputs and Git credentials';redistributionReviewComplete=$false}
$evidence | ConvertTo-Json | Set-Content -LiteralPath ($archive+'.json') -Encoding utf8
$evidence | ConvertTo-Json -Compress
