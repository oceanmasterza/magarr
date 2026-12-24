# Download client instances

Magarr supports additional qBittorrent, Transmission, Deluge, rTorrent, Aria2, Flood, SABnzbd, NZBGet, Usenet Blackhole, Synology Download Station, and NZBVortex instances under Settings → Download Clients. Each has an enabled flag, priority and optional publication tags. The lowest priority number wins; client ID breaks ties. A tagged client matches any assigned publication tag. An untagged client serves all publications. qBittorrent, Transmission, Deluge, rTorrent, Aria2, and Flood all handle torrent grabs, so the untagged torrent client with the lowest priority number receives new torrent downloads.

The selected client is saved on the acquisition before submission. Subsequent reconciliation, progress and imports use that exact client; submission errors do not silently switch clients. A download grabbed before clients were listed on this page belongs to the client that was taken over from the old connection settings.

Credentials are write-only in the web UI. Blank values preserve saved credentials; explicit clear controls remove them. **Test** checks the values as they are typed, saved or not, and does not submit a download. It answers within 20 seconds. A job stays bound to its client: the address of a client cannot be changed while a job is bound to it, and saving never resubmits a job or removes anything from a client.

A failed connection test gives a reason:

| Message | What to do |
| --- | --- |
| Magarr could not reach the client. | Check the address and port, and that the client is running. |
| The secure connection was refused. | Check the certificate, or use `http://` if the client has no HTTPS. |
| The client refused the username, password or API key. | Enter the credentials again. |
| Nothing answered at that address. | Check the URL base. |
| The address sends Magarr on to another address. | Enter the address the client answers on, with `https://` if it uses HTTPS. |
| The client version is too old. | Update the client. |
| A required client plugin is not enabled. | Enable it in the client; for Deluge this is the Label plugin. |
| The client gave an answer Magarr did not expect. | Check that the address belongs to this client type. |

## Adding a client

The **+** card opens the kinds of client in two groups, Usenet and Torrents. Choosing one opens its window with **Test**, **Cancel** and **Save**; a saved client also has **Delete**. The card of a client shows its name, whether it is enabled, its kind and its priority. **Test All Clients** in the toolbar tests every enabled client in turn.

An indexer can name the download client that receives its releases (Settings → Indexers, **Download Client**). While that client is enabled it is used in place of the priority order.

## Clients from an older build

Older builds had one fixed qBittorrent form and one fixed SABnzbd form. At the first start of this build each saved connection becomes an ordinary client on this page, with its address, credentials, save path, seed goal and remote path mappings, and its downloads stay with it. The entries are then taken out of `runtime/connections.json`; a copy of the file as it was is kept beside it as `connections.json.backup-<time>`. A client taken over this way that you delete does not come back.

## When a client does not answer

Magarr asks a client that does not answer again after 30 seconds, then 1, 2 and 5 minutes, and every 5 minutes after that. Its downloads stay in the queue as **The download client is not answering** and continue by themselves when it answers; nothing has to be retried by hand. One client that is down is asked once per pass and does not hold up the others. After two failures in a row System → Status shows **Download client <name> is unavailable** with the reason, as a warning, or as an error when every enabled client is down. The line goes away with the next answer.

Clients referenced by retained torrents cannot be removed or pointed at another endpoint. Active and uncertain Usenet jobs also protect their client. Disabling a client excludes new selection while allowing existing jobs to reconcile. Neither registry changes nor client tests remove torrents or original files.

## Validation and limits

Isolated registry, routing, HTTP and DOM tests cover priority/tag selection, exact client pinning, retained torrent deletion guards, secret redaction, explicit tests, legacy endpoint changes and credential-only restart requirements. Test transports are synthetic; this does not certify live operation of every client instance or remote server configuration.

This is partial Sonarr/Radarr-style client parity, limited to qBittorrent, Transmission, Deluge, rTorrent, Aria2, Flood, SABnzbd, NZBGet, a Usenet watch folder, Synology Download Station, and NZBVortex. It is not a general plugin catalogue or complete feature-parity claim. Magazine pack/multi-document import and broader native client/provider support remain separate work.

qBittorrent adds use category `magarr`, tag `magarr`, and an explicit save path so magazine downloads stay separate from movies and TV. The default seed policy is unlimited and the torrent is kept. A client can set a ratio limit, a seed-time limit in minutes, or both. qBittorrent stops at the first goal that is reached. Remote path mappings translate a Docker path such as `/downloads/magarr` to the folder Magarr can read. Magarr does not remove the torrent or its data; see Torrent retention below. Pack review still keeps the parent torrent.

Transmission adds use the Transmission RPC `torrent-add` method, download directory, and the Transmission 4.0+ label `magarr`. The default seed policy is unlimited (`seedRatioMode` and `seedIdleMode` unlimited) and the download is kept. A client can set a ratio limit, a seed-time limit in minutes, or both. Ratio uses Transmission's per-torrent seed ratio. Seed time is measured from Transmission's `secondsSeeding`; Transmission's idle limit stays unlimited so it does not stop the torrent early. Remote path mappings translate the download directory Transmission reports to the host folder Magarr reads. Magarr does not call `torrent-remove`; the torrent and its data stay in Transmission. A download in another label is left alone. Pack review still keeps the parent torrent.

