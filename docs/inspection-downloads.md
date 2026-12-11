# Downloads for identity inspection

Search results for regular torrent PDF magazines offer **Download for inspection**. Its separate confirmation explains permanent seeding and the absence of library import. This lets a user examine a magazine whose catalogue metadata is incomplete, without falsely labelling it an automatic match.

The authenticated `POST /api/v1/grab-inspection` requires `resultId` and `confirmed:true`. It accepts only current torrent search results for recognised regular magazine publications, with eligible PDF quality, no VIP restriction and no pack/special/video classification. Torrent metadata must contain exactly one PDF within the profile size limits. Submission intent and inspection-only intent are durable before the client call. Existing torrent identities are retained without resubmission.

After completion, the worker validates the PDF, records its hash/page count and transitions to `awaiting-review`. It never resolves a catalogue identity or creates a library copy for this mode. Downloads and notifications display that state. Use the existing Manual import workflow only after inspecting the file and verifying catalogue metadata. Original files and all torrents are retained indefinitely.

Live acceptance, 3 December 2026: existing Chrome submitted DocsPedia's Linux Format March 2025 candidate explicitly for inspection. It reached awaiting-review with issueId null and import null: 7,852,487 bytes, 100 pages, SHA-256 `00988dae623e716d82af962fa64dc225d11a4d2b266c47ee1a0abc38294ac7c3`. Page 3 inspection confirmed English text and March 2025 / LXF325. This is an inspection download, not a completed library import or verified market edition. The full suite passes 196 tests.
