# Catalogue discovery and optional IRC search

## Implemented

Internet Archive search uses its public `advancedsearch.php` JSON endpoint and `metadata/{identifier}` item endpoint. Search text is tokenized and quoted rather than interpolated as provider query syntax. The collection and maximum result count are editable in the web UI; the default collection is `magazine_rack`. Pages are bounded to 50 results, item file inspection to 2,000 entries, responses to 2 MiB and requests to 20 seconds. Redirects are rejected. Only fixed `https://archive.org` endpoints are fetched. Results remain unverified; an archive date is never promoted to a release date. Inspection provides source provenance and document URLs, without downloading or automatically adding an issue.

An optional local Openbooks bridge implements the upstream WebSocket protocol: connect (type 1), then search (type 2). It never sends download (type 3), invokes library deletion, or fetches the Openbooks library endpoint. Settings are stored privately and edited in the discovery web page. The endpoint must use a loopback IP literal; this avoids exposing an unauthenticated arbitrary network target through the integration. Run Openbooks separately and configure its IRC network there. Magarr provides search-only integration, not Openbooks installation or unattended IRC document acquisition. Openbooks allows only one connected client in the reviewed source; an already-open Openbooks client can cause the Magarr bridge to fail.

The bridge bounds search queries, time, cumulative message bytes, retained results and request frequency. The server will exchange IRC messages and may receive a search-result list when the user runs a search. No live IRC search was performed during implementation. Magazine coverage remains unmeasured. Tests exercise the wire protocol with a synthetic socket, including refusal of non-loopback targets and malformed/oversized responses. This is not live compatibility acceptance.

Optional Anna's Archive and LibGen manual catalogue search adapters are implemented. Each requires an explicit HTTPS mirror origin in web settings and is disabled by default. Anna's Archive uses its table search layout; LibGen supports the tablelibgen layout with 9-column full and 5-column compact rows. Results provide source record links and remain unverified. Both adapters use public DNS pinning, 20-second request deadlines, a 2 MiB response bound, no credentials, no HTML rendering and explicit challenge/login/layout errors. They do not bypass anti-bot controls, resolve document download links or perform unattended acquisition. Mirror layouts were derived from primary Shelfmark source and tested using synthetic fixtures; no live mirror compatibility or magazine coverage claim is made. XDCC.eu was reviewed as a pack-search website; no supported public API was established.

## Title search across sources

Searching for a title to add asks every enabled source in one pass, side by side. The result lists each source with its status (responded, failed, timed out, or skipped) and how many titles it returned. A slow or failed source does not empty the others.

- Always asked: the mainstream catalogue, locally cached catalogue titles and your library, Wikidata, retailer title metadata, and your configured indexers.
- The mainstream catalogue is the hosted title catalogue at `https://magarr.media/catalogue/v1/search`. It holds magazine title metadata only, no files. An installed copy sends the search text there; when the hosted catalogue does not answer, the catalogue file shipped with Magarr is searched instead.
- Google Books needs your own API key, saved in Settings / Metadata. Without one it is listed as not configured (`api-key-required`). The other title sources need no key of their own; indexers use the connection already saved for them.
- Internet Archive is on by default and can be turned off in the discovery settings.
- Anna's Archive, LibGen and Openbooks are off by default. Each is asked only after it is enabled; the two mirrors also need an HTTPS mirror origin. Until then they show as skipped.
- Telegram is shown as skipped: it searches only its own indexed channels. ISSN Portal is shown as skipped: it has no title search.

Results stay unverified. Nothing is downloaded by a title search.

## Title database

The title database is held by the [metadata server](metadata-server.md) and is not part of any installer. The file is `data/title-database.sqlite`. `TitleDatabase.inMemory` in `src/mainstream-database.mjs` loads all of it into memory, and `TitleAnswers` in `src/metadata-server.mjs` keeps up to 64 MB of finished answers there too, until the database is rebuilt. An app asks the server first; without it, Add New uses the hosted catalogue and the live providers.

### How a name search is ordered

