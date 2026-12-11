# Metadata contract: evolving beta


## Persistent cache and archive continuation (4 December 2026)

Metadata source settings now include a SQLite-backed cache, configurable positive/negative TTL and quota cooldown. Normalized searches and pages survive app restarts; simultaneous duplicate requests coalesce. Google volume records and fetched archive pages remain stored. Explicit connection tests contact providers; explicit archive restart rechecks its pages. Source data never includes the Google key. Encrypted backups retain the cache.

Completed edition bindings stop current/history metadata calls. An edition with recorded checksum-verified imported copies of every known issue is also skipped by default. Follow new issues is a separate explicit option. Broad title discovery can still find other magazines; exact completed-title searches use local metadata. Download-client status reconciliation is not frozen by metadata caching.

HistoryExtra is available through its canonical publisher page, with its former BBC History title preserved. The Economist currently uses an accessible Newsstand retailer record, not blocked publisher pages or article RSS dates, and remains review-only. HistoryExtra/New Scientist archive traversal follows actual advertised year links; Pocketmags follows regular/special page lists with source IDs and totals.

Archive progress is committed after every validated page. Restarting resumes the next cursor; previously fetched pages can be reviewed without network calls. Duplicate IDs, changed counts and discontinuous pages stop traversal. Completeness means the advertised retailer inventory only when contiguous page counts and unique IDs agree with its total. Publisher year traversal without a source total reports pages exhausted with issue completeness unknown. National Geographic full archive remains unsupported. The Economist provides a bounded 49-cover retailer gallery, not a complete historical archive. Fetching archive metadata does not itself import all issues or download media.

## Multi-source pilot deployed 4 December 2026

Settings / Metadata now exposes Wikidata identity lookup and reviewed ISSN/ISSN-L reconciliation, private Google Books credentials/test/issue previews, explicit edition-source mappings, reviewable issue imports and refresh scheduling. Top search combines retailer, Google and Wikidata title candidates. Source candidates never establish edition identity automatically.

The live pilot imports ten New Scientist publisher archive records and one National Geographic current issue into separate publisher-website English editions (market unspecified). These mappings refresh daily and permit subsequent publisher additions after the recorded initial review. Existing unresolved editions remain untouched. PC Gamer UK and Birdwatch retailer previews remain review-only; scheduled checks do not enable acquisition monitors. No download jobs were created.

The own SQLite magazine-metadata store retains mappings, pending previews, last reviewed source evidence and schedule state. Preview/apply verifies revisions, catalogue fingerprint, selected issues and digest; conflicting duplicates require review. Existing user corrections are not overwritten. Restoring a backup disables scheduling and auto-apply. Publisher-sourced accepted records use publisher-verified status; explicitly reviewed retailer imports use user-verified status. Unverified catalogue entries show metadata-review rather than confirmed missing.

Forecasts use confirmed regular cover dates only, require consistent cadence and remain display-only expected cover periods. They do not assert an on-sale date or create future issues. Google Books plain title queries plus printType=magazines work with the configured key; title operators produced false empty results in the pilot. Related Google results are marked non-exact. The original pilot used in-memory caches; persistent caching is now implemented as described above. The key is not returned through status and is excluded by source-package credential scanning.

HistoryExtra adapter, Economist current feed, complete back-issue pagination and independent Chrome visual acceptance remain outstanding. This is supported-source coverage, not an exhaustive magazine register. Acceptance evidence: tmp/multisource-acceptance.json, tmp/mainstream-metadata-setup.json, tmp/multisource-retention-after.json. Browser control failed before connection; live API, asset, LAN-host and Telegram authorization checks passed. Installer was not rebuilt.

## Reconciliation editor (December 2026)

The Metadata screen edits publication, edition and issue fields through revision-checked operations. A checked field lock is an explicit local override. Source refresh previews show incoming and effective values separately; applying them retains locked values. Unlocking restores the most recent source value. Evidence is recorded per changed/refreshed field, including same-value source confirmations, with append-only history. Existing identifiers and verification status cannot be changed through reconciliation. No media file is edited.

