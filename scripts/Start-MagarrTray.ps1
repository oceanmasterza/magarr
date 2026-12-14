param([switch]$TrayProcess)
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
# WinForms raises these handlers outside the script file. $PSScriptRoot is empty there,
# and $_ is not the event argument. Keep the paths and the delegates in script scope.
$script:trayApplicationRoot=$applicationRoot
$script:trayScriptRoot=$PSScriptRoot
$script:trayExiting=$false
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
# Sonarr's tray form stays hidden. The icon opens the browser. There is no status window.
$form=New-Object System.Windows.Forms.Form
$script:trayForm=$form
$script:trayIcon=$icon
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
        $service=Get-MagarrInstalledService $script:trayApplicationRoot
        $services.Visible=[bool]$service
        if($service){
            $state.Text='Magarr service: '+$service.Status
            $start.Enabled=$false;$stop.Enabled=$false;$open.Enabled=($service.Status -eq 'Running')
            $icon.Text='Magarr service — '+$service.Status
            return
        }
        $owned=Get-MagarrBackgroundProcess $script:trayApplicationRoot
        $listening=Test-TrayUiReachable
        $running=[bool]$owned -or $listening
        $state.Text=if($owned){'Magarr process is running'}elseif($listening){'Magarr is already running'}else{'Magarr is stopped'}
        $start.Enabled=-not $running;$stop.Enabled=[bool]$owned;$open.Enabled=$running
        $icon.Text=if($running){'Magarr — running'}else{'Magarr — stopped'}
    }catch{$state.Text='Magarr process needs attention';$start.Enabled=$false;$stop.Enabled=$false;$open.Enabled=$false;$icon.Text='Magarr — check process ownership'}
}
function Invoke-MagarrControl([string]$scriptName){
    $log=Join-Path $script:trayApplicationRoot ('runtime/tray-'+[guid]::NewGuid().ToString('N'))
    $null=New-Item -ItemType Directory -Path (Join-Path $script:trayApplicationRoot 'runtime') -Force
    $scriptPath=Join-Path $script:trayScriptRoot $scriptName
    $control=Start-Process -FilePath $windowsPowerShell -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "'+$scriptPath+'"') -WorkingDirectory $script:trayApplicationRoot -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput ($log+'.stdout.log') -RedirectStandardError ($log+'.stderr.log')
    if($control.ExitCode -ne 0){throw ('Magarr could not complete the action. Logs: '+$log+'.stderr.log. No download client was stopped.')}
}
function Show-TrayError([string]$message){$null=[System.Windows.Forms.MessageBox]::Show($message,'Magarr',[System.Windows.Forms.MessageBoxButtons]::OK,[System.Windows.Forms.MessageBoxIcon]::Warning)}
function Get-TrayUiUrl {
    $port=8787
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
        }catch{$port=8787;$base=''}
    }
    return 'http://localhost:'+$port+$base+'/'
}
function Test-TrayUiReachable {
    $url=Get-TrayUiUrl
    try{
        $probe=[System.Net.HttpWebRequest]::Create($url)
        $probe.Method='GET'
        $probe.Timeout=1500
        $probe.ReadWriteTimeout=1500
        $probe.Proxy=$null
        $response=$probe.GetResponse()
        try{return ([int]$response.StatusCode -ge 200 -and [int]$response.StatusCode -lt 500)}finally{$response.Close()}
    }catch{
        $web=$_.Exception.InnerException
        if($web -is [System.Net.WebException] -and $web.Response){
            try{return ([int]$web.Response.StatusCode -ge 200 -and [int]$web.Response.StatusCode -lt 500)}finally{$web.Response.Close()}
        }
        return $false
    }
}
function Open-MagarrFromTray {
    $now=[datetime]::UtcNow
    if(($now-$script:lastTrayOpen).TotalMilliseconds -lt 800){return}
    $script:lastTrayOpen=$now
    try{Start-Process (Get-TrayUiUrl)}catch{Show-TrayError $_.Exception.Message}
}
$script:trayOnStart={
    param($sender,$e)
    try{Invoke-MagarrControl 'Start-MagarrBackground.ps1'}catch{Show-TrayError $_.Exception.Message}finally{Update-TrayState}
}
$script:trayOnStop={
    param($sender,$e)
    try{Invoke-MagarrControl 'Stop-MagarrBackground.ps1'}catch{Show-TrayError $_.Exception.Message}finally{Update-TrayState}
}
$script:trayOnServices={
    param($sender,$e)
    try{Start-Process (Join-Path $env:SystemRoot 'System32/services.msc')}catch{Show-TrayError $_.Exception.Message}
}
$script:trayOnOpen={
    param($sender,$e)
    Open-MagarrFromTray
    Update-TrayState
}
$script:trayOnExit={
    param($sender,$e)
    # Leave the Windows service and any background Magarr process running.
    $script:trayExiting=$true
    $script:trayForm.Close()
}
$script:trayOnIconMouseClick={
    param($sender,$e)
    if($e.Button -eq [System.Windows.Forms.MouseButtons]::Left){Open-MagarrFromTray}
}
$script:trayOnIconDoubleClick={
    param($sender,$e)
    Open-MagarrFromTray
}
$start.add_Click($script:trayOnStart)
$stop.add_Click($script:trayOnStop)
$services.add_Click($script:trayOnServices)
$open.add_Click($script:trayOnOpen)
$exit.add_Click($script:trayOnExit)
$icon.add_MouseClick($script:trayOnIconMouseClick)
$icon.add_DoubleClick($script:trayOnIconDoubleClick)
$icon.add_MouseDoubleClick($script:trayOnIconDoubleClick)
$script:trayOnTimer={
    param($sender,$e)
    Update-TrayState
}
$timer.Interval=5000
$timer.add_Tick($script:trayOnTimer)
try{
    $icon.Visible=$true
    # Keep Magarr running. A click opens http://localhost:{port} immediately.
    try{
        $service=Get-MagarrInstalledService $script:trayApplicationRoot
        if($service){
            if($service.Status -ne 'Running'){Start-Service -Name $service.Name;$service.WaitForStatus('Running',[TimeSpan]::FromSeconds(70))}
        }elseif(!(Get-MagarrBackgroundProcess $script:trayApplicationRoot) -and -not (Test-TrayUiReachable)){
            Invoke-MagarrControl 'Start-MagarrBackground.ps1'
        }
    }catch{Show-TrayError $_.Exception.Message}
    Update-TrayState;$timer.Start()
    [System.Windows.Forms.Application]::Run($context)
}finally{
    $timer.Stop();$timer.Dispose();$icon.Visible=$false;$icon.Icon=$null;$icon.Dispose();if(-not $form.IsDisposed){$form.Dispose()};$menu.Dispose();$context.Dispose();if($ownsIcon){$magarrIcon.Dispose()}
    if($ownsMutex){$mutex.ReleaseMutex()};$mutex.Dispose()
}
