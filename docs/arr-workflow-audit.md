# Arr workflow source audit

Bounded source audit, not full parity certification or visual/live acceptance. Local source changed concurrently; pointers are snapshot hints. No media, runtime, service or installer changes were made.

## Sources

- Lidarr/Lidarr at `fddd87f9a2eef3d5abfc6173d62cae15e41926ba`
- morpheus65535/bazarr at `bfe4593b04caa16eb4a09c2a233777b0bd7723b6`
- Prowlarr/Prowlarr at `a5cc0a70c5560b4ff1b5c4857dcab765fb8b27c2`
- Radarr/Radarr at `33b361f3b2dffe73535387a6798c43c20e48147e`
- Readarr/Readarr at `0b79d3000d4e5f8425f499970b0190e2c421fceb` (archived)
- Sonarr/Sonarr at `03f822c78293981e6e1459fbce59d11476b2107f`

## Workflow findings

### P1 search-add — partial

Top search now discovers external titles. Normal Add New still opens manual metadata entry. Upstream header offers Add New linking /add/new?term=, alongside local results.

Evidence: [pinned upstream code](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/frontend/src/Components/Page/Header/SeriesSearchInput.tsx); local `web/app.js:269,316,472`.

Next: Connect Add New to title discovery with explicit manual fallback.

### P1 add-options — missing

Upstream add offers root folder, tags, monitor mode, quality profile, search missing/cutoff. Magarr add only records identity and edition, initially unmonitored.

Evidence: [pinned upstream code](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/frontend/src/AddSeries/AddNewSeries/AddNewSeriesModalContent.tsx); local `web/app.js:472-480`.

Next: Add validated acquisition choices and explicit search-on-add after known issue identity exists.

### P1 latest-issue-metadata — partial

Only Raspberry Pi has automatic publisher issue refresh. Title discovery is not authoritative issue discovery. Coverage panel now honestly distinguishes latest catalogued issue.

Evidence: [pinned upstream code](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/frontend/src/Series/Details/SeriesDetails.tsx); local `src/publisher-refresh.mjs; src/metadata-coverage.mjs; web/app.js:337`.

Next: Add source adapters with freshness, edition identity and coverage evidence; never claim all magazine latest issues.

### P1 detail-toolbar — partial

Upstream Refresh and Scan, Search Monitored, Preview Rename, scoped History, monitoring toggle and Collapse All are not equivalent to Magarr global redirects and Expand All.

Evidence: [pinned upstream code](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/frontend/src/Series/Details/SeriesDetails.tsx); local `web/app.js:335-340`.

Next: Wire scoped safe actions to existing backend capabilities, explicitly disable unavailable publisher refresh.

### P1 issue-actions — partial

Issue rows currently offer Search only; no inline monitoring, file details/quality, scoped manual import or automatic-versus-interactive search distinction.