The schema now supports publication/issue summary, edition ISSN and ISSN-L (with checksum validation), and issue `releaseDate` plus `releaseDateStatus` (`unknown`, `estimated`, `confirmed`). Release dates require exact valid calendar dates and explicit status. Cover dates retain their existing independent precision; upload dates are never silently promoted to release dates. Catalogue transfers preserve these fields while excluding provenance. Optional sidecars keep cover/release dates distinct; OPF publication date is emitted only for a confirmed release date.

`MetadataReconciliation` provides `inspect`, `preview`, `apply`, `edit` and `archive`. API routes use `/api/v1/metadata-reconciliation/` with GET `inspect?kind=issue&id=...` and POST for the remaining actions. Preview/apply require kind, id, expectedRevision, patch and provenance; apply additionally requires confirmed=true and the exact previewDigest. Edit takes patch, unlock field names and a required reason. Any patch value establishes a lock, including one identical to the current source value. The editor uses form controls rather than YAML or JSON configuration.

Internet Archive retrieval accepts only a bounded item identifier and fetches the fixed HTTPS metadata endpoint (no redirects, 15-second timeout, 2 MiB limit, five-second interval). Its title/volume/issue claims are explicitly unverified candidates, not automatic catalogue changes. Archive dates are deliberately excluded. Publisher evidence can be compared field by field in the editor; the original reconciliation editor did not implement automated refresh. The multi-source pilot above now supplies selected publisher adapters; ISSN subscription integration remains unimplemented. Do not describe the manual publisher-source form as an automated scraper.

The domain contract below guides the beta. `src/metadata-store.mjs` implements a version-1 SQLite publication/edition/issue store with validation, explicit parent references, optimistic revisions, source provenance, append-only change history and local overrides that survive provider refresh. `src/api.mjs` exposes authenticated version-1 HTTP routes. The local-transfer JSON Schema is in schemas/catalogue-v1.schema.json. An explicit-field export excludes internal history and release data. ID redirects and permission-reviewed public exports remain unimplemented.

Run `node scripts/seed-metadata.mjs` to initialize `runtime/metadata.sqlite` from the sourced seed records. Repeated initialization preserves existing records and local corrections. This metadata store is separate from assessment observations and live download jobs; the live search matcher reads the current metadata store, including publication titles and aliases.

Writes require the caller's expected revision (zero for creation) and provider/record/retrieval-time evidence. Refresh replaces base claims while retaining local overrides. Clearing an override is an explicit revisioned operation. Historical source claims remain in the change log. Unknown and seasonal dates retain their labels without fabricated calendar dates. Public export must not expose the internal provenance log directly.

The catalogue correction dialog edits cover label, number, cover date, precision and issue kind. It displays the current edition and verification status and records a required evidence/reason note as local-user provenance. It does not change verification status or claim that the correction came from a publisher. Unknown, seasonal and range labels require an empty normalized date; exact dates are calendar-validated. Browser acceptance of this expanded dialog remains pending.

The dialog shows source values beside explicit local overrides. Saving submits only changed values, so untouched fields remain eligible for publisher refresh. Restore source values clears overrides for the five fields shown in the dialog as one revision-checked operation, with a required evidence note; other overrides and all prior history are preserved. A stale revision is rejected rather than overwriting a newer correction.

## Identity

- Publication: stable opaque ID, canonical title, time-bounded aliases, publisher and relationships to predecessor/successor publications. Similar words do not imply identical titles.
- Edition: stable ID, publication ID, language, market/region and external identifiers. Print/digital manifestations can share content, but must not be collapsed solely because their names or dates match.
- Issue: stable ID, edition ID, original cover label, volume/number labels as strings, numbering sequence when known, date/range with precision, issue kind and confirmation state. Unknown does not mean January 1 or issue zero.
- Release: source identity, original release name, one-or-more candidate issue IDs, protocol, claimed format/quality, evidence and matching decision. A pack is one release with multiple possible issue mappings.
- Library file: actual verified format, checksum, size, page count if available, OCR evidence, path and actual issue mapping. File properties can disagree with release claims.

## Evidence and corrections

