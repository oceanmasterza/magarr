$ErrorActionPreference='Stop'
$appRoot=Split-Path $PSScriptRoot -Parent
if($appRoot.StartsWith('\\')){throw 'Run this from the local Magarr backend installation on MediaPC, not its network share.'}
$package=Get-Content -LiteralPath (Join-Path $appRoot 'package.json') -Raw | ConvertFrom-Json
if($package.name -ne 'magarr'){throw 'This is not the Magarr backend folder.'}
$node=Join-Path $appRoot 'runtime/service-node/node.exe'
if(!(Test-Path -LiteralPath $node)){throw 'Bundled Magarr Node runtime not found.'}
Write-Host 'Use the key for GPU Hub project Magarr Covers. Do not enter another project key.'
$secure=Read-Host 'Magarr backend: GPU_HUB_KEY for Magarr Covers (hidden)' -AsSecureString
$pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
 $plain=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
 $plain | & $node (Join-Path $PSScriptRoot 'set-gpu-hub-key.mjs')
 if($LASTEXITCODE -ne 0){throw 'Magarr key setup failed.'}
} finally {
 $plain=$null
 [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
 $secure.Dispose()
}
