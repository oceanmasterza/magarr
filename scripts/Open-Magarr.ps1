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
    $port = if ($settings.port) { [int]$settings.port } else { 8787 }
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

function Start-MagarrIfNeeded {
    $service = Get-MagarrInstalledService $applicationRoot
    if ($service) {
        if ($service.Status -ne 'Running') {
            try {
                Start-Service -Name $service.Name -ErrorAction Stop
                $service.WaitForStatus('Running', [TimeSpan]::FromSeconds(70))
            }
            catch {
                throw ("Magarr Windows service '$($service.Name)' is installed but not running, and could not be started from this account.`n`nOpen services.msc, start '$($service.Name)', then try again.`n`n$($_.Exception.Message)")
            }
        }
        return
    }
    if (!(Get-MagarrBackgroundProcess $applicationRoot)) {
        & (Join-Path $PSScriptRoot 'Start-MagarrBackground.ps1')
    }
}

try {
    Start-MagarrIfNeeded
    $url = Get-MagarrUiUrl
    if (!(Wait-MagarrReady $url $ReadyTimeoutSeconds)) {
        throw "Magarr did not become ready at $url within $ReadyTimeoutSeconds seconds. Check the Magarr Windows service status and setup log under .magarr-installer."
    }
    if (!$NoBrowser) {
        Start-Process $url
    }
    if ($AlsoTray) {
        Start-Process -FilePath $windowsPowerShell -ArgumentList (
            '-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'Start-MagarrTray.ps1') + '"'
        ) -WorkingDirectory $applicationRoot -WindowStyle Hidden
    }
}
catch {
    Show-MagarrError $_.Exception.Message
    exit 1
}
