# Magarr feasibility assessment

Assessment date: 2 December 2026, Africa/Johannesburg.

## Implementation decision, 3 December 2026

The pilot now uses a standalone Node magazine-domain host with a small .NET bridge to pinned, unmodified Sonarr RSS/Newznab parsing sources. This is the fallback described below, rather than a wholesale Sonarr fork: television-specific entities would otherwise cross download and import boundaries. Magazine identity, review, profiles, queue persistence, client adapters and verified-copy import live in Magarr. No percentage-of-code-reuse claim is made. The original assessment below is historical.

The private .NET 10.0.404 SDK, pinned Sonarr commit 03f822c78293981e6e1459fbce59d11476b2107f and 44 restored packages have passed fresh provisioning and Release parser checks. The current 204-file source bundle passed isolated startup/restart and authentication checks on 3 December at 06:15 UTC using copied local runtime dependencies. This latter check is not a second-machine installation test.

Live evidence now includes eight verified acquisitions across five publications, torrent and SABnzbd paths, one scheduled unattended acquisition, and inspection-only downloads resolved through explicit metadata review. All 197 regression tests pass. These establish the host/bridge boundary as feasible for the personal beta; they do not establish complete arr feature parity or matching precision on unseen releases.

Public-release preparation remains incomplete. THIRD-PARTY-NOTICES.txt, licenses/, exact dependency inventories and the pinned-source archive preserve the collected evidence, but System.Data.SQLite licensing provenance and the complete redistribution/corresponding-source review remain open. The source package is explicitly internal and redistributionApproved=false. Do not treat a successful build as distribution clearance or publish local credentials, tracker data, catalogue artwork or downloaded payloads.

## Decision

**Conditional go for a Windows personal pilot using SABnzbd and qBittorrent.** Existing local services and discovery routes work. The main engineering risk is reliable issue/edition identification, followed by the cost of separating reusable arr infrastructure from television-specific assumptions.

Recommend a short standalone magazine-domain spike, followed by a Sonarr-derived host if the integration spike passes. Do not commit to a wholesale fork or promise a percentage of reusable code before compiling and exercising that boundary. Lidarr was sampled as an alternative, but the fetched material is insufficient for a full comparative review.

This assessment verifies discovery and read-only connectivity, not successful payload acquisition, issue completeness, file quality or automated import. No downloads were started.

## Windows and download-client check

- SABnzbd 5.1.3 responded at localhost port 8090. At the check, the queue was empty and globally unpaused. Configured incomplete/completed roots were on D:. Existing settings were left unchanged.
- qBittorrent v5.1.4 responded to its read-only version API at localhost port 8080. Authentication for a future service account, adding jobs, categories, file lists, completion states and seeding preservation remain integration tests.
- Prowlarr 2.7.0.5723 responded at localhost port 9696. All 48 configured indexers used torrent protocol. Advertised book categories exist on several integrations; that is not proof each indexer is healthy.
- Sonarr separately had seven configured Newznab/Usenet integrations. NZBgeek was used for bounded magazine searches without changing Sonarr or adding it to Prowlarr.
- .NET runtime 10.0.7 is installed, but `dotnet --info` reported no SDK. Both sampled upstream global.json files requested SDK 10.0.404. Build feasibility is therefore pending SDK setup and a pinned checkout build.

Evidence: local `assessment/private/environment.json` and the dated search files. This is a snapshot, not a health monitor.

## Acquisition and candidate availability check

Ten broad searches were sent through the configured Knaben torrent integration, spaced by two seconds. Each returned results. Three additional book-filtered searches checked ambiguity for National Geographic, BBC History and The MagPi. Ten Newznab searches against NZBgeek, limited to the Books category and 30 results per query, also returned results.

All ten Usenet responses reached the requested 30-result cap. Counts are neither distinct issue counts nor exhaustive inventories; they include duplicates, books, foreign editions and related titles. The unfiltered torrent searches returned 49 National Geographic, 95 New Scientist, 35 PC Gamer, 9 BBC Science Focus, 9 Digital Camera World, 60 The Economist, 8 BBC Good Food, 65 BBC History, 27 Linux Format and 85 MagPi results. Most of the first MagPi results were TV, illustrating why raw hit counts are misleading.

Selected pilot:

