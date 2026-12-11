param([string]$ApplicationRoot=(Split-Path $PSScriptRoot -Parent))
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($ApplicationRoot)
. (Join-Path $PSScriptRoot 'Native-Arguments.ps1')
for($current=$root;$current;$current=Split-Path $current -Parent){if((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked application roots are not supported.'};if($current -eq [IO.Path]::GetPathRoot($current)){break}}
New-Item -ItemType Directory -Path (Join-Path $root 'runtime') -Force | Out-Null
if((Get-Item -LiteralPath (Join-Path $root 'runtime') -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked runtime is not supported.'}
$environment=Join-Path $root 'runtime/telegram-python'
$interpreter=Join-Path $environment 'Scripts/python.exe'
$embedded=Join-Path $environment 'python.exe'
if(Test-Path -LiteralPath $environment){
 if((Get-Item -LiteralPath $environment -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked Telegram environment is not supported.'}
 if(!(Test-Path -LiteralPath $interpreter)){$interpreter=$embedded}
 if(!(Test-Path -LiteralPath $interpreter)){throw 'Existing Telegram environment is incomplete; it has been retained.'}
 Invoke-NativeChecked $interpreter @('-I','-c','import telethon, pyaes, pyasn1, rsa; print("Existing Telegram dependencies available")')
 return
}
$pin=Get-Content (Join-Path $PSScriptRoot '../config/telegram-runtime.json') -Raw | ConvertFrom-Json
$cache=Join-Path $root 'runtime/telegram-install-downloads'
New-Item -ItemType Directory -Path $cache -Force | Out-Null
if((Get-Item -LiteralPath $cache -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked dependency cache is not supported.'}
function Download-Verified($Url,$Hash,$Name){
 if($Name -notmatch '^[A-Za-z0-9._-]+$' -or $Hash -notmatch '^[a-f0-9]{64}$'){throw 'Invalid dependency pin.'}
 $uri=[Uri]$Url
 if($uri.Scheme -ne 'https' -or $uri.Host -notin @('www.python.org','files.pythonhosted.org')){throw 'Invalid dependency origin.'}
 $file=Join-Path $cache $Name
 if(!(Test-Path -LiteralPath $file)){Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $file}
 if((Get-Item -LiteralPath $file -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked dependency archive is not supported.'}
 if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Hash){throw 'Dependency checksum mismatch. Archive retained for inspection.'}
 return $file
}
$archive=Download-Verified $pin.python.url $pin.python.sha256 ('python-'+$pin.python.version+'-amd64.zip')
foreach($package in $pin.packages){Download-Verified $package.url $package.sha256 $package.filename | Out-Null}
$stage=Join-Path $root ('runtime/telegram-python-stage-'+[Guid]::NewGuid().ToString())
Expand-Archive -LiteralPath $archive -DestinationPath $stage
Invoke-NativeChecked (Join-Path $stage 'python.exe') @('-I',(Join-Path $PSScriptRoot 'install-telegram-packages.py'),(Join-Path $PSScriptRoot '../config/telegram-runtime.json'),$cache,$stage)
Invoke-NativeChecked (Join-Path $stage 'python.exe') @('-I','-c','import telethon, pyaes, pyasn1, rsa, ssl, sqlite3; print("Private Telegram dependencies verified")')
# Both paths are resolved children of this application runtime; no live environment is replaced.
if((Test-Path -LiteralPath $environment) -or !([IO.Path]::GetFullPath($stage).StartsWith((Join-Path $root 'runtime')+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase))){throw 'Telegram install destination changed.'}
Move-Item -LiteralPath $stage -Destination $environment
Write-Output 'Telegram is ready. Enter your account details in the Magarr Telegram page.'
