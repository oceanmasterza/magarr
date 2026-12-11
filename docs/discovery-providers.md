# Catalogue discovery and optional IRC search

## Implemented

Internet Archive search uses its public `advancedsearch.php` JSON endpoint and `metadata/{identifier}` item endpoint. Search text is tokenized and quoted rather than interpolated as provider query syntax. The collection and maximum result count are editable in the web UI; the default collection is `magazine_rack`. Pages are bounded to 50 results, item file inspection to 2,000 entries, responses to 2 MiB and requests to 20 seconds. Redirects are rejected. Only fixed `https://archive.org` endpoints are fetched. Results remain unverified; an archive date is never promoted to a release date. Inspection provides source provenance and document URLs, without downloading or automatically adding an issue.

An optional local Openbooks bridge implements the upstream WebSocket protocol: connect (type 1), then search (type 2). It never sends download (type 3), invokes library deletion, or fetches the Openbooks library endpoint. Settings are stored privately and edited in the discovery web page. The endpoint must use a loopback IP literal; this avoids exposing an unauthenticated arbitrary network target through the integration. Run Openbooks separately and configure its IRC network there. Magarr provides search-only integration, not Openbooks installation or unattended IRC document acquisition. Openbooks allows only one connected client in the reviewed source; an already-open Openbooks client can cause the Magarr bridge to fail.

The bridge bounds search queries, time, cumulative message bytes, retained results and request frequency. The server will exchange IRC messages and may receive a search-result list when the user runs a search. No live IRC search was performed during implementation. Magazine coverage remains unmeasured. Tests exercise the wire protocol with a synthetic socket, including refusal of non-loopback targets and malformed/oversized responses. This is not live compatibility acceptance.

Optional Anna's Archive and LibGen manual catalogue search adapters are implemented. Each requires an explicit HTTPS mirror origin in web settings and is disabled by default. Anna's Archive uses its table search layout; LibGen supports the tablelibgen layout with 9-column full and 5-column compact rows. Results provide source record links and remain unverified. Both adapters use public DNS pinning, 20-second request deadlines, a 2 MiB response bound, no credentials, no HTML rendering and explicit challenge/login/layout errors. They do not bypass anti-bot controls, resolve document download links or perform unattended acquisition. Mirror layouts were derived from primary Shelfmark source and tested using synthetic fixtures; no live mirror compatibility or magazine coverage claim is made. XDCC.eu was reviewed as a pack-search website; no supported public API was established.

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
