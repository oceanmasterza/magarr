# Reviewed magazine metadata updates

`MagazineMetadata.fromRoot({root,metadata})` stores configuration and preview evidence in `runtime/magazine-metadata.sqlite`, separate from the existing catalogue database. Mapping, settings, previews and reviews increment the service revision. Settings are disabled by default. Each mapping explicitly associates an existing edition with a supported source. Mapping confirmation does not prove that two differently named publications are the same.

Supported public metadata sources:

- Pocketmags title pages: current and visible back/special issues; retailer-supplied and review-only. Scheduled next dates never create issues.
- New Scientist's fixed archive URL: visible cards with matching explicit issue number, cover date and canonical issue link. The current live page yielded 10 supported records, not a complete archive. Unsupported combined/range date formats fail closed by omission; no numbering or dates are extrapolated.
- National Geographic's fixed magazine URL: current month heading plus agreeing issue link; one current record, month precision, no inferred issue number.
- HistoryExtra: canonical publisher /magazines/ page and observed yearly archive links. BBC History is a publisher-confirmed former title, not a reason to substitute History Revealed. Seasonal cover labels remain undated.

Publisher requests reject redirects, have 12-second deadlines and a 2 MiB HTML limit. Source URLs are fixed, except validated Pocketmags title paths. A 2.1-second source interval applies. HTML scripts are not evaluated. No account, article, cover-image or magazine-file download is required.

## API integration

`status()` exposes revision, settings, providers, editions and mappings, including pending previews, last check/error and last apply evidence. `save({expectedRevision,settings:{enabled,intervalHours}})` accepts intervals of 6–168 hours. `map({expectedRevision,editionId,provider,sourceUrl,confirmed:true,scheduled:false,autoApply:false})` creates or updates an edition/provider binding. Provider IDs are `pocketmags`, `new-scientist`, `national-geographic`, `history-extra`, `economist-newsstand`.

`preview({mappingId})` stages a digest and returns revision, source provenance, coverage, and issue rows with `action` add/existing/conflict. Each row includes the proposed catalogue document, source issue identity/URL and separate retailer on-sale date when supplied. Issue numbers never come from opaque provider IDs. Publisher cover dates never become release dates: proposed `releaseDate` is null and `releaseDateStatus` unknown.

`apply({mappingId,expectedRevision,previewDigest,selectedIssueIds,confirmed:true})` validates revision, a maximum 24-hour preview age, and a fingerprint of the edition and all its issue records. It inserts only explicitly selected additions in the existing catalogue's atomic batch method. Existing records and overrides are never overwritten. Empty selection may acknowledge a preview only when every record already exists. Matching labels or issue numbers are skipped only when their other identity fields agree. Same-date-only collisions and differing identity fields are conflicts. Imported publisher records use publisher-verified status; explicitly reviewed retailer records use user-verified status, so the existing matcher can use them. Conflicting source records remain for review. The last applied preview retains the source evidence alongside the catalogue change log.

`tick()` checks only enabled, scheduled bindings whose interval is due. It processes at most one source per tick; `start()` calls it every minute and `stop()` clears the timer and awaits any active refresh. Refresh normally stages review. Publisher automatic application requires a previous successful manual review, explicit `autoApply:true`, unchanged edition identity, and a conflict-free publisher preview. It is available only for New Scientist and National Geographic. Pocketmags stays review-only. Disabling global scheduling or the mapping stops subsequent scheduled work; it does not remove imported catalogue entries. These imports do not enable issue monitoring or initiate downloads. `close()` awaits stop before closing SQLite; shutdown callers must await it.

## Validation and limits

Tests cover date precision, identity validation, URL restrictions, unavailable sources, preview/apply revision checks, stale edition changes, duplicate prevention, default review scheduling and explicitly enabled publisher automatic additions. Live source-to-preview-to-selected-import acceptance on 4 December 2026 imported one New Scientist and one National Geographic issue into an isolated in-memory catalogue; the user's catalogue was untouched. Evidence: `tmp/publisher-ingestion-live.json`.

This is partial publisher coverage, not a global magazine database. Edition matching remains a user decision. No full backfill, publisher rename migration, changed-source overwrite or complete-archive claim is implemented. Public release packaging and live service deployment remain separate work.


