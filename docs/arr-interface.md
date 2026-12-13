# Sonarr/Radarr-style interface rebuild

Completed 3 December 2026 for the personal beta. Inspected the installed Sonarr 4.0.20.3014 and Radarr in the existing Chrome profile. Compared library navigation and settings, including Sonarr Calendar, Activity, Wanted, Media Management, Profiles, Quality, Custom Formats, Indexers, Download Clients, Import Lists, Connect, Metadata, Tags, General, UI and System. Reference applications were not changed.

## Implemented

- Dark fixed header, 210px sidebar, contextual submenus, compact typography, toolbar controls and category settings index.
- Magazine poster and actual table views, title/count ordering, filtering and ownership progress. Covers are cached first-page images from verified library copies; publications without a library copy have an explicit title placeholder.
- Publication details with publisher, aliases, cover and issue tables grouped by year, latest dated year first. Unknown dates remain separate. Each year table supports sorting, filtering and pagination.
- Issues, Wanted, Files, release results, acquisition history, cutoff status and backups use compact sortable/filterable/paginated tables. Existing action handlers and review steps remain available.
- Active acquisition queue separated from completed history. Original torrents keep seeding until their seed goal is met. Cutoff Unmet uses the same release-claim baseline as acquisition upgrade decisions; unknown scores explicitly require review.
- Profiles edit in a dialog; Quality focuses on size limits. Media Management has editable roots, naming and remote path mappings. Indexers and Download Clients expose editable connection overrides. General exposes port/PDF inspector configuration. Monitoring and Telegram settings remain editable. UI has browser-local dark/light preferences.
- Settings writes validate before writing, reject stale revisions and back up previous configuration. Process configuration requires a restart through the Windows launcher; profile and monitor edits apply immediately.
- System Status, Tasks and Backups pages. Back up now creates integrity-checked SQLite snapshots using the existing backup implementation. Restore remains an offline operation into a new runtime, so the web page cannot overwrite a running installation.
- Telegram retains its separate channel/media workflow inside the common shell.

## Validation

203 automated tests passed, including settings rejection/atomic-save/revision handling, cover cache isolation and cutoff classification. Existing Chrome checks covered posters, real covers, magazine table, publication/year view, pagination (219 records across nine pages), filtering to 14 PC Gamer rows, sorting, profile dialog/save with unchanged values, rejected overlapping-root form submission, settings categories, queue/history, cutoff view, tasks and a verified five-database backup. Telegram renders within the rebuilt shell. Invalid configuration was rejected without changing runtime settings.

Read-only retention/integrity checks on 3 December passed for all seven recorded pilot torrents (present, complete, unlimited sharing, original hashes unchanged) and all eight imported source/library pairs. No torrent was removed, paused or limited. Covers read library copies and write only to runtime/covers.

## Magazine-specific boundaries

This is the completed interface rebuild for the accepted personal beta, not complete Sonarr feature parity. Television seasons/codecs and movie runtimes have no direct magazine equivalent. Calendar uses known cover-month precision, not invented publication days. Custom-format preferences use the existing preferred/rejected terms and score controls. Existing local service discovery is retained; manually configured credentials can now be entered in the web page and stored in an ACL-protected local credential store. MAGARR_ environment-variable references remain available under Advanced. Indexer membership is managed in Prowlarr. Backups exclude configuration, credentials and media; configuration saves retain their own backup files. PDF remains the supported import format.

The previously accepted pilot limitations, outstanding benchmarks and public-release review remain as documented in beta-checklist.md; this redesign does not close those gates. Source bundles are internal only. Before-change frontend snapshot: tmp/arr-ui-before.

## Second installed-app comparison, 3 December 2026

Compared the installed applications again using their existing Chrome tabs. Read every Sonarr settings category and the corresponding Radarr categories, library/detail, calendar, queue, wanted, history, blocklist, system status, tasks, backup, events and log-file layouts. General settings were inspected by labels only, without collecting API-key values. No reference-app configuration was changed.

### Layout and settings corrections

- Horizontal label/control rows, section headings, bordered collapsible client cards, correctly sized dialogs, monitoring dialogs and advanced credential-reference disclosure.
- Direct API-key/username/password/cookie fields. Credentials are written only after configuration validation, into runtime/connection-secrets with Windows account/SYSTEM/Administrators access. GET settings returns references, never secret values. Existing local discovery and credentials were unchanged. Valid dummy-credential round trips, invalid URLs and stale saves were tested in an isolated folder.
- Separate Custom Formats page for existing preferred/rejected release terms; remote path mappings available in Download Clients; browser-local table density and default page size.
- Library and history columns now include protocol, issue, size and pages. Notifications and metadata history now use tables. Scheduled tasks show status, interval and last/next search timestamps.
- Publication details show editions/monitoring and provide publication/issue search shortcuts plus Expand all. Calendar has previous/next/current-month navigation without inventing precise publication dates.
- System shows saved-job health, measured root-folder disk capacity and application/runtime information.
- Page rendering now rejects superseded requests and explicitly reports readiness; all 27 non-Telegram routes completed without page errors in the existing Chrome tab.

