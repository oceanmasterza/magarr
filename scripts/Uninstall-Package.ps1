param([Parameter(Mandatory=$true)][string]$ApplicationRoot)
$ErrorActionPreference='Stop'
$ApplicationRoot=[IO.Path]::GetFullPath($ApplicationRoot)
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
$service=Get-MagarrInstalledService $ApplicationRoot
if($service){
 if($service.Status -ne 'Stopped'){Stop-Service -Name $service.Name;$service.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(120))}
 Invoke-NativeChecked (Join-Path $env:SystemRoot 'System32/sc.exe') @('delete',$service.Name)
}
& (Join-Path $ApplicationRoot 'scripts/Stop-MagarrBackground.ps1')
Invoke-NativeChecked (Join-Path $ApplicationRoot 'runtime/service-node/node.exe') @((Join-Path $ApplicationRoot 'scripts/install-package.mjs'),'uninstall',$ApplicationRoot)
Write-Output 'Magarr application files and its registered service removed. Settings, private runtime, modified files, downloads and library retained.'
