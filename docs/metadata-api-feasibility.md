# Magazine metadata API feasibility

Read-only pilot, 4 December 2026. Reproduce from the repository root with `node tmp/metadata-api-pilot.mjs`; inspect `tmp/metadata-api-pilot.json`. This makes twelve small public metadata requests, at most one per second per source, with five returned rows, a 20-second timeout and a 1 MiB response limit. It does not fetch magazine files or use credentials. Re-running overwrites the evidence file. No production code or settings were changed.

## Recommendation

Keep the existing retailer title discovery and publisher/retailer issue preview as the practical primary path. Add Internet Archive only as a reviewed historical evidence source, not an automatic current-issue authority. Pilot Google Books with a user-supplied restricted API key before implementing more history ingestion. Defer SerpAPI until a credentialed comparison demonstrates enough extra coverage to justify its quota/cost. Do not add Crossref or Open Library as automatic mainstream magazine issue generators.

These sources can complement each other, but this pilot does not establish an exhaustive worldwide directory, publication schedule or latest-issue feed. Zero results do not prove a magazine does not exist. Large result counts are not issue counts.

## Google Books: genuine magazine filter, untested coverage

The official volume search supports `printType=magazines`, title operators, pagination and a maximum of 40 results per request. Public requests require an application API key or OAuth identification according to the official documentation. These are volume records; source type and publication identity still need validation before treating a record as an issue. [Google Books API guide](https://developers.google.com/books/docs/v1/using)

Our unauthenticated five-row queries for National Geographic, PC Gamer and BBC History all returned HTTP 429. Therefore no coverage, issue quality or current-issue conclusions can be drawn from this run. Production should expose an optional private API-key setting in the web UI, quota diagnostics, caching and cooldown, rather than silently relying on anonymous access.

## SerpAPI: different API, real magazine option

Its documented endpoint uses `engine=google_books` and `document_type=magazines`; do not pass the official Google API's `printType` parameter here. It also documents `start_date` and `end_date` in YYYYMMDD format, a required SerpAPI key, and search-result metadata including title, book ID and date. This is a Google search results adapter, not a separate authoritative magazine registry. [SerpAPI Google Books documentation](https://serpapi.com/google-books-api)

No authenticated request was made and no paid quota was consumed. A later bounded trial should compare the same three titles against official Google Books, count exact edition matches with actual issue labels, and reject page/article hits as issue records. Dates and search snippets alone are insufficient.

## Crossref: DOI metadata, not a mainstream magazine catalogue

Crossref exposes deposited scholarly metadata without sign-up. It supports exact `container-title` and `issn` filters and registered work types such as `journal-article` and `journal-issue`. Neither type means consumer magazine; an article's issue locator is not an independent issue record. There is no documented consumer-magazines-only filter. [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/), [filter reference](https://www.crossref.org/documentation/retrieve-metadata/rest-api/rest-api-filters/)

Exact container-title queries returned HTTP 200 and zero records for all three pilot names. This does not rule out spelling variants, other ISSNs or differently deposited records. Crossref is useful for scholarly serial identifiers and article enrichment when an exact serial match exists, not this pilot's primary issue source.

## Internet Archive: useful history, unsafe automatic identity/date assumptions

Advanced search provides fielded title, collection, media type and date queries with JSON output. `mediatype:texts` includes more than magazines; `collection:magazine_rack` is collection membership, not a strict bibliographic issue classification. [Internet Archive advanced search](https://archive.org/advancedsearch.php)

The combined collection/text/title queries returned 404 National Geographic, 96 PC Gamer and 13 BBC History matches. Only five records per title were examined. National Geographic mixed Kids, History, international editions and an apparent article. PC Gamer included Polish editions and a game guide. BBC History included annual packs. A PC Gamer item labelled July 1999 carried a 2025 date, and a National Geographic title referring to 1943 carried a 2016 date. Never substitute these dates for a verified cover date. No completeness or current circulation was established.

Use an explicit selected collection/edition mapping, preserve the original item identifier and source fields, distinguish packs from single issues, and require review for conflicting dates or uncertain identities. These metadata observations say nothing about download authorization or file availability.

## Open Library: enrichment with false-positive controls

Search returns book works and editions by default, with title, publisher, subjects and identifiers. The documented search interface does not provide a strict magazine-only switch. Subject labels such as Periodicals can help review but are not an authoritative type guarantee. [Open Library search API](https://openlibrary.org/dev/docs/api/search)

Title queries returned 3,307 National Geographic, 18 PC Gamer and nine BBC History matches. The first five National Geographic hits were Readers/almanac works; BBC History mixed natural-history books, audio and related publications. PC Gamer did include a Periodicals-labelled record, alongside unrelated books and a twelve-issue subscription record. Use this source for reviewed identifiers/covers or publisher enrichment, not generating monthly issues.

## Next acceptance test

With a configured Google key, sample a known publication/edition and twelve publisher-confirmed issue labels. Measure exact title identity, issue-label/date agreement, duplicates, regional collisions and missing issues. Compare SerpAPI only if it is separately configured. Keep publication, edition, issue and article identifiers distinct; record evidence and confidence per field. Reject conflicting source dates rather than manufacturing a release schedule. Source selection and optional credentials belong in the web UI, with no YAML or silent paid requests.
