param([string]$IndexerName = 'NZBgeek')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
[xml]$cfg = Get-Content -Raw 'C:\ProgramData\Sonarr\config.xml'
$indexers = Invoke-RestMethod ('http://127.0.0.1:' + $cfg.Config.Port + $cfg.Config.UrlBase + '/api/v3/indexer') -Headers @{'X-Api-Key'=[string]$cfg.Config.ApiKey} -TimeoutSec 15
$indexer = $indexers | Where-Object name -eq $IndexerName | Select-Object -First 1
if (-not $indexer) { throw 'Selected indexer not configured' }
$fields = @{}
foreach ($field in $indexer.fields) { $fields[$field.name] = $field.value }
if ([string]$fields.apiKey -match '^\*+$') { throw 'Sonarr API masks credentials. This probe cannot use the redacted key; no provider request made.' }
$api = ([string]$fields.baseUrl).TrimEnd('/') + '/' + ([string]$fields.apiPath).Trim('/')
if (-not $fields.apiPath) { $api = ([string]$fields.baseUrl).TrimEnd('/') + '/api' }
$key = [uri]::EscapeDataString([string]$fields.apiKey)
$safeName = $IndexerName -replace '[^a-zA-Z0-9-]', '_'
$out = Join-Path $root "assessment/private/usenet-$safeName.json"
$results = @()
foreach ($query in @('National Geographic','New Scientist','PC Gamer','BBC Science Focus','Digital Camera World','The Economist','BBC Good Food','BBC History','Linux Format','MagPi')) {
    $r = [ordered]@{query=$query; indexer=$IndexerName; checkedAt=(Get-Date).ToString('o'); status='pending'}
    try {
        [xml]$feed = (Invoke-WebRequest "$api`?t=search&cat=7000&q=$([uri]::EscapeDataString($query))&limit=30&apikey=$key" -TimeoutSec 30).Content
        if ($feed.error) { $r.status='api-error'; $r.code=[string]$feed.error.code; $r.description=([string]$feed.error.description).Replace([string]$fields.apiKey, '[redacted]') }
        elseif (-not $feed.rss) { $r.status='unexpected-response' }
        else {
            $items = @($feed.rss.channel.item | Where-Object { $null -ne $_ })
            $r.status='response'; $r.returnedCount=$items.Count
            $r.samples=@($items | ForEach-Object { @{title=[string]$_.title; publishDate=[string]$_.pubDate; size=[string]$_.enclosure.length} })
        }
    } catch { $r.status='failed'; $r.httpStatus=[int]$_.Exception.Response.StatusCode }
    $results += $r
    $results | ConvertTo-Json -Depth 6 | Set-Content -Encoding utf8 $out
    [pscustomobject]@{query=$query; status=$r.status; count=$r.returnedCount} | ConvertTo-Json -Compress
    if ($r.status -eq 'api-error' -or $r.httpStatus -in @(401,403,429)) { break }
    Start-Sleep -Seconds 2
}
