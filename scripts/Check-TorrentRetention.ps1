$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$preferences = Invoke-RestMethod 'http://127.0.0.1:8080/api/v2/app/preferences' -TimeoutSec 15
$torrents = Invoke-RestMethod 'http://127.0.0.1:8080/api/v2/torrents/info?category=prowlarr' -TimeoutSec 15
$report = [ordered]@{
    checkedAt=(Get-Date).ToString('o')
    globalLimits=@{ratioEnabled=$preferences.max_ratio_enabled; seedingTimeEnabled=$preferences.max_seeding_time_enabled; inactiveSeedingTimeEnabled=$preferences.max_inactive_seeding_time_enabled}
    prowlarrCategoryTorrentCount=@($torrents | ForEach-Object {$_}).Count
    finiteLimitTorrentCount=@($torrents | Where-Object { $_.ratio_limit -ge 0 -or $_.seeding_time_limit -ge 0 -or $_.inactive_seeding_time_limit -ge 0 }).Count
    changesMade=0
    scope='Read-only snapshot. Category identifies current prowlarr-labelled torrents, not provenance of all historical torrents.'
}
$report | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $root 'assessment/private/torrent-retention.json')
$report | ConvertTo-Json -Depth 4
