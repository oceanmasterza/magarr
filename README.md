<p align="center">
  <a href="https://magarr.media/"><img src="https://raw.githubusercontent.com/oceanmasterza/magarr/main/site/img/magarr-icon-96.png" width="96" height="96" alt="Magarr icon"></a>
</p>

# Magarr

Relay (IRC and XDCC) and Telegram downloads are built in and stay off until you enable them under **Settings → Plugins**. The published 0.1.0 beta predates them. [Set up Relay and Telegram](docs/plugins.md).

Magarr is a magazine collection manager for Usenet and BitTorrent users. It monitors RSS feeds for new issues, sends releases to your download client and organizes PDF, EPUB and CBZ files in your library.

Imports are verified copies. Magarr never moves or deletes the original download, removes torrents or stops seeding.

[Website](https://magarr.media/) · [Download](https://magarr.media/#download) · [Wiki](https://magarr.media/wiki/) · [API documentation](https://magarr.media/docs/api/) · [Support](#support)

## Getting Started

1. Download the [Windows x64 beta](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-windows-beta). The installer is **unsigned**. [Verify the SHA-256](https://magarr.media/wiki/installation.html) before running it. Windows SmartScreen may display a warning.
2. Start Magarr, open `http://127.0.0.1:8787` on the same computer and [create a local login](https://magarr.media/wiki/first-login.html). No website account is needed. The published 0.1.0 beta listens on port 8787; installers built from current source listen on port 8786.
3. Add your magazines or enable the optional list under **Settings → Import Lists**. The [public catalogue](https://magarr.media/catalogue/mainstream-v1.json) contains metadata, not magazine files.

Windows is the primary supported platform. The [Linux x64 tarball](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-linux-experimental) is an [experimental manual install](docs/linux-installer.md). The `.deb` is not supported. [Docker Compose](docs/docker-installer.md) builds locally. [NAS archives](docs/nas-installer.md) are experimental, not verified Package Center or App Center packages.

[![Magarr calendar showing downloaded and missing magazine issues](site/img/ui-calendar.png)](https://magarr.media/#features)

## Support

- [Wiki](https://magarr.media/wiki/) and [FAQ](https://magarr.media/wiki/faq.html) — installation, library management and troubleshooting. The same guides are in [docs/user-guide.md](docs/user-guide.md).
- [Forums](https://github.com/oceanmasterza/magarr/discussions) — search answers or post a setup question.
- [Discord](https://magarr.media/wiki/asking-for-help.html#discord) — find the current Magarr invitation and setup help.
- [IRC](https://web.libera.chat/?channels=#magarr) — `#magarr` on Libera.Chat.
- [GitHub Issues](https://github.com/oceanmasterza/magarr/issues) — bugs and feature requests only.

Before [asking for help](https://magarr.media/wiki/asking-for-help.html), remove credentials, tracker URLs, private paths and identifying details from logs and screenshots.

## Features

- Follow upcoming issues in the [calendar](https://magarr.media/wiki/calendar.html) and see what’s missing in [Wanted](https://magarr.media/wiki/wanted.html).
- Scan your library and [identify existing PDFs](docs/identify-library-files.md) in place. Ambiguous matches wait for review.
- Compare releases manually or use quality profiles to choose upgrades and set a cutoff.
- Connect [download clients](https://magarr.media/wiki/download-clients.html) including qBittorrent, Transmission, SABnzbd and NZBGet.
- Queue [Telegram media](https://magarr.media/wiki/telegram.html) and [IRC downloads](https://magarr.media/wiki/irc-downloads.html) for review.

## Contributing

See the [contribution guide](CONTRIBUTING.md) for development setup, [website notes](docs/website.md) for public pages, the [release checklist](docs/beta-checklist.md) for outstanding work and the [changelog](CHANGELOG.md) for what changed. Run `npm ci --ignore-scripts` and `npm test` with Node.js 24.14 or later.

Magarr is licensed under [GPL-3.0-only](LICENSE) and uses [Sonarr’s](https://github.com/Sonarr/Sonarr) Newznab parser. See the [upstream source manifest](assessment/upstream-manifest.json) for source revisions and attribution, and the [third-party notices](THIRD-PARTY-NOTICES.txt). The magazine title database is a separate work under [MITNC-1.0](licenses/MITNC-1.0-title-database.txt). It stays on the Magarr server and is not part of any installer.

<details>
<summary>Library identification, development and pilot reference</summary>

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

### Development references

- [Windows public release plan](docs/windows-public-release.md)
- [Performance and recovery](docs/performance.md)
- [Feasibility assessment](docs/feasibility-assessment.md)
- [MyAnonamouse results and runnable pilot](docs/mam-pilot-results.md)
- [Metadata contract and implementation gates](docs/metadata-contract.md)
- [Windows setup and internal source bundle](docs/windows-setup.md)
- [Linux path smoke evidence](docs/linux-path.md)
- [Website](docs/website.md)
- [Telegram channels, web settings and download controls](docs/telegram.md)
- [Magarr metadata server](docs/metadata-server.md)
- [Title catalogue scripts](docs/catalogue-scripts.md)
- [Pilot catalogue](data/pilot-catalogue.json)
- [Pinned upstream source manifest](assessment/upstream-manifest.json)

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

After [source setup](CONTRIBUTING.md), run `./Start-Magarr.ps1` from PowerShell, then open `http://127.0.0.1:8786` and create your local login. The launcher checks Node 24+, seeds missing catalogue records without replacing edits, and starts the application. Stop with Ctrl+C; this does not stop qBittorrent or seeding.

Local `runtime/settings.json` accepts `port`, an absolute `pdfinfo` executable path, `downloadRoot`, and `libraryRoot`. Environment variables `MAGARR_PORT` and `MAGARR_PDFINFO` override the first two. Defaults place new torrent downloads in `downloads/magazines` and imports in `library`. Roots must be separate absolute directories and cannot overlap application runtime. Restart after edits. Existing jobs retain their recorded paths; changing settings does not move originals or existing imports. SAB's completed-download root still follows its dedicated pilot category.

Create a database backup with `node scripts/backup.mjs create runtime NEW_BACKUP_FOLDER`; restore with `node scripts/backup.mjs restore BACKUP_FOLDER NEW_RESTORE_FOLDER`. Stop the app first for a coordinated snapshot across databases. Restore never overwrites an existing folder and disables restored monitors. These backups exclude magazine payloads, cached torrent/NZB files, local settings and credentials; retain those separately. Inspect restored data before replacing a live runtime.

## Permanent retention enforcement

Never remove any Prowlarr-added torrent from qBittorrent, delete its source files, or stop sharing after import. Preserve torrents indefinitely, including failed/duplicate/upgraded/unmonitored items. `config/pilot-policy.json`, `src/retention.mjs` and the live adapter in `src/clients.mjs` enforce this requirement. The client excludes removal/move/stop endpoints, requires explicit unlimited limits and disables automatic file management on submission. Imports copy from the source; seeded originals are never moved or rewritten.

These scripts have installation-specific paths, not the proposed public application's configuration design. Private live candidates can include credential-bearing download links; they remain in ignored local directories and must never be published. Provider API errors, HTTP errors and empty successful responses remain distinct.

Run `node scripts/audit-imports.mjs` for a read-only checksum and torrent-retention audit of recorded imported jobs. Each run writes a new report under runtime; it fails for missing/changed files, incomplete or non-seed-capable torrents, finite sharing limits, or an empty import set. It does not claim coverage of unrelated downloads.

## Current source audit and metadata coverage

See [arr workflow source audit](docs/arr-workflow-audit.md) for pinned upstream comparisons and remaining gaps. This is not full parity certification. External title discovery uses Pocketmags with a Google Books fallback; neither guarantees all magazines in circulation. Read-only [retailer issue previews](docs/publication-issue-preview.md) retain source provenance and do not automatically create verified issues. Publisher issue sources now include New Scientist and National Geographic, alongside the Raspberry Pi refresher. Edition bindings, reviewed imports and opt-in automatic publisher additions are configured under Settings → Metadata. Pocketmags remains review-only; unavailable sources are explicit.

</details>
