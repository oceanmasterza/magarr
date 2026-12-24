# Windows public release plan

**Status:** Windows unsigned public beta is published (`v0.1.0-windows-beta`) with mainstream catalogue at https://magarr.media/catalogue/mainstream-v1.json. Linux x64 tarball is deployable/experimental (`v0.1.0-linux-experimental`). Windows remains the primary supported desktop path. **No macOS.**

## Success criteria (Windows)

A stranger on a clean Windows x64 PC can:

1. Open https://magarr.media/ (or GitHub Releases), download a Windows installer (signed preferred; unsigned beta must stay clearly labelled).
2. Install Magarr without needing the source tree.
3. Start Magarr (service or tray/start menu), open the UI, and complete first-run setup.
4. See / search mainstream magazine metadata from the Magarr catalogue pathway (not private library files)—seeded or downloaded from magarr.media.
5. Import remains copy-only; torrent/source paths are never deleted, moved, or unseeded by Magarr.

**Met for unsigned beta:** download link, install path, catalogue URL, honest SmartScreen warning. **Still open:** Authenticode signing, clean-VM/reboot proof (do not reboot the seeding host). Rebuild the same unsigned beta when source changes again.

## What already shipped

- GitHub Release `v0.1.0-windows-beta` → `Magarr-0.1.0-windows-x64-beta.exe`, SHA-256 `67f0e01a54302e87aeb3b3342b88a4859b5c7d4b9c8bd58ef88862600670f624` (checksum on the site Windows tab matches)
- Catalogue JSON: `site/catalogue/mainstream-v1.json` (+ coverage) published on magarr.media
- Fresh installs can use Settings → Import Lists for the Magarr mainstream feed
- Website copy: Windows supported; Linux .tar.gz manual install; macOS not supported

## Remaining Windows work

| Item | Type | Notes |
| --- | --- | --- |
| Code signing | owner-action | SmartScreen-friendly EXE; keep unsigned warnings until then |
| Clean Windows VM + reboot | owner-action / hard-gate | Prefer VM; never reboot the seeding PC to “prove” install |
| Rebuild installer when source drifts | local-doable | `scripts/Build-WindowsInstaller.ps1` (stages source, builds payload, ISCC); record SHA256 |
| Site/GitHub honesty | local-doable | Keep checksums, unsigned labels, no fake links |

## Linux (phase after Windows beta baseline)

- Evidence: [linux-installer.md](linux-installer.md), [linux-path.md](linux-path.md)
- Tarball install is deployable. A local Docker compose file and NAS-style archives were installed in containers; see [docker-installer.md](docker-installer.md) and [nas-installer.md](nas-installer.md). Do not claim a Docker Hub image, Package Center, App Center, or a supported `.deb`.
- Live Newznab E2E needs owner credentials
- Still no macOS

## Hard gates (may require owner)

| Gate | Notes |
| --- | --- |
| Code signing certificate | Needed for signed public EXE |
| Clean Windows VM | Preferred for final acceptance |
| Live Newznab / tracker secrets | Local files only; never paste into chat |

## Preservation & safety

- Never remove torrents, stop seeding, move, or modify originals
- Do not run destructive git unless the owner explicitly orders it
- Do not commit secrets; do not break the live Magarr instance on port 8786

## Local Windows installation and upgrade checks

The public beta above predates the following source changes. A local rebuild has its own hash; it is not a new release.

For a **source service plus stale registration or a divergent ProgramData copy**, follow the [single-service Windows migration and rollback procedure](windows-source-migration.md). Do not run a normal upgrade on that host.

1. Confirm the Windows **Magarr** service image, its child process listening on `8786`, the installed-program entry, shortcuts, and `.magarr-installer\receipt.json` all refer to the same application folder. Check the installed copy's settings for a previously configured port or URL base. Back up the configuration and databases privately and verify the backup before an upgrade.
2. Upgrade that same folder only. An active source checkout with `runtime\settings.json` but no package receipt **cannot** be upgraded in place by Setup. If that checkout owns the Magarr service, Setup leaves the service there and does not register a second one; settings stay in the checkout because a new folder would be an empty library. If the service already points at an installer-managed folder, Setup upgrades that folder instead of staying on the default directory. If the service, shortcuts and receipt disagree, stop before running any installer or uninstaller. Keep the existing service and data intact. A source-to-package migration requires a planned cutover with an administrator and a verified restore; changing the service name or port is not a migration.
3. For a matching installation, use an administrator-approved Setup run with `/NORESTART /LOG="<private log path>"`. Never force-close an existing setup process. The new preflight also runs before Inno writes shortcuts and uninstall registration. Setup reuses an owned service, snapshots databases before replacement, and checks the listener PID, authenticated system status and HTML UI. An upgrade replaces packaged application files, including a script changed after the last install, and leaves configuration, the library, downloads and other user data in place. It copies only the files that differ, removes what the new version no longer has, and deletes its undo copies once the new version has answered; a failed upgrade puts the previous files back and reports the reason. For an unattended run add `/VERYSILENT /SUPPRESSMSGBOXES`; `/TASKS=` may name `service`, `startupshortcut` or `nostartup`, and without one of them an upgrade keeps how the installation starts now.
4. Check the Inno log, `.magarr-installer\setup-*.log`, `runtime\service-*.log`, and `runtime\setup-result.json`. Require a successful exit, a **fresh** `passed` result with the expected `manifestSha256`, and a single owned listener. A service marked Running or a matching `0.1.0` version alone does not identify the build. Review `/api/v1/health` in the running application. Treat all logs as private.