This comparison covers the available personal-beta workflows. Sonarr/Radarr features with no Magarr backend remain outside this interface pass: arbitrary import-list providers, tags/auto-tagging, notification webhooks/scripts, a persistent release blocklist, automatic application updates, and arbitrary raw-log browsing. They are not represented by nonfunctional settings. Existing PDF-only, metadata-coverage, offline-restore and public-release limitations still apply. Source retention intentionally prevents matching the reference apps' removal/move/purge actions.

### Telegram login and integration checks

Replaced the long single page with Media, Channels, Downloads, Discover, Groups and Settings tabs. Saved sessions are checked automatically. Connected accounts show their status with the sign-in form hidden; new sign-ins progress through phone, code and two-step password only when required. Media uses a compact filename/type/size/date table, and filename search supports Enter.

Live verification used the existing enmagazine connection: session restored after application restart with no new code; filename filtering found two Consumer Reports PDFs; re-queueing the existing completed January/February file returned Already completed; indexing one older page added 100 records without queuing old media. The indexed set now contains 200 records, including 98 PDFs. Both pre-existing completed Telegram downloads retained their recorded SHA-256 hashes. Saved-group filtering returned an honest empty result when no indexed files matched.

A single public search for New Scientist returned Telegram requires Premium; the UI displayed that result and made no paid request. Global Telegram search remains subject to Telegram account/access limitations. Fresh phone/code/two-step transitions were regression-tested with an isolated adapter; the live account was not logged out or forced to request a new code.

Final checks: 203 automated tests passed. All seven torrents remained complete and unlimited, with unchanged source hashes; all eight imported source/library pairs passed integrity checks. Two completed Telegram files also passed hash checks. The Magarr browser session remained signed in through restarts. Previously accepted benchmark/public-release gates remain open.
## Parity expansion, 3 December 2026 — installer held

The user explicitly requested no installer rebuild until final parity and additional functionality are agreed. The existing candidate remains unchanged (SHA-256 ad248b8976f3c75c6a12a574c8eca6ee5c23a66f38e5e8ce9b9245ac4375b5da) and is now stale relative to source.

Current source passes 292 tests. Added protocol-specific Prowlarr Usenet sources, bounded opt-in failed-SAB replacement, library checksum rescanning/untracked inventory, verified EPUB/CBZ imports, per-quality-profile automatic download delays, and external TLS certificate/key coverage in encrypted backups. Earlier deployed changes in this pass include free-space reserve, Usenet age/retention, Import Lists, structured logging and date/accessibility preferences.

A source-only candidate contains 267 privacy-audited files. Its regression has 289 passes and two skips for absent native parser runtime; those two pass in the working checkout. No installer or payload was generated. OSV returned no advisories for the 47 exact NuGet/Python packages checked; this does not cover native runtimes or prove application security.

Read-only preservation checks at 19:20–19:21 UTC verified eight original/library pairs and seven complete, unlimited, seed-capable torrents. No downloads, deletions, client configuration changes or original-file changes were made.

The 292-test changes are awaiting a Magarr-only service restart UAC prompt. Browser clicks in the existing Zenon Chrome window were blocked by Windows access denial while that prompt was pending; no new browser/profile/tab was opened. The last confirmed running deployment remains the 19:00 UTC restart. Do not claim the source-only features are browser-accepted until restart and live checks complete.

Full parity remains open: CBR and archive covers, broader discovery adapters, registration of untracked library files, outbound proxy, applying staged restore from the GUI, sidecars, remaining upstream controls and final page-by-page comparison. Final installer lifecycle, clean-VM/reboot, distribution/signing and public-release reviews remain open. See assessment/beta-release-gates.json for the current gate record.
## Further parity and release checks, 3 December 2026

Implemented outbound HTTP/HTTPS proxy configuration (private credentials and bypass hosts), optional magazine JSON/OPF sidecars, explicit registration of existing library documents, CBR inspection and archive-derived covers, GUI queuing of a verified restore for the next startup, combined torrent/Usenet searching, equal-quality protocol preference and tag-scoped delays. Existing library registration is read-only; ordinary imports remain separate copies. Sidecars never overwrite existing differing metadata.

Restore application holds the instance lock before opening databases. It preserves rollback copies and WAL files, invalidates browser sessions, and waits for successful startup before committing its journal. Tests cover write failure, tampered staging and failed-startup rollback. A restore was not applied to the live installation.

