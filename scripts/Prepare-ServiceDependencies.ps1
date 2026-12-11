$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $applicationRoot
$settings=Get-Content -LiteralPath 'runtime/settings.json' -Raw | ConvertFrom-Json
$venvConfig=Join-Path $applicationRoot 'runtime/telegram-python/pyvenv.cfg'
$venvText=Get-Content -LiteralPath $venvConfig -Raw
$pythonHome=[regex]::Match($venvText,'(?m)^home = (.+)\r?$').Groups[1].Value.Trim()
if(!$pythonHome -or !(Test-Path -LiteralPath (Join-Path $pythonHome 'python.exe'))){throw 'Configured Python runtime unavailable.'}
$destination=Join-Path $applicationRoot ('runtime/service-dependencies-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $destination | Out-Null
function Copy-VerifiedDependency([string]$Source,[string]$Target){
 New-Item -ItemType Directory -Path $Target | Out-Null
 foreach($file in Get-ChildItem -LiteralPath $Source -Recurse -File){
  if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Dependency contains a linked file; review before copying.'}
  $relative=$file.FullName.Substring($Source.TrimEnd('\').Length+1)
  $copy=Join-Path $Target $relative
  New-Item -ItemType Directory -Path (Split-Path $copy -Parent) -Force | Out-Null
  Copy-Item -LiteralPath $file.FullName -Destination $copy
  if((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash){throw 'Dependency checksum verification failed.'}
 }
}
$pythonTarget=Join-Path $destination 'python'
$pdfTarget=Join-Path $destination 'poppler'
Copy-VerifiedDependency $pythonHome $pythonTarget
Copy-VerifiedDependency (Split-Path $settings.pdfinfo -Parent) $pdfTarget
& (Join-Path $pythonTarget 'python.exe') --version
if($LASTEXITCODE -ne 0){throw 'Copied Python runtime failed.'}
& (Join-Path $pdfTarget 'pdfinfo.exe') -v
if($LASTEXITCODE -ne 0){throw 'Copied PDF inspector failed.'}
$backup=$venvConfig+'.backup-'+[DateTime]::UtcNow.ToString('yyyyMMddHHmmss')
Copy-Item -LiteralPath $venvConfig -Destination $backup
$updated=[regex]::Replace($venvText,'(?m)^home = .*$',('home = '+$pythonTarget))
$updated=[regex]::Replace($updated,'(?m)^executable = .*$',('executable = '+(Join-Path $pythonTarget 'python.exe')))
$updated=[regex]::Replace($updated,'(?m)^command = .*\r?\n?','')
[IO.File]::WriteAllText($venvConfig,$updated,[Text.UTF8Encoding]::new($false))
& (Join-Path $applicationRoot 'runtime/telegram-python/Scripts/python.exe') -c 'import telethon; print("Telegram dependency import passed")'
if($LASTEXITCODE -ne 0){Copy-Item -LiteralPath $backup -Destination $venvConfig -Force;throw 'Telegram dependency check failed; previous configuration restored.'}
$env:MAGARR_SERVICE_PDF=Join-Path $pdfTarget 'pdfinfo.exe'
@'
import {UiSettings} from './src/ui-settings.mjs';
const ui=new UiSettings(process.cwd()),before=await ui.read('settings');
await ui.save({kind:'settings',document:{...before.document,pdfinfo:process.env.MAGARR_SERVICE_PDF},expectedRevision:before.revision});
console.log('Private dependencies copied and verified. Original dependency files and media were not changed.');
'@ | node --input-type=module
if($LASTEXITCODE -ne 0){throw 'PDF configuration save failed.'}