Build and verify without touching the running installation (from the repository root):

```powershell
.\scripts\Verify-BundledRuntimes.ps1
.\scripts\Build-ServiceHost.ps1 -OutputDirectory "$PWD\runtime\service-host-installer-stage"
$build = .\scripts\Build-WindowsInstaller.ps1 -LocalCandidate | ConvertFrom-Json
$build | Format-List
.\scripts\Acceptance-WindowsPayload.ps1 -Payload $build.payloadDir
```

`-LocalCandidate` preserves the existing beta EXE and checksum. Windows source staging uses approved Git-tracked names, current application edits and the pinned bridge project from `HEAD`. It excludes local experimental source trees and checks module imports without starting the app. New application files must be explicitly included in the approved inventory before delivery. Staging walks what the server opens at run time (the import graph of `scripts/start-server.mjs`, the helper scripts and data files it names, the page and every asset `src/api.mjs` serves) and stops with the file name when the inventory lacks one. A new top-level `src/*.mjs` or `web/*` file that the server needs is included before its first commit. A file in a subfolder, a script or a data file needs an entry in `scripts/windows-package-policy.mjs`. Staging also stops when a packaged file contains a company host name or a LAN address. `test/windows-package-runtime.test.mjs` runs the same walk. Use the bundled Node/npm layout and populate the Windows npm cache with the pinned registry archives before building. The isolated `npm ci --offline --ignore-scripts` step does not package the developer's `node_modules`.

The offline acceptance script creates a new target under `output`, initializes empty databases, installs, upgrades, restores, rolls back and retries, then checks the packaged launcher, verification scripts, parser and PDF tools. Add `-PreviousPayload` for a verified earlier release payload and `-CachedPdfArchive` for an existing vendor ZIP (same pinned checksum as a download). Without that ZIP it downloads PDF tools. This check does **not** launch Inno, start the server, bind a port, or register a service.

Keep `candidate.json` next to the local EXE and `.magarr-installer\offline-acceptance.json` in the isolated target private. The first records local build paths, EXE and manifest hashes; the second records each checked inventory and explicitly reports `activated: false`. Neither proves service activation. The installed `Start-Magarr.ps1 -CheckOnly` checks prerequisites without starting anything. `scripts\Test-WindowsInstallation.ps1 -FilesOnly -Target <isolated folder> -Manifest <source-manifest.json> -ExpectedManifestSha256 <recorded hash>` verifies installed bytes and receipt without querying the live service. For a real install use `-StartedUtc` instead of `-FilesOnly`, and `-RequireHealthy` after restore.

Only on a **disposable clean Windows VM**, from elevated 64-bit PowerShell, run `.\scripts\Acceptance-FullInstaller.ps1 -CleanMachine -Installer $build.installer`. This installs and uninstalls the canonical instance, uses `/NORESTART`, and creates machine-wide shortcuts. It refuses existing registrations, shortcuts, services, clients and listeners. The legacy alternate-service acceptance commands are retired. Signing and separate clean-machine reboot verification remain open.

## Quick commands

```powershell
# App tests (from repo root)
node --test test/*.test.mjs

# Publish the website (requires local deploy.local.json)
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Publish-Site.ps1

# GitHub
& "C:\Program Files\Git\cmd\git.exe" status
gh release list -R oceanmasterza/magarr
```

## Related docs

- [AGENTS.md](../AGENTS.md) — chat entry
- [START-HERE.md](../START-HERE.md) — new-chat paste prompt
- [docs/website.md](website.md) — FTPS / magarr.media
- [docs/windows-setup.md](windows-setup.md) — source run on Windows
- [docs/linux-installer.md](linux-installer.md) — Linux packaging
- [.cursor/rules/standing-approval.mdc](../.cursor/rules/standing-approval.mdc)
