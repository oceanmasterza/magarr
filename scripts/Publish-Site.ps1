param(
  [string[]]$IncludePath,
  [switch]$Preview
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$site = Join-Path $root 'site'
$files = Get-ChildItem -LiteralPath $site -Recurse -File
if ($PSBoundParameters.ContainsKey('IncludePath')) {
  # Resolve exact paths against the public tree before uploading anything.
  # Preserve caller order so assets can go out before the pages using them.
  $publicFiles = @{}
  foreach ($file in $files) {
    $relative = $file.FullName.Substring($site.Length).TrimStart('\', '/').Replace('\', '/')
    $publicFiles[$relative] = $file
  }
  $files = foreach ($path in $IncludePath) {
    if (!$path -or !$publicFiles.ContainsKey($path)) { throw "Unknown public site path: $path" }
    $publicFiles[$path]
  }
}
if (-not $files) { throw "No public files selected." }
if ($Preview) {
  foreach ($file in $files) {
    $file.FullName.Substring($site.Length).TrimStart('\', '/').Replace('\', '/')
  }
  return
}

$configPath = Join-Path $root 'deploy.local.json'
if (-not (Test-Path -LiteralPath $configPath)) {
  throw "Missing $configPath. Copy deploy.local.example.json and fill in the FTP account from cPanel."
}
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
foreach ($name in @('host', 'username', 'password', 'remotePath')) {
  if ([string]::IsNullOrWhiteSpace([string]$config.$name)) { throw "deploy.local.json needs $name." }
}
$port = 21
if ($config.port) { $port = [int]$config.port }
$curl = Join-Path $env:SystemRoot 'System32\curl.exe'
if (-not (Test-Path -LiteralPath $curl)) { throw "curl.exe is not available." }

function Escape-CurlConfig([string]$Value) {
  return $Value.Replace('\', '\\').Replace('"', '\"')
}

$remoteRoot = ([string]$config.remotePath).Trim()
if (-not $remoteRoot.StartsWith('/')) { $remoteRoot = '/' + $remoteRoot }
$remoteRoot = $remoteRoot.TrimEnd('/')
$curlConfig = Join-Path ([System.IO.Path]::GetTempPath()) ('magarr-ftp-' + [guid]::NewGuid().ToString('n') + '.txt')
$auth = 'user = "{0}:{1}"' -f (Escape-CurlConfig ([string]$config.username)), (Escape-CurlConfig ([string]$config.password))
Set-Content -LiteralPath $curlConfig -Value $auth -Encoding ascii
try {
  foreach ($file in $files) {
    $relative = $file.FullName.Substring($site.Length).TrimStart('\', '/').Replace('\', '/')
    $remote = if ($remoteRoot) { "$remoteRoot/$relative" } else { "/$relative" }
    $url = 'ftp://{0}:{1}{2}' -f $config.host, $port, $remote
    & $curl --config $curlConfig --silent --show-error --fail --ssl-reqd --ftp-pasv --ftp-create-dirs --upload-file $file.FullName $url
    if ($LASTEXITCODE -ne 0) { throw "Upload failed for $relative (curl exit $LASTEXITCODE)." }
    Write-Output "uploaded $relative"
  }
}
finally {
  Remove-Item -LiteralPath $curlConfig -Force -ErrorAction SilentlyContinue
}

if ($config.publicUrl) {
  $page = & $curl --silent --show-error --fail --location --max-time 30 ([string]$config.publicUrl) | Out-String
  if ($LASTEXITCODE -ne 0) { throw "Upload finished, but $($config.publicUrl) did not respond (curl exit $LASTEXITCODE)." }
  if ($page -notmatch 'Magarr') { throw "Upload finished, but $($config.publicUrl) did not return the Magarr page." }
  Write-Output "live $($config.publicUrl)"
}
