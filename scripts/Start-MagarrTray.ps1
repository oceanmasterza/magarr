param([switch]$TrayProcess)
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
$windowsPowerShell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if(!$TrayProcess){
    Start-Process -FilePath $windowsPowerShell -ArgumentList ('-NoProfile -STA -ExecutionPolicy Bypass -File "'+$PSCommandPath+'" -TrayProcess') -WorkingDirectory $applicationRoot -WindowStyle Hidden
    return
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$digest=[System.Security.Cryptography.SHA256]::Create()
try{$key=([BitConverter]::ToString($digest.ComputeHash([Text.Encoding]::UTF8.GetBytes($applicationRoot.ToLowerInvariant())))).Replace('-','')}finally{$digest.Dispose()}
$created=$false
$mutex=New-Object System.Threading.Mutex($true,('Local\MagarrTray-'+$key),[ref]$created)
if(!$created){$mutex.Dispose();return}
$icon=New-Object System.Windows.Forms.NotifyIcon
$menu=New-Object System.Windows.Forms.ContextMenuStrip
$timer=New-Object System.Windows.Forms.Timer
$context=New-Object System.Windows.Forms.ApplicationContext
$trayIconPath=Join-Path $applicationRoot 'assets\magarr.ico'
if((Test-Path -LiteralPath $trayIconPath)){$icon.Icon=New-Object System.Drawing.Icon($trayIconPath,16,16)}else{$icon.Icon=[System.Drawing.SystemIcons]::Application}
$icon.Text='Magarr'
$icon.ContextMenuStrip=$menu
$state=$menu.Items.Add('Checking Magarr…');$state.Enabled=$false
$open=$menu.Items.Add('Open Magarr')
$start=$menu.Items.Add('Start Magarr')
$stop=$menu.Items.Add('Stop Magarr (keep torrents seeding)')
$services=$menu.Items.Add('Manage Windows service');$services.Visible=$false
$null=$menu.Items.Add('-')
$exit=$menu.Items.Add('Exit tray only (keep Magarr running)')
function Update-TrayState {
    try{
        $service=Get-MagarrInstalledService $applicationRoot
        $services.Visible=[bool]$service
        if($service){
            $state.Text='Magarr service: '+$service.Status
            $start.Enabled=$false;$stop.Enabled=$false;$open.Enabled=($service.Status -eq 'Running')
            $icon.Text='Magarr service — '+$service.Status
            return
        }
        $owned=Get-MagarrBackgroundProcess $applicationRoot
        $listening=$false
        if(!$owned){
            $settingsPath=Join-Path $applicationRoot 'runtime\settings.json'
            if(Test-Path -LiteralPath $settingsPath){
                $settings=Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json
                $port=if($settings.port){[int]$settings.port}else{8787}
                $listenUrl='http://127.0.0.1:'+$port+(Get-MagarrUrlBase ([string]$settings.urlBase))+'/'
                try{$probe=[System.Net.HttpWebRequest]::Create($listenUrl);$probe.Method='GET';$probe.Timeout=1500;$probe.ReadWriteTimeout=1500;$response=$probe.GetResponse();$listening=([int]$response.StatusCode -ge 200 -and [int]$response.StatusCode -lt 500);$response.Close()}catch{$web=$_.Exception.InnerException;if($web -is [System.Net.WebException] -and $web.Response){$listening=([int]$web.Response.StatusCode -ge 200 -and [int]$web.Response.StatusCode -lt 500);$web.Response.Close()}}
            }
        }
        $running=[bool]$owned -or $listening
        $state.Text=if($owned){'Magarr process is running'}elseif($listening){'Magarr is already running'}else{'Magarr is stopped'}
        $start.Enabled=-not $running;$stop.Enabled=[bool]$owned;$open.Enabled=$running
        $icon.Text=if($running){'Magarr — running'}else{'Magarr — stopped'}
    }catch{$state.Text='Magarr process needs attention';$start.Enabled=$false;$stop.Enabled=$false;$open.Enabled=$false;$icon.Text='Magarr — check process ownership'}
}
function Invoke-MagarrControl([string]$scriptName){
    $log=Join-Path $applicationRoot ('runtime/tray-'+[guid]::NewGuid().ToString('N'))
    $null=New-Item -ItemType Directory -Path (Join-Path $applicationRoot 'runtime') -Force
    $scriptPath=Join-Path $PSScriptRoot $scriptName
    $control=Start-Process -FilePath $windowsPowerShell -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "'+$scriptPath+'"') -WorkingDirectory $applicationRoot -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput ($log+'.stdout.log') -RedirectStandardError ($log+'.stderr.log')
    if($control.ExitCode -ne 0){throw ('Magarr could not complete the action. Logs: '+$log+'.stderr.log. No download client was stopped.')}
}
function Show-TrayError([string]$message){$null=[System.Windows.Forms.MessageBox]::Show($message,'Magarr',[System.Windows.Forms.MessageBoxButtons]::OK,[System.Windows.Forms.MessageBoxIcon]::Warning)}
$start.add_Click({try{Invoke-MagarrControl 'Start-MagarrBackground.ps1'}catch{Show-TrayError $_.Exception.Message}finally{Update-TrayState}})
$stop.add_Click({try{Invoke-MagarrControl 'Stop-MagarrBackground.ps1'}catch{Show-TrayError $_.Exception.Message}finally{Update-TrayState}})
$services.add_Click({try{Start-Process (Join-Path $env:SystemRoot 'System32/services.msc')}catch{Show-TrayError $_.Exception.Message}})
$open.add_Click({try{
    & (Join-Path $PSScriptRoot 'Open-Magarr.ps1')
}catch{Show-TrayError $_.Exception.Message}finally{Update-TrayState}})
$exit.add_Click({$context.ExitThread()})
$timer.Interval=5000;$timer.add_Tick({Update-TrayState})
try{
    $icon.Visible=$true
    # Keep Magarr running; browser open is handled by Open-Magarr.ps1 (Start Menu / desktop).
    try{
        $service=Get-MagarrInstalledService $applicationRoot
        if($service){
            if($service.Status -ne 'Running'){Start-Service -Name $service.Name;$service.WaitForStatus('Running',[TimeSpan]::FromSeconds(70))}
        }elseif(!(Get-MagarrBackgroundProcess $applicationRoot)){
            Invoke-MagarrControl 'Start-MagarrBackground.ps1'
        }
    }catch{Show-TrayError $_.Exception.Message}
    Update-TrayState;$timer.Start()
    [System.Windows.Forms.Application]::Run($context)
}finally{
    $timer.Stop();$timer.Dispose();$icon.Visible=$false;$icon.Dispose();$menu.Dispose();$context.Dispose()
    $mutex.ReleaseMutex();$mutex.Dispose()
}
