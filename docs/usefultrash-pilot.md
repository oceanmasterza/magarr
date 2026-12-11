# UsefulTrash five-title acceptance pilot

## Live tracker test, 2026-12-02

ABtorrents is now enabled in Prowlarr as ID 50 with configured hostname usefultrash.net. Its advertised book mapping contains ebook category 7020 but not magazine category 7010. Five initial Books-category searches and a second complete ten-title survey without a category filter succeeded. All 41 rows in the unfiltered survey carried Prowlarr's freeleech flag. This verifies reported release flags, not the end time or accounting guarantees of the freeleech event.

Unfiltered counts: National Geographic 3; New Scientist 0; PC Gamer 0; BBC Science Focus 3; Digital Camera 3; The Economist 1; Good Food 5; BBC History 0; Linux Format 1; MagPi 25. The returned PDFs were standalone books/collections, including National Geographic Traveller Trips of Lifetime, BBC Focus Collection titles and Linux Format Master Linux Now. Other matches were unrelated books/audiobooks. No identified regular magazine issue was found. These results do not prove that no magazines exist elsewhere on the tracker.

No torrent was submitted: none of the observed results meets the regular-issue pilot target. The five-title UsefulTrash acceptance attempt remains unmet due to observed availability. Magarr remains on MyAnonamouse rather than switching its monitors to a tracker with no qualifying issues. Private raw responses are saved in `assessment/private/abtorrents-unfiltered-1796223832156.json`; do not publish this file because it contains download links. All existing torrents and original files remain untouched.

The 41 observed negative results were replayed through SearchService using the current seed issue records. All remained ineligible, including in the cached submission candidates; none was catalogue-matched. The regression fixture contains only search query, title, size and seeder count, with no tracker URLs or credentials. This is a negative-case regression check, not the independent mixed benchmark: it has no positive cases and cannot measure matching coverage or establish overall precision. The full suite passes 156 tests.

User requested this expansion on 2026-12-02 during a reported freeleech window. Target: at least five distinct publications from the original ten-title list, initially one independently identified regular issue per title. Increase issue coverage after these pass. Search hits alone do not count as success.

Connection check: the local Prowlarr indexer inventory currently contains enabled MyAnonamouse but no UsefulTrash entry. User has been asked to add/test UsefulTrash. Freeleech status and expiry have not been independently verified. Check the tracker/release eligibility before submitting; do not infer zero download credit from a title alone.

Settings now includes the selected tracker's readiness in Check connections: missing, disabled, wrong protocol, magazine category unconfirmed, or configured. This is a read-only inventory check with bounded responses and no exposure of Prowlarr credential fields. The live adapter identified MyAnonamouse ID 49 with magazine category 7010 on 2026-12-02. It does not establish tracker login or freeleech eligibility. After adding UsefulTrash, select its actual ID using the local connection override documented in windows-setup.md, restart Magarr, and check readiness before searching.

Prefer five available titles among New Scientist, PC Gamer, BBC Science Focus, BBC History and National Geographic; substitute another original-list title if availability or edition evidence is insufficient. Do not count spin-offs, annuals, packs or a different national edition as the requested regular issue. Catalogue evidence must be expanded before automatic matching across these titles.

Initial profile: single PDF, English, explicit edition/issue identity, 1 MiB–256 MiB, prefer TruePDF/retail release claims, no mandatory quality score. Inspect the actual downloaded PDF, page count, encryption and byte size. TruePDF/retail words are claims, not proof of image/text quality. Do not reject a usable scan merely because it lacks a preferred term.

For each success retain a report of publication/edition/issue, tracker, torrent hash, completion status, verified PDF inspection, source and library SHA-256 equality, final sorted path, and qBittorrent unlimited seeding limits. Keep original files, all torrents, and prior library copies. Never remove a torrent after import, failure, duplicate detection or upgrade. Counts: five distinct titles successfully downloaded and copied, not five releases submitted.

Remaining work before execution: connect UsefulTrash; select it through the application connection adapter; assess its magazine category/search results and freeleech indicators; verify five issue identities; run downloads and verified imports through Magarr; audit retained torrents and sources. Do not claim this pilot has run until the evidence exists.
