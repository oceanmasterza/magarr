# Magarr

Magarr is a magazine collection manager for Usenet and BitTorrent users. It can monitor multiple RSS feeds for new issues of your magazines and will grab, sort, and rename them. It can also be configured to automatically upgrade the quality of files already downloaded when a better quality format becomes available.

Imports are copies. The original torrent keeps seeding until its seed goal is met. macOS is not supported.

## Getting Started

- [Download](https://magarr.media/#download)
- [Installation](https://magarr.media/wiki/installation.html)
- [First login](https://magarr.media/wiki/first-login.html)
- [FAQ](https://magarr.media/wiki/faq.html)
- [API Documentation](https://magarr.media/docs/api/)
- [Website](https://magarr.media/)

## Support

Note: GitHub Issues are for Bugs and Feature Requests Only

- [Wiki](https://magarr.media/wiki/)
- [Forums](https://github.com/oceanmasterza/magarr/discussions)
- [Discord](https://discord.gg/h8zwRg8j) (`#support` for setup help)
- [IRC](https://web.libera.chat/?channels=#magarr) (`#magarr` on Libera)
- [GitHub - Bugs and Feature Requests Only](https://github.com/oceanmasterza/magarr/issues)

No subreddit is open.

## Features

### Current Features

- Supported on Windows. A Linux `.tar.gz` is a manual install. macOS is not supported.
- Can scan your existing library
- Manual search so you can pick any release or to see why a release was not downloaded automatically
- Fully configurable quality profiles
- Download clients: qBittorrent, Transmission, Deluge, rTorrent, Aria2, Flood, SABnzbd, NZBGet, Usenet Blackhole, Download Station, and NZBVortex
- Telegram channel media and IRC downloads, queued by you
- A local web UI
- An import is a verified copy. The original torrent keeps seeding until its seed goal is met

## Contributing

This project exists thanks to all the people who contribute. [Contribute](CONTRIBUTING.md).

Indexer feeds are parsed by Sonarr's Newznab parser. That code is the Sonarr tree in `src/NzbDrone.Core`, under the GPL-3.0. Magazine identity, Telegram, IRC, and the rule that an import is a copy and the original torrent keeps seeding are Magarr's. Do not add a second copy of a job that tree already does.

## Project status

**Agents / new chats:** start at [START-HERE.md](START-HERE.md) → [AGENTS.md](AGENTS.md) → [Windows public release plan](docs/windows-public-release.md).

Status: Personal beta accepted on 3 December 2026. Public **unsigned** Windows x64 beta installer: [v0.1.0-windows-beta](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-windows-beta). Mainstream catalogue seed: https://magarr.media/catalogue/mainstream-v1.json. See [personal-beta release notes](docs/personal-beta-release.md), [Windows public release plan](docs/windows-public-release.md), and [completion gates](docs/beta-checklist.md). Linux x64 tarball: [v0.1.0-linux-experimental](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-linux-experimental) ([installer notes](docs/linux-installer.md)). Live Newznab credentials on Linux remain owner-dependent. macOS is out of scope.

## Identifying PDFs you already have

On **Magazines → Files**, **Refresh & Scan** lists the folder. **Identify untracked files** then matches each PDF and registers it in place. The file is not moved. The issue must already be in the catalogue. A filename on its own is left for review. The same notes are in [Identifying PDFs you already have](docs/identify-library-files.md).

| Step | What you do | What Magarr does |
| --- | --- | --- |
| 1 | Add the magazine and its issues to the catalogue | Keeps the title, cover date, issue number, and any ISBN or ISSN already known |
| 2 | Leave the PDFs in a library folder | Reads them in place |
| 3 | Click **Refresh & Scan** | Lists untracked PDFs. One pass covers up to 10,000 files or 30 minutes |
| 4 | Click **Identify untracked files** | Reads the filename plus the PDF title, ISBN, ISSN, and page count, in batches of 10, until the queue is empty. Click again to stop |
| 5 | Leave a confident match alone | Registers that file. The bytes on disk stay the same |
| 6 | Choose the issue yourself when the row needs review | Leaves that file untracked until you confirm **Register existing file** |

| Evidence | Result |
| --- | --- |
| A valid ISBN matches one issue, and the title does not name a different magazine | Registered |
| The filename and the PDF title, subject, or keywords name the same issue | Registered |
| The filename or the PDF metadata names that issue, and the ISSN agrees on the date or issue number | Registered |
| The filename or the PDF metadata names that issue, and the page count matches a page count already stored for that issue | Registered |
| Only the filename, only the PDF title, or only the page count | Left for review |
| Pack, collection, complete run, or full year | Left for review |
| Page count disagrees, or the ISBN and the title point at different magazines | Left for review |
| Two issues fit equally well, or the PDF cannot be read | Left for review |
| No catalogue issue matches | Unrecognized. Magarr does not create an issue from the filename |

- [START-HERE / next chat](START-HERE.md)
- [Identifying PDFs you already have](docs/identify-library-files.md)
- [AGENTS handoff](AGENTS.md)
- [Windows public release plan](docs/windows-public-release.md)
- [Feasibility assessment](docs/feasibility-assessment.md)
- [MyAnonamouse results and runnable pilot](docs/mam-pilot-results.md)
- [Metadata contract and implementation gates](docs/metadata-contract.md)
- [Windows setup and internal source bundle](docs/windows-setup.md)
- [Linux path smoke evidence](docs/linux-path.md)
- [Website](docs/website.md)
- [Telegram channels, web settings and download controls](docs/telegram.md)
- [Pilot catalogue](data/pilot-catalogue.json)
- [Pinned upstream source manifest](assessment/upstream-manifest.json)

The live pilot uses dedicated download categories and unlimited sharing on all seven pilot torrents. Imports are separately verified copies. Original payloads and torrents are retained indefinitely. Existing Sonarr data was read without modification.

`assessment/private/` contains local evidence and is excluded from version control. Downloaded upstream source excerpts are also excluded; the manifest records exact commits and source links. Never commit credentials, local client configuration or magazine payloads.

## Assessment tools

- `scripts/Inspect-Feasibility.ps1`: local client/API checks; optional pinned upstream source retrieval.
- `scripts/Search-PilotCandidates.ps1`: bounded Prowlarr searches; supports book category filtering.
- `scripts/search-usenet-readonly.mjs`: read-only retrieval of one configured Sonarr indexer and bounded Newznab searches. Uses Node's built-in SQLite module. Requires access to the existing local Sonarr installation and network.
- `scripts/Search-UsenetCandidates.ps1`: API-based variant; deliberately stops when Sonarr returns a masked credential.
- `scripts/Test-MyAnonamouse.ps1`: eleven spaced magazine-category searches through the configured MAM integration.
- `scripts/Check-TorrentRetention.ps1`: read-only check of qBittorrent global limits and current Prowlarr-category limits.

## Run the dry-run prototype

From this directory, run `node scripts/run-pilot.mjs` to process the saved MAM snapshot. Run `node --test "test/*.test.mjs"` for the regression suite (this excludes generated source bundles). Node 24 or later is required. Run `npm ci --ignore-scripts` before starting the application or running the full suite; the Mega adapter uses the pinned `megajs` dependency and its reviewed dependency tree. Results and the SQLite observation catalogue stay in `assessment/private/`.

The prototype never submits downloads. Publisher-verified issues live in `data/verified-issues.json`. Only these records can produce a catalogue match; tracker release names remain evidence, not authoritative issue metadata.

## Local application startup

Run `./Start-Magarr.ps1` from PowerShell, then open `http://127.0.0.1:8787`. Unlock with the local `runtime/api-token` file. The launcher checks Node 24+, seeds missing catalogue records without replacing edits, and starts the application. Stop with Ctrl+C; this does not stop qBittorrent or seeding.

Local `runtime/settings.json` accepts `port`, an absolute `pdfinfo` executable path, `downloadRoot`, and `libraryRoot`. Environment variables `MAGARR_PORT` and `MAGARR_PDFINFO` override the first two. Defaults place new torrent downloads in `downloads/magazines` and imports in `library`. Roots must be separate absolute directories and cannot overlap application runtime. Restart after edits. Existing jobs retain their recorded paths; changing settings does not move originals or existing imports. SAB's completed-download root still follows its dedicated pilot category.

Create a database backup with `node scripts/backup.mjs create runtime NEW_BACKUP_FOLDER`; restore with `node scripts/backup.mjs restore BACKUP_FOLDER NEW_RESTORE_FOLDER`. Stop the app first for a coordinated snapshot across databases. Restore never overwrites an existing folder and disables restored monitors. These backups exclude magazine payloads, cached torrent/NZB files, local settings and credentials; retain those separately. Inspect restored data before replacing a live runtime.

## Permanent retention enforcement

Never remove any Prowlarr-added torrent from qBittorrent, delete its source files, or stop sharing after import. Preserve torrents indefinitely, including failed/duplicate/upgraded/unmonitored items. `config/pilot-policy.json`, `src/retention.mjs` and the live adapter in `src/clients.mjs` enforce this requirement. The client excludes removal/move/stop endpoints, requires explicit unlimited limits and disables automatic file management on submission. Imports copy from the source; seeded originals are never moved or rewritten.

These scripts have installation-specific paths, not the proposed public application's configuration design. Private live candidates can include credential-bearing download links; they remain in ignored local directories and must never be published. Provider API errors, HTTP errors and empty successful responses remain distinct.

Run `node scripts/audit-imports.mjs` for a read-only checksum and torrent-retention audit of recorded imported jobs. Each run writes a new report under runtime; it fails for missing/changed files, incomplete or non-seed-capable torrents, finite sharing limits, or an empty import set. It does not claim coverage of unrelated downloads.

## Current source audit and metadata coverage

See [arr workflow source audit](docs/arr-workflow-audit.md) for pinned upstream comparisons and remaining gaps. This is not full parity certification. External title discovery uses Pocketmags with a Google Books fallback; neither guarantees all magazines in circulation. Read-only [retailer issue previews](docs/publication-issue-preview.md) retain source provenance and do not automatically create verified issues. Publisher issue sources now include New Scientist and National Geographic, alongside the Raspberry Pi refresher. Edition bindings, reviewed imports and opt-in automatic publisher additions are configured under Settings → Metadata. Pocketmags remains review-only; unavailable sources are explicit.

See runtime acceptance reports for deployment evidence. Existing-Chrome visual acceptance remains outstanding because the computer-control runtime cannot start. The earlier “do not rebuild installer” hold is **lifted** for the Windows public-release phase: rebuild when packaging is ready, keep SHA256 and site copy honest, prefer signing when a cert exists. Follow [docs/windows-public-release.md](docs/windows-public-release.md).
