# Prepares the Magarr metadata server on this PC and writes the address file that
# the Windows installer is built with. Does not need elevation and opens no port.
#   -Address      the addresses apps may use, tried together: LAN address, public IP, or a name
#   -GpuHubUrl    the GPU Hub address; leave out to keep the saved one
param(
    [Parameter(Mandatory)][string[]]$Address,
    [ValidateRange(1024,65535)][int]$Port = 8790,
    [string]$GpuHubUrl,
    [switch]$NewCertificate
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$directory = Join-Path $root 'runtime\metadata-server'
$utf8 = New-Object Text.UTF8Encoding $false
$Address = @($Address | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
foreach ($item in $Address) { if ($item -notmatch '^[A-Za-z0-9.-]{1,253}$') { throw "Not an address: $item" } }
# An app reads at most five addresses and refuses a longer list.
if ($Address.Count -lt 1 -or $Address.Count -gt 5) { throw 'Give one to five addresses.' }

if (!(Test-Path -LiteralPath $directory)) {
    New-Item -ItemType Directory -Path $directory | Out-Null
    # Private: this account, administrators and the system only.
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & "$env:SystemRoot\System32\icacls.exe" $directory /inheritance:r /grant:r "*${me}:(OI)(CI)F" '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not protect the metadata server folder.' }
}

$key = Join-Path $directory 'server-key.pem'
$cert = Join-Path $directory 'server-cert.pem'
if ($NewCertificate -or !(Test-Path -LiteralPath $key) -or !(Test-Path -LiteralPath $cert)) {
    $openssl = Join-Path $env:ProgramFiles 'Git\usr\bin\openssl.exe'
    if (!(Test-Path -LiteralPath $openssl)) { throw 'OpenSSL from Git for Windows is needed to create the certificate.' }
    # Apps trust this exact certificate, not a name, so changing the address later does not need a new one.
    $request = Join-Path $directory 'certificate.cnf'
    [IO.File]::WriteAllText($request, "[req]`ndistinguished_name=dn`nx509_extensions=ext`nprompt=no`n[dn]`nCN=Magarr metadata server`n[ext]`nbasicConstraints=critical,CA:TRUE`nsubjectAltName=DNS:magarr-metadata`n", $utf8)
    $ErrorActionPreference = 'Continue'
    & $openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -sha256 -days 3650 -config $request -keyout $key -out $cert 2>$null
    $created = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    Remove-Item -LiteralPath $request -Force
    if ($created -ne 0) { throw 'The certificate could not be created.' }
}

$settingsFile = Join-Path $directory 'settings.json'
$settings = [ordered]@{ port = $Port; bindAddress = '0.0.0.0'; gpuHubUrl = '' }
if (Test-Path -LiteralPath $settingsFile) {
    $saved = Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json
    foreach ($property in $saved.PSObject.Properties) { $settings[$property.Name] = $property.Value }
    $settings.port = $Port
}
if ($GpuHubUrl) {
    if ($GpuHubUrl -notmatch '^https://[A-Za-z0-9.-]+(:\d{1,5})?/?$') { throw 'The GPU Hub address must be https.' }
    $settings.gpuHubUrl = $GpuHubUrl.TrimEnd('/')
}
[IO.File]::WriteAllText($settingsFile, ($settings | ConvertTo-Json -Depth 5), $utf8)

# Public part only: the addresses and the certificate. Ignored by Git.
$client = [ordered]@{ schemaVersion = 1; urls = @($Address | ForEach-Object { "https://${_}:$Port" }); certificate = ([IO.File]::ReadAllText($cert) -replace "`r`n", "`n") }
[IO.File]::WriteAllText((Join-Path $root 'config\metadata-server.json'), ($client | ConvertTo-Json -Depth 5), $utf8)
"Metadata server prepared on port $Port. Apps will use: $($client.urls -join ', ')"
