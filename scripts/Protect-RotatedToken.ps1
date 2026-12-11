param([Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9-]{36}\.token\.tmp$')][string]$TemporaryName)
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
$root=Split-Path $PSScriptRoot -Parent
$source=Join-Path $root 'runtime/api-token'
$temporary=Join-Path $root ('runtime/connection-secrets/'+$TemporaryName)
foreach($file in @($source,$temporary,(Split-Path $temporary -Parent))){if((Get-Item -LiteralPath $file -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked credential path.'}}
$existing=Get-Acl -LiteralPath $source
if(!$existing.AreAccessRulesProtected){throw 'Existing token ACL is not protected.'}
$acl=[Security.AccessControl.FileSecurity]::new()
$acl.SetOwner([Security.Principal.WindowsIdentity]::GetCurrent().User)
$acl.SetAccessRuleProtection($true,$false)
foreach($rule in $existing.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){
 if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -in @('S-1-1-0','S-1-5-11','S-1-5-32-545')){throw 'Existing token grants broad access.'}
 $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($rule.IdentityReference,$rule.FileSystemRights,$rule.AccessControlType))
}
Set-Acl -LiteralPath $temporary -AclObject $acl
if(!(Get-Acl -LiteralPath $temporary).AreAccessRulesProtected){throw 'Rotated token ACL protection failed.'}
