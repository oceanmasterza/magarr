param([int]$DelaySeconds = 4)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'assessment/private'
New-Item -ItemType Directory -Force -Path $out | Out-Null
[xml]$cfg = Get-Content -Raw 'C:\ProgramData\Prowlarr\config.xml'
$base = 'http://127.0.0.1:' + $cfg.Config.Port + $cfg.Config.UrlBase
$headers = @{'X-Api-Key'=[string]$cfg.Config.ApiKey}
$indexers = Invoke-RestMethod "$base/api/v1/indexer" -Headers $headers -TimeoutSec 15
$mam = $indexers | Where-Object { $_.definitionName -eq 'MyAnonamouse' -or $_.name -eq 'MyAnonamouse' } | Select-Object -First 1
if (-not $mam -or -not $mam.enable) { throw 'MyAnonamouse not enabled in Prowlarr' }
$results = @()
foreach ($query in @('New Scientist','PC Gamer','BBC Science Focus','Digital Camera','The Economist','Good Food','BBC History','MagPi','Linux Format','National Geographic','Raspberry Pi Official Magazine')) {
    $r = [ordered]@{query=$query; indexerId=$mam.id; indexerName=$mam.name; category=7010; checkedAt=(Get-Date).ToString('o'); status='pending'}
    try {
        $items = Invoke-RestMethod "$base/api/v1/search?query=$([uri]::EscapeDataString($query))&indexerIds=$($mam.id)&type=search&categories=7010&limit=100" -Headers $headers -TimeoutSec 50
        $r.status='response'
        $r.returnedCount=@($items | ForEach-Object {$_}).Count
        $r.samples=@($items | ForEach-Object { @{title=$_.title; indexer=$_.indexer; indexerId=$_.indexerId; protocol=$_.protocol; size=$_.size; seeders=$_.seeders; leechers=$_.leechers; publishDate=$_.publishDate; downloadVolumeFactor=$_.downloadVolumeFactor; uploadVolumeFactor=$_.uploadVolumeFactor; categories=@($_.categories | ForEach-Object {$_.id})} })
    } catch { $r.status='request-failed'; $r.httpStatus=[int]$_.Exception.Response.StatusCode }
    $results += $r
    $results | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8 (Join-Path $out 'mam-searches.json')
    [pscustomobject]@{query=$query; status=$r.status; count=$r.returnedCount} | ConvertTo-Json -Compress
    if ($r.status -ne 'response') { break }
    Start-Sleep -Seconds $DelaySeconds
}
$status = Invoke-RestMethod "$base/api/v1/indexerstatus" -Headers $headers -TimeoutSec 15
@{checkedAt=(Get-Date).ToString('o'); indexerId=$mam.id; entries=@($status | Where-Object indexerId -eq $mam.id | Select-Object indexerId,initialFailure,lastFailure,disabledTill)} | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $out 'mam-health.json')
