# Changelog

What changed for a person who uses Magarr. The newest entry is first.

## Unreleased

Not in a published installer yet.

### Added

- Guides for adding a magazine, importing a folder you already have, connecting an indexer, backup and restore, updating and uninstalling, and troubleshooting with the location of each log. They are on the wiki and in [docs/user-guide.md](docs/user-guide.md).
- A Health checks wiki page. Each problem on **System → Status** now has a **Wiki** link to its explanation.
- Plain words for every error code the API sends. A failed request used to show text such as "Request failed (504): metadata server timeout."
- A reference for the title catalogue scripts in [docs/catalogue-scripts.md](docs/catalogue-scripts.md).
- A "Page not found" page for magarr.media.
- **System → Status** warns when a download client or an indexer stops answering, also when nothing is downloading. Clients and Prowlarr are checked every 15 minutes, indexers every 6 hours. The check is listed under **System → Tasks**.
- **Remove** for a failed IRC, Relay or direct download, on its own page and in **Activity → Queue**. The downloaded files are kept.
- A **Frequency** list when adding a magazine and in **Edit** on its page.
- Several magazines can be added at once from **Add New**: tick the results, then **Add Selected**.
- Indexer statistics name each indexer and say why a search failed.
- Tests that fail on a dead link, on a link to another project's support pages, on a claim of a Docker Hub image, Package Center, App Center, a supported `.deb` or macOS, and on a private network address in the repository.

### Changed

- The title database is only on the Magarr server. No installer contains it. It is licensed under MITNC-1.0; the application stays GPL-3.0-only.
- Cover reading sends the front-page image to the Magarr server, which passes it to GPU Hub. The GPU Hub key is only on the server.
- Shortcuts start the windowless `Magarr.exe` launcher, so no terminal window appears.
- A folder is chosen in the folder window instead of being typed.
- Relay (IRC and XDCC) is built in and stays off until it is enabled under **Settings → Plugins**.
- "Magazine" replaces "publication" in health messages, error messages and the wiki.
- A search no longer waits for a slow indexer. Each indexer gets 10 seconds, the rest finish in the background and are kept for 5 minutes. In a test with 34 indexers the first search took 10 seconds instead of 66.
- A magazine whose frequency is unknown gets no forecast issues. It used to get 24 monthly ones.
- Magarr checks who may open its private files without PowerShell. Starting Magarr and saving a download client, an indexer or Telegram details no longer wait for PowerShell to start.

### Fixed

- The README sent a person who installed the published beta to port 8786. That installer listens on port 8787.
- The wiki named System pages that do not exist (Backups, Logs) and said a backup never holds passwords. An encrypted backup does.
- The Relay and Telegram plugins page was missing from the site map.
- The source setup notes said no `npm` install is needed. Two pinned packages are.
- Magarr stopped at start-up when PowerShell needed more than 30 seconds to start.
- The app sometimes showed the title server as not reachable while it was answering.
- The notification-area icon used a tenth of a processor core all the time.
- The folder window waited up to 8 seconds for drive names. It shows the drive letters after a second and a half.
- A failed IRC, Relay or direct download kept "1 download needs attention" on **System → Status** with no way to clear it.

## 0.1.0 Linux experimental — 2026-12-12

- [Linux x64 tarball](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-linux-experimental) for a manual install. Experimental; search was tested with a sample Newznab feed, not a live indexer.
- Synology-style and QNAP-style archives for manual tests. They were not installed through Package Center or App Center.

## 0.1.0 Windows beta — 2026-12-12

- First public [Windows x64 installer](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-windows-beta). Unsigned. Listens on port 8787.
- The mainstream catalogue at <https://magarr.media/catalogue/mainstream-v1.json> as an optional import list.