`TitleDatabase.search` lists titles in this order. Inside each step, a magazine still published comes before one that ended, and the more widely read title comes first.

1. The name as typed, or the ISSN (`0013-0613`, `ISSN 0013-0613`).
2. The same name written another way: without spaces (`pcgamer`), without the apostrophe (`readers digest`), `et` or `and` for `&`, without accents.
3. Another name of the title (`natgeo`, `vogue uk`).
4. A name that starts with the words typed.
5. A name that holds the words as whole words, plural or singular (`garden` finds `Gardens Illustrated`).
6. A name that starts with the letters typed, then a name with a word that starts with them.
7. Initials (`bhg`).
8. Another name of the title that holds the words.
9. A word that holds the letters typed (`flower` finds `Mayflower`), only when a search for one word of four letters or more found fewer than 25 titles.
10. A close spelling: one or two letters off (`national geografic`), or a short form (`natl geographic`), only when fewer than five titles were found.

A search for one word may be a word half typed. A title that starts with those letters and is far better known than any title that has the word itself is listed with step 4: `vog` lists Vogue before Vog Volapuka.

When nothing is found, the search runs again without one word. A country word that was left out (`pc gamer us`) puts the edition of that country first.

`test/title-search-quality.test.mjs` holds the searches and the titles each must list first. On the server it also runs about 90 well-known names against the real database and checks the time: half of all searches under 15 ms and 95 in 100 under 60 ms.

### In the app

Add New shows the number of results, then the cards. Above the cards, Sort (relevance, title, first year) and a list for language, country, frequency and state appear when the results differ in them. A card shows publisher, country, language, frequency, years, ISSN, other names and a link to the record. A magazine already in the library is marked. When nothing has the name as typed, "Did you mean" offers the nearest name. Down from the search box moves into the results; Up, Down, Home and End move through them; Escape returns to the box.

The search box in the header lists magazines in the library first, then up to five titles to add in the same order as Add New, then "Search for", which opens Add New with what was typed.

A search is sent 450 ms after the last key. A new search cancels the one before it. The app reuses an answer from the server for ten minutes. When the server does not answer, both places say so and list the library and the other sources.

The file is built from the ingest database, which stays on the build machine:

1. `node scripts/catalogue-ingest.mjs` collects titles (resumable, as before).
2. `node scripts/catalogue-enrich.mjs enrich --minutes 60` asks Wikidata for every item that is a magazine or a subclass of magazine, most-linked first, and stores alternative labels, ISSN, ISSN-L, publisher, country, language, publication interval, inception and dissolution dates, official website, logo file name and the sitelink count. `misses` looks up titles from the coverage list that are still absent. Both send one request at a time with a generic client name, wait on 429 and 5xx, commit one batch per transaction, and resume from the queue kept in the database.
3. `node scripts/catalogue-world.mjs fetch --minutes 45`, then `apply`, collects magazines of every country from the Wikidata query service: all non-scholarly magazines, periodicals with a Wikipedia article, and the pages that 75 Wikipedias file under "Magazines by country", with their names in the language of the magazine. It asks for 600 titles at a time, so a full run is a few hundred requests. It replaces the long detail pass of step 2 for a full rebuild.
4. `node scripts/catalogue-lists.mjs fetch`, then `apply`, adds the names on Wikipedia's "List of magazines in ..." pages, many of which have no article.
5. `node scripts/catalogue-library.mjs read <file>`, then `apply`, reads the Library of Congress serials file (a free 432 MB download, linked at the top of the script) and keeps newsstand titles only. Do not page through the library's search service: it allows 30 requests a minute and blocks a client for 72 hours beyond that.
6. `node scripts/catalogue-enrich.mjs clean` gives each country and language one name, merges rows with the same normalised title that add no conflicting fact, gives a shared ISSN to the more complete row and records the reason on the other, marks academic journals, newspapers and websites as junk, and records the source of each field under `identifiers_json.provenance`.
7. `node scripts/build-title-database.mjs` writes the server's file with every non-junk title (the full tier, about 18 MB); `--tier mainstream` writes a smaller file limited to current titles with an ISSN or publisher.
8. `node scripts/check-title-database.mjs` runs the integrity checks on both files and exits 1 on any failure.
9. `node scripts/catalogue-coverage.mjs --misses` measures the list in `test/fixtures/mainstream-coverage.json`, and with `--list world` the one in `world-coverage.json`; `node scripts/bench-title-search.mjs` prints cold-open time and p50/p95/max.

