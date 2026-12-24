# Windows: move a source service to an installer-managed folder

This is an **administrator maintenance-window procedure**, not a completed migration. It needs a rebuild containing the prepared-service checks and a rehearsal on a disposable VM. The public unsigned beta and earlier candidates cannot perform this handoff. Do not run `Acceptance-FullInstaller.ps1` on the host.

The December 14 preflight found three unrelated states:

- `C:\Dev\Magarr` owns the running `Magarr` service on 8786. Its `runtime` is authoritative. It has no installer receipt and is **never** a Setup destination.
- Windows registration and public shortcuts pointed to `C:\Dev\Magarr\output\installer-acceptance-1797212349787`. That attempt failed on a busy 18787. Its receipt is not evidence of a running installation.
- `C:\ProgramData\Magarr` has a separate receipt with local changes to `Start-Magarr.ps1`, `scripts\Start-MagarrBackground.ps1`, `scripts\Start-MagarrTray.ps1`, `scripts\upgrade-state.mjs` and `assets\magarr.ico`. Preserve it as-is. Do not reset its hashes, merge it with the live databases, or run its uninstaller.

The plan uses an **empty new folder** (`C:\Program Files\Magarr`), the **same** `NT SERVICE\Magarr` account and service, and port **8786**. No second service, alternate listener, media move, download-client action, uninstall or reboot is needed. Stop on any discrepancy. Never force a process to exit.

## 1. Resolve the old setup and verify the baseline

Only the interactive administrator should acknowledge the failed Setup message and let that instance finish normally. Do not click Retry, launch from an old shortcut, or start another installer. Wait for both Setup processes to exit. Windows may roll back registration or shortcuts when that happens; **inventory again**. If it is still working or stuck, defer the cutover.

From 64-bit PowerShell at the primary checkout (these checks are read-only):

```powershell
$ErrorActionPreference = 'Stop'
$src = 'C:\Dev\Magarr'
$dest = 'C:\Program Files\Magarr'
$stale = "$src\output\installer-acceptance-1797212349787"
Set-Location -LiteralPath $src
. .\scripts\Windows-InstallState.ps1
. .\scripts\Background-Process.ps1
. .\scripts\Native-Arguments.ps1
$before = Get-MagarrWindowsInventory $src
$before | Format-List
$old = Get-CimInstance Win32_Service -Filter "Name='Magarr'"
if ($before.SetupOrApp -or $before.Services.Count -ne 1 -or
    $old.StartName -ne 'NT SERVICE\Magarr' -or $old.StartMode -ne 'Auto' -or
    $old.State -ne 'Running' -or !(Get-MagarrInstalledService $src) -or
    !(Test-MagarrReady $src 8786 '' -RequireHealthy) -or (Test-Path -LiteralPath $dest)) {
    throw 'Unexpected setup, ownership, health, or destination. Do not proceed.'
}
```

Record the qBittorrent and SABnzbd PIDs and activity, effective library/download and Telegram paths, publication/issue counts, root assignments, queue and monitor settings. Record any service-specific recovery or delayed-start settings. Keep all evidence **private**. Do not grant broad ACLs to an existing library or download tree. The same service SID must already have the required access.

## 2. Prepare a rollback point before changing registration

