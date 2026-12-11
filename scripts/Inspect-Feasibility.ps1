param([switch]$Upstream)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'assessment/private'
New-Item -ItemType Directory -Force -Path $out | Out-Null
function Read-IniValue($text, $key) {
    $match = [regex]::Match($text, '(?m)^' + [regex]::Escape($key) + '\s*=\s*(.*)$')
    if ($match.Success) { return $match.Groups[1].Value.Trim().Trim('"') }
    return $null
}
[xml]$pcfg = Get-Content -Raw 'C:\ProgramData\Prowlarr\config.xml'
$base = 'http://127.0.0.1:' + $pcfg.Config.Port + $pcfg.Config.UrlBase
$headers = @{'X-Api-Key' = [string]$pcfg.Config.ApiKey}
$status = Invoke-RestMethod "$base/api/v1/system/status" -Headers $headers -TimeoutSec 15
$indexers = Invoke-RestMethod "$base/api/v1/indexer" -Headers $headers -TimeoutSec 15
$summary = [ordered]@{ checkedAt = (Get-Date).ToString('o'); prowlarr = @{version=$status.version; port=$pcfg.Config.Port; indexers=@($indexers | ForEach-Object { @{id=$_.id; name=$_.name; protocol=$_.protocol; enable=$_.enable; bookCategories=@($_.capabilities.categories | Where-Object { $_.id -ge 7000 -and $_.id -lt 8000 })} })} }
$sabText = Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'sabnzbd/sabnzbd.ini') -Raw
$sabPort = Read-IniValue $sabText 'port'
$sabKey = Read-IniValue $sabText 'api_key'
$sabBase = 'http://127.0.0.1:' + $sabPort + '/api'
$sabVersion = Invoke-RestMethod "$sabBase`?mode=version&output=json&apikey=$sabKey" -TimeoutSec 15
$sabQueue = Invoke-RestMethod "$sabBase`?mode=queue&limit=0&output=json&apikey=$sabKey" -TimeoutSec 15
$summary.sabnzbd = @{version=$sabVersion.version; port=$sabPort; paused=$sabQueue.queue.paused; queueSlots=$sabQueue.queue.noofslots; downloadDir=(Read-IniValue $sabText 'download_dir'); completeDir=(Read-IniValue $sabText 'complete_dir')}
$qbText = Get-Content -LiteralPath (Join-Path $env:APPDATA 'qBittorrent/qBittorrent.ini') -Raw
$qbPort = Read-IniValue $qbText 'WebUI\Port'
if (-not $qbPort) { $qbPort = '8080' }
$summary.qbittorrent = @{port=$qbPort; enabled=(Read-IniValue $qbText 'WebUI\Enabled'); savePath=(Read-IniValue $qbText 'Downloads\SavePath')}
try { $summary.qbittorrent.version = Invoke-RestMethod "http://127.0.0.1:$qbPort/api/v2/app/version" -TimeoutSec 10; $summary.qbittorrent.apiAccess = 'read-success' } catch { $summary.qbittorrent.apiAccess = 'unavailable-or-auth-required'; $summary.qbittorrent.httpStatus = [int]$_.Exception.Response.StatusCode }
$summary | ConvertTo-Json -Depth 20 | Set-Content -Encoding utf8 (Join-Path $out 'environment.json')
[ordered]@{prowlarrVersion=$status.version; indexers=$indexers.Count; protocols=@($indexers | Group-Object protocol | Select-Object Name,Count); sabnzbd=$summary.sabnzbd; qbittorrent=$summary.qbittorrent} | ConvertTo-Json -Depth 5
if ($Upstream) {
    $manifest = @()
    $repos = @{
        'Sonarr/Sonarr' = @('global.json','src/Directory.Build.props','src/NzbDrone.Core/Download/Clients/Sabnzbd/Sabnzbd.cs','src/NzbDrone.Core/Download/Clients/Sabnzbd/SabnzbdProxy.cs','src/NzbDrone.Core/Download/Clients/QBittorrent/QBittorrent.cs','src/NzbDrone.Core/Download/DownloadClientBase.cs','src/NzbDrone.Core/Download/CompletedDownloadService.cs','src/NzbDrone.Core/Parser/ParsingService.cs','src/NzbDrone.Core/MediaFiles/DownloadedEpisodesImportService.cs','src/NzbDrone.Core/Organizer/FileNameBuilder.cs','src/NzbDrone.Core/MetadataSource/SkyHook/SkyHookProxy.cs','src/NzbDrone.Core/Indexers/Newznab/NewznabRequestGenerator.cs','src/NzbDrone.Core/Indexers/Torznab/TorznabRequestGenerator.cs','src/NzbDrone.Core/Tv/Episode.cs','src/NzbDrone.Core/Tv/Series.cs','LICENSE.md');
        'Lidarr/Lidarr' = @('global.json','src/NzbDrone.Core/Music/Album.cs','src/NzbDrone.Core/Music/AlbumRelease.cs','src/NzbDrone.Core/Download/DownloadClientBase.cs','LICENSE.md');
        'Prowlarr/Prowlarr' = @('src/NzbDrone.Core/Applications/Sonarr/Sonarr.cs','src/NzbDrone.Core/Applications/ApplicationFactory.cs')
    }
    foreach ($repo in $repos.Keys) {
        $commit = Invoke-RestMethod "https://api.github.com/repos/$repo/commits/develop" -TimeoutSec 30
        foreach ($path in $repos[$repo]) {
            $dest = Join-Path $root ('assessment/upstream/' + $repo + '/' + $path)
            New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent) | Out-Null
            try { Invoke-WebRequest "https://raw.githubusercontent.com/$repo/$($commit.sha)/$path" -OutFile $dest -TimeoutSec 30; $result='fetched' } catch { $result='not-fetched' }
            $manifest += @{repo=$repo; commit=$commit.sha; path=$path; status=$result; url="https://github.com/$repo/blob/$($commit.sha)/$path"}
        }
    }
    $manifest | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 (Join-Path $root 'assessment/upstream-manifest.json')
    $manifest | Group-Object repo,status | Select-Object Name,Count | ConvertTo-Json
}