The server loads a rebuilt file within a minute. Installed apps need no update.

Title ids are assigned in rank order: titles still published first, then the most linked and most complete. Exact and prefix lookups use a folded-name table, word lookups use FTS5 with one to three letter prefix indexes, ISSNs have their own table, and a one-edit correction is tried only when nothing matched a whole title or alias. Results are ordered exact title, exact alias, title prefix, word in title, alias prefix or word, correction.

Measured on the build machine on 2026-12-24: the full tier holds 67,393 titles in 18.5 MB (8.6 MB compressed), and loads into memory in about 30 ms. The coverage list found 583 of 600 titles (97.2%), 29 of 30 ISSNs and 44 of 50 short names; the world list, 238 well-known magazines of 55 countries that the first list leaves out, found 224 (94.1%), against 168 before this run. 17,610 titles still have no country. Coverage of China, India, Korea and most of Africa stays thinner than that of Europe and the Americas until the Library of Congress file of step 5 has been read.

## Indexer search

Each indexer is asked for up to three pages of 100 results. Paging stops when a page is short or repeats earlier rows. A source that may hold more is marked as limited. An issue search also sends extra queries built from the publication title and cover date, because a release named by month is not found by a search for the issue number. Up to 3,000 releases are evaluated and the best 500 are shown.

A release with no language tag is not read as the wanted language; it stays for review. The code has an `assumeUntaggedLanguage` option that would read such a release as the wanted language. It is off, and there is no setting that turns it on.

## Read-only benchmark

`tmp/discovery-provider-benchmark.json` records three successful Internet Archive searches on 3 December 2026: The MagPi returned 280 broad matches, BBC History Magazine 39 and PC Gamer 196; each returned 25 records for inspection. These include wrong languages and unrelated records. Verified issue matches: zero. Downloads: zero. Counts measure discovery response availability, not magazine acquisition precision.

## Integration contract

- `DiscoveryProviders.fromRoot(root)` loads private `runtime/connection-secrets/discovery-providers.json`.
- `GET /api/v1/discovery` -> `status()`.
- `PUT /api/v1/discovery` -> `save({expectedRevision,settings})`.
- `POST /api/v1/discovery/search` -> `search({query,page})`.
- `POST /api/v1/discovery/details` -> `details({id})`.
- `POST /api/v1/discovery/catalogue/search` -> `searchOptional({provider:'annas'|'libgen',query})`.
- `POST /api/v1/discovery/irc/search` -> `searchIrc({query})`.
- `renderDiscoveryProviders(root,token,onUnauthorized)` renders all settings and manual search.

Every route must remain under existing authentication/origin enforcement. Private settings must be included in encrypted backup and preserved on restore with `openbooksEnabled`, `archiveEnabled`, `annasEnabled` and `libgenEnabled` disabled until reviewed. No automatic polling exists. No file acquisition or import is performed by this module.

## Primary references

- https://archive.org/developers/metadata.html
- https://archive.org/advancedsearch.php
- https://github.com/evan-buss/openbooks
- https://github.com/evan-buss/openbooks/blob/master/server/routes.go
- https://github.com/evan-buss/openbooks/blob/master/server/messages.go
- https://github.com/evan-buss/openbooks/blob/master/server/websocket_requests.go
- https://www.xdcc.eu/

- https://github.com/calibrain/shelfmark/blob/main/shelfmark/release_sources/libgen/scraper.py
- https://github.com/calibrain/shelfmark/blob/main/shelfmark/release_sources/direct_download/annas_archive.py