Deluge adds use the Web UI JSON API. Magarr logs into the Web UI and connects it to the daemon when that session is not already connected. The Label plugin must be enabled. Adds use `core.add_torrent_file` with the configured download directory, then `label.add` and `label.set_torrent` for the label `magarr`. The default seed policy is unlimited (`stop_at_ratio` and `remove_at_ratio` off) and the download is kept. A client can set a ratio limit, a seed-time limit in minutes, or both. Ratio uses Deluge's per-torrent stop ratio and leaves `remove_at_ratio` off, so Deluge does not delete the download itself. Seed time is measured from Deluge's `seeding_time`. Remote path mappings translate the download directory Deluge reports to the host folder Magarr reads. Magarr does not call `core.remove_torrent`; the torrent and its data stay in Deluge. A download with a different label is left alone. Pack review still keeps the parent torrent.

rTorrent adds use XML-RPC, either at `/RPC2` or at ruTorrent's httprpc `action.php`. Adds use `load.raw_start` with the configured download directory and the ruTorrent label `magarr` in `d.custom1`. The default seed policy is unlimited and the download is kept. Magarr records a ratio or seed-time goal on that torrent in the custom keys `magarr-ratio` and `magarr-minutes` and does not change rTorrent's global ratio groups. Seed time is measured from `d.timestamp.finished`. Remote path mappings translate the download directory rTorrent reports to the host folder Magarr reads. Magarr does not call `d.erase` or delete files; the torrent and its data stay in rTorrent. A download with a different label is left alone. Pack review still keeps the parent torrent.

Aria2 adds use JSON-RPC at `/jsonrpc`. The RPC secret is the client secret. Aria2 has no category, tag, or label, so magazines are isolated with the configured download directory only. A download whose directory is different is left alone, including its files. Aria2 cannot mark another download that shares the directory as unrelated. Adds use `aria2.addTorrent` for a torrent file and `aria2.addUri` for an HTTP(S) URL or a magnet link, with that directory. The default seed policy is unlimited: Magarr sets Aria2 `seed-ratio` to `0.0`, which means seed regardless of ratio, and does not set `seed-time`. The download is kept. A positive ratio uses Aria2 `seed-ratio`. A seed time in minutes uses Aria2 `seed-time`. Aria2 stops at the first of those conditions. A Magarr ratio of 0 cannot be sent as `seed-ratio` `0.0`, because that value is unlimited; Magarr sends `seed-time` `0`, which stops when the download completes. Aria2 does not report elapsed seed time, so a positive time goal is met when Aria2 has finished seeding and the status is `complete`. Remote path mappings translate the directory Aria2 reports to the host folder Magarr reads. Magarr does not remove the download from Aria2 or delete its files. Pack review still keeps the parent torrent.

Flood adds use Flood's unified HTTP API. Magarr signs in with Flood's username and password, checks `GET /api/client/connection-test`, and reads `GET /api/client/capabilities` to learn which backend is connected and whether that backend supports tags. Adds use `POST /api/torrents/add-files` with the configured download directory and, when tags are supported, the tag `magarr`. Flood does not set a qBittorrent category. A backend that reports `tags: false` is isolated by the download directory only, and another download in that directory cannot be excluded by a tag. The default seed policy is unlimited and the download is kept. Flood's API has no seed-limit field, so Magarr records a ratio or seed-time goal on that torrent as the tags `magarr:ratio=` and `magarr:minutes=` and does not change the backend's own limits. Seed time is measured from Flood's `dateFinished`. Remote path mappings translate the directory Flood reports to the host folder Magarr reads. Magarr does not call `POST /api/torrents/delete`; the torrent and its data stay in Flood. A download with a different tag, or a different directory, is left alone. Pack review still keeps the parent torrent.

## Torrent retention

Magarr cannot remove a torrent or its downloaded data from any torrent client. There is no removal control. Saving a torrent client with `removeCompleted: true` is refused with `torrent_retention_required`, and a value saved by an older build is read as off. A ratio or seed-time goal only tells the client when to stop seeding. The torrent and its files stay in the client until you remove them there yourself.

## Magnet links

A release can be a magnet link, or a download link that redirects to a magnet link. Magarr reads the infohash from the link and passes the magnet to the selected torrent client, which fetches the torrent metadata from peers. A magnet has no file list before download, so Magarr checks the size the indexer reported against the quality profile's limits and checks the files once the client has them. Any other redirect on a torrent download link is refused. A magnet with no peers shows as waiting for data in the queue. This was checked with synthetic client stubs, not live clients.

## Queue and import

**Mark failed and search again** is offered on a torrent or Usenet download that has not been imported. It blocklists that release by title and size and, when the issue's monitor is enabled, queues a new search. The download and its files stay in the download client.

A finished download that still needs its issue confirmed shows **Review and import** in the queue. Pick the magazine issue the file is; Magarr copies and verifies it into the library and keeps the downloaded file. If the catalogue has no issues yet, add the magazine first. Direct and IRC transfers are reviewed on their own pages. Imported, completed and cancelled items leave the queue: copies are listed under Library and events under History.

