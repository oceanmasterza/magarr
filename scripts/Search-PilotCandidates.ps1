param([int[]]$IndexerIds = @(31), [int]$TimeoutSeconds = 35, [string[]]$Queries = @('National Geographic','New Scientist','PC Gamer','BBC Science Focus','Digital Camera World','The Economist','BBC Good Food','BBC History','Linux Format','MagPi'), [switch]$BooksOnly)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
[xml]$cfg = Get-Content -Raw 'C:\ProgramData\Prowlarr\config.xml'
$base = 'http://127.0.0.1:' + $cfg.Config.Port + $cfg.Config.UrlBase
$headers = @{'X-Api-Key'=[string]$cfg.Config.ApiKey}
$suffix = if ($BooksOnly) { '&categories=7000&categories=7010&categories=7020' } else { '' }
$outputName = if ($BooksOnly) { 'pilot-searches-books.json' } else { 'pilot-searches.json' }
$results = @()
foreach ($id in $IndexerIds) {
    foreach ($query in $queries) {
        $record = [ordered]@{query=$query; indexerId=$id; checkedAt=(Get-Date).ToString('o'); status='pending'}
        try {
            $items = Invoke-RestMethod "$base/api/v1/search?query=$([uri]::EscapeDataString($query))&indexerIds=$id&type=search&limit=100$suffix" -Headers $headers -TimeoutSec $TimeoutSeconds
            $record.status = 'response'
            $record.returnedCount = @($items | ForEach-Object {$_}).Count
            $record.samples = @($items | Select-Object -First 12 | ForEach-Object { @{title=$_.title; indexer=$_.indexer; protocol=$_.protocol; size=$_.size; seeders=$_.seeders; publishDate=$_.publishDate; categories=@($_.categories | ForEach-Object {$_.id})} })
        } catch { $record.status='failed'; $record.httpStatus=[int]$_.Exception.Response.StatusCode }
        $results += $record
        $results | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8 (Join-Path $root "assessment/private/$outputName")
        [pscustomobject]@{query=$query; indexer=$id; status=$record.status; count=$record.returnedCount} | ConvertTo-Json -Compress
        Start-Sleep -Seconds 2
    }
}
