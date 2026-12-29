# User guide

One short section for each job. The same guides are on the [wiki](https://magarr.media/wiki/).

Menu names are written as **Menu → Page**. The install folder is `C:\ProgramData\Magarr` unless you chose another.

## Install

1. Download the [Windows x64 installer](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-windows-beta). It is unsigned, so Windows SmartScreen may show a warning.
2. In PowerShell, run `Get-FileHash .\Magarr-0.1.0-windows-x64-beta.exe -Algorithm SHA256` and compare the result with the SHA-256 on [magarr.media](https://magarr.media/#download). Do not run the file if they differ.
3. Run the installer. Leave **Run Magarr as a Windows Service** ticked to keep Magarr running when you are signed out.

A Windows Service cannot open a mapped drive (`X:\`) or a network path unless its account can reach it. Keep the library and the download folder on a local disk.

Linux, NAS and Docker are experimental: see [linux-installer.md](linux-installer.md), [nas-installer.md](nas-installer.md) and [docker-installer.md](docker-installer.md).

## First login

1. Open `http://127.0.0.1:8786` on the computer that runs Magarr. The published 0.1.0 beta listens on port 8787.
2. Create a username and a password of at least 12 characters.

The login is stored on that computer only. For a forgotten password, choose **Forgot password?** on the sign-in page: Magarr writes a one-time code to a file on its own computer and shows where. More in [first-login.md](first-login.md).

## Add a magazine

1. Open **Magazines → Add New** and type at least two characters of the name.
2. Choose the magazine. Titles from the Magarr server are listed first.
3. Choose the root folder, what to monitor and the quality profile, then add it.

The title database is on the Magarr server and in no installer. If the server cannot be reached, the page says so and lists what the other sources find.

## Import a folder you already have

1. Open **Magazines → Library Import**.
2. Choose the folder in the folder window, then **Scan this folder**.
3. Check the magazine and issue chosen for each file.
4. Tick **I checked the magazine and issue chosen for each file** and choose **Import selected**.

An import is a verified copy. The original file stays where it is, and a torrent keeps seeding. For PDFs that are already inside a root folder, see [identify-library-files.md](identify-library-files.md). For cover reading, see [cover-review.md](cover-review.md).

## Connect a download client

Open **Settings → Download Clients**, add the client, and choose **Test**. Torrent clients: qBittorrent, Transmission, Deluge, rTorrent, Aria2 and Flood. Usenet clients: SABnzbd, NZBGet, Usenet Blackhole, Download Station and NZBVortex. A password or key is saved on your computer and never shown again. More in [download-client-instances.md](download-client-instances.md).

## Connect an indexer

Open **Settings → Indexers**.

- **Prowlarr:** the server URL (for example `http://127.0.0.1:9696`), its API key and the number of the indexer to search. The category is `7010` (magazines) unless you change it.
- **Newznab:** the server URL, the API path (usually `/api`) and your API key.

Choose **Save changes** and restart Magarr. **Check connections** asks the services whether they answer.

A search asks every indexer at once and waits 10 seconds for them (20 seconds when you chose one indexer, and for searches Magarr runs by itself). An indexer that has not answered by then is listed above the results as timed out. Its answer is kept when it comes: search the same words again to see it. An indexer that was too slow is given 2.5 seconds the next time, and one that keeps failing is left alone for 1 minute, then 5, 15 and 30 minutes, up to a day. **Indexer Statistics** under **Settings → Indexers** shows the searches, failures and average answer time of each indexer.

When an indexer has nothing in the magazine category (`7010`), Magarr asks it once for all books (`7000`), because many trackers file magazines there. Categories you choose for an indexer are used as they are.

## Telegram

1. Tick **Install Telegram runtime** in Windows Setup. It is unticked by default.
2. Enable **Telegram** under **Settings → Plugins**.
3. Open **Activity → Telegram** and follow the steps: your own API ID and hash from [my.telegram.org/apps](https://my.telegram.org/apps), then your phone number and the code Telegram sends.

Nothing is downloaded until you queue it, and nothing is imported until you choose its issue. More in [telegram.md](telegram.md).

## IRC and Relay

Relay (IRC and XDCC) is built in and off until you enable **Relay XDCC** under **Settings → Plugins**. Then open **Activity → IRC Downloads**, add a network, and choose **Connect to IRC**. More in [plugins.md](plugins.md) and [irc-downloads.md](irc-downloads.md).

## Back up and restore

Open **System → Backup**.

| Kind | Holds | Restore from the page |
| --- | --- | --- |
| Snapshot (**Backup now**) | The databases | No |
| **Encrypted backup** | The databases, settings, saved passwords and keys, and Telegram access | Yes |

No backup holds magazine files, downloads or torrents.

To restore: **Restore backup**, select the `.magarr` file and enter its password, **Verify and stage restore**, **Replace on next restart**, then restart Magarr. Library files, downloads and torrents are not touched. Monitoring and automatic downloads stay off until you turn them on again.

## Update

Magarr does not install updates by itself. Make an encrypted backup, download the newest installer from [Releases](https://github.com/oceanmasterza/magarr/releases), check its SHA-256 and run it. Setup upgrades the existing folder and keeps the same service and port. The library, settings, databases and logs are kept.

## Uninstall

Uninstall Magarr from **Settings → Apps → Installed apps** in Windows, or with **Uninstall Magarr** in the Start Menu. The service, the program files and the shortcuts are removed. Your settings, databases, logs and magazines stay in the install folder; delete it yourself to remove them. Your download client is left alone.

## Troubleshoot

- **System → Status** lists problems Magarr found. Each one is explained on [Health checks](https://magarr.media/wiki/health-checks.html).
- **System → Events** lists errors, newest first. They are kept for 7 days unless you change that under **Settings → General**.

| Log | File in the install folder |
| --- | --- |
| Magarr running as a Windows Service | `runtime\service-<date>-<id>.log` |
| Magarr started from the Start Menu or the notification-area icon | `runtime\background-<date>.stdout.log` and `.stderr.log` |
| Setup | `.magarr-installer\setup-<date>.log` |

Events do not hold passwords or keys. A log file can hold folder and file names, so read it before you share it, and see [Asking for help](https://magarr.media/wiki/asking-for-help.html).
