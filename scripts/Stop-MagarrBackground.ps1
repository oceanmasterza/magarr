$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$process=Get-MagarrBackgroundProcess $applicationRoot
if(!$process){Write-Output 'No recorded Magarr background process is running.';exit 0}
# Request authenticated graceful shutdown so any Telegram subprocess is settled too.
# Never kill a process tree or enumerate download clients.
$record=Get-Content -LiteralPath (Join-Path $applicationRoot 'runtime/background-process.json') -Raw | ConvertFrom-Json
$urlBase=Get-MagarrUrlBase $record.urlBase
$token=(Get-Content -LiteralPath (Join-Path $applicationRoot 'runtime/api-token') -Raw).Trim()
$response=Invoke-RestMethod ('http://127.0.0.1:'+[int]$record.port+$urlBase+'/api/v1/shutdown') -Method Post -ContentType 'application/json' -Body '{}' -Headers @{Authorization=('Bearer '+$token)} -TimeoutSec 5
if(!$response.stopping){throw 'Magarr did not acknowledge shutdown; no process was killed.'}
if(!$process.WaitForExit(15000)){throw 'Magarr is still completing shutdown. Inspect its logs; no process was force-killed.'}
$recordPath=Join-Path $applicationRoot 'runtime/background-process.json'
$archive=Join-Path $applicationRoot ('runtime/background-stopped-'+[guid]::NewGuid().ToString('N')+'.json')
Move-Item -LiteralPath $recordPath -Destination $archive
Write-Output 'Stopped Magarr background process. qBittorrent/SABnzbd and all original files were left untouched.'
