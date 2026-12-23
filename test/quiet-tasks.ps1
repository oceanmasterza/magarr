Import-Module ScheduledTasks -ErrorAction Stop
$ErrorActionPreference='Stop'
$root=Join-Path $env:TEMP ("Magarr quiet test "+[guid]::NewGuid())
New-Item -ItemType Directory $root | Out-Null
$original=$env:ProgramFiles
try {
    $env:ProgramFiles=$root
    $changes=@{}
    function Get-ScheduledTask($TaskPath) { $fixtures }
    function Set-ScheduledTask($TaskName,$TaskPath,$Action) { $changes[$TaskName]=$Action }
    $fixtures=foreach($name in 'Magarr Discovery Helpers','Relay Source Backup','Unrelated') {
        $file=if($name -like 'Magarr*'){'Start-DiscoveryHelpers.ps1'}else{'Backup-Source.ps1'}
        $path=Join-Path $root $file
        'exit 37' | Set-Content $path
        [pscustomobject]@{TaskName=$name;Principal=@{LogonType='Interactive';RunLevel='Limited'}
            Actions=@(New-ScheduledTaskAction -Execute powershell.exe -WorkingDirectory $root -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$path+'"'))}
    }
    $migration=Join-Path $PSScriptRoot '..\distribution\QuietTasks.ps1'
    & $migration
    if($changes.Count -ne 2 -or $changes.ContainsKey('Unrelated')) {throw 'Wrong tasks'}
    foreach($fixture in $fixtures[0..1]){
        $action=$changes[$fixture.TaskName]
        if($action.WorkingDirectory -ne $root){throw 'Working directory lost'}
        $p=Start-Process -FilePath $action.Execute -ArgumentList $action.Arguments -Wait -PassThru -WindowStyle Hidden
        if($p.ExitCode -ne 37){throw "Exit code $($p.ExitCode)"}
        $fixture.Actions=@($action)
    }
    $changes.Clear()
    & $migration
    if($changes.Count){throw 'Repeated migration'}
    'Quiet task tests passed'
} finally {
    $env:ProgramFiles=$original
    if((Split-Path $root -Parent) -eq $env:TEMP -and (Split-Path $root -Leaf) -like 'Magarr quiet test *'){Remove-Item -LiteralPath $root -Recurse -Force}
}