1. **New Scientist, English** — date-based issues. A torrent listing claimed 28 November 2026 with 51 seeders; NZB results included July 2026 issue dates. Strong first integration candidate; edition still needs explicit confirmation.
2. **PC Gamer, UK and US separately** — edition collisions, issue numbers, annuals and hardware supplements. Both country labels appeared in torrent samples; NZB samples included US issues 416/417. Do not infer the date from the number without publisher evidence.
3. **BBC Science Focus, UK English** — numbered issues, seasonal labels and annual packs. Examples included Summer 2025, a claimed 2026 pack, and NZB issue numbers 431/437/438. Pack completeness is unverified.
4. **Digital Camera / Digital Camera World, UK English** — candidate title aliases and number/date reconciliation. Both routes exposed relevant magazine listings. Verify alias identity from issue mastheads before merging records.
5. **The Economist, UK and US separately** — weekly date ranges, regional labels, audio and book false positives. Magazine examples appeared on both routes; broad results also included economics books and outlook specials.
6. **Good Food / BBC Good Food, UK** — legacy title matching. Middle East is a separate edition test, including a July-August combined issue in torrent results. The pilot uses observed legacy labels; current title chronology must be sourced before canonicalization.
7. **BBC History Magazine, UK English** — regular issues, Christmas issues, packs, and separate History Revealed/Italian publications. Relevant UK/English-labelled entries appeared on both routes.
8. **The MagPi / Raspberry Pi Official Magazine** — rename and authoritative reference control. Relevant older MagPi issue listings appeared on both routes. Publisher issue pages and downloadable PDFs provide independent evidence; the publisher confirms the 2025 rename. Keep HackSpace's earlier identity separate and model its incorporation as a relationship.
9. **Linux Format, UK back issues** — numbered issues and annual-versus-regular distinctions. Both routes returned relevant historical releases. Treat as a backfile test only; current publication status is not established by this assessment and its former site redirected.
10. **National Geographic, US English, conditional lane** — essential edition and brand-collision stress test. Torrent samples included US magazine issues; the first capped NZB sample was dominated by foreign editions and spin-offs. A targeted US-English Usenet search is required before promoting this lane to acquisition testing.

The first runnable slice should use New Scientist, PC Gamer US, BBC Science Focus and historical MagPi. Expand after matching and import review are working. These are evidence-backed discovery candidates, not a promise that every listed issue is readily downloadable through both clients.

### Probe correction

Initial direct NZBgeek and DrunkenSlug requests used keys returned by Sonarr's API. Those keys were masked; the resulting API errors are invalid evidence of account health. The probe was corrected to reject masked keys. A separate Node script opened Sonarr's SQLite database read-only, read exactly the selected NZBgeek integration, kept its key in memory, and successfully ran the bounded searches. DrunkenSlug was not retested with a real key. Earlier evidence files were retained so the correction is auditable.

## Upstream reuse check

Source samples were pinned to:

- Sonarr: `03f822c78293981e6e1459fbce59d11476b2107f`
- Lidarr: `fddd87f9a2eef3d5abfc6173d62cae15e41926ba`
- Prowlarr: `7f0f5c68177f075ed83d9347965f0187ea9f5a26`

Exact successful and failed retrievals are recorded in `assessment/upstream-manifest.json`.

**Reuse with adaptation:** HTTP handling, client protocol operations, configuration patterns, remote paths, queue/history semantics, retry infrastructure and torrent seed handling. `SabnzbdProxy` exposes useful protocol operations, but even it refers to `TvCategory`; it is not a standalone neutral SDK. qBittorrent's adapter has existing category/share-limit handling but consumes `RemoteEpisode`.

**Replace:** metadata provider, publication/edition/issue entities, release parser, identity resolution, quality model, naming rules, missing-issue logic and document import verification. `DownloadClientBase.Download` accepts `RemoteEpisode`; SkyHook returns `Series` and `Episode`; the import service accepts `Series`. These assumptions cross several layers.

**Search adaptation:** Newznab request generation has generic search capability but strongly uses TV search parameters. Magarr must issue capability-aware generic title queries and configure book/magazine categories per provider. Category filters alone do not eliminate unrelated books or language mismatches.

**Prowlarr integration:** The inspected Sonarr app adapter syncs Sonarr-specific fields including anime categories and season settings. Initial Magarr configuration should use explicitly configured Torznab/Newznab endpoints. Native Magarr application synchronization is a separate Prowlarr integration task; it does not arrive automatically with a Sonarr fork.

**Licence/public release:** Sonarr and Lidarr's inspected licence files are GPL-3.0. Preserve notices and source obligations in derivative work; inventory third-party components before distribution. Code licences do not grant permission to redistribute provider databases or cover artwork. Keep provider provenance and redistribution permissions separate. No public repository, service, dataset or application was published during this assessment.

## Metadata-source check