Evidence: [pinned upstream code](https://github.com/Lidarr/Lidarr/blob/fddd87f9a2eef3d5abfc6173d62cae15e41926ba/frontend/src/Artist/Details/ArtistDetails.js); local `web/app.js:339`.

Next: Add issue detail/actions retaining originals and explicit eligibility explanations.

### P1 monitoring — partial

Modes exist, but future means newly catalogued. Only verified regular issues eligible; specials/combined excluded. Latest ignores numeric undated entries when any dated entry exists.

Evidence: [pinned upstream code](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/frontend/src/Series/Edit/EditSeriesModalContent.tsx); local `src/monitor-selection.mjs; web/app.js:94,451`.

Next: Expose eligibility and ordering ambiguity; do not equate latest catalogued with latest published.

### P2 queue — partial

Saved job status, diagnostics, retry and history exist. Upstream per-transfer progress/ETA and interactive-import entry are absent from Magarr queue table. Direct and IRC queues separate.

Evidence: [pinned upstream code](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/frontend/src/Activity/Queue/QueueRow.tsx); local `web/app.js:180-188,294`.

Next: Normalize read-only client progress and scoped import recovery. Never add torrent remove/stop-seeding controls.

### P2 calendar — partial

Month/week/day/agenda, filters, cover/release basis and week start exist. Cover art, cutoff-unmet indicator and color-impaired event options absent.

Evidence: [pinned upstream code](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/frontend/src/Calendar/Options/CalendarOptionsModalContent.tsx); local `web/app.js:274-289`.

Next: Add relevant presentation options; preserve unknown dates and month precision.

### P1 root-folders — partial

Global libraryRoot exists but per-publication/edition destination selection on add/edit is absent.

Evidence: [pinned upstream code](https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/frontend/src/AddMovie/AddNewMovie/AddNewMovieModalContent.js); local `src/ui-settings.mjs; web/app.js:341,472`.

Next: Add validated root collection and destination choice with safe copy planning.

### P2 media-management — partial

Naming preview, library scan and settings exist. Extra files, deleted-file monitoring, rescan policies and full root-folder management lack individually verified parity.

Evidence: [pinned upstream code](https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/frontend/src/Settings/MediaManagement/MediaManagement.tsx); local `web/app.js:23,341,534; src/library-scan.mjs`.

Next: Create per-option acceptance ledger. Do not import destructive settings blindly.

### P2 profiles — unverified

Document profiles, custom formats, size/cutoff controls exist. This audit does not certify all ranking, upgrade and file metadata semantics.

Evidence: [pinned upstream code](https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/frontend/src/AddMovie/AddNewMovie/AddNewMovieModalContent.js); local `web/app.js:125,498; src/api.mjs`.

Next: Verify PDF/EPUB/CBZ quality decisions and rejection reasons. TV resolution/audio codecs do not map directly.

### P2 indexer-search — partial

Upstream sends query,indexerIds,categories,type,limit,offset and offers selected-release operations. Magarr integrates protocol/indexer search; full pagination/filter parity unverified.

Evidence: [pinned upstream code](https://github.com/Prowlarr/Prowlarr/blob/a5cc0a70c5560b4ff1b5c4857dcab765fb8b27c2/frontend/src/Search/SearchIndex.js); local `web/app.js search branch; src/api.mjs`.

Next: Check category selection, pagination and partial-provider failures with magazine results.

### P2 book-edition-workflow — unverified

Upstream explicit search-for-new-book action and author-detail workflow offer applicable ideas. Readarr repository archived at inspected commit.

Evidence: [pinned upstream code](https://github.com/Readarr/Readarr/blob/0b79d3000d4e5f8425f499970b0190e2c421fceb/frontend/src/Search/Book/AddNewBookModalContent.js); local `web/app.js:325-340`.

Next: Review edition/market/language variants independently; do not assume archived metadata services are viable.

### P3 subtitle-language — not-applicable

Subtitle forced/hearing-impaired flags and synchronization do not map to magazines.

Evidence: [pinned upstream code](https://github.com/morpheus65535/bazarr/blob/bfe4593b04caa16eb4a09c2a233777b0bd7723b6/frontend/src/pages/Settings/Languages/Profiles.tsx); local `web/app.js profiles and metadata`.

Next: Reuse language/provider UX ideas only; OCR needs independent document requirements.

### P3 provider-challenges — not-applicable

Bazarr has anti-captcha provider account controls. No requirement to import challenge bypass services.

Evidence: [pinned upstream code](https://github.com/morpheus65535/bazarr/blob/bfe4593b04caa16eb4a09c2a233777b0bd7723b6/frontend/src/pages/Settings/Providers/Protection.tsx); local `src/direct-download-network.mjs; src/mega-download.mjs`.

Next: Keep provider access restrictions visible.

### P1 system-settings — unverified

General/auth/service/backup/update pages exist locally. No exhaustive upstream General subpage comparison or service/public-release recertification performed here.

Evidence: [pinned upstream code](https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/frontend/src/Settings/MediaManagement/MediaManagement.tsx); local `web/app.js:341,408-448; src/api.mjs`.

Next: Keep prior acceptance records and release checks open; separate code evidence from live verification.

### P1 source-deletion — not-applicable

Upstream queue removal exists; user requires indefinite seeding and untouched originals.

Evidence: [pinned upstream code](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/frontend/src/Activity/Queue/QueueRow.tsx); local `User preservation constraint`.

Next: Exclude destructive original/torrent controls. Managed-copy operations require separate scoped design.

## Remaining acceptance

- Exhaustive per-control six-app settings matrix
- Installed browser side-by-side visual acceptance
- Discovered title to verified issues to acquisition end-to-end
- Publisher coverage beyond Raspberry Pi
- Live queue progress and recovery
- Public release/installer checks remain outstanding; do not rebuild installer

Implemented means code exists, not provider certification. Partial means relevant gaps remain. Missing means absent in the inspected workflow. Unverified needs further evidence. Not applicable includes media-specific behavior and explicit preservation constraints. Menu resemblance is not workflow parity.
