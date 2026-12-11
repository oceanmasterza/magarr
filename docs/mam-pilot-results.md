# MyAnonamouse test and pilot prototype

Checked 2 December 2026, Africa/Johannesburg.

## Tracker check

MyAnonamouse is enabled in Prowlarr as indexer 49. Its advertised magazine category is 7010 (native category 100079, Ebooks - Magazines/Newspapers). Eleven spaced searches restricted to category 7010 completed successfully. The subsequent indexer-status response contained no failure record for this indexer.

The first ten queries returned 980 rows. Eight reached the 100-row cap. These are partial result windows, not complete inventories, unique issue counts or confirmation that the latest issues are available. The prototype recorded 978 distinct title/size/indexer observation keys; those keys are not torrent identities.

- New Scientist: 100 rows; 100 reported seeders; 23 VIP-labelled rows.
- PC Gamer: 100 rows; 98 reported seeders; 46 VIP-labelled rows.
- BBC Science Focus: 93 rows; 82 reported seeders; 47 VIP-labelled rows.
- Digital Camera: 100 rows; 98 reported seeders; 31 VIP-labelled rows. Results include Digital Camera User and other related titles, which must not merge with Digital Camera World.
- The Economist: 100 rows; 100 reported seeders; 78 VIP-labelled rows.
- Good Food: 100 rows; 85 reported seeders; 41 VIP-labelled rows.
- BBC History: 100 rows; 77 reported seeders; 10 VIP-labelled rows.
- MagPi: 87 rows; 87 reported seeders; 3 VIP-labelled rows.
- Linux Format: 100 rows; 100 reported seeders; 31 VIP-labelled rows.
- National Geographic: 100 rows; 100 reported seeders; 66 VIP-labelled rows. Main-magazine editions, spin-offs and collections still need separation.
- Raspberry Pi Official Magazine: zero rows under this exact query. Several 2025 issues are still labelled MagPi in results; the zero does not prove the renamed publication is absent.

Seeders are tracker-reported counts, not transfer tests. VIP-labelled listings remain access-unverified. The account's configured search languages are also a coverage constraint; this was not an all-language inventory.

## Revised pilot selection

Use MyAnonamouse as the first private torrent source. Start the identity/import pipeline with **The MagPi issues 137 and 138**, then expand to New Scientist and PC Gamer with explicit edition records. These two MagPi listings were not VIP-labelled and reported 14 and 17 seeders respectively at the snapshot, and both have now been successfully downloaded and imported.

The publisher independently confirms [issue 137 as January 2024](https://magazine.raspberrypi.com/issues/137) and [issue 138 as February 2024](https://magazine.raspberrypi.com/issues/138). These are the two authoritative seed records, not inferred metadata from torrent names.

Retain the other pilot titles for edition, pack and special-issue tests. National Geographic is now a useful private-tracker discovery candidate, but matching the requested US edition still requires explicit evidence. NZBgeek/Sunny Usenet remains the separate Usenet path assessed previously.

## Permanent torrent retention

User requirement: **never delete any torrent added to qBittorrent by Prowlarr; share indefinitely.** This covers successful imports, failures, duplicates, upgrades, unmonitoring and removal from the magazine library.

- qBittorrent's global ratio, seeding-time and inactive-seeding-time limits were already disabled. No changes were needed.
- MAM's Prowlarr seed ratio/time/pack-time overrides were blank at the check.
- Magarr's pilot policy requires unlimited limits and copy-only import planning; torrent and source deletion, source moves and stopping after import are forbidden.
- Lifecycle plans always retain the torrent and its source. The live adapter has no deletion, move or stop endpoint; submission requires explicit unlimited sharing.
- Live submission code preserves this policy explicitly instead of inheriting client defaults. Import/upgrade logic may copy files into the library but must leave seeded originals unchanged.

Automatic freeleech-wedge spending was disabled in the MAM configuration before fresh searches and live grabs. Readback confirmed the setting.

## Working prototype

Run from `C:\Dev\Magarr`:

```powershell
node scripts/run-pilot.mjs
node --test
```

The first command processes the saved MAM snapshot with **no network requests or download actions**, stores observations in a local SQLite database and writes structured decisions and Windows folder previews under `assessment/private/`.

Implemented:

- Conservative publication matching with explicit exclusions for selected related titles.
- Language/edition evidence, issue numbers, month/day dates, seasonal labels and combined-month detection.
- Pack/special/combined-issue review routing; conflicting number/date/year checks.
- Publisher-verified issue lookup and deterministic path previews with Windows path sanitization and collision suffixes.
- Persistent observation catalogue with idempotent reruns.
- Retention policy validation and lifecycle guards.

The live snapshot produced **2 catalogue-matched rows, 832 review rows and 146 rejected rows**. These decisions are not an accuracy score: only two issues are in the authoritative catalogue, unknown title variants can be rejected, and the live set has not been manually labelled. Even catalogue matches have `autoDownload=false` and `payloadVerified=false`.

**Validation:** 50 focused tests passed, covering identity conflicts, wrong editions, packs, supplements, malformed dates, path safety, idempotence and permanent retention. Tests are regression coverage, not a held-out accuracy benchmark. Running the snapshot twice retained 978 observations rather than duplicating them.

## Live pilot results and next gate

MagPi 137 and 138 completed through MyAnonamouse/Prowlarr into qBittorrent. Both PDFs have 100 pages; covers and sample interior pages were inspected. Imports are separate copies with verified SHA-256 hashes. A fresh polling process rechecked the source and library hashes without resubmitting or overwriting either file.

Both torrents remain present at 100% completion with ratio, seeding-time and inactive-seeding-time limits explicitly set to -1 (unlimited). Their observed state was `stalledUP`: complete and available to seed, with no interested peers at that check. This is not an instruction to stop sharing. No torrents or source files were deleted or moved.

MagPi 137 also completed through NZBgeek/SABnzbd/Sunny Usenet. The imported PDF has the exact same SHA-256 as the torrent copy. SAB used repair/unpack without archive deletion and no post-processing script. This proves two issue identities through three acquisitions, not three distinct issues.

The .NET feasibility bridge successfully uses Sonarr's actual Newznab parser on magazine releases without TV identifiers. Its current whole-core reference pulls unnecessary dependencies, including image-library advisory warnings; dependency narrowing and public-release licensing remain open gates.

The beta remains incomplete. Next work includes a broader sourced issue catalogue, persistent catalogue edits, monitored searches, quality/upgrade rules, review UI, configuration, recovery acceptance and packaging. See [beta completion gates](beta-checklist.md). The current two-record matcher is not evidence of broad matching accuracy.

Raw observations, live links, client job evidence and full decisions remain local in ignored directories. Public code and test fixtures must contain no tracker credentials or private download URLs.
