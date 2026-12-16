param(
    [switch]$AlsoTray,
    [switch]$NoBrowser,
    [int]$ReadyTimeoutSeconds = 45
)
$ErrorActionPreference = 'Stop'
$applicationRoot = Split-Path $PSScriptRoot -Parent
$windowsPowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
Add-Type -AssemblyName System.Windows.Forms
. (Join-Path $PSScriptRoot 'Background-Process.ps1')

function Show-MagarrError([string]$Message) {
    $null = [System.Windows.Forms.MessageBox]::Show(
        $Message,
        'Magarr',
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Warning
    )
}

function Get-MagarrUiUrl {
    $settingsPath = Join-Path $applicationRoot 'runtime\settings.json'
    if (!(Test-Path -LiteralPath $settingsPath)) {
        throw 'Magarr is not configured yet. Re-run the installer or finish setup first.'
    }
    $settings = Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json
    $port = if ($settings.port) { [int]$settings.port } else { 8786 }
    if ($port -lt 1024 -or $port -gt 65535) { throw 'Invalid Magarr port in settings.' }
    $base = Get-MagarrUrlBase ([string]$settings.urlBase)
    return "http://127.0.0.1:$port$base/"
}

function Test-MagarrHttpReady([string]$Url) {
    try {
        $request = [System.Net.HttpWebRequest]::Create($Url)
        $request.Method = 'GET'
        $request.Timeout = 3000
        $request.ReadWriteTimeout = 3000
        $request.AllowAutoRedirect = $true
        $response = $request.GetResponse()
        try {
            $code = [int]$response.StatusCode
            return ($code -ge 200 -and $code -lt 500)
        }
        finally {
            $response.Close()
        }
    }
    catch {
        $web = $_.Exception.InnerException
        if ($web -is [System.Net.WebException] -and $web.Response) {
            $code = [int]$web.Response.StatusCode
            return ($code -ge 200 -and $code -lt 500)
        }
        return $false
    }
}

function Wait-MagarrReady([string]$Url, [int]$Seconds) {
    $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (Test-MagarrHttpReady $Url) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return (Test-MagarrHttpReady $Url)
}

function Start-UserMagarr {
    # A live user process for this folder is already the app. Do not start another.
    try { if (Get-MagarrBackgroundProcess $applicationRoot) { return } } catch {}
    $background = Join-Path $applicationRoot 'scripts\Start-MagarrBackground.ps1'
    if (!(Test-Path -LiteralPath $background)) {
        throw "Magarr is installed at $applicationRoot but its start script is missing. No service was changed."
    }
    # Do not wait for the helper's service-owner probe. The caller watches HTTP.
    $log = Join-Path $applicationRoot ('runtime\open-' + [guid]::NewGuid().ToString('N'))
    $script:userStartLog = $log
    $script:userStart = Start-Process -FilePath $windowsPowerShell -ArgumentList @(
        '-NoProfile','-ExecutionPolicy','Bypass','-File',$background
    ) -WorkingDirectory $applicationRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput ($log + '.stdout.log') -RedirectStandardError ($log + '.stderr.log')
}

function Start-MagarrIfNeeded {
    $service = Get-MagarrInstalledService $applicationRoot
    if ($service -and ($service.Status -eq 'Running' -or $service.Status -eq 'StartPending')) {
        if ($service.Status -ne 'Running') {
            try { $service.WaitForStatus('Running', [TimeSpan]::FromSeconds(70)); return } catch { }
        } else { return }
    }
    if ($service) {
        try {
            Start-Service -Name $service.Name -ErrorAction Stop
            $service.WaitForStatus('Running', [TimeSpan]::FromSeconds(70))
            return
        } catch {
            # The service stays registered. This account cannot start it.
            # Radarr's tray runs as the logged-in user instead of a second service.
        }
    }
    Start-UserMagarr
}

try {
    # Shortcuts in a source checkout open the one registered installation.
    $launchRoot = Get-MagarrLaunchRoot $applicationRoot
    if ($launchRoot) { $applicationRoot = $launchRoot }
    Start-MagarrIfNeeded
    $url = Get-MagarrUiUrl
    if (!(Wait-MagarrReady $url $ReadyTimeoutSeconds)) {
        $detail = ''
        if ($script:userStart -and $script:userStart.HasExited -and $script:userStart.ExitCode -ne 0 -and $script:userStartLog) {
            foreach ($suffix in @('.stderr.log','.stdout.log')) {
                $path = $script:userStartLog + $suffix
                if (Test-Path -LiteralPath $path) { $detail = (Get-Content -LiteralPath $path -Raw -ErrorAction SilentlyContinue) }
                if ($detail) { break }
            }
        }
        throw ("Magarr did not become ready at $url within $ReadyTimeoutSeconds seconds. No service was changed. " + [string]$detail).Trim()
    }
    if (!$NoBrowser) {
        Start-Process $url
    }
    if ($AlsoTray) {
        $trayScript = Join-Path $applicationRoot 'scripts\Start-MagarrTray.ps1'
        if (!(Test-Path -LiteralPath $trayScript)) { $trayScript = Join-Path $PSScriptRoot 'Start-MagarrTray.ps1' }
        Start-Process -FilePath $windowsPowerShell -ArgumentList (
            '-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $trayScript + '"'
        ) -WorkingDirectory $applicationRoot -WindowStyle Hidden
    }
}
catch {
    Show-MagarrError $_.Exception.Message
    exit 1
}
