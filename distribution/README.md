# Magarr

## Optional plugins

Open **Settings → Plugins**. Enable each integration separately and choose **Configure**. Relay runs inside Magarr by default. Save an IRC network and choose **Connect to IRC**. You can also connect to an existing standalone Relay app with its local URL and API key. For Telegram, select the optional runtime in Windows Setup and sign in through Activity → Telegram. Disabling a plugin keeps its settings. See the [plugin guide](https://github.com/oceanmasterza/magarr/blob/main/docs/plugins.md).


Magarr is a magazine collection manager for Usenet and BitTorrent users. It monitors RSS feeds, talks to indexers and download clients, and keeps a library. It works with eleven torrent and Usenet download clients. Telegram and IRC downloads are optional plugins.

Source and release downloads: https://github.com/oceanmasterza/magarr. Website: https://magarr.media/ (static files from site/, published over FTPS to the domains.co.za host). Signed updates are not set up.

**Windows (x64) installer:** [Magarr 0.1.0 Windows x64](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-windows-beta) (`Magarr-0.1.0-windows-x64-beta.exe`, unsigned). Mainstream catalogue: https://magarr.media/catalogue/mainstream-v1.json. Full *Arr parity is incomplete; remaining gates stay documented. **Plan:** [docs/windows-public-release.md](../docs/windows-public-release.md). Linux after Windows; macOS out of scope. A local Docker compose file is [docker/docker-compose.yml](docker/docker-compose.yml). NAS-style archives are built by `scripts/package-nas.sh`. Neither is a registry image, Package Center listing, or App Center listing.

**Windows setup in this source tree:** [Magarr.iss](Magarr.iss) checks the registered folder, service and port before replacing shortcuts. A completed setup registers Magarr in Apps and Features, with the uninstall entry pointed at that installed folder. When the Magarr service already points at an installer-managed folder, Setup upgrades that folder and keeps the same service and port. A source checkout is not an installer-managed directory: Setup does not replace it, does not point the service at a new folder, does not register a second service, and does not list the checkout in Apps and Features. Uninstall stops Magarr, then removes the Magarr service when it points at the installed folder, that folder's program files, the PDF tools and Telegram runtime that Setup downloaded, its shortcuts, and the Windows Firewall rules that Magarr's own scripts added (`Magarr LAN TCP <port>`, `Magarr HTTPS TCP <port>` and the Relay DCC rule; a rule that names a program is removed only when that program is in this folder). Settings, databases, logs, and magazines stay in place, and the uninstaller says where. As in Sonarr's uninstaller, there is no prompt to delete them. When a file is still open in another program, the uninstaller names it. qBittorrent and magazines stored outside the installation are left in place. Do not install another copy over a live source service or change its port to work around a conflict. Setup offers Sonarr's three ways to start, and one is chosen: **Install Windows Service** (the default), **Create shortcut in Startup folder**, which starts the tray at sign-in, or **Do not start automatically**. With the service, no Startup shortcut is created and an earlier one is removed, so signing in cannot start a second copy. An upgrade starts from how the installation starts now. When a Magarr service is already registered, only the service is offered, because Setup keeps that service; uninstall first to change to one of the other two. For an unattended install use `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART`, with `/TASKS=` naming `service`, `startupshortcut` or `nostartup`, plus `desktopicon` and `telegram` as wanted. A list that names none of the three keeps how an existing installation starts, and installs the service on a new one.

An upgrade copies only the files that differ from the installed ones and removes files and folders the new version no longer has. While it runs, the files it replaces are kept under `.magarr-installer\transaction-<id>\before`, and a failed upgrade puts them back and says why it failed. After the new version has answered, those copies and the ones of every earlier Setup are deleted. What stays in `.magarr-installer` is the receipt, the result of the last Setup, the newest database snapshot, the ten newest Setup logs, and `failed-state-*` folders younger than 30 days. A Setup that was ended half-way does not block the next one. Only one Magarr process can own a data folder. A second copy exits with code 76, and the service host records that as a normal stop, not a crash, and stops no other process. The public beta predates these checks. Rebuild from the repository with `scripts/Build-WindowsInstaller.ps1 -LocalCandidate` (icon: `scripts/Build-MagarrIcon.ps1`). The installer shows a dedicated progress step during setup; shortcuts and the tray use `assets/magarr.ico`.

The installed `Start-Magarr.ps1 -CheckOnly` checks prerequisites without starting Magarr. `scripts/Test-WindowsInstallation.ps1` checks the installation against an independently recorded build manifest and hash; `-FilesOnly` limits it to package and receipt checks. The complete migration and rollback procedure is in `docs/windows-source-migration.md` in the source checkout, not in the installed program.

## Data preservation

Magarr imports separate, checksum-verified copies. It does not remove original files or torrents, stop seeding, or impose seeding limits. A fresh installation starts with an empty catalogue, disabled automation and no download-client credentials. Add magazines in the web interface and explicitly enable their monitors. Existing library files can be explicitly mapped and registered without copying or editing them.

## Development

Use Node.js 24.14 or newer. Install pinned dependencies with `npm ci --ignore-scripts`. Run `node --test test/*.test.mjs`. Build the pinned Sonarr parser source with `scripts/Install-DotnetSdk.ps1`, `scripts/Prepare-ArrSource.ps1` and `scripts/Build-ArrBridge.ps1 -Publish`. The service host is built with `scripts/Build-ServiceHost.ps1`.

PDF inspection requires `pdfinfo`; PDF covers additionally use `pdftoppm` from the same directory. EPUB and CBZ inspection use bounded archive checks. CBR needs an external UnRAR 7.23 or newer; the General settings page accepts its path. The private runtime can use `runtime/archive-tools/UnRAR.exe`. No UnRAR executable is included in this source candidate. Encrypted, solid or structurally ambiguous archives require review. Optional Telegram support uses a dedicated Python environment created by `scripts/Install-TelegramSupport.ps1`.

On a new installation, set `MAGARR_SETUP_PDFINFO` to the PDF inspector's absolute path and run `node scripts/initialize-install.mjs`. This command refuses to overwrite an existing installation. Start with `Start-Magarr.ps1`. Configure connections, directories and monitoring through the web interface.

The default address is http://127.0.0.1:8786/. On first browser open, Magarr asks you to **invent** a username and password (12+ characters). There is no Magarr cloud account and no credentials on magarr.media — that login is not your Windows login. See [docs/first-login.md](../docs/first-login.md). Scripts may still use the local `runtime/api-token` file. Browser sessions last 30 days and logout revokes the session. Never publish the token, runtime directory, Telegram sessions or client credentials.

LAN binding and a scoped Windows firewall rule are available. For remote access, configure native HTTPS with a certificate and matching PEM key, or use an HTTPS reverse proxy with explicit trusted proxy addresses. Set Public HTTPS URL in General settings. Native HTTPS uses port 8788 by default. After restarting, scripts/Enable-PublicHttps.ps1 can create a firewall rule scoped to the verified Magarr process and HTTPS port. Configure router forwarding separately; forwarding the HTTP port does not make it suitable for public access.

## Backup and proxy settings

Encrypted backups include credentials and configured TLS certificate/key files. Verify and stage a backup in System / Backup, then choose Replace on next restart. The startup transaction retains rollback files, signs browsers out and leaves restored automation disabled. A failed startup triggers rollback on the following start. Review restored paths before re-enabling automation.

General settings offers HTTP/HTTPS outbound proxy configuration with a host bypass list and protected credentials. This affects Magarr HTTP requests except the public-DNS-pinned direct-download, direct-feed and optional catalogue-mirror transports. It also excludes Telegram MTProto and traffic generated by SABnzbd/qBittorrent. Changes apply after restart.

## Distribution status

Source staging excludes private runtime state, original media, private tracker observations and local pilot reports. Historical magazine metadata used by regression tests is not automatically installed as a user library.

The parser uses GPL-3.0 Sonarr components. See THIRD-PARTY-NOTICES.txt and licenses for exact upstream evidence. Dependency notices, corresponding-source delivery, a clean-machine installation, and an independent security review remain public-release gates. Authenticode signing is not set up. Upgrade replaces program files and keeps the configuration, databases, logs, and library. Uninstall removes the service and program files and keeps the configuration, databases, logs, and library. A successful unit-test run does not close the remaining gates.

## Metadata, discovery and direct downloads

Magazines / Metadata provides field locks, source comparisons and revision-safe edits. Cover dates and confirmed/estimated release dates remain separate. Internet Archive candidates require review; no archive upload date is treated as a release date. ISSN fields validate identifiers but do not imply an ISSN database subscription.

Settings / Sources links to discovery, direct downloads and OPDS reader access. Discovery supports Archive metadata and optional local Openbooks search, plus manually configured Anna's Archive/LibGen HTTPS mirror searches. Mirrors and markup may change; challenge/login failures are explicit. These searches do not confirm magazine identity or automatically retrieve files.

Direct downloads support HTTPS file URLs, Pixeldrain single-file links, supported MediaFire pages and Mega public file links. Transfers are disabled by default, bounded, cancellable and staged for issue confirmation before copy import. Retry retains old partial files and starts a new attempt. Mega folders and accounts are not supported, and a Mega download cannot be resumed. Optional JSON, RSS or Atom publisher feeds require preview/confirmation before future-item automation and preserve deduplication state. Publisher sites generally need an adapter to provide this feed format; this is not a universal publisher scraper.

OPDS is disabled by default and serves verified library copies only. Compatible readers must send an Authorization: Bearer header; Basic-only readers are unsupported. No token belongs in a URL. Range requests and live client compatibility certification remain outstanding.

Encrypted restores disable the new download/feed/provider/reader settings; queued direct transfers require review. No changes remove torrents or original files.

## Magazine metadata

Settings / Metadata contains Wikidata identity lookup, write-only Google Books credentials and connection test, historical magazine volume previews, edition/source bindings, reviewed issue additions and refresh scheduling. Google results retain exact-title match indicators; a successful connection does not guarantee coverage. Publisher adapters support New Scientist, National Geographic and HistoryExtra. Pocketmags and The Economist Newsstand metadata require review. Archive continuation is available for Pocketmags, New Scientist, HistoryExtra and the bounded Economist gallery.

Automatic publisher additions require an initial reviewed binding and explicit opt-in. They can become eligible for existing acquisition monitors. Forecasts estimate cover periods only and never create issues or downloads. Source history coverage remains partial; identifiers and raw cover dates are not proof of a complete current inventory. Telegram is under Activity and linked from Settings / Download Clients.

Metadata is cached in a local SQLite database across restarts. Cache lifetime, empty-result lifetime and quota cooldown are editable in Settings / Metadata. Completed collections stop automatic source requests; Follow new issues is an explicit opt-in. Archive pages and identifiers remain locally available. Provider inventories are not guaranteed worldwide publication histories; see the coverage messages on each source.
