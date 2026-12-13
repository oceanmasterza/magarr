# Magarr agent handoff

**Start here in a new chat.** This file is the entry point. Read it fully, then follow [docs/windows-public-release.md](docs/windows-public-release.md). For Linux packaging details see [docs/linux-installer.md](docs/linux-installer.md).

## Mission (current phase)

**Windows unsigned public beta is live** (`v0.1.0-windows-beta` + https://magarr.media/catalogue/mainstream-v1.json). Next work:

1. Keep the Windows download → install → run path working and documented; close remaining Windows gates when possible (signing / clean-VM need the owner).
2. Keep the mainstream catalogue on **https://magarr.media/** in sync (metadata only—not user library PDFs).
3. Continue **Linux** packaging honestly from the x64 tarball (`v0.1.0-linux-experimental`). A local Docker compose file and NAS-style archives were started in containers; see [docs/docker-installer.md](docs/docker-installer.md) and [docs/nas-installer.md](docs/nas-installer.md). Do not claim a Docker Hub image, Package Center, App Center, or a supported `.deb`. Live Newznab E2E needs owner credentials.
4. **Do not build or support macOS.**

## Parity

Parity means Magarr is the same application as Sonarr, Radarr, Lidarr, and Prowlarr: the same code, the same words, the same website, the same GitHub page, and the same installers.

Before changing Magarr, open their code, their site, and their GitHub and follow that. Use their code when it can do the job. When their page shows a screen, Magarr shows that screen. When their release carries an installer, Magarr's release carries that installer.

A magazine is the difference that stays: issues instead of episodes or movies, PDF, EPUB, and CBZ, publisher catalogues, Telegram, and IRC. An import is a copy. The original torrent keeps seeding until its seed goal is met. Keep a Magarr behavior only for one of those differences, or when that behavior is faster, smaller, or easier to maintain than theirs.

The site is the website. The first slider shows the magazines. Later sliders show the calendar and the other app screens. Support lists Wiki, Forums, Discord, IRC, and GitHub issues, and each one is a real Magarr destination. Every installer they publish is a file on GitHub Releases.

Do not leave one of their slots empty. Do not point Magarr at Sonarr's Discord, wiki, or forum. Do not publish a link that goes nowhere. Do not add a second Windows service or a second port.

## Standing rules

- Owner standing approval is in [.cursor/rules/standing-approval.mdc](.cursor/rules/standing-approval.mdc): edit, FTPS publish, commit, and push to `main` on github.com/oceanmasterza/magarr without asking. Keep going until finished or a hard gate.
- Never paste secrets into chat. Never commit `deploy.local.json`, `runtime/`, library payloads, download-client credentials, or `assessment/private/`.
- Never delete torrents, stop seeding, move, or modify original media.
- Imports are separate verified copies only.
- Wiki, Forums, Discord, IRC, and GitHub issues are real Magarr destinations. Do not point them at Sonarr, and do not publish a link that goes nowhere.
- Do not claim a Docker Hub image, Package Center, App Center, or a supported `.deb`. Windows remains the primary supported desktop path.
- macOS is permanently out of scope.

## Where things live

| What | Where |
| --- | --- |
| App source | `src/`, `web/`, `scripts/`, `Start-Magarr.ps1` |
| Website | `site/` → `scripts/Publish-Site.ps1` → https://magarr.media/ |
| Mainstream catalogue (public) | `site/catalogue/mainstream-v1.json` (and coverage) |
| Site deploy secrets | local `deploy.local.json` (gitignored); template `deploy.local.example.json` |
| Site publish notes | [docs/website.md](docs/website.md) |
| Windows release plan | [docs/windows-public-release.md](docs/windows-public-release.md) |
| First login (no cloud account) | [docs/first-login.md](docs/first-login.md) |
| Linux install docs / smoke | [docs/linux-installer.md](docs/linux-installer.md), [docs/linux-path.md](docs/linux-path.md) |
| Windows setup (dev/source) | [docs/windows-setup.md](docs/windows-setup.md) |
| Personal beta status | [docs/personal-beta-release.md](docs/personal-beta-release.md) |
| Open beta gates | [docs/beta-checklist.md](docs/beta-checklist.md) |
| Release gate inventory | [assessment/beta-release-gates.json](assessment/beta-release-gates.json) |
| Windows installer | [distribution/Magarr.iss](distribution/Magarr.iss), [distribution/README.md](distribution/README.md) |
| GitHub | https://github.com/oceanmasterza/magarr (`main`) |
| Releases | https://github.com/oceanmasterza/magarr/releases |
| Live app (this machine) | http://127.0.0.1:8787/ (do not break seeding/runtime) |
| Node for tests on this host | `runtime/service-node/node.exe` (or PATH after session refresh) |
| Git | `C:\Program Files\Git\cmd\git.exe` |
| gh CLI | `C:\Users\xpeadmin\AppData\Local\Programs\gh\gh.exe` |
| Push/fetch remote | Use **`github`** (`https://github.com/oceanmasterza/magarr.git`) with `gh auth git-credential`. Do **not** `git push origin` / `git fetch origin` — `origin` points at `origin.cursor.com` and pops a Windows username/password dialog that is **not** Magarr. Cancel that dialog; it is Cursor Origin git auth, unrelated to the Magarr app login. |

## Non-goals

- macOS app or download tab as a real product path
- Publishing a Docker Hub/linuxserver image as supported before proof
- Requiring the user to re-approve routine publish/commit/push
- Rebooting or disrupting the seeding host to prove installers

## First message for a new chat

Use the paste block in [START-HERE.md](START-HERE.md).
