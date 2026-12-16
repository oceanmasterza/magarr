# Read-only inventory. Do not open any uninstaller, shortcut, setup or app.
function Get-MagarrWindowsInventory([string]$SourceRoot) {
    $id='{BA74FE8D-7301-4473-B130-5A558EA6C678}_is1'
    $registrations=@(foreach($hive in 'HKLM:','HKCU:'){
        foreach($view in 'SOFTWARE','SOFTWARE\WOW6432Node'){
            $key="$hive\$view\Microsoft\Windows\CurrentVersion\Uninstall\$id"
            if(Test-Path -LiteralPath $key -ErrorAction Stop){
                $entry=Get-ItemProperty -LiteralPath $key -ErrorAction Stop
                [pscustomobject]@{Key=$key;Root=([string]$entry.InstallLocation).TrimEnd('\');Uninstaller=([string]$entry.UninstallString).Trim('"')}
            }
        }
    })
    $shortcuts=@(foreach($type in 'CommonDesktopDirectory','DesktopDirectory','CommonPrograms','Programs'){
        $dir=[Environment]::GetFolderPath($type)
        if(!$dir){throw "Cannot resolve Windows shell folder: $type"}
        if($type -like '*Programs'){$dir=Join-Path $dir 'Magarr'}
        foreach($name in 'Magarr.lnk','Magarr Tray.lnk','Uninstall Magarr.lnk'){
            $file=Join-Path $dir $name
            if(Test-Path -LiteralPath $file -ErrorAction Stop){$file}
        }
    })
    $processes=@(Get-Process -ErrorAction Stop)
    [pscustomobject]@{
        Services=@(Get-Service -Name 'Magarr*' -ErrorAction Stop | Select-Object -ExpandProperty Name)
        Registrations=$registrations
        Shortcuts=$shortcuts
        SourceConfigured=(Test-Path -LiteralPath (Join-Path $SourceRoot 'runtime\settings.json') -ErrorAction Stop)
        DefaultRootExists=(Test-Path -LiteralPath (Join-Path $env:ProgramData 'Magarr') -ErrorAction Stop)
        SetupOrApp=@($processes | Where-Object ProcessName -Like 'Magarr*').Count
        DownloadClients=@($processes | Where-Object {$_.ProcessName -match '^(qbittorrent|SABnzbd|transmission.*|nzbget|deluge.*|utorrent|bittorrent)$'}).Count
        Occupied=([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains 8786)
    }
}

function Assert-MagarrCleanMachine($Inventory){
    if($Inventory.Services.Count -or $Inventory.Registrations.Count -or $Inventory.Shortcuts.Count -or
       $Inventory.SourceConfigured -or $Inventory.DefaultRootExists -or $Inventory.SetupOrApp -or
       $Inventory.DownloadClients -or $Inventory.Occupied){
        throw 'Full acceptance refused: existing Magarr state, shortcuts, setup, listener or download clients. Use a disposable clean VM.'
    }
}

function Assert-MagarrRegistration($Inventory,[string]$Target){
    $targetPath=[IO.Path]::GetFullPath($Target).TrimEnd('\')
    if($Inventory.Services.Count -ne 1 -or $Inventory.Services[0] -ne 'Magarr' -or
       $Inventory.Registrations.Count -ne 1 -or $Inventory.Registrations[0].Root -ne $targetPath -or
       $Inventory.Registrations[0].Uninstaller -ne (Join-Path $targetPath 'unins000.exe')){
        throw 'Service and Windows registration do not uniquely identify the expected installation.'
    }
}

function Assert-MagarrShortcuts($Inventory,[string]$Target){
    $shell=New-Object -ComObject WScript.Shell
    $desktop=Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Magarr.lnk'
    $menu=Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Magarr\Magarr.lnk'
    if($desktop -notin $Inventory.Shortcuts -or $menu -notin $Inventory.Shortcuts){throw 'Missing desktop or Start menu entry.'}
    foreach($file in $Inventory.Shortcuts){
        # Reading an existing .lnk never calls Save or executes the target.
        $link=$shell.CreateShortcut($file)
        if((Split-Path $file -Leaf) -eq 'Uninstall Magarr.lnk'){
            if($link.TargetPath -ne (Join-Path $Target 'unins000.exe')){throw 'Mismatched uninstall shortcut.'}
        }else{
            $script=if((Split-Path $file -Leaf) -eq 'Magarr Tray.lnk'){'Start-MagarrTray.ps1'}else{'Open-Magarr.ps1'}
            $expected=Join-Path $Target "scripts\$script"
            if($link.WorkingDirectory -ne $Target -or $link.Arguments -notmatch ('-File\s+"'+[regex]::Escape($expected)+'"(\s|$)')){
                throw 'A Magarr shortcut points to a different installation.'
            }
        }
    }
}
