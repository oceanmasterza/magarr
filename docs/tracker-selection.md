# Selecting a torrent tracker

In Search releases, choose Prowlarr (torrent), then choose an enabled tracker from Torrent tracker. Newly added Prowlarr trackers appear when the page is opened again. The configured default remains available. Choosing a tracker applies to that search only; it does not change existing monitors or connection settings.

The authenticated `GET /api/v1/indexers` endpoint returns `{items:[{id,name,category}],defaultId}`. It projects enabled torrent trackers only, without credentials or private links. `POST /api/v1/search` accepts an optional numeric `indexerId`; selection is revalidated against Prowlarr before searching. Omit it or send null to retain the configured default. Usenet uses its existing provider and does not accept a torrent indexer selection.

Magazine category 7010 is preferred when advertised; otherwise advertised Books category 7000 is used. The configured default retains its configured category. Where neither is advertised, 7010 remains the conservative fallback. When a search with words finds nothing in 7010, the indexer is asked once for 7000, unless categories were chosen for it under Settings → Indexers. Listings are not proof of freeleech, account privileges, complete payloads or identity. Catalogue, language, edition and quality checks apply equally to every tracker.

Live acceptance on 3 December 2026 reused the existing Chrome Magarr tab: selected DocsPedia, searched PC Gamer and observed five results under review, including distinct UK and USA March 2025 issues. No grab was submitted. The full 194-test suite passed; an initial missing server adapter method was corrected before this successful live test.
