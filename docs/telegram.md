# Telegram channel media

In builds with [Plugins](plugins.md), enable Telegram in **Settings → Plugins** before signing in. Installing the runtime alone leaves the plugin off.

User-facing setup: https://magarr.media/wiki/telegram.html

Magarr's Telegram tab is a separate media catalogue and download queue. It does not create magazine identities or import Telegram media into the magazine library by itself. A finished, validated Telegram download appears in the main queue as awaiting review. Nothing is copied into the library until you choose its issue and confirm; the downloaded file is kept. Existing qBittorrent and SABnzbd jobs, source files and retention settings are unaffected.

## Upstream basis

The requested [Telegram Media Downloader v2.2.5](https://github.com/tangyoha/telegram_media_downloader/releases/tag/v2.2.5) exists at commit `bcc9f203ddc3fce0a453c4c32716dbee4e8b943a`. Its [pinned requirements](https://github.com/tangyoha/telegram_media_downloader/blob/bcc9f203ddc3fce0a453c4c32716dbee4e8b943a/requirements.txt) depend on a mutable Pyrogram `beta.zip` plus YAML and Flask packages. Magarr adopts the method—account authentication, bounded channel-history enumeration, message/file identity, durable checkpoints and media downloads—rather than copying that downloader's application code or mutable dependency stack. The upstream MIT license credits Dineshkarthik R (2019); the inspected license is preserved for attribution in licenses/telegram.

The new adapter uses [Telethon 1.45.0](https://docs.telethon.dev/en/stable/) with pinned Python dependencies in config/telegram-requirements.txt. It runs in a dedicated runtime/telegram-python environment. Package notice evidence can be regenerated with that environment's Python and scripts/telegram-dependency-notices.py. These are evidence inventories, not public redistribution approval.

## Setup and account access

The Telegram page walks a new user through setup and shows only the step that is needed now:

1. **Plugin off.** The page explains what Telegram downloads are and offers **Open Settings → Plugins**.
2. **Step 1, install the Telegram runtime.** Telegram needs a private Python with the Telethon library in `runtime\telegram-python` inside the Magarr folder. Windows Setup installs it only when **Install Telegram runtime** is ticked (it is unticked by default), so a default install does not have it. Run Magarr Setup again and tick it, or open PowerShell as administrator in the Magarr folder (`C:\ProgramData\Magarr` by default) and run `powershell -ExecutionPolicy Bypass -File scripts\Install-TelegramSupport.ps1`. The script downloads the pinned Python from python.org and four pinned packages from files.pythonhosted.org, checks each checksum, and installs nothing system-wide. Then select **Check again**: Magarr starts the runtime once without contacting Telegram and moves to step 2. No restart is needed. The runtime is packaged for Windows only; on other systems the page says so.
3. **Step 2, API ID and hash.** Open [my.telegram.org/apps](https://my.telegram.org/apps), sign in, choose "API development tools", create an application and copy "App api_id" and "App api_hash". The page checks that the ID is a number and the hash is 32 hexadecimal characters before sending them.
4. **Step 3, sign in.** Enter the phone number with its country code, then the code Telegram sends to your Telegram app, then, only if the account has two-step verification, that password. Each has its own screen; **Change number or request another code** goes back one screen.

There is no YAML configuration. The toolbar carries the page actions: Refresh, Add Channel, Check Matches, Check Session and Guide. Below the setup steps the page has five tabs: Search, Channels, Downloads, Search groups and Settings. Until setup is finished, anything that needs Telegram says which step is missing instead of failing. Codes/passwords travel only to the local authenticated API and the Telegram library; they are not written to logs or retained as settings. Account switching is not implemented in this first slice.

API credentials, pending sign-in state and the Telethon session stay in runtime/telegram, whose Windows ACL is restricted to the app user, SYSTEM and administrators before credentials/session use. They are excluded from source packages and database backups. The API returns only configured state and API ID, never API hash/session/code/password. Restoring the non-secret Telegram database does not restore the Telegram account.

The requested first pilot channel is `https://t.me/enmagazine`. Channel access and a MagPi search were verified in the user's existing Telegram Web tab on 2 December 2026. The local worker uses its own saved API credentials and Telethon session. Signing into Telegram Web does not authenticate that worker. List my channels reads dialogs the account can already access; it does not join channels or send messages. Indexing history and downloading media stay explicit actions on each channel. Restricted-saving content remains visible but is refused for download.

## Browsing and downloading

- Browse indexed media across all added channels or one channel; filter filenames, media category and exact file extension. The first slice lists metadata, captions and download controls; it does not provide thumbnail/video playback previews.
- Add a channel to record its current newest message as the new-media baseline. Automatic downloads start disabled, with documents selected as the suggested type. Older media is not downloaded merely by adding a channel.
- Index next older page, or enable background history indexing, to enumerate up to 100 messages per request until accessible history ends. The UI labels partial history and reports indexed counts; it does not claim a first page is the full channel. History indexing itself never queues old media.
- Enable global Telegram processing and each channel's automatic policy to queue newly discovered matching media. Optional filename text and type filters apply to that channel. New-message polling and backward history indexing use independent durable checkpoints and alternate when both are due. Downloads and indexing also take turns. Telegram flood waits are respected; repeated failures stop for attention after five attempts.
- Queue individual media, pause, cancel or retry downloads from the page. Queues persist across restart. The Downloads tab lists each download with its status, a progress bar and the reason for any failure. Transfers interrupted by a Magarr restart reopen paused and need an explicit Resume; a transfer that breaks off waits to retry and can be resumed at once. Resume continues from Magarr's own retained partial when it is still a valid beginning of the file, otherwise it starts a new partial. Pausing/cancelling never removes a completed download or existing partial. A finished PDF, EPUB or CBZ shows a link to Activity → Queue, where it waits for review. A download queued while **Run Telegram downloads** is off stays queued, and the page says where to switch it on.
- **Check Matches** compares indexed PDF, EPUB and CBZ names with the library and lists them with a score (100: a missing issue, 80: an issue already held, 40: the title without a recognised issue) and a Download button per file. It queues nothing by itself.
- Files go into a separate Telegram root/channel folder, with message IDs and sanitized names. The worker uses exclusive new partials, validates byte size and SHA-256, and publishes a final filename without overwriting an existing file. It never executes downloaded media. Completed jobs are deduplicated by channel/message identity. Edits to old messages are not a live edit-sync feed.

The browser may be closed while the Magarr process runs. The same-user background launcher documented in windows-setup.md supports this without an open terminal. This is not a Windows service, taskbar tray application, or automatic reboot startup. Stopping Magarr stops its Telegram subprocess and retains partials.

## Indexed search and public discovery

Indexed search covers locally indexed filenames in added channels. It does not search all Telegram, file contents, unindexed history or inaccessible private channels. Saved magazine groups support 1–50 filename terms with OR matching across indexed channels; channel, text, media-type and extension filters further narrow the results. Groups can be created and edited in the web page, persist across restarts, and reject stale concurrent edits. Saving or searching a group never enables downloads.

The separate manual public-post discovery endpoint accepts a single query or saved group. Each explicit request searches one term and at most 30 posts; continuation rotates through group terms and stops after ten pages per term. Results are deduplicated by channel/message across that search. Its opaque server cursor expires after 30 minutes or an app restart; at most 20 searches are retained in memory. Results reflect Telegram's public-post search coverage and full-text semantics, not guaranteed filename matching, all media or every public channel. There is no automatic global polling. Public results do not enter the local index or download queue. Adding a selected public result's channel uses the existing explicit channel-add action; this does not join the channel and leaves automatic downloads disabled.

Telegram database schema 2 adds saved groups without changing existing media, channel checkpoints or completed jobs. Database backups preserve groups; restoration disables automation and pauses unfinished jobs. Account credentials and browser sessions remain excluded. The pilot group was created through the existing Chrome tab and its complete document survived an isolated backup/restore drill.

Telegram's [search documentation](https://core.telegram.org/api/search) distinguishes account-chat search from [channels.searchPosts](https://core.telegram.org/method/channels.searchPosts), which can search public-channel posts outside membership. Every manual public-search page performs [quota preflight](https://core.telegram.org/method/channels.checkSearchPostsFlood); it proceeds only when the query is free or free slots remain. Premium restrictions, exhausted slots and flood waits can prevent searches. The displayed quota is a pre-search snapshot. Magarr never supplies `allow_paid_stars` or authorizes Stars spending. Pagination follows Telegram's documented next-rate/last-message-date offsets; access hashes remain server-side. Private channels require legitimate account access; no completeness claim across “all Telegram” is possible.

## Failure reasons

| Message | What it means | What to do |
| --- | --- | --- |
| The Telegram runtime is not installed on this PC. | The optional runtime is missing (Windows Setup leaves it unticked by default). | Follow step 1 on the Telegram page: run `scripts/Install-TelegramSupport.ps1`, or select the runtime in Windows Setup, then select Check again. |
| The Python that Telegram support was installed with can no longer be found. / The Telegram adapter could not be started. | The Telegram environment is broken. | Run `scripts/Install-TelegramSupport.ps1` again. |
| The Telegram adapter stopped before it answered. | The adapter crashed. | Try again; if it repeats, run the setup script again. |
| Save your Telegram API ID and hash first. / Sign in to Telegram first. | Setup is not finished. | Complete the account steps on the Telegram page. |
| Telegram rejected the API ID and hash. | The saved pair is wrong. | Enter them again exactly as shown at my.telegram.org. |
| Telegram rejected that code. / That code expired. | The sign-in code is wrong or old. | Request another code. |
| Telegram is refusing sign-in attempts for this number for now. | Too many attempts. | Wait before trying again. |
| Telegram requested a wait. Automatic work will retry after its required delay. | A flood wait. | Nothing; Magarr waits. |
| Telegram did not respond within 60 seconds. / Telegram could not be reached. | A network problem. | Check your connection, then retry. |
| Telegram could not find that channel. / That channel is private or this account was removed from it. | The account cannot open the channel. | Check the @username or link and the account's access. |
| Choose a magazine broadcast channel instead of a personal account or group. / Confirm this channel carries magazines first. | Only approved magazine channels are accepted. | Pick a channel and confirm it. |
| This channel restricts saving its content. Magarr will not download it. | The channel blocks saving. | Use another source. |
| This file exceeds your configured size limit. | The size limit stopped it. | Raise the limit in the Telegram settings. |
| Magarr could not protect its private Telegram folder, so nothing was sent to Telegram. | The folder permissions could not be restricted. | Check the permissions on the Magarr data folder. |
| The saved Telegram session is in use or could not be opened. | Another request holds the session. | Wait a moment and try again. |
| An account is already configured. Account switching is not supported in this beta. | One account only. | Keep the existing account. |

## Verification

`test/telegram-working-path.test.mjs` drives the whole user path against a synthetic account in `test/fixtures/telegram-fake-bridge.mjs` (no Telegram contact): missing runtime, credentials, code, two-step password, adding a channel, indexing, search, scored matches, download, a broken transfer, resume and the hand-off to import review, with each named failure. Automated tests also cover off-by-default behavior, authenticated API access and graceful shutdown, secret redaction, non-overlapping roots, independent pagination/checkpoints, opt-out during in-flight discovery, filename/type filters, exclusive fixture downloads, repeat-job deduplication, queue/recovery beyond the UI's 1,000-job window, flood waits and retry bounds, history/new polling fairness, and the adapter's concurrent-request lock. Python compilation and an actual no-network dependency call verify the installed bridge loads Telethon. These do not substitute for user-account live acceptance of the pilot channel.

Public discovery has offline Node fixtures for term rotation, deduplication, private offsets, quota blocking, expiry, input rejection, page limits and concurrent requests. `runtime/telegram-python/Scripts/python.exe test/telegram_public_search_test.py` exercises the installed Telethon request types with a fake client, verifying that exhausted quota prevents search, free repeats can proceed without slots, paid authorization is absent and real pagination peers are constructed. Public discovery has not yet been validated with a signed-in account.
