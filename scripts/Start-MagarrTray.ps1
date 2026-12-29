param([switch]$TrayProcess)
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
# WinForms raises these handlers outside the script file. $PSScriptRoot is empty there,
# and $_ is not the event argument. Keep the paths and the delegates in script scope.
$script:trayApplicationRoot=$applicationRoot
$script:trayScriptRoot=$PSScriptRoot
$script:trayExiting=$false
$script:trayRestarting=$false
$script:trayBusy=$false
$script:trayMisses=0
$script:trayGone=0
$script:trayRelaunch=$false
$script:lastTrayOpen=[datetime]::MinValue
$windowsPowerShell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if(!$TrayProcess){
    Start-Process -FilePath $windowsPowerShell -ArgumentList ('-NoProfile -STA -ExecutionPolicy Bypass -File "'+$PSCommandPath+'" -TrayProcess') -WorkingDirectory $applicationRoot -WindowStyle Hidden
    return
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if(-not ('Magarr.Taskbar' -as [type])){
    Add-Type -Namespace Magarr -Name Taskbar -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("shell32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern int SetCurrentProcessExplicitAppUserModelID(string appID);
'@
}
# Same host identity Sonarr uses for its tray process. This process has no taskbar window.
[void][Magarr.Taskbar]::SetCurrentProcessExplicitAppUserModelID('Media.Magarr')
. (Join-Path $script:trayScriptRoot 'Background-Process.ps1')
$launchRoot=Get-MagarrLaunchRoot $script:trayApplicationRoot
if(!(Test-MagarrSamePath $launchRoot $script:trayApplicationRoot)){
    $otherTray=Join-Path $launchRoot 'scripts\Start-MagarrTray.ps1'
    if(Test-Path -LiteralPath $otherTray){
        Start-Process -FilePath $windowsPowerShell -ArgumentList ('-NoProfile -STA -ExecutionPolicy Bypass -File "'+$otherTray+'" -TrayProcess') -WorkingDirectory $launchRoot -WindowStyle Hidden
    }
    return
}
# Setup replaces these two files during an upgrade. The tray that runs the old ones then hands over to a new one.
$script:trayScriptPath=$PSCommandPath
function Get-MagarrTrayScriptStamp {
    $stamp=''
    foreach($file in @($script:trayScriptPath,(Join-Path $script:trayScriptRoot 'Background-Process.ps1'))){
        $item=Get-Item -LiteralPath $file -ErrorAction Stop
        $stamp+=[string]$item.Length+':'+[string]$item.LastWriteTimeUtc.Ticks+';'
    }
    return $stamp
}
$script:trayScriptStamp=Get-MagarrTrayScriptStamp
$digest=[System.Security.Cryptography.SHA256]::Create()
try{$key=([BitConverter]::ToString($digest.ComputeHash([Text.Encoding]::UTF8.GetBytes($script:trayApplicationRoot.ToLowerInvariant())))).Replace('-','')}finally{$digest.Dispose()}
$mutex=New-Object System.Threading.Mutex($false,('Local\MagarrTray-'+$key))
$ownsMutex=$false
try{$ownsMutex=$mutex.WaitOne(0)}catch [System.Threading.AbandonedMutexException]{$ownsMutex=$true}
if(!$ownsMutex){$mutex.Dispose();return}
$icon=New-Object System.Windows.Forms.NotifyIcon
$menu=New-Object System.Windows.Forms.ContextMenuStrip
$timer=New-Object System.Windows.Forms.Timer
$trayIconPath=$null
foreach($relative in @('assets\magarr.ico','web\magarr.ico','distribution\magarr.ico')){
    $candidate=Join-Path $script:trayApplicationRoot $relative
    if(Test-Path -LiteralPath $candidate){$trayIconPath=$candidate;break}
}
$ownsIcon=[bool]$trayIconPath
$magarrIcon=if($ownsIcon){New-Object System.Drawing.Icon($trayIconPath)}else{[System.Drawing.SystemIcons]::Application}
$icon.Icon=$magarrIcon
$icon.Text='Magarr'
$icon.Visible=$false
$script:trayIcon=$icon
# Sonarr's tray form stays hidden. The icon opens the browser. There is no status window.
$form=New-Object System.Windows.Forms.Form
$script:trayForm=$form
$form.Text='Magarr'
$form.ShowInTaskbar=$false
$form.ShowIcon=$false
$form.FormBorderStyle='None'
$form.WindowState='Minimized'
$form.Opacity=0
$script:trayOnFormLoad={
    param($sender,$e)
    $script:trayForm.ShowInTaskbar=$false
    $script:trayForm.Visible=$false
}
$script:trayOnFormShown={
    param($sender,$e)
    $script:trayForm.ShowInTaskbar=$false
    $script:trayForm.Hide()
}
$script:trayOnFormClosing={
    param($sender,$e)
    if(-not $script:trayExiting -and $e.CloseReason -eq [System.Windows.Forms.CloseReason]::UserClosing){
        $e.Cancel=$true
        $script:trayForm.ShowInTaskbar=$false
        $script:trayForm.Hide()
    }
}
$form.add_Load($script:trayOnFormLoad)
$form.add_Shown($script:trayOnFormShown)
$form.add_FormClosing($script:trayOnFormClosing)
$context=New-Object System.Windows.Forms.ApplicationContext($form)
$open=$menu.Items.Add('Launch Browser')
$null=$menu.Items.Add('-')
$restart=$menu.Items.Add('Restart Magarr')
$stop=$menu.Items.Add('Stop Magarr')
# The icon is visible only while Magarr is running, so these actions are available whenever it is shown.
$open.Enabled=$true
$restart.Enabled=$true
$stop.Enabled=$true
$icon.ContextMenuStrip=$menu
function Show-TrayError([string]$message){$null=[System.Windows.Forms.MessageBox]::Show($message,'Magarr',[System.Windows.Forms.MessageBoxButtons]::OK,[System.Windows.Forms.MessageBoxIcon]::Warning)}
function Invoke-MagarrControl([string]$scriptName){
    $log=Join-Path $script:trayApplicationRoot ('runtime/tray-'+[guid]::NewGuid().ToString('N'))
    $null=New-Item -ItemType Directory -Path (Join-Path $script:trayApplicationRoot 'runtime') -Force
    $scriptPath=Join-Path $script:trayScriptRoot $scriptName
    $control=Start-Process -FilePath $windowsPowerShell -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "'+$scriptPath+'"') -WorkingDirectory $script:trayApplicationRoot -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput ($log+'.stdout.log') -RedirectStandardError ($log+'.stderr.log')
    if($control.ExitCode -ne 0){throw ('Magarr could not complete the action. Logs: '+$log+'.stderr.log. Download clients were left running.')}
}
function Get-MagarrTrayEndpoint {
    $port=8786
    $base=''
    $settingsPath=Join-Path $script:trayApplicationRoot 'runtime\settings.json'
    if(Test-Path -LiteralPath $settingsPath){
        try{
            $settings=Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json
            if($null -ne $settings.port){
                $candidate=[int]$settings.port
                if($candidate -ge 1024 -and $candidate -le 65535){$port=$candidate}
            }
            $base=Get-MagarrUrlBase ([string]$settings.urlBase)
        }catch{$port=8786;$base=''}
    }
    return [pscustomobject]@{Port=$port;UrlBase=$base}
}
function Get-TrayUiUrl {
    $endpoint=Get-MagarrTrayEndpoint
    return 'http://localhost:'+$endpoint.Port+$endpoint.UrlBase+'/'
}
function Open-MagarrFromTray {
    $now=[datetime]::UtcNow
    if(($now-$script:lastTrayOpen).TotalMilliseconds -lt 800){return}
    $script:lastTrayOpen=$now
    try{Start-Process (Get-TrayUiUrl)}catch{Show-TrayError $_.Exception.Message}
}
function Test-MagarrTrayUp {
    try{
        $endpoint=Get-MagarrTrayEndpoint
        return [bool](Test-MagarrReady $script:trayApplicationRoot ([int]$endpoint.Port) $endpoint.UrlBase)
    }catch{return $false}
}
function Wait-MagarrTrayUp([int]$Seconds=45){
    $deadline=[DateTime]::UtcNow.AddSeconds($Seconds)
    do{
        if(Test-MagarrTrayUp){return $true}
        Start-Sleep -Milliseconds 500
    }while([DateTime]::UtcNow -lt $deadline)
    return [bool](Test-MagarrTrayUp)
}
function Test-MagarrTrayHostAlive {
    try{
        $service=Get-MagarrInstalledService $script:trayApplicationRoot
        if($service -and ($service.Status -eq 'Running' -or $service.Status -eq 'StartPending')){return $true}
    }catch{}
    try{
        $owned=Get-MagarrBackgroundProcess $script:trayApplicationRoot
        if($owned -and -not $owned.HasExited){return $true}
    }catch{}
    return $false
}
function Request-MagarrOwnedShutdown {
    # Same authenticated shutdown the background stop script uses. Only the owned listener is asked.
    $endpoint=Get-MagarrTrayEndpoint
    $owner=Get-MagarrListenerOwner $script:trayApplicationRoot ([int]$endpoint.Port)
    if(-not $owner){throw 'Magarr is not the process listening for this install. Nothing was stopped.'}
    $token=(Get-Content -LiteralPath (Join-Path $script:trayApplicationRoot 'runtime/api-token') -Raw).Trim()
    $url='http://127.0.0.1:'+[int]$endpoint.Port+$endpoint.UrlBase+'/api/v1/shutdown'
    $response=Invoke-RestMethod $url -Method Post -ContentType 'application/json' -Body '{}' -Headers @{Authorization=('Bearer '+$token)} -TimeoutSec 5
    if(-not $response.stopping){throw 'Magarr did not acknowledge shutdown. No other process was stopped.'}
    $deadline=[DateTime]::UtcNow.AddSeconds(20)
    do{
        Start-Sleep -Milliseconds 400
        if(-not (Test-MagarrTrayUp)){return}
    }while([DateTime]::UtcNow -lt $deadline)
    throw 'Magarr is still shutting down. No other process was stopped.'
}
function Stop-MagarrForTray {
    $service=$null
    try{$service=Get-MagarrInstalledService $script:trayApplicationRoot}catch{throw}
    if($service -and $service.Status -ne 'Stopped' -and $service.Status -ne 'StopPending'){
        try{
            Stop-Service -Name $service.Name -ErrorAction Stop
            $service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))
        }catch{
            Request-MagarrOwnedShutdown
        }
    }elseif($service -and $service.Status -eq 'StopPending'){
        try{$service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}catch{Request-MagarrOwnedShutdown}
    }
    $record=Join-Path $script:trayApplicationRoot 'runtime/background-process.json'
    if(Test-Path -LiteralPath $record){
        Invoke-MagarrControl 'Stop-MagarrBackground.ps1'
    }elseif((-not $service) -and (Test-MagarrTrayUp)){
        Request-MagarrOwnedShutdown
    }
}
function Start-MagarrForTray {
    # Restart an install that already has a service. Never register a new Windows service.
    $service=$null
    try{$service=Get-MagarrInstalledService $script:trayApplicationRoot}catch{throw}
    if($service){
        $service.Refresh()
        if($service.Status -ne 'Running'){
            Start-Service -Name $service.Name -ErrorAction Stop
            $service.WaitForStatus('Running',[TimeSpan]::FromSeconds(70))
        }
    }else{
        Invoke-MagarrControl 'Start-MagarrBackground.ps1'
    }
    if(-not (Wait-MagarrTrayUp 50)){throw 'Magarr did not come up. The tray icon stays hidden.'}
}
function Restart-MagarrFromTray {
    # The running Magarr restarts itself: the service host starts it again, or its own background
    # start does. A signed-in user may do this; stopping and starting a Windows service needs an administrator.
    $old=$null
    try{
        $endpoint=Get-MagarrTrayEndpoint
        $old=Get-MagarrListenerOwner $script:trayApplicationRoot ([int]$endpoint.Port)
        if(-not $old){return $false}
        $token=(Get-Content -LiteralPath (Join-Path $script:trayApplicationRoot 'runtime/api-token') -Raw).Trim()
        $url='http://127.0.0.1:'+[int]$endpoint.Port+$endpoint.UrlBase+'/api/v1/system/restart'
        $response=Invoke-RestMethod $url -Method Post -ContentType 'application/json' -Body '{}' -Headers @{Authorization=('Bearer '+$token)} -TimeoutSec 5
        if(-not $response.restarting){return $false}
    }catch{return $false}
    # Up again means a new process answers, not the one that was asked to restart.
    for($try=0;$try -lt 300;$try++){
        Start-Sleep -Milliseconds 500
        $now=$null
        try{$now=Get-MagarrListenerOwner $script:trayApplicationRoot ([int]$endpoint.Port)}catch{$now=$null}
        if($now -and $now -ne $old -and (Test-MagarrTrayUp)){return $true}
    }
    throw 'Magarr did not come back after the restart.'
}
$script:trayOnRestart={
    param($sender,$e)
    if($script:trayBusy -or $script:trayExiting){return}
    $script:trayBusy=$true
    $script:trayRestarting=$true
    try{
        $script:trayIcon.Visible=$false
        [System.Windows.Forms.Application]::DoEvents()
        if(-not (Restart-MagarrFromTray)){
            Stop-MagarrForTray
            Start-MagarrForTray
        }
        $script:trayMisses=0
        $script:trayGone=0
        $script:trayIcon.Visible=$true
    }catch{
        $script:trayIcon.Visible=$false
        Show-TrayError $_.Exception.Message
        $still=$false
        try{$still=Test-MagarrTrayUp}catch{$still=$false}
        if($still){$script:trayIcon.Visible=$true}else{$script:trayExiting=$true;$script:trayForm.Close()}
    }finally{
        $script:trayRestarting=$false
        $script:trayBusy=$false
    }
}
$script:trayOnStop={
    param($sender,$e)
    if($script:trayBusy -or $script:trayExiting){return}
    $script:trayBusy=$true
    $script:trayExiting=$true
    try{
        $script:trayIcon.Visible=$false
        [System.Windows.Forms.Application]::DoEvents()
        Stop-MagarrForTray
        $script:trayForm.Close()
    }catch{
        Show-TrayError $_.Exception.Message
        $still=$false
        try{$still=Test-MagarrTrayUp}catch{$still=$false}
        if($still){
            $script:trayExiting=$false
            $script:trayIcon.Visible=$true
        }else{
            $script:trayForm.Close()
        }
    }finally{
        $script:trayBusy=$false
    }
}
$script:trayOnOpen={
    param($sender,$e)
    Open-MagarrFromTray
}
$script:trayOnIconMouseClick={
    param($sender,$e)
    if($e.Button -eq [System.Windows.Forms.MouseButtons]::Left){Open-MagarrFromTray}
}
$script:trayOnIconDoubleClick={
    param($sender,$e)
    Open-MagarrFromTray
}
$script:trayOnIconMouseUp={
    param($sender,$e)
    # The notification overflow flyout reports a double-click as MouseUp with Clicks >= 2.
    if($e.Button -eq [System.Windows.Forms.MouseButtons]::Left -and $e.Clicks -ge 2){Open-MagarrFromTray}
}
$restart.add_Click($script:trayOnRestart)
$stop.add_Click($script:trayOnStop)
$open.add_Click($script:trayOnOpen)
$icon.add_MouseClick($script:trayOnIconMouseClick)
$icon.add_DoubleClick($script:trayOnIconDoubleClick)
$icon.add_MouseDoubleClick($script:trayOnIconDoubleClick)
$icon.add_MouseUp($script:trayOnIconMouseUp)
# The full check asks Windows who owns the port, which costs about half a second of processor time.
# Every five seconds, that is a tenth of a processor core for as long as the PC is on. Once the full
# check has named Magarr's process, a tick only confirms that this process is still running and
# still answers as itself. Anything else goes back to the full check.
$script:trayKnown=$null
function Test-MagarrTrayStillUp {
    $known=$script:trayKnown
    if($known){
        try{
            $process=[Diagnostics.Process]::GetProcessById([int]$known.Id)
            if($process.ProcessName -eq 'node'){
                $request=[Net.HttpWebRequest]::Create($known.Url)
                $request.Proxy=$null
                $request.AllowAutoRedirect=$false
                $request.Timeout=2500
                $request.ReadWriteTimeout=2500
                $request.Headers['Authorization']='Bearer '+[IO.File]::ReadAllText((Join-Path $script:trayApplicationRoot 'runtime/api-token')).Trim()
                $response=$request.GetResponse()
                try{
                    if([int]$response.StatusCode -eq 200){
                        $reader=[IO.StreamReader]::new($response.GetResponseStream())
                        try{$status=$reader.ReadToEnd() | ConvertFrom-Json}finally{$reader.Dispose()}
                        if($status.processId -eq $known.Id){return $true}
                    }
                }finally{$response.Close()}
            }
        }catch{}
        $script:trayKnown=$null
    }
    if(-not (Test-MagarrTrayUp)){return $false}
    try{
        $endpoint=Get-MagarrTrayEndpoint
        $owner=Get-MagarrListenerOwner $script:trayApplicationRoot ([int]$endpoint.Port)
        if($owner){$script:trayKnown=@{Id=[int]$owner;Url=('http://127.0.0.1:'+[int]$endpoint.Port+(Get-MagarrUrlBase $endpoint.UrlBase)+'/api/v1/system-status')}}
    }catch{$script:trayKnown=$null}
    return $true
}
$script:trayOnTimer={
    param($sender,$e)
    if($script:trayBusy -or $script:trayRestarting -or $script:trayExiting){return}
    $up=$false
    try{$up=Test-MagarrTrayStillUp}catch{$up=$false}
    $alive=$false;$setup=$false;$changed=$false
    if($up){
        try{$changed=((Get-MagarrTrayScriptStamp) -ne $script:trayScriptStamp)}catch{$changed=$false}
    }else{
        try{$alive=Test-MagarrTrayHostAlive}catch{$alive=$false}
        # Setup holds this file while it replaces the program.
        try{$setup=Test-Path -LiteralPath (Join-Path $script:trayApplicationRoot '.magarr-installer\lock')}catch{$setup=$false}
    }
    # Magarr was uninstalled: this script is gone with the rest of the program, so the tray ends now.
    $removed=$false
    if(-not $up -and -not $setup){try{$removed=-not (Test-Path -LiteralPath $script:trayScriptPath)}catch{$removed=$false}}
    if($removed){$script:trayGone=[int]::MaxValue-1}
    # A restart from inside the app and an upgrade both leave a gap in which nothing answers. The tray waits through it.
    $step=Get-MagarrTrayStep $up $alive $setup $script:trayMisses $script:trayGone $changed
    $script:trayMisses=$step.Misses
    $script:trayGone=$step.Gone
    if($step.Action -eq 'show'){$script:trayIcon.Visible=$true}
    elseif($step.Action -eq 'hide'){$script:trayIcon.Visible=$false}
    elseif($step.Action -eq 'relaunch' -or $step.Action -eq 'exit'){
        $script:trayRelaunch=($step.Action -eq 'relaunch')
        $script:trayIcon.Visible=$false
        $script:trayExiting=$true
        $script:trayForm.Close()
    }
}
$timer.Interval=5000
$timer.add_Tick($script:trayOnTimer)
try{
    # Show the icon only after Magarr is up. Never register or start a Windows service from tray launch.
    $script:trayIcon.Visible=$false
    $up=Test-MagarrTrayUp
    if(-not $up){
        $installed=$null
        try{$installed=Get-MagarrInstalledService $script:trayApplicationRoot}catch{$installed=$null}
        if($installed -and ($installed.Status -eq 'Running' -or $installed.Status -eq 'StartPending')){
            $up=Wait-MagarrTrayUp 45
        }else{
            # Same model as Radarr: the logged-in user runs Magarr. Do not start the Windows service.
            try{Invoke-MagarrControl 'Start-MagarrBackground.ps1';$up=$true}catch{Show-TrayError $_.Exception.Message;$up=$false}
        }
    }
    if(-not $up){return}
    $script:trayIcon.Visible=$true
    $timer.Start()
    [System.Windows.Forms.Application]::Run($context)
}finally{
    $timer.Stop();$timer.Dispose();$script:trayIcon.Visible=$false;$script:trayIcon.Icon=$null;$script:trayIcon.Dispose();if(-not $form.IsDisposed){$form.Dispose()};$menu.Dispose();$context.Dispose();if($ownsIcon){$magarrIcon.Dispose()}
    if($ownsMutex){$mutex.ReleaseMutex()};$mutex.Dispose()
    # Only after the name is free: the new tray would otherwise see this one and leave.
    if($script:trayRelaunch){
        Start-Process -FilePath $windowsPowerShell -ArgumentList ('-NoProfile -STA -ExecutionPolicy Bypass -File "'+$script:trayScriptPath+'" -TrayProcess') -WorkingDirectory $script:trayApplicationRoot -WindowStyle Hidden
    }
}
