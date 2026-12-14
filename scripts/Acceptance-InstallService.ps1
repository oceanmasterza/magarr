param([string]$Target)
# Keep old runbooks from launching legacy scripts out of a retained target.
throw 'Retired: alternate Windows service acceptance is unsafe. Run Acceptance-FullInstaller.ps1 -CleanMachine on a disposable VM only.'
