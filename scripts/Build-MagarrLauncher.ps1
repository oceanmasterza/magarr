param([string]$OutputDirectory)
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
if(!$OutputDirectory){$OutputDirectory=Join-Path $applicationRoot 'runtime/launcher'}
# The .NET Framework 4 compiler and run time are part of every supported Windows.
$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(!(Test-Path -LiteralPath $compiler)){throw 'The .NET Framework 4 C# compiler was not found.'}
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$target=Join-Path $OutputDirectory 'Magarr.exe'
& $compiler /nologo /target:winexe /platform:anycpu /optimize+ /warnaserror+ ('/out:'+$target) ('/win32icon:'+(Join-Path $applicationRoot 'distribution/magarr.ico')) /reference:System.Windows.Forms.dll (Join-Path $applicationRoot 'distribution/Launcher.cs')
if($LASTEXITCODE -ne 0){throw 'Building the Magarr launcher failed.'}
Write-Output $target