- Publisher pages can establish issue labels and publication identity. BBC Science Focus exposes numbered issue references; National Geographic exposes month-labelled magazine pages. These page checks do not establish a stable API or complete back catalogue.
- Raspberry Pi provides an unusually useful reference set, including historical MagPi PDFs and an explicit rename announcement. Use it to verify metadata extraction against known issues rather than relying entirely on indexer names.
- ISSN can anchor publication identity but is optional in the local schema; access, coverage and redistribution terms must be assessed before bulk import. It cannot substitute for an issue catalogue.
- Indexer labels are discovery claims. Strings such as TruePDF, RETAIL and HYBRID do not prove file quality, completeness or provenance.
- No paid metadata contract, bulk scraping or external AI service is necessary for the first local pilot. Reliable manually curated seed records are acceptable.

## Implementation gates and timeline

Estimates are working days for one experienced developer with AI assistance, not elapsed-time promises.

1. **Next 1-2 days:** curate 30-50 authoritative issue records for four starting titles; draft JSON Schema and API contract; label 100-150 mixed positive/negative release names. Keep unknown editions unresolved.
2. **Next 2-3 days:** build a dry-run matcher and naming preview. Test date ranges, duplicate releases, annual packs, renamed titles and wrong-language/edition rejection. This determines whether the catalogue is practical before downloads are automated.
3. **Next 2-3 days:** install the required SDK, pin/build the selected upstream, and prove a magazine release can pass through adapted client boundaries without fabricated TV IDs. If this is too coupled, retain selected protocol code in a smaller host and revise the parity schedule.
4. **Then 1-2 weeks:** implement a persistent queue and one complete acquisition/import flow per client, with separate pilot categories, restart recovery and verified copy/hardlink imports.
5. **Then 3-5 weeks:** expand to all pilot lanes, review UI, monitoring, retries, quality profiles and missing-issue management.

The earlier 11-14 week beta estimate remains provisional. No build or end-to-end transfer has been demonstrated, so there is no basis to shorten it yet.

## Acceptance gates

- Match precision and automatic coverage reported separately on held-out labelled data. Target at least 99% observed precision, with all ambiguous cases routed to review; small datasets cannot establish a universal error rate.
- No wrong-edition/language import in the acceptance corpus. Negative tests include Magpie fiction, National Geographic TV, Economist audio, History Revealed and annual/special issues.
- One verified transfer per client, with content signatures, readability/page-count checks, checksum verification and recorded final paths. Availability is confirmed only then.
- Idempotent restart: no second grab/import after recovery. Preserve seeded torrents and source files until destination verification. Prevent path traversal and filename collisions.
- Local catalogue and manual edits work without upstream metadata availability. Unknown schedule dates never manufacture confirmed missing issues.
- No shared live database or updater identity with Sonarr. Give Magarr its own app-data directory, port, categories, service identity and backups.

## Private-source follow-up, 2 December 2026

The user identified existing private tracker accounts for MyAnonamouse, DocsPedia and UsefulTrash, plus a Sunny Usenet unlimited account for SABnzbd. Account ownership/provider subscription is user-reported; no additional credentials or subscription status were checked.

A fresh Prowlarr API check found none of the three trackers configured. The installed indexer schema supports MyAnonamouse (Mam session ID, created under Preferences -> Security) and DocsPedia (cookie authentication). No UsefulTrash entry was found by name/definition in the installed schema. The public UsefulTrash website could not be inspected with the web tool, so its search API and integration options remain unknown.

Prioritize MyAnonamouse and DocsPedia once authenticated in Prowlarr. Tracker announce configuration in a download client is distinct from authenticated catalogue search. Sunny Usenet supplies article retrieval for SABnzbd; NZBgeek or another NZB indexer supplies discovery. Private tracker ratio/seeding requirements must remain part of client policy, with no automatic source removal on import.

## Source links

- [Sonarr download abstraction](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/DownloadClientBase.cs)
- [Sonarr SABnzbd proxy](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients/Sabnzbd/SabnzbdProxy.cs)
- [Sonarr metadata provider](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/MetadataSource/SkyHook/SkyHookProxy.cs)
- [Prowlarr Sonarr application adapter](https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Applications/Sonarr/Sonarr.cs)
- [qBittorrent API documentation](https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0))
- [SABnzbd API documentation, versioned 4.5 reference](https://sabnzbd.org/wiki/configuration/4.5/api) — older reference; installed 5.1.3 version/queue behaviour checked live.
- [BBC Science Focus magazine](https://www.sciencefocus.com/magazine)
- [National Geographic magazine](https://www.nationalgeographic.com/magazine)
- [BBC History publisher magazine page](https://www.historyextra.com/magazine/)
- [Raspberry Pi rename announcement](https://www.raspberrypi.com/news/introducing-raspberry-pi-official-magazine/)
- [Raspberry Pi magazine about/licensing](https://magazine.raspberrypi.com/about)
- [ISSN metadata access](https://road.issn.org/faq7)
