# Direct downloads

Direct downloads are disabled by default. Settings and queue actions are available in the web UI. Supported inputs are public HTTPS file links, Pixeldrain single-file links, and MediaFire pages exposing their standard download link. File hosts are link resolvers, not magazine search catalogues.

## Using the screen

Open **Activity → Direct Downloads**. On a new install the page says that direct downloads are off; select **Turn on direct downloads** (or tick **Enable direct downloads** under Settings at the bottom of the page and select **Save Changes** in the toolbar). The toolbar holds Refresh, Add Download, Add Feed and Save Changes; Save Changes reads "No Changes" until a setting is edited.

- **Downloads** is a table like the Queue: file, source, status (Queued, Downloading, Ready to import, Imported, Failed, Cancelled), a progress bar, size, speed and time left, updated every two seconds while something is moving. Row buttons cancel a queued or running download, resume one that has a verified saved part, or retry from the start. A finished, failed or cancelled row can be removed from the list; the downloaded file and any partial file stay in the download folder. A failed row shows the reason under its status.
- A file that is **Ready to import** gets a row beneath it: choose the issue, tick **I verified the issue identity**, select **Import copy**. If the library has no magazines yet, the row links to Add New instead.
- **Add direct download**: paste the link; **Save as** is filled from the link when it ends in a document name. Tick **Download this file for review** and select **Add to queue**. A link that is empty, not https, has no usable file name, or is a Mega or Pixeldrain folder is refused with a sentence saying what to change; nothing is contacted.
- **Feeds** lists each feed with its status, its settings and its last preview, and has the form for adding one. Remove feed never deletes files that were already downloaded.
- **Settings**: Enable direct downloads, Maximum file size (1 to 2048 MiB), Minimum free space (128 MiB or more) and the optional Pixeldrain API key.

Discover's search results and discovery providers open this page with the link and file name already filled in. **Add direct download** on a Wanted row or on an issue's actions opens it for that issue, which is then preselected when the file is ready to import.

The queue downloads one file at a time into `.magarr-direct` beneath the configured download root. Each attempt has a unique name. Maximum file size and minimum free space are configurable; unknown-length downloads reserve the full configured maximum. Transfers have a 30-minute overall deadline and 30-second socket inactivity timeout. HTTP errors, host quotas, changed page markup and encrypted/invalid documents fail visibly. Partial files are retained. Retry starts a new transfer. Resume is offered only for a saved SHA-256 checkpoint and a strong remote validator: a strong ETag, or Last-Modified with an HTTP Date at least 60 seconds later. Resume copies the verified prefix to a new attempt and sends Range/If-Range; the earlier partial is never changed. A valid 206 must match the offset, total length and validator. A 200 response starts a separate full attempt; malformed or changed 206 responses fail closed. Progress checkpoints allow restart recovery to ignore uncommitted tail bytes while preserving them in the older partial. Servers without a usable validator require Retry.

The worker inspects the document and computes its SHA-256. A user must select and confirm its catalogue issue before the existing manual importer creates a verified library copy. Neither completed downloads nor originals are renamed, removed or modified. This feature does not interact with torrent clients.

HTTPS DNS answers must all be public addresses. Connections are pinned to a checked answer, TLS certificate validation remains enabled, and each redirect is revalidated. Credentials are stripped on cross-origin redirects. This transport deliberately bypasses the global proxy so DNS/address restrictions cannot silently be delegated to a proxy. Private URLs and Pixeldrain credentials remain in protected connection-secrets files, not the public queue response.

## Host boundaries

- Pixeldrain uses its documented `/api/file/{id}` endpoint, optionally with a saved bearer API key. Lists/folders are not accepted. API reference: https://pixeldrain.com/api
- MediaFire resolves only the standard `downloadButton` URL to a `download*.mediafire.com` HTTPS host. A challenge or changed page requires review; no browser-challenge bypass is attempted. Adapter behavior is fixture-tested, not live-provider certified.
- Mega public file links use pinned megajs 1.3.10 for encrypted attributes and full-file MAC verification. Modern /file/handle#key and legacy #!handle!key links are supported; folders and accounts are not. The key fragment is kept in private source storage and never sent to the metadata API. API quotas, malformed metadata, corruption and challenge requirements fail visibly. Downloads use an in-process stream, not a shared MEGAcmd server; cancellation destroys only that transfer. Mega partial resume is deliberately unavailable because suffix-only decryption does not prove the full-file MAC. Synthetic encrypted fixtures pass, but live Mega-host certification remains outstanding. References: https://github.com/qgustavor/mega and https://mega.nz/developers
- Publisher JSON feeds are supported as described below. Automated issue matching is not claimed; every downloaded file still needs explicit identity confirmation before library import.

## Integration and restoration

The service uses the existing jobs database with `protocol: direct`. Back up `runtime/connection-secrets/direct-downloads.json` and `direct-sources.json` only inside the encrypted backup. They contain credentials and potentially signed URLs. Exclude them from public source packages and redact their values in privacy scans.

Restores must disable direct-download settings and mark queued/downloading direct jobs failed for explicit review. Startup marks interrupted downloading jobs failed rather than silently resuming. The service starts and stops alongside other background workers; stop aborts its own active transfer only.