Security review found the installed UnRAR 7.20 predates a vendor-reported heap-overflow fix. Magarr now rejects readers older than 7.23. A private official UnRAR 7.30 beta 2 was downloaded and its publisher signature verified (win.rar GmbH); the system WinRAR installation was not changed. The source candidate excludes the external reader. Vendor evidence: https://www.rarlab.com/rarnew.htm. Outbound proxy behavior uses the native Node API documented at https://nodejs.org/download/release/v24.22.1/docs/api/http.html#httpsetglobalproxyfromenvproxyenv; Node minimum is now 24.14.

Working-checkout regression: 304 passes, zero failures/skips. Latest source-only candidate: output/public-source-candidate-1796328799859, 276 privacy-audited files, 300 passes and three expected skips (two native parser tests and external UnRAR). One private tracker test is excluded. Reverified 195 runtime files against pinned vendor archives. The installer remains unchanged at SHA-256 ad248b8976f3c75c6a12a574c8eca6ee5c23a66f38e5e8ce9b9245ac4375b5da.

Live API checks: anonymous 401, authenticated 200 and foreign-origin 403 for proxy, delays, scan, logs and lists. LAN and localhost authentication passed from the host; this is not a second-device test. Telegram restored its authorized session without a new code. Live rescan verified eight library files. Seven torrents remained complete, seed-capable and unlimited; original/import hashes match.

Browser acceptance remains blocked: both available browser-control backends fail to start with CreateProcessWithLogonW failed: 32, including after a kernel reset. No new Chrome window, profile or tab was opened. This is an infrastructure failure, not a request for user approval. Service deployments use the existing authenticated shutdown and configured recovery; the last recovery has a five-minute Windows delay.

These checks do not close final page-by-page visual acceptance, clean-VM/reboot validation, held-out positive matching coverage, corresponding-source/distribution review, signing or final installer lifecycle. The user's installer hold and unspecified additional functionality remain explicit. GitHub and website work stay after these gates.
## Provider and metadata expansion, 3 December 2026

User authorized parallel implementation of the researched additions while retaining the installer hold. Three agents implemented metadata, direct transport/feeds, and discovery adapters; root integrated APIs, navigation, settings, calendar, backup/restore and acceptance checks. No new package dependency was introduced.

Metadata now exposes source/effective values, per-field locks, revision-safe preview/apply and history. ISSN/ISSN-L identifiers are validated, not queried against a subscription database. Confirmed release dates and estimates are separate from cover dates and selectable on the calendar. Archive metadata is candidate evidence; it never turns an upload timestamp into a release date. Optional sidecars and catalogue transfers preserve the new fields.

Direct HTTPS, Pixeldrain and supported MediaFire pages use a public-DNS-pinned transport with redirect validation, credential stripping across origins, deadlines, size/disk limits and cancellation. Files remain staged for explicit issue selection before copy import. Retries start new files and retain partials. Publisher JSON feeds are disabled by default; enabling future-item automation requires a recent preview and confirmation, saves an existing-item baseline, and persists deduplication state. This requires the documented JSON feed shape; arbitrary publisher pages are not feeds.

Discovery includes real Archive search/item metadata, optional local Openbooks search, and configurable Anna's Archive/LibGen manual catalogue search adapters. HTML is parsed into text-only candidate records; challenge/login/layout changes fail visibly. Archive file selection hands a URL to direct-download review in memory without automatically queuing it. No live optional mirror or IRC document transfer was certified. The Archive benchmark returned broad matches for three titles but no independently verified matching precision.

OPDS is opt-in and read-only, serves only verified library copies and requires an existing browser session or bearer header. Registered originals and direct receipt records are excluded. Basic-only readers and ranges remain unsupported. The tests cover corruption and actual Windows junction rejection; file-symlink creation was unavailable on this host.

Validation: 342 workspace tests passed. Source-only candidate output/public-source-candidate-1796330930498 contains 297 privacy-audited files and passes 338 tests, with three expected absent-native-tool skips and one private tracker test excluded. An isolated HTTPS smoke transfer fetched the W3C dummy PDF and verified one PDF page without touching the live queue or library. Fresh preservation checks verified all seven torrent source hashes/unlimited limits and all eight imported source/library pairs.

Remaining: Mega encrypted transfers; direct resume; IRC document transfers; live provider/reader compatibility; broader metadata coverage; final visual/parity acceptance. Browser launcher still fails with CreateProcessWithLogonW failed: 32. Installer checksum remains ad248b8976f3c75c6a12a574c8eca6ee5c23a66f38e5e8ce9b9245ac4375b5da; no installer rebuilt. See assessment/beta-release-gates.json and tmp/provider-live-acceptance.json for deployment result.
