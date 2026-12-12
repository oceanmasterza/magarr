# Windows public release plan

**Status:** Windows unsigned public beta published (`v0.1.0-windows-beta`) with mainstream catalogue at https://magarr.media/catalogue/mainstream-v1.json. Linux x64 tarball install is deployable (`v0.1.0-linux-experimental`, clean-room / ArrBridge / fixture Newznab proven). Windows remains the primary supported desktop path. **No macOS.** Signing cert, clean-VM reboot, and live Newznab credentials remain owner gates.

## Success criteria

A stranger on a clean Windows x64 PC can:

1. Open https://magarr.media/ (or GitHub Releases), download a **signed** Windows installer (or clearly labelled unsigned beta with honest risk copy if signing is still gated).
2. Install Magarr without needing the source tree.
3. Start Magarr (service or tray/start menu), open the UI, and complete first-run setup.
4. See / search mainstream magazine metadata from the Magarr catalogue pathway (not private library files)—seeded or downloaded from the magarr.media / release catalogue design.
5. Import remains copy-only; torrent/source paths are never deleted, moved, or unseeded by Magarr.

Until those are true, do not mark Windows “done” and do not start a Linux installer productization pass beyond the existing smoke evidence.

## Ordered work (do in sequence)

### 1. Inventory and unstick holds

- Read [assessment/beta-release-gates.json](../assessment/beta-release-gates.json), [docs/beta-checklist.md](beta-checklist.md), [docs/personal-beta-release.md](personal-beta-release.md), [distribution/README.md](../distribution/README.md).
- **Installer rebuild hold is lifted** for this phase: the owner wants a public downloadable Windows installer. Rebuild when source/deps are ready; keep SHA256 and release notes honest.
- List every remaining gate as: `local-doable` | `owner-action` | `hard-gate`.
- Owner-action examples: code-signing certificate purchase/import, clean VM access, domain DNS already done (magarr.media is live).

### 2. Catalogue / mainstream magazine database

- Confirm how Magarr expects public magazine metadata (JSON lists, ISSN, publishers, covers).
- Produce a **mainstream seed** suitable for beta: popular titles, honest coverage limits in UI/docs.
- Host or attach delivery to **magarr.media** (static JSON under the site root and/or documented release asset)—prefer FTPS publish via `scripts/Publish-Site.ps1` for static assets.
- Wire first-run / settings so the Windows app can fetch or ship that catalogue without requiring the user’s private library.
- Do not upload copyrighted magazine PDFs or private tracker dumps. Metadata + cover art the project already licenses for the site is fine.

### 3. Windows installer productization

- Update [distribution/Magarr.iss](../distribution/Magarr.iss) and build scripts as needed for current `src/` / `web/` / Node runtime packaging.
- Build under `output/` with a clear version. Record SHA256.
- Prefer Authenticode signing when a cert is available; if not, document unsigned beta warning on the site and release notes—do not pretend it is signed.
- Re-run install / service / uninstall acceptance on an isolated path (preserve seeding on the main host). Prefer a clean VM if available; otherwise isolated dirs + document the boundary.
- Publish the artifact to **GitHub Releases** and link it from `site/` download tabs (Windows only as the real path).

### 4. Marketing site + honesty

- Keep https://magarr.media/ in sync via FTPS (`deploy.local.json` local only).
- Windows tab: real download link + checksum + requirements.
- Linux tab: deployable x64 tarball link + honest limits (not a supported `.deb`/Docker image; live Newznab still owner-dependent).
- macOS tab: permanently **out of scope** (not “coming soon”).
- No fake Discord / donate / wiki / Docker Hub links.

### 5. GitHub + docs sync

- Push `main` after meaningful slices (standing approval).
- Update README, personal-beta, distribution README, beta checklist gates as they close.
- Tag a release when the installer is the approved public candidate.

### 6. Linux packaging (in progress after Windows beta)

- Tarball install path is deployable; evidence in [docs/linux-installer.md](linux-installer.md) and [docs/linux-path.md](linux-path.md).
- Live Newznab E2E needs owner credentials. A supported `.deb`/Docker image waits on that proof.
- Still no macOS.

## Hard gates (may require owner)

| Gate | Notes |
| --- | --- |
| Code signing certificate | Needed for SmartScreen-friendly public EXE; owner must supply or approve purchase |
| Clean Windows VM | Preferred for final acceptance; do not reboot the seeding host to “prove” install |
| Secrets | Tracker keys, FTPS password, Telegram—local files only |

If blocked only on signing, still ship an honest unsigned beta with warnings rather than stalling forever—unless the owner says otherwise mid-phase.

## Preservation & safety

- Never remove torrents, stop seeding, move, or modify originals.
- Do not run destructive git (`push --force`, hard reset) unless the owner explicitly orders it.
- Do not commit secrets.
- Do not break the live Magarr instance on port 8787 while packaging.

## Quick commands

```powershell
# App tests (from repo root, with project Node on PATH or runtime/service-node)
node --test tests/*.test.mjs

# Publish marketing site (requires local deploy.local.json)
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Publish-Site.ps1

# GitHub
& "C:\Program Files\Git\cmd\git.exe" status
& "$env:LocalAppData\Programs\gh\bin\gh.exe" release list
```

## Related docs

- [AGENTS.md](../AGENTS.md) — chat entry
- [docs/website.md](website.md) — FTPS / magarr.media
- [docs/windows-setup.md](windows-setup.md) — source run on Windows
- [docs/linux-path.md](linux-path.md) — WSL path smoke (phase 2 input)
- [.cursor/rules/standing-approval.mdc](../.cursor/rules/standing-approval.mdc)
