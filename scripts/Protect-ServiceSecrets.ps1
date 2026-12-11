param([ValidatePattern('^Magarr(?:-[A-Za-z0-9_-]{1,40})?$')][string]$ServiceName='Magarr')
$ErrorActionPreference='Stop'
$applicationRoot=Split-Path $PSScriptRoot -Parent
$operator=[Security.Principal.WindowsIdentity]::GetCurrent().User
$serviceSid=([Security.Principal.NTAccount]::new('NT SERVICE\'+$ServiceName)).Translate([Security.Principal.SecurityIdentifier])
$identities=@($operator,$serviceSid,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
foreach($name in @('api-token','sessions.sqlite','telegram','connection-secrets')){
 $target=Join-Path $applicationRoot ('runtime/'+$name)
 if(!(Test-Path -LiteralPath $target)){continue}
 $directory=Test-Path -LiteralPath $target -PathType Container
 $acl=if($directory){[Security.AccessControl.DirectorySecurity]::new()}else{[Security.AccessControl.FileSecurity]::new()}
 $acl.SetAccessRuleProtection($true,$false);$acl.SetOwner($operator)
 foreach($identity in $identities){
  $rights=if($identity.Value -eq $serviceSid.Value){'Modify'}else{'FullControl'}
  if($directory){$rule=[Security.AccessControl.FileSystemAccessRule]::new($identity,$rights,'ContainerInherit,ObjectInherit','None','Allow')}
  else{$rule=[Security.AccessControl.FileSystemAccessRule]::new($identity,$rights,'Allow')}
  $acl.AddAccessRule($rule)
 }
 Set-Acl -LiteralPath $target -AclObject $acl
}
Write-Output 'Private state restricted to the operator, Magarr service, SYSTEM and Administrators.'
