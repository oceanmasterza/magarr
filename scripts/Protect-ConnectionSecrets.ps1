param([string]$UserAccount)
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
$root=Split-Path $PSScriptRoot -Parent
$target=Join-Path $root 'runtime/connection-secrets'
if(!(Test-Path -LiteralPath $target -PathType Container)){throw 'Connection credentials private directory missing.'}
$current=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$identities=@($current,[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
if($UserAccount){$identities+=([System.Security.Principal.NTAccount]::new($UserAccount)).Translate([System.Security.Principal.SecurityIdentifier])}
. (Join-Path $PSScriptRoot 'Background-Process.ps1')
$registeredService=Get-MagarrInstalledService $root
if($registeredService){try{$identities+=([System.Security.Principal.NTAccount]::new('NT SERVICE\'+$registeredService.Name)).Translate([System.Security.Principal.SecurityIdentifier])}catch [System.Security.Principal.IdentityNotMappedException]{}}
$existing=Get-Acl -LiteralPath $target
$owner=([System.Security.Principal.NTAccount]::new($existing.Owner)).Translate([System.Security.Principal.SecurityIdentifier])
$allowed=@($identities.Value)+@($owner.Value)
$unexpected=@($existing.Access | Where-Object {$_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -notin $allowed})
if($existing.AreAccessRulesProtected -and !$unexpected.Count){exit 0}
$acl=[System.Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true,$false)
foreach($identity in $identities){$acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
Set-Acl -LiteralPath $target -AclObject $acl
$verified=Get-Acl -LiteralPath $target
if(!$verified.AreAccessRulesProtected){throw 'Connection credentials ACL protection failed.'}
foreach($rule in $verified.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -notin $identities.Value){throw 'Unexpected Connection credentials directory access.'}}

