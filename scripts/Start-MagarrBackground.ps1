param([string]$PdfInfo,[ValidateRange(0,600)][int]$ServiceWaitSeconds=90)
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$launchRoot=Get-MagarrLaunchRoot $applicationRoot
if(!(Test-MagarrSamePath $launchRoot $applicationRoot)){
    & (Join-Path $launchRoot 'scripts\Start-MagarrBackground.ps1') @PSBoundParameters
    exit 0
}
$service=Get-MagarrInstalledService $applicationRoot
# Radarr runs as the logged-in user, which is what can read a user rclone mount.
# A stopped Magarr service stays installed. This process does not register or start it.
$running=Get-MagarrBackgroundProcess $applicationRoot
$state=Get-MagarrServiceStartState $service
$decision=Get-MagarrUserStartDecision $state.Status $state.StartMode $state.ExitCode ([bool]$running)
if($decision -eq 'wait'){
    # At sign-in Windows may not have started the automatic service yet. A user copy
    # started now would hold the runtime lock and the service would fail when it starts.
    $deadline=[DateTime]::UtcNow.AddSeconds($ServiceWaitSeconds)
    while($decision -eq 'wait' -and [DateTime]::UtcNow -lt $deadline){
        Start-Sleep -Milliseconds 1000
        $service.Refresh()
        $state=Get-MagarrServiceStartState $service
        $decision=Get-MagarrUserStartDecision $state.Status $state.StartMode $state.ExitCode ([bool]$running)
    }
    if($decision -eq 'wait'){
        if($state.Status -eq 'StopPending'){throw 'The Magarr service is still stopping. No second copy was started.'}
        Write-Output 'The Magarr service has not started. Running Magarr as the signed-in user for this session. The service was not changed.'
        $decision='user'
    }
}
if($decision -eq 'service'){Write-Output 'Magarr is already running as a Windows service.';exit 0}
if($decision -eq 'background'){Write-Output ('Magarr background process is already running (PID '+$running.Id+').');exit 0}
Assert-MagarrInstallTarget $applicationRoot Magarr 8786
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
if([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains $port){throw "Port $port is occupied by another process."}
$scriptPath=Join-Path $applicationRoot 'scripts/start-server.mjs'
$stamp=[guid]::NewGuid().ToString('N')
$stdout=Join-Path $applicationRoot ('runtime/background-'+$stamp+'.stdout.log')
$stderr=Join-Path $applicationRoot ('runtime/background-'+$stamp+'.stderr.log')
$process=Start-Process -FilePath $node -ArgumentList ('"'+$scriptPath+'"') -WorkingDirectory $applicationRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
# Windows PowerShell reports ExitCode only for a process whose handle was opened while it ran.
$null=$process.Handle
$record=[ordered]@{owner='Magarr-background-v1';processId=$process.Id;startedAt=$process.StartTime.ToUniversalTime().ToString('o');executable=$node;script=$scriptPath;port=$port;urlBase=$urlBase;stdout=$stdout;stderr=$stderr}
$record | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $applicationRoot 'runtime/background-process.json') -Encoding utf8
$ready=$false
# A slow or busy PC can need well over ten seconds for the first start after Setup.
$readyDeadline=[DateTime]::UtcNow.AddSeconds(60)
while([DateTime]::UtcNow -lt $readyDeadline){
    Start-Sleep -Milliseconds 250
    $process.Refresh()
    if($process.HasExited){
        # 76 is instanceOwnedExitCode in src/instance-lock.mjs: another Magarr process owns this folder.
        if($process.ExitCode -eq 76){Write-Output 'Magarr is already running for this folder. No second copy was started and nothing was stopped.';exit 0}
        throw "Magarr exited during startup. Inspect $stderr. No download client was stopped."
    }
    if((Get-Content -LiteralPath $stdout -Raw) -match 'Magarr API listening' -and (Test-MagarrReady $applicationRoot $port $urlBase)){$ready=$true;break}
}
if(!$ready){throw 'Magarr has not reported readiness. Its process and logs are retained; use Stop-MagarrBackground.ps1 if needed.'}
Write-Output ('Magarr is running in the background at http://127.0.0.1:'+$port+'. Closing the browser does not stop it. This is not a Windows service and does not survive sign-out or reboot.')