Every externally sourced claim carries provider, source record/URL, retrieval time and confidence/review state. Keep conflicting claims until adjudicated; a local override survives refresh. Store raw source labels alongside normalization. Provider credentials stay in local settings, never catalogue exports.

Schema versions and migrations are explicit. Merged IDs redirect to surviving records. The local database can operate independently of a future shared metadata service. Shared exports exclude private source URLs, credentials, and data without redistribution permission.

## Matching decisions

Return a structured decision with reasons: `candidate`, `review`, `rejected`, or `confirmed`. Reject incompatible language/edition when known. Missing edition evidence triggers review when multiple editions are plausible. An indexer date is the posting date unless proven otherwise; never silently use it as the cover date.

Examples drawn from the assessment:

- `PC Gamer USA - December 2025`: US candidate; reject for a UK-only request.
- `PC.Gamer.US.No.417.2026.HYBRiD.MAGAZiNE`: issue-number candidate; no invented month or verified quality.
- `BBC Good Food Middle East - July-August 2025`: combined issue in a separate edition; do not create two missing issues.
- `BBC Science Focus - Summer 2025`: preserve seasonal label; do not manufacture a day.
- `BBC Science Focus - 2026 full year complete (12 issues)`: pack claim needing per-file verification, not evidence that exactly twelve issues were published.
- `National Geographic Kids UK - Issue 248 2025`: separate publication, not the main US magazine.
- `The Economist Audio Edition - January 18, 2025`: reject for the PDF magazine profile.
- `The Magpie Society: One for Sorrow ... EPUB`: reject for The MagPi despite fuzzy title similarity.
- `BBC.History.Magazine.Christmas.2025...`: preserve Christmas issue label; do not equate automatically with December.

## Initial public API shape

Implemented local routes use `/api/v1`. Collections `publications`, `editions` and `issues` support GET (optional `q`, `publicationId` or `editionId` filters). GET a collection plus `/{id}` reads one record. PUT that record with `{expectedRevision, document, provenance?}` refreshes its base; PATCH `/{id}/overrides` with `{expectedRevision, patch, provenance?}` adds local corrections; POST `/{id}/clear-overrides` with `{expectedRevision, keys, provenance?}` explicitly clears selected corrections. Missing provenance defaults to a local-user claim, never publisher verification. Stale revisions return HTTP 409. DELETE is unsupported.

GET `/api/v1/changes?after=0&limit=100` exposes the local change cursor (maximum 500 per request). GET `/api/v1/status`, `/api/v1/jobs` and `/api/v1/library` provide runtime views; job/library responses omit private links and source paths. These authenticated endpoints are local-only, not public catalogue exports.

Start with `npm run seed`, then `npm start`. The server binds only to `127.0.0.1:8787` (override via `MAGARR_PORT`). Open that address for the local interface: catalogue filtering/corrections, saved download jobs, verified library copies, metadata history and retention settings. Unlock using the generated, ignored `runtime/api-token` file; the browser exchanges it for a revocable HttpOnly cookie with an absolute 30-day expiry. The token is not stored in browser storage. API requests require that session or `Authorization: Bearer <token>`; cookie mutations also require an exact Origin. Host and Origin checks reject DNS rebinding and cross-site browser requests. Do not expose this development server through a reverse proxy. Startup verifies token and session-store Windows ACLs. Interactive search, release review, submission, issue/publication monitoring and quality-profile editing are implemented. Client endpoints can be configured through runtime/connections.json; a connection-settings screen remains pending.

Release resolution is implemented locally; a shared service remains pending. Provider adapters should return this contract so the downloader does not depend on provider-specific fields.

## Windows import contract

Proposed template: `{Publication}/{Edition}/{CoverYear}/{Publication} - {Edition} - {IssueLabel}.{ext}`. The renderer must support missing cover years, sanitize reserved Windows names and characters, constrain paths to selected roots, and use a stable issue suffix to resolve collisions. Preview all changes.

Use copy then checksum verification. A journal records discovered, matched, queued, downloaded, verified and imported transitions. Repeated callbacks and restarts must be idempotent. Source moves, source deletion and torrent removal are forbidden by the user's permanent-retention requirement. Seeded source files must remain separate from editable library copies.