In manual import, **Preview destination** shows the library destination for the chosen document and issue before you import. Choose the document and its matching issue first.

The library copy is written beside the library file under a temporary name, verified by SHA-256, then published with a hard link. On a volume without hard links, such as exFAT or some NAS shares, Magarr copies the verified file into place and checks the checksum again. The original download is not changed either way.

## Usenet

A SABnzbd client under Settings → Download Clients takes the address of SABnzbd itself, with its URL base if it has one; Magarr adds `/api`. An address that already ends in `/api` is used as given. The connection test reads the categories as well as the version, so a wrong API key fails the test.

SABnzbd adds use category `magarr-pilot`, with repair and unpack on and scripts off. NZBGet adds use JSON-RPC `append` with category `magarr` and a `drone` id Magarr can match later. NZBVortex adds use `api/nzb/add` with group `magarr`. That client talks to an NZBVortex instance on the network. Magarr does not ship a Mac app. Synology Download Station adds the NZB with `SYNO.DownloadStation.Task` create and a destination that ends in `/magarr`. Only NZB tasks in that destination are imported.

Usenet Blackhole has no client API. It needs two absolute folders: the NZB folder and the completed folder. They must be separate; neither may be the other or sit inside it. Magarr writes the `.nzb` into the configured NZB folder and reads a finished file or folder of the same name from the completed folder after it has been stable for 30 seconds. Newsbin Pro, Alt.Binz, NewsLeecher, and Usenet Explorer can watch that NZB folder. Magarr does not delete the NZB or the completed files.

Import specifics per client:

- NZBGet: only history items in category `magarr` are read. The finished folder is NZBGet's `FinalDir`, or `DestDir`, translated by the client's remote path mappings. A failed par, unpack or script, a password-protected download, a failed health check, or an item marked bad counts as failed. A full disk or a failed move is shown as a warning and waits; it does not blocklist the release. An item you removed by hand in NZBGet, and did not mark bad, is ignored.
- NZBVortex: Magarr signs in with the API key and reads group `magarr`. A failed uncompress, check or move counts as failed.
- Usenet Blackhole: an `.nzb` still in the NZB folder shows as downloading. Once the desktop client takes it, nothing is shown until a file or folder with the NZB's name appears in the completed folder. Hidden names and symbolic links are skipped.
- Download Station: the destination is a shared-folder path such as `downloads/magarr`. Magarr asks File Station for the share's real path, for example `/volume1/downloads/magarr`, and accepts either form. When File Station is off or not permitted, the configured destination is used as given, so add a remote path mapping if Magarr sees the folder under another path.

For every client the finished files must be inside the download folder Magarr is configured to read, otherwise the import stops with `storage-outside-download-root`.

Queue and history are read before a file is imported. A completed par and unpack can be copied into the library. A failed par, unpack, NZBVortex check, or Download Station error blocklists that release by title and size. When Failed Download Handling is enabled, Magarr queues another search for that monitored issue, up to the configured replacement limit. The failed download, its archives, and the original NZB stay where they are. A watch folder has no failure report from the desktop client, so that blocklist and replacement run only after SABnzbd, NZBGet, Download Station, or NZBVortex records a failed history item.

## Indexers

Settings → Indexers lists every indexer as a card. The **+** card adds a Newznab indexer (Usenet), a Torznab indexer (torrents) or the connection to Prowlarr. Each indexer that Prowlarr manages is a card as well.

A Newznab or Torznab indexer has: Name, Enable RSS, Enable Automatic Search, Enable Interactive Search, URL, API Path, API Key, Categories, Minimum Seeders (Torznab only), Indexer Priority (1 to 50, default 25), Download Client and Tags. An indexer of Prowlarr has the same switches, categories, minimum seeders, priority and tags; its address and key are kept in Prowlarr. **Test** reads the capabilities of the indexer and searches for one release, which proves the API key. **Test All Indexers** tests each in turn.

| Message | What to do |
| --- | --- |
| Magarr could not reach it. | Check the address, and that the indexer is running. |
| The secure connection was refused. | Check the certificate, or use `http://` if it has no HTTPS. |
| The API key was refused. | Enter the API key again. |
| Nothing answered at that address. | Check the URL and the API path. |
| The address sends Magarr on to another address. | Enter the address the indexer answers on. |
| The request limit of the account is used up. | Try again later. |
| The answer was not that of an indexer. | Check the URL and the API path. |

**Options** apply to every indexer: Minimum Age and Retention (Usenet only), Maximum Size in MB (0 is no limit, both protocols) and the RSS Sync Interval in minutes (0 turns the RSS sync off). They apply when saved.

An indexer that fails is not searched again for 1 minute, then 5, 15, 30 and 60 minutes, and is searched again as soon as that time has passed. The other indexers are searched meanwhile. After two failures in a row System → Status shows **Indexer <name> is unavailable** with the reason until it answers.

The Newznab connection of an older build becomes an indexer named Newznab at the first start, in the same way as the download clients above.

Not available: a seed ratio or seed time per indexer. The seed goal is set on the download client.
