function Get-MagarrInstalledService([string]$ApplicationRoot) {
    $name='Magarr'
    $registration=Join-Path $ApplicationRoot 'runtime/service-registration.json'
    if(Test-Path -LiteralPath $registration){$name=(Get-Content -LiteralPath $registration -Raw | ConvertFrom-Json).name}
    if($name -notmatch '^Magarr(?:-[A-Za-z0-9_-]{1,40})?$'){throw 'Invalid service registration.'}
    $service=Get-Service -Name $name -ErrorAction SilentlyContinue
    if(!$service){return $null}
    $image=(Get-ItemProperty -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Services\'+$name)).ImagePath
    $hostPath=Join-Path $ApplicationRoot 'runtime/service-host/ServiceHost.dll'
    # Windows permits unquoted arguments when the path contains no spaces.
    # Match a complete argument, never a path prefix from another installation.
    $argument='"'+[regex]::Escape($hostPath)+'"'
    if($hostPath -notmatch '\s'){$argument+='|'+[regex]::Escape($hostPath)}
    if($image -notmatch ('(?i)(?:^|\s)(?:'+$argument+')(?:\s|$)')){return $null}
    return $service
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