Quality profiles should rank user preferences for document format, digital/scan evidence, readability and OCR. Until verified, quality remains a claim and cannot trigger destructive replacement of an existing copy.

## Local catalogue transfer

POST `/api/v1/catalogue-export` with `{issueIds: ["magpi-en-137"]}` exports up to 1,000 selected issues and their parent records. The catalogue screen exports all currently catalogued issues, independent of its display filter. IDs, precision and effective local corrections are preserved; internal revision history, provenance, tracker URLs, jobs and credentials are omitted by field projection. Free-text labels are not automatically scrubbed. This is explicitly local-transfer data with redistributionApproved=false, not a licensed public catalogue. The schema defines structure; existing metadata-store validation also enforces real calendar dates and parent integrity. A reviewed insert-only import is implemented; conflict resolution and ID redirects remain open.

POST `/api/v1/catalogue-import` with `{catalogue}` validates a local-transfer envelope and returns additions, unchanged records, conflicts and a previewDigest. Submit the same catalogue with `confirmed:true` and that digest to insert new records atomically. A changed preview or any conflict returns HTTP 409; existing records and overrides are never overwritten. Incoming publisher-verification claims are downgraded to local-import-unverified because this export omits original evidence. The Settings screen provides file selection, preview and confirmation. JSON requests are limited to 4 MiB and each collection to 1,000 records.

### Live archive acceptance

The deployed traversal cached 1,887 New Scientist records across 37 advertised year pages and 250 HistoryExtra records across 21 pages. These publishers do not expose authoritative totals; traversal exhaustion does not certify complete publication history. Reviewed publisher-page imports added 1,877 New Scientist issues (10 already existed) and 250 HistoryExtra issues with zero conflicts and zero additional provider loads; acquisition monitors were not changed. Pocketmags inventories matched 183 PC Gamer UK regular issues plus 1 special and 272 Birdwatch regular issues plus 15 specials. They remain reviewable metadata, not automatic acquisitions. The Economist gallery adds 49 dated retailer records; its dates are not publisher verified.

Repeated live Google queries reused 20 cached records without another source load. Six stored archive-page review requests also made no additional source loads. Completion guards block global title/identity/Google lookups and known-source previews while source progress polling remains live. All 455 regression tests passed before the final deployment; source-package credential audit and original/torrent integrity checks are recorded separately.

### National Geographic and Economist archive extensions

Two separate review-only sources are available in Settings → Metadata. `national-geographic-overdrive` follows the public distributor's English digital-title inventory; `economist-fujisan` follows the retailer's UK-labelled product inventory. Each uses fixed endpoints, bounded responses, source identity validation and sequential pagination with stable totals. Neither changes existing publisher bindings or acquisition monitors.

Historical pages persist in the shared SQLite cache. Reviewing a retained page makes no provider request, including for completed collections. Explicit completion still blocks new pages and forced restarts. All-known-issues-owned completion also stops further fetching unless Follow new issues is enabled; finish archive traversal before treating a known catalogue as complete.

National Geographic's distributor labels use day 01; the adapter records month precision only. Fujisan's Japanese dates explicitly describe retailer release labels: they remain separate on-sale evidence, with unknown cover dates and issue numbers. Exhausting and counting a source inventory does not establish complete publication history. Retailer candidates require edition and date review before catalogue import.

Provider-supported archive sections and source URL defaults are exposed through the web settings. Publication details show cached issue/page counts and distinguish source inventory exhaustion from full history. No credentials or configuration files need editing.

The extended live cache audit counted 47 distinct National Geographic source records across 2 pages and 1,056 distinct Economist source records across 71 pages. Both match their respective advertised inventory totals, with contiguous pages and no duplicate source record IDs. Economist coverage includes retailer release labels from February 2003 to November 2026; National Geographic includes cover months February 2023 to December 2026. The local cache retains these candidates separately from verified publisher issues. They have not been automatically imported or downloaded. The latest regression run passes 473 tests, including the older Economist release-label format encountered during full traversal.
