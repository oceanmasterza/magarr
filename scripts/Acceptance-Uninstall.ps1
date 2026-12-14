param([string]$Payload,[string]$Target)
# Never invoke an uninstaller found under a caller-supplied acceptance folder.
throw 'Retired: uninstall acceptance is confined to Acceptance-FullInstaller.ps1 -CleanMachine on a disposable VM.'
