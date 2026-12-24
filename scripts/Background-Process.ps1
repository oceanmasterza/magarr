function ConvertTo-MagarrComparablePath([string]$Path) {
    if([string]::IsNullOrWhiteSpace($Path)){return $null}
    $text=$Path.Trim()
    if($text.Length -ge 2 -and $text.StartsWith('"') -and $text.EndsWith('"')){$text=$text.Substring(1,$text.Length-2)}
    $text=$text.Replace('/','\').TrimEnd('\')
    if(!$text){return $null}
    try{$text=[IO.Path]::GetFullPath($text)}catch{return $null}
    $text=$text.TrimEnd('\')
    # GetFullPath keeps an 8.3 name. Opening the directory yields the long path.
    if(Test-Path -LiteralPath $text){try{$text=(Get-Item -LiteralPath $text -Force).FullName.TrimEnd('\')}catch{}}
    return $text
}
function Test-MagarrSamePath([string]$Left,[string]$Right) {
    $a=ConvertTo-MagarrComparablePath $Left
    $b=ConvertTo-MagarrComparablePath $Right
    return [bool]($a -and $b -and $a.Equals($b,[StringComparison]::OrdinalIgnoreCase))
}
function Test-MagarrPathUnder([string]$Child,[string]$Root) {
    $childPath=ConvertTo-MagarrComparablePath $Child
    $rootPath=ConvertTo-MagarrComparablePath $Root
    if(!$childPath -or !$rootPath){return $false}
    return $childPath.StartsWith($rootPath+'\',[StringComparison]::OrdinalIgnoreCase)
}
function Split-MagarrCommandLine([string]$Command) {
    $parts=New-Object System.Collections.Generic.List[string]
    if($null -eq $Command){return @()}
    $current=New-Object System.Text.StringBuilder
    $quoted=$false
    foreach($ch in $Command.ToCharArray()){
        if($ch -eq '"'){$quoted=-not $quoted;continue}
        if(!$quoted -and [char]::IsWhiteSpace($ch)){
            if($current.Length){$parts.Add($current.ToString())|Out-Null;$current.Length=0}
            continue
        }
        [void]$current.Append($ch)
    }
    if($current.Length){$parts.Add($current.ToString())|Out-Null}
    return @($parts)
}
function Get-MagarrServiceRootFromImage([string]$Image) {
    # Ownership is the application root argument, and only when dotnet.exe and
    # ServiceHost.dll are inside that same root. Quotes, slash direction,
    # trailing slashes and 8.3 names are normalized before the comparison.
    $parts=@(Split-MagarrCommandLine $Image)
    if($parts.Count -lt 3){return $null}
    if($parts[0] -notmatch '(?i)(^|[\\/])dotnet\.exe$'){return $null}
    if($parts[1] -notmatch '(?i)(^|[\\/])ServiceHost\.dll$'){return $null}
    if($parts.Count -ge 5 -and $parts[4] -notmatch '(?i)^--service-name=Magarr(?:-[A-Za-z0-9_-]{1,40})?$'){return $null}
    $root=ConvertTo-MagarrComparablePath $parts[2]
    if(!(Test-MagarrPathUnder $parts[0] $root) -or !(Test-MagarrPathUnder $parts[1] $root)){return $null}
    return $root
}
function Test-MagarrPackagedInstall([string]$Root) {
    return [bool]($Root -and (Test-Path -LiteralPath (Join-Path $Root '.magarr-installer\receipt.json')))
}
function Test-MagarrSourceCheckout([string]$Root) {
    # A receipt makes the folder installer-managed. Without one, a git checkout
    # or an existing settings file is source data and is not a Setup destination.
    if(!$Root -or !(Test-Path -LiteralPath $Root)){return $false}
    if(Test-MagarrPackagedInstall $Root){return $false}
    return (Test-Path -LiteralPath (Join-Path $Root '.git')) -or (Test-Path -LiteralPath (Join-Path $Root 'runtime\settings.json'))
}
function Get-MagarrLinkInPath([string]$Path) {
    # The first folder on the way to $Path that is a link (junction, symbolic link, OneDrive folder). $null when there is none.
    for($current=$Path;$current;$current=Split-Path $current -Parent){
        if((Test-Path -LiteralPath $current) -and ((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){return $current}
        if($current -eq [IO.Path]::GetPathRoot($current)){break}
    }
    return $null
}
function Get-MagarrFirstInstallBlocker([string]$ApplicationRoot) {
    # A first install needs an empty folder. What an earlier Setup that failed or was ended left
    # behind does not count: its own records, the files its plan names, and folders it emptied.
    # Returns the first entry Setup did not put there, or $null.
    if(!(Test-Path -LiteralPath $ApplicationRoot)){return $null}
    $ours=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    $state=Join-Path $ApplicationRoot '.magarr-installer'
    if(Test-Path -LiteralPath $state){
        $folder=Get-Item -LiteralPath $state -Force
        if(!$folder.PSIsContainer -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)){return $folder.FullName}
        foreach($item in @(Get-ChildItem -LiteralPath $state -Force)){
            if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){return $item.FullName}
            if($item.PSIsContainer){
                if($item.Name -notmatch '^transaction-[a-f0-9-]{36}$'){return $item.FullName}
                $plan=Join-Path $item.FullName 'plan.json'
                if((Test-Path -LiteralPath $plan) -and !(Test-Path -LiteralPath (Join-Path $item.FullName 'result.json'))){
                    try{foreach($file in @((Get-Content -LiteralPath $plan -Raw | ConvertFrom-Json).manifest.files)){$null=$ours.Add(([string]$file.name).Split('/')[0])}}catch{}
                }
            }elseif($item.Name -notmatch '^(?:lock|last-install\.json|setup-[0-9]{14}\.log|receipt-[a-f0-9-]{36}\.json|unins[0-9]{3}\.(?:exe|dat|msg))$'){return $item.FullName}
        }
    }
    # Settings without a receipt are a source checkout, not a Setup leftover.
    $settings=Join-Path $ApplicationRoot 'runtime\settings.json'
    if(Test-Path -LiteralPath $settings){return $settings}
    foreach($entry in @(Get-ChildItem -LiteralPath $ApplicationRoot -Force)){
        if($entry.Name -eq '.magarr-installer'){continue}
        if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){return $entry.FullName}
        # Inno's own uninstall files from the earlier attempt.
        if(!$entry.PSIsContainer -and $entry.Name -match '^unins[0-9]{3}\.(exe|dat|msg)$'){continue}
        if($ours.Contains($entry.Name)){continue}
        if($entry.PSIsContainer -and !(Get-ChildItem -LiteralPath $entry.FullName -Force -Recurse -File | Select-Object -First 1)){continue}
        return $entry.FullName
    }
    return $null
}
function Get-MagarrDeadServices {
    # A stopped Magarr service whose program folder is gone. Sonarr and Radarr
    # delete a leftover service during setup, so it does not block an install.
    # A folder that still holds a library or an installation is never treated as gone.
    foreach($service in @(Get-Service -Name 'Magarr*' -ErrorAction SilentlyContinue | Where-Object {$_.Name -match '^Magarr(?:-[A-Za-z0-9_-]{1,40})?$'})){
        if([string]$service.Status -ne 'Stopped'){continue}
        try{$image=(Get-ItemProperty -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Services\'+$service.Name) -ErrorAction Stop).ImagePath}catch{continue}
        $root=Get-MagarrServiceRootFromImage $image
        # An unplugged or disconnected drive is not a removed installation.
        if(!$root -or !(Test-Path -LiteralPath ([IO.Path]::GetPathRoot($root)))){continue}
        if((Test-MagarrPackagedInstall $root) -or (Test-MagarrSourceCheckout $root)){continue}
        if((Test-Path -LiteralPath (Join-Path $root 'runtime\dotnet\dotnet.exe')) -or (Test-Path -LiteralPath (Join-Path $root 'runtime\service-host\ServiceHost.dll'))){continue}
        # A manual service bound to an empty folder was prepared for Setup by an administrator.
        if([string]$service.StartType -eq 'Manual'){continue}
        $service
    }
}
function Get-MagarrInstallPlan([string]$ApplicationRoot,[string]$ServiceImage,[string[]]$ServiceNames) {
    $app=ConvertTo-MagarrComparablePath $ApplicationRoot
    if($PSBoundParameters.ContainsKey('ServiceNames')){$names=@($ServiceNames)}
    else{
        $dead=@(Get-MagarrDeadServices | Select-Object -ExpandProperty Name)
        $names=@(Get-Service -Name 'Magarr*' -ErrorAction SilentlyContinue | Where-Object {$_.Name -match '^Magarr(?:-|$)' -and $_.Name -notin $dead} | Select-Object -ExpandProperty Name)
    }
    if($PSBoundParameters.ContainsKey('ServiceImage')){$image=$ServiceImage}
    elseif($names -contains 'Magarr'){
        try{$image=(Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\Magarr').ImagePath}catch{$image=$null}
    }else{$image=$null}
    $serviceRoot=Get-MagarrServiceRootFromImage $image
    if(($names.Count -gt 1) -or ($names.Count -eq 1 -and $names[0] -ne 'Magarr') -or ($names.Count -eq 1 -and !$serviceRoot)){
        return [pscustomobject]@{Mode='conflict';ServiceRoot=[string]$serviceRoot;ApplicationRoot=$app}
    }
    if(Test-MagarrSourceCheckout $app){
        return [pscustomobject]@{Mode='source-target';ServiceRoot=$(if($serviceRoot){$serviceRoot}else{$app});ApplicationRoot=$app}
    }
    if(!$names.Count){return [pscustomobject]@{Mode='install';ServiceRoot='';ApplicationRoot=$app}}
    if(Test-MagarrSamePath $serviceRoot $app){return [pscustomobject]@{Mode='upgrade';ServiceRoot=$serviceRoot;ApplicationRoot=$app}}
    if(Test-MagarrSourceCheckout $serviceRoot){return [pscustomobject]@{Mode='source-service';ServiceRoot=$serviceRoot;ApplicationRoot=$app}}
    if(Test-MagarrPackagedInstall $serviceRoot){return [pscustomobject]@{Mode='adopt';ServiceRoot=$serviceRoot;ApplicationRoot=$app}}
    return [pscustomobject]@{Mode='conflict';ServiceRoot=$serviceRoot;ApplicationRoot=$app}
}
function Get-MagarrLaunchRoot([string]$ApplicationRoot,[string]$ServiceImage,[string[]]$ServiceNames) {
    # Start opens the one registered installation. Setup still uses
    # Assert-MagarrInstallTarget and will not register a second service.
    $bound=@{}
    if($PSBoundParameters.ContainsKey('ServiceImage')){$bound.ServiceImage=$ServiceImage}
    if($PSBoundParameters.ContainsKey('ServiceNames')){$bound.ServiceNames=$ServiceNames}
    $plan=Get-MagarrInstallPlan -ApplicationRoot $ApplicationRoot @bound
    $app=ConvertTo-MagarrComparablePath $ApplicationRoot
    $serviceRoot=ConvertTo-MagarrComparablePath $plan.ServiceRoot
    if($plan.Mode -eq 'upgrade' -or (Test-MagarrSamePath $serviceRoot $app)){return $app}
    if($serviceRoot -and -not (Test-MagarrSamePath $serviceRoot $app) -and $plan.Mode -in @('adopt','source-target','source-service')){return $serviceRoot}
    return $app
}
function Get-MagarrInstalledService([string]$ApplicationRoot) {
    $name='Magarr'
    $registration=Join-Path $ApplicationRoot 'runtime/service-registration.json'
    if(Test-Path -LiteralPath $registration){$name=(Get-Content -LiteralPath $registration -Raw | ConvertFrom-Json).name}
    if($name -notmatch '^Magarr(?:-[A-Za-z0-9_-]{1,40})?$'){throw 'Invalid service registration.'}
    $service=Get-Service -Name $name -ErrorAction SilentlyContinue
    if(!$service){return $null}
    $image=(Get-ItemProperty -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Services\'+$name)).ImagePath
    # The executable and service host must live inside the application root.
    # A reference to the DLL elsewhere in an unrelated command is not enough
    # to grant permission to stop or uninstall a service.
    $root=Get-MagarrServiceRootFromImage $image
    if(!(Test-MagarrSamePath $root $ApplicationRoot)){return $null}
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
    if($ServiceName -ne 'Magarr' -or $Port -ne 8786){throw 'Setup requires the single Magarr service and default port 8786. Existing settings are preserved.'}
    $owned=Get-MagarrInstalledService $ApplicationRoot
    $dead=@(Get-MagarrDeadServices | Select-Object -ExpandProperty Name)
    if($owned -and $owned.Name -in $dead){$owned=$null}
    $services=@(Get-Service -Name 'Magarr*' -ErrorAction Stop | Where-Object {$_.Name -match '^Magarr(?:-|$)' -and $_.Name -notin $dead})
    if($services.Count -and (!$owned -or $owned.Name -ne 'Magarr' -or $services.Count -ne 1)){
        $plan=Get-MagarrInstallPlan $ApplicationRoot
        # Upgrade means this folder is the registered installation. Keep checking
        # the port below. Any other folder must not become a second service.
        if($plan.Mode -ne 'upgrade'){
            if($plan.Mode -eq 'source-service'){
                throw ("A Magarr service is registered to another installation ("+$plan.ServiceRoot+"). That folder is a source checkout, so Setup will not replace it or register a second service. No service was changed.")
            }
            if($plan.Mode -eq 'adopt'){
                throw ("A Magarr service is registered to another installation ("+$plan.ServiceRoot+"). Upgrade that installation instead. No service was changed.")
            }
            $where=if($plan.ServiceRoot){' ('+$plan.ServiceRoot+')'}else{''}
            throw ("A Magarr service is registered to another installation"+$where+". No service was changed. Upgrade its original installation instead.")
        }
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
        if(!$owner){
            # A Magarr left running after its service or tray ended is still this installation.
            $listener=@(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter "LocalPort=$Port AND State=2" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess | Sort-Object -Unique)
            $own=@(Get-MagarrFolderServers $ApplicationRoot | Select-Object -ExpandProperty Id)
            if(!$listener.Count -or @($listener | Where-Object {$_ -notin $own}).Count){
                throw ("Port $Port is already in use"+(Get-MagarrPortUserText $listener)+". No application was stopped.")
            }
        }
    }
}
function Get-MagarrServerScript([string]$CommandLine,[string]$Executable) {
    # The start-server.mjs a node.exe process runs, as a full path. $null for any other process.
    foreach($part in @(Split-MagarrCommandLine $CommandLine | Select-Object -Skip 1)){
        if($part -notmatch '(?i)(^|[\\/])scripts[\\/]start-server\.mjs$'){continue}
        if([IO.Path]::IsPathRooted($part)){return ConvertTo-MagarrComparablePath $part}
        # A relative script belongs to the folder whose bundled node.exe runs it.
        $node='\runtime\service-node\node.exe'
        if($Executable -and $Executable.EndsWith($node,[StringComparison]::OrdinalIgnoreCase)){
            return ConvertTo-MagarrComparablePath ($Executable.Substring(0,$Executable.Length-$node.Length)+'\scripts\start-server.mjs')
        }
        return $null
    }
    return $null
}
function Get-MagarrFolderServers([string]$ApplicationRoot) {
    # Every Magarr server started from this folder, with or without a process record.
    $script=Join-Path $ApplicationRoot 'scripts\start-server.mjs'
    foreach($row in @(Get-CimInstance -ClassName Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue)){
        if(!$row.CommandLine){continue}
        $running=Get-MagarrServerScript $row.CommandLine $row.ExecutablePath
        if(!$running -or !(Test-MagarrSamePath $running $script)){continue}
        $process=Get-Process -Id ([int]$row.ProcessId) -ErrorAction SilentlyContinue
        if($process){$process}
    }
}
function Get-MagarrPortUserText([int[]]$ProcessIds) {
    if(!$ProcessIds -or !$ProcessIds.Count){return ''}
    $row=Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$($ProcessIds[0])" -ErrorAction SilentlyContinue
    if(!$row){return ''}
    $script=Get-MagarrServerScript $row.CommandLine $row.ExecutablePath
    if($script){return ' by another Magarr that runs from '+(Split-Path (Split-Path $script -Parent) -Parent)+'. Close that Magarr, then run Setup again'}
    return ' by '+$row.Name+' (process '+$row.ProcessId+'). Close it, then run Setup again'
}
function Stop-MagarrFolderServers([string]$ApplicationRoot,[int]$WaitSeconds=30) {
    # Ask for a clean shutdown first. Sonarr and Radarr end their own old process
    # during setup; the same is done here, only for this folder's own server.
    $servers=@(Get-MagarrFolderServers $ApplicationRoot)
    $recorded=Get-MagarrBackgroundProcess $ApplicationRoot
    if($recorded -and $recorded.Id -notin @($servers | Select-Object -ExpandProperty Id)){$servers+=$recorded}
    foreach($process in $servers){
        # An open handle keeps the process number from being given to another program.
        $null=$process.Handle
        try{
            $settings=Get-Content -LiteralPath (Join-Path $ApplicationRoot 'runtime/settings.json') -Raw -ErrorAction Stop | ConvertFrom-Json
            $port=if($settings.port){[int]$settings.port}else{8786}
            $base='http://127.0.0.1:'+$port+(Get-MagarrUrlBase $settings.urlBase)+'/api/v1/'
            $headers=@{Authorization='Bearer '+[IO.File]::ReadAllText((Join-Path $ApplicationRoot 'runtime/api-token')).Trim()}
            $status=Invoke-RestMethod ($base+'system-status') -Headers $headers -TimeoutSec 5
            if([int]$status.processId -eq $process.Id){
                $null=Invoke-RestMethod ($base+'shutdown') -Method Post -ContentType 'application/json' -Body '{}' -Headers $headers -TimeoutSec 5
                $null=$process.WaitForExit($WaitSeconds*1000)
            }
        }catch{}
        if(!$process.HasExited){
            $process.Kill()
            if(!$process.WaitForExit(15000)){throw 'The running Magarr could not be stopped. Restart this PC, then run Setup again.'}
        }
    }
    # The record describes a process that no longer runs. Keep it beside the logs.
    $record=Join-Path $ApplicationRoot 'runtime/background-process.json'
    if(Test-Path -LiteralPath $record){Move-Item -LiteralPath $record -Destination (Join-Path $ApplicationRoot ('runtime/background-stopped-'+[guid]::NewGuid().ToString('N')+'.json'))}
    return $servers.Count
}
function Get-MagarrListenerOwner([string]$ApplicationRoot,[int]$Port) {
    $listeners=@(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter "LocalPort=$Port AND State=2" -ErrorAction Stop)
    if(!$listeners.Count){return $null}
    $owners=@($listeners.OwningProcess | Sort-Object -Unique)
    if($owners.Count -ne 1){return $null}
    $service=Get-MagarrInstalledService $ApplicationRoot
    if($service -and $service.Status -eq 'Running'){
        $hostProcess=Get-CimInstance Win32_Service -Filter "Name='$($service.Name)'" -ErrorAction Stop
        $child=Get-CimInstance Win32_Process -Filter "ProcessId=$($owners[0])" -ErrorAction Stop
        if(!$hostProcess.ProcessId -or $child.ParentProcessId -ne $hostProcess.ProcessId -or $child.Name -ne 'node.exe'){return $null}
    }else{
        # Radarr listens as the logged-in user. A stopped Magarr service stays installed
        # while that user process owns the port.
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
function Get-MagarrServiceStartState($Service) {
    # Read-only. The start mode and last exit code say whether Windows still
    # intends to start this service in the current boot.
    if(!$Service){return [pscustomobject]@{Status='';StartMode='';ExitCode=0}}
    $state=[ordered]@{Status=[string]$Service.Status;StartMode='';ExitCode=0}
    try{
        $row=Get-CimInstance Win32_Service -Filter ("Name='"+$Service.Name+"'") -ErrorAction Stop
        if($row){$state.StartMode=[string]$row.StartMode;$state.ExitCode=[int]$row.ExitCode}
    }catch{
        try{$state.StartMode=[string]$Service.StartType}catch{}
    }
    return [pscustomobject]$state
}
function Get-MagarrUserStartDecision([string]$ServiceStatus,[string]$ServiceStartMode,[int]$ServiceExitCode,[bool]$BackgroundRunning) {
    # One runtime folder has one owner. This decides what a signed-in user's
    # launcher does; it never starts, stops or registers a service.
    #   service    - the Windows service is the app. Open the UI.
    #   background - this user's process is the app. Open the UI.
    #   wait       - Windows is about to start the service, or it is still stopping.
    #                Starting a user copy now would take the runtime lock from it.
    #   user       - nothing owns the folder. Start the user process.
    if($ServiceStatus -in @('Running','StartPending','ContinuePending','Paused','PausePending')){return 'service'}
    if($BackgroundRunning){return 'background'}
    if($ServiceStatus -eq 'StopPending'){return 'wait'}
    # 1077 is ERROR_SERVICE_NEVER_STARTED: an automatic service that Windows has
    # not attempted yet in this boot. A sign-in can get here before the service does.
    if($ServiceStatus -eq 'Stopped' -and $ServiceStartMode -in @('Auto','Automatic') -and $ServiceExitCode -eq 1077){return 'wait'}
    return 'user'
}
function Get-MagarrTrayStep([bool]$Up,[bool]$HostAlive,[bool]$SetupRunning,[int]$Misses,[int]$Gone,[bool]$ScriptChanged,[int]$GoneLimit=24) {
    # What the tray icon does at one look; it looks every five seconds.
    #   show     - Magarr answers.
    #   relaunch - Magarr answers and Setup has replaced the tray script: a new tray takes over.
    #   wait     - no answer at this look. The icon stays for now.
    #   hide     - no answer twice in a row. The icon is hidden; the tray keeps looking.
    #   exit     - nothing has run for two minutes (24 looks) and Setup is not at work. The tray ends.
    # A restart from inside the app and an upgrade both leave a gap with no process at all,
    # so one look without a process never ends the tray.
    if($Up){return [pscustomobject]@{Action=$(if($ScriptChanged){'relaunch'}else{'show'});Misses=0;Gone=0}}
    $Misses++
    if($HostAlive -or $SetupRunning){$Gone=0}else{$Gone++}
    $action=if($Gone -ge $GoneLimit){'exit'}elseif($Misses -ge 2){'hide'}else{'wait'}
    return [pscustomobject]@{Action=$action;Misses=$Misses;Gone=$Gone}
}
function Remove-MagarrFirewallRules([string]$ApplicationRoot) {
    # The inbound rules Magarr's own scripts add: Enable-Lan.ps1 (Magarr LAN TCP <port>),
    # Enable-PublicHttps.ps1 (Magarr HTTPS TCP <port>) and the Relay plugin's passive DCC rule.
    # A rule that names a program is removed only when that program is in this folder.
    # Returns the names of the rules removed.
    $rules=@()
    foreach($name in @('Magarr LAN TCP *','Magarr HTTPS TCP *')){$rules+=@(Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue)}
    $rules+=@(Get-NetFirewallRule -Name 'Relay-XDCC-Passive-DCC' -ErrorAction SilentlyContinue)
    $removed=@()
    foreach($rule in $rules){
        if([string]$rule.DisplayName -notmatch '^(?:Magarr (?:LAN|HTTPS) TCP [0-9]{4,5}|Relay passive DCC transfers)$'){continue}
        $program=[string]($rule | Get-NetFirewallApplicationFilter).Program
        if($program -and $program -ne 'Any' -and !(Test-MagarrPathUnder $program $ApplicationRoot)){continue}
        if([string]$rule.Name -eq 'Relay-XDCC-Passive-DCC' -and (!$program -or $program -eq 'Any')){continue}
        $rule | Remove-NetFirewallRule
        $removed+=[string]$rule.DisplayName
    }
    return $removed
}
function Test-MagarrPdfToolsMissing([string]$ApplicationRoot) {
    # True when the settings point at PDF tools inside this folder that are no longer there.
    # Uninstall removes the tools with the program and keeps the settings, so the next Setup
    # fetches them again. A pdfinfo the user chose somewhere else is never touched.
    $settingsFile=Join-Path $ApplicationRoot 'runtime\settings.json'
    if(!(Test-Path -LiteralPath $settingsFile)){return $false}
    try{$pdfinfo=[string](Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json).pdfinfo}catch{return $false}
    if([string]::IsNullOrWhiteSpace($pdfinfo) -or !(Test-MagarrPathUnder $pdfinfo (Join-Path $ApplicationRoot 'runtime'))){return $false}
    if($pdfinfo -notmatch '(?i)[\\/]runtime[\\/]pdf-tools-[^\\/]+[\\/]'){return $false}
    return !(Test-Path -LiteralPath $pdfinfo)
}
function Get-MagarrUrlBase([string]$Value) {
    if($Value.Length -gt 100 -or ($Value -ne '' -and $Value -notmatch '^/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*$')){throw 'Invalid Magarr URL base.'}
    return $Value
}
function Get-MagarrBackgroundProcess([string]$ApplicationRoot) {
    $recordPath=Join-Path $ApplicationRoot 'runtime/background-process.json'
    if(!(Test-Path -LiteralPath $recordPath)){return $null}
    # The record outlives a restart of the PC, and Windows then gives its process number
    # to another program. A record that no longer matches means nothing is running here.
    try{$record=Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json}catch{return $null}
    $scriptPath=Join-Path $ApplicationRoot 'scripts/start-server.mjs'
    if(!$record -or $record.owner -ne 'Magarr-background-v1' -or !(Test-MagarrSamePath $record.script $scriptPath) -or ($record.processId -as [int]) -le 0){return $null}
    $process=Get-Process -Id ([int]$record.processId) -ErrorAction SilentlyContinue
    if(!$process){return $null}
    try{
        $recordedStart=[DateTime]$record.startedAt
        if($process.StartTime.ToUniversalTime().Ticks -ne $recordedStart.ToUniversalTime().Ticks -or $process.Path -ne $record.executable){return $null}
    }catch{return $null} # Windows does not show another account's process: it is not ours.
    # Executable plus exact creation time identify the recorded process even if Windows
    # has reused a PID. Avoid WMI, which may require unavailable management permissions.
    return $process
}
