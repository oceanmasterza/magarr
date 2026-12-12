# Magarr

Windows-first magazine automation (*Arr-style). **macOS is not supported.** The Linux x64 tarball install is deployable; Windows remains the primary supported desktop path.

Website: https://magarr.media/. Source: https://github.com/oceanmasterza/magarr.

**Agents / new chats:** start at [START-HERE.md](START-HERE.md) → [AGENTS.md](AGENTS.md) → [Windows public release plan](docs/windows-public-release.md).

Status: Personal beta accepted on 3 December 2026. Public **unsigned** Windows x64 beta installer: [v0.1.0-windows-beta](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-windows-beta). Mainstream catalogue seed: https://magarr.media/catalogue/mainstream-v1.json. See [personal-beta release notes](docs/personal-beta-release.md), [Windows public release plan](docs/windows-public-release.md), and [completion gates](docs/beta-checklist.md). Linux x64 tarball: [v0.1.0-linux-experimental](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-linux-experimental) ([installer notes](docs/linux-installer.md)). Live Newznab credentials on Linux remain owner-dependent. macOS is out of scope.

- [START-HERE / next chat](START-HERE.md)
- [AGENTS handoff](AGENTS.md)
- [Windows public release plan](docs/windows-public-release.md)
- [Feasibility assessment](docs/feasibility-assessment.md)
- [MyAnonamouse results and runnable pilot](docs/mam-pilot-results.md)
- [Metadata contract and implementation gates](docs/metadata-contract.md)
- [Windows setup and internal source bundle](docs/windows-setup.md)
- [Linux path smoke evidence](docs/linux-path.md)
- [Marketing site publish notes](docs/website.md)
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
