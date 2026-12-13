param([string]$PdfInfo)
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$service=Get-MagarrInstalledService $applicationRoot
if($service){if($service.Status -eq 'Running'){Write-Output 'Magarr is already running as a Windows service.';exit 0};throw 'Magarr is installed as a Windows service. Start it in Windows Services or use the service restart script as Administrator.'}
$running=Get-MagarrBackgroundProcess $applicationRoot
if($running){Write-Output ('Magarr background process is already running (PID '+$running.Id+').');exit 0}
Set-Location -LiteralPath $applicationRoot
$node=Join-Path $applicationRoot 'runtime/service-node/node.exe'
if(!(Test-Path -LiteralPath $node)){$node=(Get-Command node -ErrorAction Stop).Source}
if($PdfInfo){$env:MAGARR_PDFINFO=(Resolve-Path -LiteralPath $PdfInfo).Path}
$check=& $node scripts/check-install.mjs 2>&1 | Out-String
if($LASTEXITCODE -ne 0){throw ("Magarr prerequisites are incomplete.`n"+$check.Trim())}
$startupText=& $node (Join-Path $PSScriptRoot 'read-startup-config.mjs')
if($LASTEXITCODE -ne 0){throw 'Could not read Magarr settings.'}
$startup=$startupText | ConvertFrom-Json
$port=[int]$startup.port
$urlBase=Get-MagarrUrlBase $startup.urlBase
$readyUrl='http://127.0.0.1:'+$port+$urlBase+'/'
try{
 $probe=[System.Net.HttpWebRequest]::Create($readyUrl);$probe.Method='GET';$probe.Timeout=2000;$probe.ReadWriteTimeout=2000
 $response=$probe.GetResponse();$code=[int]$response.StatusCode;$response.Close()
 if($code -ge 200 -and $code -lt 500){Write-Output ('Magarr is already running at '+$readyUrl);exit 0}
}catch{
 $web=$_.Exception.InnerException
 if($web -is [System.Net.WebException] -and $web.Response){$code=[int]$web.Response.StatusCode;$web.Response.Close();if($code -ge 200 -and $code -lt 500){Write-Output ('Magarr is already running at '+$readyUrl);exit 0}}
}
$scriptPath=Join-Path $applicationRoot 'scripts/start-server.mjs'
$stamp=[guid]::NewGuid().ToString('N')
$stdout=Join-Path $applicationRoot ('runtime/background-'+$stamp+'.stdout.log')
$stderr=Join-Path $applicationRoot ('runtime/background-'+$stamp+'.stderr.log')
$process=Start-Process -FilePath $node -ArgumentList ('"'+$scriptPath+'"') -WorkingDirectory $applicationRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
$record=[ordered]@{owner='Magarr-background-v1';processId=$process.Id;startedAt=$process.StartTime.ToUniversalTime().ToString('o');executable=$node;script=$scriptPath;port=$port;urlBase=$urlBase;stdout=$stdout;stderr=$stderr}
$record | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $applicationRoot 'runtime/background-process.json') -Encoding utf8
$ready=$false
for($attempt=0;$attempt -lt 40;$attempt++){
    Start-Sleep -Milliseconds 250
    $process.Refresh()
    if($process.HasExited){throw "Magarr exited during startup. Inspect $stderr. No download client was stopped."}
    try{
        $token=(Get-Content -LiteralPath (Join-Path $applicationRoot 'runtime/api-token') -Raw).Trim()
        $null=Invoke-RestMethod ('http://127.0.0.1:'+$port+$urlBase+'/api/v1/status') -Headers @{Authorization=('Bearer '+$token)} -TimeoutSec 2
        if((Get-Content -LiteralPath $stdout -Raw) -match 'Magarr API listening'){$ready=$true;break}
    }catch{}
}
if(!$ready){throw 'Magarr has not reported readiness. Its process and logs are retained; use Stop-MagarrBackground.ps1 if needed.'}
Write-Output ('Magarr is running in the background at http://127.0.0.1:'+$port+'. Closing the browser does not stop it. This is not a Windows service and does not survive sign-out or reboot.')