1. Use the finished build from [the Windows release procedure](windows-public-release.md#local-windows-installation-and-upgrade-checks). Copy the local `candidate.json` generated beside the EXE to a folder readable only by the administrator and SYSTEM, outside the checkout, app and media trees. Keep the EXE and reference payload available at the recorded paths. Record both hashes independently. Verify them again on the host. Ensure the PDF tools download is reachable. Install optional Telegram support only if used.
2. Freeze Magarr edits and acquisitions. Wait for imports, restores and transfers to settle; leave torrents seeding and clients running. Save the **existing effective absolute paths** in Settings → Media Management if defaults were implicit, or they will resolve against the new folder. Do not reorganize files. Disable Magarr monitoring, scheduled imports, RSS and library watching for the transition, recording the old choices. Keep any existing PDF/UnRAR paths readable through restore.
3. In the live source UI, System → Backup → **Encrypted Backup**, save the `.magarr` file privately and store its password separately. **Restore Backup → Check Backup** on the source checks it; never click **Restore** on the source. A database-only snapshot is insufficient. Preserve all three original folders and the separate ProgramData backup. Keep the source binaries and dependencies unchanged for rollback.
4. In elevated PowerShell repeat step 1. Set `$safe` to the verified private recovery directory, load `$build = Get-Content -LiteralPath "$safe\candidate.json" -Raw | ConvertFrom-Json`, and save `$old | Select-Object PathName,StartMode,StartName | Export-Clixml "$safe\original-service.xml"`. Save `$before` as CLIXML too. Confirm the service image points only to the original source; **never print credentials or copy secret files into the package**.
5. If a registration remains, require one HKLM 64-bit entry with the exact ID below, `InstallLocation` equal to `$stale`, `UninstallString` equal to its `unins000.exe`, no successful `runtime\setup-result.json`, no active instance and no user data there. Verify every affected link in Properties points only to `$stale`. If another root is registered, stop for reconciliation. Export **only** that confirmed stale key with Registry Editor to `$safe\failed-acceptance.reg`. After verifying the export, remove **only that stale uninstall entry** in Registry Editor; never touch `SYSTEM\CurrentControlSet\Services` or execute an uninstaller. Archive only the confirmed stale `.lnk` files to `$safe`, recording original paths. Do not remove application files or a whole Start menu group. If Setup already cleaned up, skip the absent entries. Repeat the inventory and require zero registrations and shortcuts before proceeding.

```text
HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{BA74FE8D-7301-4473-B130-5A558EA6C678}_is1
```

## 3. Administrator cutover

Use the same elevated shell. This is the start of Magarr-only downtime. Recheck ownership immediately before stopping. If there is any pending Magarr job or changed client state, defer. The normal service stop asks its own child for graceful shutdown. A timeout is a stop condition, not permission to kill it.

```powershell
$manifest = Join-Path $build.payloadDir 'source-manifest.json'
if ((Get-FileHash $build.installer).Hash -ne $build.sha256 -or
    (Get-FileHash $manifest).Hash -ne $build.manifestSha256) { throw 'Wrong build' }
$now = Get-MagarrWindowsInventory $src
if ($now.Registrations.Count -or $now.Shortcuts.Count -or $now.SetupOrApp -or
    $now.Services.Count -ne 1 -or !(Get-MagarrInstalledService $src) -or
    !(Test-MagarrReady $src 8786 '' -RequireHealthy) -or (Test-Path $dest)) { throw 'State changed' }
Stop-Service -Name Magarr
(Get-Service Magarr).WaitForStatus('Stopped',[timespan]::FromMinutes(2))
if ((Get-MagarrWindowsInventory $src).Occupied) { throw '8786 still occupied' }
```

While stopped, take a final private offline snapshot of the source settings, connections, protected stores and databases including SQLite sidecars. Preserve ACLs. Do not copy the whole working runtime into the new app. `runtime\magazine-catalogue.sqlite` is **not in the encrypted backup**: take a consistent standalone copy with SQLite backup and verify it, if present. Use a fresh output name; never overwrite an earlier backup.

```powershell
if (Test-Path .\runtime\magazine-catalogue.sqlite) {
    $catalogue = "$safe\source-catalogue.sqlite"
    if (Test-Path $catalogue) { throw 'Choose a new recovery location' }
    & .\runtime\service-node\node.exe --input-type=module -e "import {DatabaseSync,backup} from 'node:sqlite';const s=new DatabaseSync('runtime/magazine-catalogue.sqlite',{readOnly:true});await backup(s,process.argv[1]);s.close();const d=new DatabaseSync(process.argv[1],{readOnly:true});if(d.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Catalogue integrity');d.close()" $catalogue
    if ($LASTEXITCODE) { throw 'Catalogue backup failed' }
}
```

Keep the service stopped and temporarily Manual. The following changes **only** its binary command and start mode through Service Control Manager. Do not start it until Setup has provided the files and ACLs. Setup verifies the exact quoted command, service identity, stopped state and empty target twice. It provisions the new directory, then starts that existing service. No new registration is created in SCM.

```powershell
$sc = "$env:SystemRoot\System32\sc.exe"
Invoke-NativeChecked $sc @('config','Magarr','start=','demand','binPath=',(Get-MagarrServiceImage $dest))
Assert-MagarrPreparedService $dest
$started = [datetime]::UtcNow
$started.ToString('o') | Set-Content -LiteralPath "$safe\started.txt"
Invoke-NativeChecked $build.installer @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',
    "/DIR=$dest",'/TASKS=service,desktopicon',"/LOG=$safe\setup.log")
$verify = @{Target=$dest;Manifest=$manifest;ExpectedManifestSha256=$build.manifestSha256;StartedUtc=$started}
.\scripts\Test-WindowsInstallation.ps1 @verify
```

If Telegram was required, append `,telegram` to `/TASKS` **before** running Setup. Inspect the private Inno log, `.magarr-installer\setup-*.log`, `runtime\service-*.log` and `runtime\setup-result.json`. On any failure use rollback below; do not try another destination while the service is bound to this one.

## 4. Restore and accept

1. Open `http://127.0.0.1:8786/` in a private browser window. Complete temporary local first-run login. Record the fresh PDF inspector path. In **System → Backups** verify and stage the source `.magarr` file, then **Apply verified restore at next restart**. This must be the **new** installed instance. Do not stage a ProgramData backup instead.
2. Within 24 hours, verify `Get-MagarrInstalledService $dest` and stop only Magarr as in step 3. If separately backed up, archive the **new empty target's** catalogue database and `-wal`/`-shm` files together in a separate recovery subfolder while stopped. Copy the verified standalone catalogue into `$dest\runtime\magazine-catalogue.sqlite` as a new file inheriting the destination ACL; compare SHA-256. Do not copy source WAL files over that standalone backup.
3. `Start-Service Magarr`; wait for Running. Check `runtime\connection-secrets\restore-journal.json` privately for `state=applied` and `healthyAt`. Sign in with the restored credentials. Sessions are intentionally cleared. Restore starts on loopback with monitoring and several integrations disabled; this does not guarantee every background task is disabled. Verify root assignments and counts, queue history, client configurations, Telegram paths, credentials and PDF tools. Update the PDF inspector to the **new** copy, then restart only Magarr if required. Do not replay failed downloads or reorganize media.
4. Run `.\scripts\Test-WindowsInstallation.ps1 @verify -RequireHealthy`. Require all installed hashes, a fresh result, both shortcuts, the uninstall entry, one matching service and child, only 8786, HTTP/UI status and healthy API. Check both clients are still running and seeding is unchanged. Review any warnings before proceeding. Restore Automatic start with `Set-Service Magarr -StartupType Automatic`, repeat verification and require `StartMode=Auto`. Restore only reviewed automation/network choices. Keep old directories and recovery evidence; never start the source simultaneously.

## Rollback without uninstalling

If no service command was changed, leave the original service alone or restart it if already cleanly stopped. Otherwise first let Setup exit normally. If the destination service is running, check its exact command and ownership, then gracefully stop **only** that instance. Require the sole service to be Stopped, its current command to equal the prepared image, and port 8786 free. Preserve all failed files/logs. From the original checkout reload the helpers from step 1 and use the trusted saved command:

```powershell
$saved = Import-Clixml "$safe\original-service.xml"
$current = Get-CimInstance Win32_Service -Filter "Name='Magarr'"
if ($current.State -ne 'Stopped' -or $current.PathName -ne (Get-MagarrServiceImage $dest) -or
    $current.StartName -ne $saved.StartName -or $saved.StartMode -ne 'Auto' -or
    (Get-MagarrWindowsInventory $src).Occupied) { throw 'Unexpected rollback state' }
Invoke-NativeChecked "$env:SystemRoot\System32\sc.exe" @('config','Magarr','binPath=',$saved.PathName,'start=','auto')
if (!(Get-MagarrInstalledService $src)) { throw 'Source ownership was not restored' }
Start-Service Magarr
(Get-Service Magarr).WaitForStatus('Running',[timespan]::FromSeconds(90))
if (!(Test-MagarrReady $src 8786 '' -RequireHealthy)) { throw 'Inspect source service logs' }
```

Archive new registration/shortcuts only after verifying they belong exclusively to the failed destination, using the same narrow procedure as step 2. Do **not** reactivate the broken acceptance shortcuts or import the stale registration. Confirm restored source counts and unchanged client PIDs/activity before resuming prior Magarr settings. Do not overwrite the preserved source databases with partially migrated state. If the destination already accepted new work, reconcile it separately before resuming automation.
