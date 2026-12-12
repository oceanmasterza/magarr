# Magarr agent handoff

**Start here in a new chat.** This file is the entry point. Read it fully, then follow [docs/windows-public-release.md](docs/windows-public-release.md).

## Mission (current phase)

**Windows public beta is live** (`v0.1.0-windows-beta` + https://magarr.media/catalogue/mainstream-v1.json). Continue hardening Windows (signing / clean-VM when owner provides) and finish **Linux** packaging honestly:

1. Keep the Windows download + install + run path working and documented.
2. Keep the mainstream catalogue on **https://magarr.media/** in sync (metadata only—not user library PDFs).
3. Linux: x64 tarball install is deployable (`v0.1.0-linux-experimental` + clean-room / ArrBridge / fixture Newznab smoke). Windows remains the primary supported desktop path. Next is live Newznab E2E (owner credentials), then a supported `.deb`/Docker only if proven. **Do not build or support macOS.**

## Standing rules

- Owner standing approval is in [.cursor/rules/standing-approval.mdc](.cursor/rules/standing-approval.mdc): edit, FTPS publish, commit, and push to `main` without asking. Keep going until finished or a hard gate.
- Never paste secrets into chat. Never commit `deploy.local.json`, `runtime/`, library payloads, download clients credentials, or `assessment/private/`.
- Never delete torrents, stop seeding, move, or modify original media.
- Imports are separate verified copies only.
- Do not fake installer buttons, Discord, donate, wiki, or package links on the site.
- Do not claim Docker or a `.deb` as supported until proven. The Linux x64 tarball install is deployable; Windows remains the primary supported desktop path.
- macOS is permanently out of scope.

## Where things live

| What | Where |
| --- | --- |
| App source | `src/`, `web/`, `scripts/`, `Start-Magarr.ps1` |
| Marketing site | `site/` → publish with `scripts/Publish-Site.ps1` → https://magarr.media/ |
| Site deploy secrets | local `deploy.local.json` (gitignored); template `deploy.local.example.json` |
| Site publish notes | [docs/website.md](docs/website.md) |
| Linux install docs / smoke | [docs/linux-installer.md](docs/linux-installer.md), [docs/linux-path.md](docs/linux-path.md), `scripts/linux-clean-room-smoke.sh` |
| Windows setup (dev/source) | [docs/windows-setup.md](docs/windows-setup.md) |
| Personal beta status | [docs/personal-beta-release.md](docs/personal-beta-release.md) |
| Open beta gates | [docs/beta-checklist.md](docs/beta-checklist.md) |
| Release gate inventory | [assessment/beta-release-gates.json](assessment/beta-release-gates.json) |
| Installer script | [distribution/Magarr.iss](distribution/Magarr.iss), [distribution/README.md](distribution/README.md) |
| GitHub | https://github.com/oceanmasterza/magarr (`main`) |
| Live app (this machine) | http://127.0.0.1:8787/ (do not break seeding/runtime) |
| Node for tests on this host | `runtime/service-node/node.exe` (or PATH after session refresh) |
| Git / gh | `C:\Program Files\Git\cmd\git.exe`, `%LocalAppData%\Programs\gh\gh.exe` |

## Non-goals this phase

- macOS app or download tab as a real product path
- Publishing a Docker Hub/linuxserver image as supported
- Requiring the user to re-approve routine publish/commit/push

## First message for a new chat

Use:

> Read `AGENTS.md` and `docs/windows-public-release.md`. Execute with standing approval. Windows remains the primary supported desktop path. Linux x64 tarball is deployable; live Newznab credentials, signing, and clean-VM remain owner gates. Do not support macOS.
