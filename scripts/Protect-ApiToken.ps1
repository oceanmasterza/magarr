param([string]$UserAccount,[switch]$Ensure)
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
$root=Split-Path $PSScriptRoot -Parent
$target=Join-Path $root 'runtime/api-token'
if(!(Test-Path -LiteralPath $target -PathType Leaf)){throw 'API token does not exist.'}
$broad=@('S-1-1-0','S-1-5-11','S-1-5-32-545')
$existing=Get-Acl -LiteralPath $target
$broadRules=@($existing.Access | Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -in $broad })
if($Ensure -and $existing.AreAccessRulesProtected -and $broadRules.Count -eq 0){
    Write-Output 'Existing restricted API token permissions verified.'
    exit 0
}
$current=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$identities=@($current,[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
if($UserAccount){$identities+=([System.Security.Principal.NTAccount]::new($UserAccount)).Translate([System.Security.Principal.SecurityIdentifier])}
$acl=[System.Security.AccessControl.FileSecurity]::new()
$acl.SetAccessRuleProtection($true,$false)
foreach($identity in $identities){$acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','Allow'))}
Set-Acl -LiteralPath $target -AclObject $acl
$verified=Get-Acl -LiteralPath $target
if(!$verified.AreAccessRulesProtected){throw 'Token ACL protection failed.'}
foreach($rule in $verified.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -in $broad){throw 'Token still grants broad user access.'}}
Write-Output 'API token permissions restricted and verified.'
