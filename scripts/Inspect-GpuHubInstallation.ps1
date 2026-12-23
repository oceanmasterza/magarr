$ErrorActionPreference='Stop'
$sourceRoot=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$services=@(Get-CimInstance Win32_Service | Where-Object {$_.Name -match '^Magarr(?:-|$)'})
$rows=@($services | ForEach-Object {
 $root=Get-MagarrServiceRootFromImage $_.PathName
 [pscustomobject]@{name=$_.Name;state=$_.State;account=$_.StartName;pid=$_.ProcessId;root=$root;packaged=($root -and (Test-MagarrPackagedInstall $root))}
})
$report=[ordered]@{machine=$env:COMPUTERNAME;checkedAt=[DateTime]::UtcNow.ToString('o');services=$rows;listeners=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object LocalPort -in @(8786,8787) | Select-Object LocalAddress,LocalPort,OwningProcess)}
if($rows.Count -eq 1 -and $rows[0].root){
 $root=$rows[0].root
 $node=Join-Path $root 'runtime/service-node/node.exe'
 $report.node=$node
 $report.hasNode=Test-Path -LiteralPath $node
 $report.hasHubAdapter=Test-Path -LiteralPath (Join-Path $root 'src/gpu-hub.mjs')
 if($report.hasNode){
  Push-Location -LiteralPath $root
  try {
   $config=& $node (Join-Path $root 'scripts/read-startup-config.mjs')
   if($LASTEXITCODE -eq 0){$report.config=$config | ConvertFrom-Json}
   $tls=& $node --use-system-ca -e 'fetch(new URL("/help",process.env.MAGARR_GPU_HUB_URL),{signal:AbortSignal.timeout(15000)}).then(r=>console.log(JSON.stringify({tlsVerified:true,status:r.status}))).catch(()=>{console.log(JSON.stringify({tlsVerified:false}));process.exitCode=1})'
   $report.hubTls=$tls | ConvertFrom-Json
  } finally {Pop-Location}
 }
}
$output=Join-Path $sourceRoot 'runtime/gpu-hub-installation.json'
$report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $output -Encoding utf8
$report | ConvertTo-Json -Depth 6
Write-Host 'Inspection saved for Codex. No service or configuration was changed.'
