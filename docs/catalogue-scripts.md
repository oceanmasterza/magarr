# Title catalogue scripts

Four scripts collect and measure the magazine titles behind the [title database](discovery-providers.md#title-database). They read public metadata only: no issue file, cover or page image is requested, and no download client is contacted. They run on the build machine. An installed copy of Magarr never runs them.

All four work on the ingest database `runtime/catalogue-ingest.sqlite`, which Git ignores. Run them from the repository root with Node.js 24.14 or newer. Each prints JSON.

| Script | Network | What it does |
| --- | --- | --- |
| `scripts/catalogue-ingest.mjs` | Yes | Collects titles into the ingest database |
| `scripts/catalogue-archive.mjs` | `fetch` only | Adds Internet Archive magazine titles |
| `scripts/catalogue-enrich.mjs` | `enrich` and `misses` | Adds Wikidata facts, then cleans the rows |
| `scripts/catalogue-coverage.mjs` | No | Measures how many well-known magazines a database answers |

## catalogue-ingest.mjs

```powershell
node scripts/catalogue-ingest.mjs
```

It takes no arguments. It writes three files under `runtime/`:

| File | Holds |
| --- | --- |
| `catalogue-ingest.sqlite` | The titles collected so far (`ingest_titles`) |
| `catalogue-ingest.checkpoint.json` | Where to resume |
| `catalogue-ingest.log` | One JSON line per event |

A run that is stopped resumes from the checkpoint and keeps its original 24-hour deadline. A second copy started while one is running prints `already-running` and exits. Optional sources are used only when their credentials are present in the environment or in the private settings; the script never prints them, and a Google Books key is replaced by `[redacted]` in the log.

## catalogue-archive.mjs

```powershell
node scripts/catalogue-archive.mjs fetch --minutes 10
node scripts/catalogue-archive.mjs apply --min-issues 3
```

`fetch` reads the Internet Archive search API one request at a time, pausing and backing off on 429 and 5xx answers, and stores what it finds in staging tables. Each page is committed with its cursor, so a stopped run resumes at the next page. `--minutes` is how long it may run (10 by default).

`apply` works offline. It keeps a title only when the title has a collection of its own or at least `--min-issues` dated issues (3 by default), matches it to an existing row by ISSN or by title, and otherwise adds a new row.

## catalogue-enrich.mjs

```powershell
node scripts/catalogue-enrich.mjs enrich --minutes 8 --min-sitelinks 1
node scripts/catalogue-enrich.mjs misses --minutes 3
node scripts/catalogue-enrich.mjs clean
```

| Command | What it does |
| --- | --- |
| `enrich` | Asks Wikidata for every item that is a magazine or a subclass of magazine, most-linked first. Stores other names, ISSN, ISSN-L, publisher, country, language, how often it appears, first and last years, website and the number of Wikipedia links. Fills empty fields only |
| `misses` | Looks up the titles in `test/fixtures/mainstream-coverage.json` that the database still lacks |
| `clean` | Offline. Merges duplicate rows, marks academic journals, newspapers and websites as junk, and records where each field came from |

`enrich` and `misses` send one request at a time and wait on 429 and 5xx answers. Every batch is one transaction and the queue is kept in the database, so a stopped run resumes where it ended.

## catalogue-coverage.mjs

```powershell
node scripts/catalogue-coverage.mjs
node scripts/catalogue-coverage.mjs --db runtime/catalogue-ingest.sqlite --misses
```

It searches a database for each magazine in `test/fixtures/mainstream-coverage.json` and reports how many it found. Without `--db` it measures `data/title-database.sqlite`. An ingest database is first built into a temporary title database in memory, so both kinds of file are measured the same way. `--misses` lists the titles that were not found instead of counting them.

| Counted as found | When |
| --- | --- |
| By title | The title is among the first five results with an exact title or other-name match |
| By short name | The expected title is among the first five results |
| By ISSN | A search for the ISSN returns the title first |

## Order

1. `catalogue-ingest.mjs`
2. `catalogue-archive.mjs fetch`, then `apply`
3. `catalogue-enrich.mjs enrich`, then `misses`, then `clean`
4. `scripts/build-title-database.mjs` and `scripts/check-title-database.mjs`, described under [Title database](discovery-providers.md#title-database)
5. `catalogue-coverage.mjs --misses`

The title database is licensed under [MITNC-1.0](../licenses/MITNC-1.0-title-database.txt). It stays on the [Magarr server](metadata-server.md) and is not part of any installer.