Automated checks cover address rejection, host-link validation, credential redaction, revision conflicts, successful staged validation/copy handoff, size rejection, cancellation and restart recovery. Range tests additionally cover changed validators, ignored ranges, corrupted checkpoints and crash-tail preservation. Live host transfer and visual acceptance remain separate gates.

## Publisher JSON feeds

The web UI supports up to ten HTTPS feeds using this explicit schema:

```json
{"items":[{"id":"issue-2026-12","url":"https://publisher.example/issues/2026-12.pdf","filename":"Magazine December 2026.pdf"}]}
```

An RSS or Atom feed is also accepted. Each entry's enclosure, or its link, must point to an https `.pdf`, `.epub`, `.cbz` or `.cbr` file; the entry's `guid` or `id` is its stable ID. Publisher-specific adapters must produce one of these formats when a publisher does not expose it natively. This is not an HTML page scraper. IDs must remain stable for each issue. A feed may contain at most 100 items and its response may not exceed 1 MiB. The same pinned public DNS/HTTPS restrictions apply, with a 30-second total request deadline.

Save the feed disabled, preview its candidates, then explicitly confirm automatic downloads. The current preview becomes a baseline: enabling automation does not download historical items. Only subsequently discovered IDs are queued. Poll intervals range from one hour to seven days; a poll queues at most ten new items. The seen cursor is persisted and stops at 10,000 entries rather than discarding history and accidentally requeuing old issues. Lost baseline state prevents unattended downloads until reviewed again.

The direct-download master switch must also be enabled. Feed failures and disabled downloads are visible in feed status. Successful queue submissions are recorded individually, so the next poll can retry remaining items after a partial failure. Manual preview never queues files. The queue still validates files, retains originals and requires issue confirmation before making library copies.

Back up `connection-secrets/direct-feeds.json` and `connection-secrets/direct-feed-state.json` only inside encrypted backups. Both can contain signed/private URLs. On restoration, every feed must have `enabled` and `autoQueue` set to false. The application starts/stops the feed scheduler separately from the direct-download worker.

## Failure reasons

A failed download or feed check shows one of these messages. Partial files are kept in every case.

| Message | What it means | What to do |
| --- | --- | --- |
| The host sent a web page (login, quota or error page) instead of the file. | The link did not return the document. | Open the link in a browser and get a direct file link. |
| The host says the file does not exist (404). | The file was removed or the link is wrong. | Use another source. |
| The host refused access (401/403). The link may need a login or has expired. | The host wants a login or a fresh link. | Get a new link. |
| The host is rate limiting downloads. / The host download quota is used up. | The host is limiting you. | Try again later. |
| The host reported a server error. | The host failed. | Retry later. |
| The host page has no direct download button; open it in a browser. | The page changed or shows a challenge. Magarr does not bypass it. | Download in a browser and use manual import. |
| The file is larger than the maximum file size setting. Raise "Maximum file size" under Settings on this page, then select Retry. | The size limit stopped it. | Raise the limit in the settings, then retry. |
| Not enough free space in the download folder for the maximum file size plus the reserve. Free some space, or lower "Maximum file size" or "Minimum free space" under Settings on this page, then select Retry. | The free-space check failed. | Free space or lower the limits. |
| PDF inspector not found: no pdfinfo program is set… | A source install without Poppler's `pdfinfo`. The transfer finished and the file is kept. | Enter the path under Settings → General → PDF inspector path (or set `MAGARR_PDFINFO`), restart, then retry. |
| Direct downloads are turned off. | A link was added, retried or resumed while the feature is off. | Turn it on under Settings on the page. |
| The transfer did not finish within 30 minutes. | The overall deadline passed. | Retry, or Resume when it is offered. |
| This download cannot be resumed. Retry it to start again. | The host gave no usable validator. | Retry. |
| The partial download changed on disk. Retry to download the file again from the start. | The saved checkpoint no longer matches the partial file. | Retry. |
| MEGA downloads cannot be resumed. Retry it to start again. | Mega files are verified as a whole. | Retry. |
| The server redirected to an address Magarr does not allow. Try another source. | A redirect pointed at a private or blocked address. | Use another source. |
| The link redirected too many times. / The host name could not be found. | The link is broken. | Check the link. |

Feed checks report the reason in the feed status:

| Message | What to do |
| --- | --- |
| the address did not return JSON, RSS or Atom (a web page or error page came back) | Use the feed address, not the publisher's web page. |
| the feed has entries but none links to an https .pdf, .epub, .cbz or .cbr file | The feed carries no documents Magarr can take. Use another feed. |
| the feed has no entries | Nothing to do until the publisher adds one. |
| the feed address was not found (404) / the feed refused access (401/403) | Check the address or its access. |
| the feed did not answer within 30 seconds / the feed did not answer with 200 OK | Try again later. |
| wait a moment before checking again | Previews are limited to one every ten seconds, longer if the feed is limiting requests. |
| The feed server sent a compressed response Magarr does not accept. | Use another feed URL. |
| This feed has listed more items than Magarr tracks. | Remove the feed and add it again to reset it. |
