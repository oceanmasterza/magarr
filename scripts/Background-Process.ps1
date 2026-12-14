function Get-MagarrInstalledService([string]$ApplicationRoot) {
    $name='Magarr'
    $registration=Join-Path $ApplicationRoot 'runtime/service-registration.json'
    if(Test-Path -LiteralPath $registration){$name=(Get-Content -LiteralPath $registration -Raw | ConvertFrom-Json).name}
    if($name -notmatch '^Magarr(?:-[A-Za-z0-9_-]{1,40})?$'){throw 'Invalid service registration.'}
    $service=Get-Service -Name $name -ErrorAction SilentlyContinue
    if(!$service){return $null}
    $image=(Get-ItemProperty -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Services\'+$name)).ImagePath
    # The executable, service host and application root must all match, in
    # order. A reference to the DLL elsewhere in an unrelated command is not
    # enough to grant permission to stop or uninstall a service.
    $root=[IO.Path]::GetFullPath($ApplicationRoot).TrimEnd('\')
    $argsPattern=foreach($part in @((Join-Path $root 'runtime/dotnet/dotnet.exe'),(Join-Path $root 'runtime/service-host/ServiceHost.dll'),$root)){
        $escaped=[regex]::Escape($part)
        if($part -match '\s'){'"'+$escaped+'"'}else{'(?:"'+$escaped+'"|'+$escaped+')'}
    }
    if($image -notmatch ('^\s*'+($argsPattern -join '\s+')+'\s+')){return $null}
    return $service
}
function Get-MagarrServiceImage([string]$ApplicationRoot,[string]$NodePath) {
    $dir=[IO.Path]::GetFullPath($ApplicationRoot).TrimEnd('\')
    if(!$NodePath){$NodePath=Join-Path $dir 'runtime\service-node\node.exe'}
    return '"'+(Join-Path $dir 'runtime\dotnet\dotnet.exe')+'" "'+(Join-Path $dir 'runtime\service-host\ServiceHost.dll')+'" "'+$dir+'" "'+$NodePath+'" "--service-name=Magarr"'
}
function Assert-MagarrPreparedService([string]$ApplicationRoot) {
    # An administrator can pre-bind the SAME stopped service to an empty
    # destination. Setup does not redirect, delete or change its start type.
    $service=Get-CimInstance Win32_Service -Filter "Name='Magarr'" -ErrorAction Stop
    if(!$service -or $service.Name -ne 'Magarr' -or $service.State -ne 'Stopped' -or
       $service.ProcessId -ne 0 -or $service.StartMode -ne 'Manual' -or
       $service.StartName -ne 'NT SERVICE\Magarr' -or
       $service.PathName -ne (Get-MagarrServiceImage $ApplicationRoot)){
        throw 'The existing Magarr service is not prepared for this empty installation folder. No service was changed.'
    }
}
function Assert-MagarrInstallTarget([string]$ApplicationRoot,[string]$ServiceName,[int]$Port) {
    # This check runs before Inno registers shortcuts or an uninstaller, and again
    # immediately before the package transaction. Never take over another root.
    if($ServiceName -ne 'Magarr' -or $Port -ne 8787){throw 'Setup requires the single Magarr service and default port 8787. Existing settings are preserved.'}
    $owned=Get-MagarrInstalledService $ApplicationRoot
    $services=@(Get-Service -Name 'Magarr*' -ErrorAction Stop | Where-Object {$_.Name -match '^Magarr(?:-|$)'})
    if($services.Count -and (!$owned -or $owned.Name -ne 'Magarr' -or $services.Count -ne 1)){
        throw 'A Magarr service is registered to another installation. No service was changed. Upgrade its original installation instead.'
    }
    $settingsPath=Join-Path $ApplicationRoot 'runtime/settings.json'
    if(Test-Path -LiteralPath $settingsPath){
        $settings=Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json
        if($null -ne $settings.port){$Port=[int]$settings.port}
        if($Port -lt 1024 -or $Port -gt 65535){throw 'Invalid configured Magarr port.'}
        $null=Get-MagarrUrlBase $settings.urlBase
    }
    $ports=[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port
    if($ports -contains $Port){
        # A busy port is acceptable only for the exact instance being upgraded.
        $owner=Get-MagarrListenerOwner $ApplicationRoot $Port
        if(!$owner){throw "Port $Port is already in use. No application was stopped."}
    }
}
function Get-MagarrListenerOwner([string]$ApplicationRoot,[int]$Port) {
    $listeners=@(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter "LocalPort=$Port AND State=2" -ErrorAction Stop)
    if(!$listeners.Count){return $null}
    $owners=@($listeners.OwningProcess | Sort-Object -Unique)
    if($owners.Count -ne 1){return $null}
    $service=Get-MagarrInstalledService $ApplicationRoot
    if($service){
        if($service.Status -ne 'Running'){return $null}
        $hostProcess=Get-CimInstance Win32_Service -Filter "Name='$($service.Name)'" -ErrorAction Stop
        $child=Get-CimInstance Win32_Process -Filter "ProcessId=$($owners[0])" -ErrorAction Stop
        if(!$hostProcess.ProcessId -or $child.ParentProcessId -ne $hostProcess.ProcessId -or $child.Name -ne 'node.exe'){return $null}
    }else{
        $background=Get-MagarrBackgroundProcess $ApplicationRoot
        if(!$background -or $background.Id -ne $owners[0]){return $null}
    }
    return [int]$owners[0]
}
function Test-MagarrReady([string]$ApplicationRoot,[int]$Port,[string]$UrlBase,[switch]$RequireHealthy) {
    $owner=Get-MagarrListenerOwner $ApplicationRoot $Port
    if(!$owner){return $false}
    $base=Get-MagarrUrlBase $UrlBase
    $url="http://127.0.0.1:$Port$base/"
    $routes=@('api/v1/system-status','')
    if($RequireHealthy){$routes+='api/v1/health'}
    foreach($route in $routes){
        $request=[Net.HttpWebRequest]::Create($url+$route)
        $request.Proxy=$null
        $request.AllowAutoRedirect=$false
        $request.Timeout=2500
        $request.ReadWriteTimeout=2500
        if($route){
            $token=[IO.File]::ReadAllText((Join-Path $ApplicationRoot 'runtime/api-token')).Trim()
            $request.Headers['Authorization']='Bearer '+$token
        }
        try{$response=$request.GetResponse()}catch [Net.WebException]{
            if($_.Exception.Response){$_.Exception.Response.Close()}
            return $false
        }
        try{
            if([int]$response.StatusCode -ne 200){return $false}
            if($route){
                $reader=[IO.StreamReader]::new($response.GetResponseStream())
                try{$status=$reader.ReadToEnd() | ConvertFrom-Json}finally{$reader.Dispose()}
                if($route -eq 'api/v1/health'){
                    if($status.status -ne 'healthy' -or $status.items.Count){return $false}
                }elseif($status.processId -ne $owner){return $false}
            }elseif($response.ContentType -notlike 'text/html*'){return $false}
        }finally{$response.Close()}
    }
    return $true
}
function Get-MagarrUrlBase([string]$Value) {
    if($Value.Length -gt 100 -or ($Value -ne '' -and $Value -notmatch '^/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*$')){throw 'Invalid Magarr URL base.'}
    return $Value
}
function Get-MagarrBackgroundProcess([string]$ApplicationRoot) {
    $recordPath=Join-Path $ApplicationRoot 'runtime/background-process.json'
    if(!(Test-Path -LiteralPath $recordPath)){return $null}
    $record=Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
    $scriptPath=Join-Path $ApplicationRoot 'scripts/start-server.mjs'
    if($record.owner -ne 'Magarr-background-v1' -or $record.script -ne $scriptPath -or [int]$record.processId -le 0){throw 'Invalid Magarr background record; no process was changed.'}
    $process=Get-Process -Id ([int]$record.processId) -ErrorAction SilentlyContinue
    if(!$process){return $null}
    $recordedStart=[DateTime]$record.startedAt
    if($process.StartTime.ToUniversalTime().Ticks -ne $recordedStart.ToUniversalTime().Ticks -or $process.Path -ne $record.executable){throw 'Background PID now belongs to another process; no process was changed.'}
    # Executable plus exact creation time identify the recorded process even if Windows
    # has reused a PID. Avoid WMI, which may require unavailable management permissions.
    return $process
}
