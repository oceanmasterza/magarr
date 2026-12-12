# Magarr personal beta 0.1.0

Accepted scope: 3 December 2026. The user accepted the documented limitations for the personal beta and explicitly retained the remaining checks and public-release review as outstanding work. No public publication or redistribution is authorized until the [Windows public release plan](windows-public-release.md) success criteria are met.

**Public Windows beta (Dec 2026):** Unsigned installer [v0.1.0-windows-beta](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-windows-beta); catalogue https://magarr.media/catalogue/mainstream-v1.json. Next: Linux installer. macOS permanently out of scope. New chats: [START-HERE.md](../START-HERE.md) and [AGENTS.md](../AGENTS.md).

## Ready for personal use

- Windows local web app at http://127.0.0.1:8787/, with 30-day login persistence and background launcher.
- Catalogue, missing issues, release search, tracker selection, metadata review, monitoring, queue/history, notifications, manual import and library views.
- PDF quality preferences, size and term filters, cutoff handling and separately retained upgrade copies. Release claims are not verified document quality.
- Prowlarr/qBittorrent and SABnzbd live acquisition/import paths. Eight verified acquisitions across five publications; seven pilot torrents retained indefinitely.
- 219 catalogue issues across six publications and seven editions, preserving uncertain editions and provenance.
- Telegram channel browsing, search/filter, explicit downloads, saved search groups and background polling configured through web settings. The connected enmagazine channel and two downloads were tested.
- 198 passing regression tests, including integrated upgrade submission/restart/import/cutoff coverage. Isolated package startup, parser, authentication and session restart checks passed.

## Checks still outstanding

- Representative unseen 100–150-release matching benchmark containing independently established positive identities. No 99% precision claim.
- A qualifying live tracker quality upgrade; integrated tests use simulated client/inspection boundaries.
- Original UsefulTrash five-publication acquisition target. Mixed-source success does not satisfy that tracker-specific target.
- Public-release licensing, exact dependency source provenance and corresponding-source review. All source packages remain private/internal, redistributionApproved=false.
- Telegram global public-post search requires account capabilities unavailable in the tested account. A future new-file arrival has not yet demonstrated unattended polling end to end; historical downloads and zero-new polling were verified.
- Second-machine installation and interactive tray-menu checks. The source package requires documented host prerequisites; it is not a standalone public installer.

## Retention and operation

All torrents remain available for seeding indefinitely, with ratio, seeding-time and inactive-seeding-time limits explicitly unlimited. A stalledUP state means complete and awaiting peers, not stopped. No cleanup, source move or torrent deletion is part of Magarr's workflow. Library imports are separate hash-verified copies; originals remain untouched.

Use the existing running app. See windows-setup.md for background launch and setup on another host. Source bundles exclude runtime credentials, Telegram sessions, private tracker evidence and downloaded content. Keep the current local runtime and payload directories when using this release; the bundle is not a backup of them.

The previous chronological evidence and failed benchmark attempts remain in beta-checklist.md and matching-benchmark.md. Accepted limitations are not relabelled as passed tests.
