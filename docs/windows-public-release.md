# Windows public release plan

**Status:** Windows unsigned public beta is published (`v0.1.0-windows-beta`) with mainstream catalogue at https://magarr.media/catalogue/mainstream-v1.json. Linux x64 tarball is deployable/experimental (`v0.1.0-linux-experimental`). Windows remains the primary supported desktop path. **No macOS.**

## Success criteria (Windows)

A stranger on a clean Windows x64 PC can:

1. Open https://magarr.media/ (or GitHub Releases), download a Windows installer (signed preferred; unsigned beta must stay clearly labelled).
2. Install Magarr without needing the source tree.
3. Start Magarr (service or tray/start menu), open the UI, and complete first-run setup.
4. See / search mainstream magazine metadata from the Magarr catalogue pathway (not private library files)—seeded or downloaded from magarr.media.
5. Import remains copy-only; torrent/source paths are never deleted, moved, or unseeded by Magarr.

**Met for unsigned beta:** download link, install path, catalogue URL, honest SmartScreen warning. **Still open:** Authenticode signing, clean-VM/reboot proof (do not reboot the seeding host), any post-beta installer rebuild when source changes.

## What already shipped

- GitHub Release `v0.1.0-windows-beta` → `Magarr-0.1.0-windows-x64-beta.exe`, SHA-256 `2e71c8b77968ad522b57a141f73a30f94e221adca093901c894173a2dc9bc0b0` (checksum on the site Windows tab matches)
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
- Do not commit secrets; do not break the live Magarr instance on port 8787

## Quick commands

```powershell
# App tests (from repo root)
node --test tests/*.test.mjs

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
