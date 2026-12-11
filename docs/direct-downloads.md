# Direct downloads

Direct downloads are disabled by default. Settings and queue actions are available in the web UI. Supported inputs are public HTTPS file links, Pixeldrain single-file links, and MediaFire pages exposing their standard download link. File hosts are link resolvers, not magazine search catalogues.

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

Publisher-specific adapters must produce this format when a publisher does not expose it natively. This is not a generic HTML/RSS scraper. IDs must remain stable for each issue. A feed may contain at most 100 items and its response may not exceed 1 MiB. The same pinned public DNS/HTTPS restrictions apply, with a 30-second total request deadline.

Save the feed disabled, preview its candidates, then explicitly confirm automatic downloads. The current preview becomes a baseline: enabling automation does not download historical items. Only subsequently discovered IDs are queued. Poll intervals range from one hour to seven days; a poll queues at most ten new items. The seen cursor is persisted and stops at 10,000 entries rather than discarding history and accidentally requeuing old issues. Lost baseline state prevents unattended downloads until reviewed again.

The direct-download master switch must also be enabled. Feed failures and disabled downloads are visible in feed status. Successful queue submissions are recorded individually, so the next poll can retry remaining items after a partial failure. Manual preview never queues files. The queue still validates files, retains originals and requires issue confirmation before making library copies.

Back up `connection-secrets/direct-feeds.json` and `connection-secrets/direct-feed-state.json` only inside encrypted backups. Both can contain signed/private URLs. On restoration, every feed must have `enabled` and `autoQueue` set to false. The application starts/stops the feed scheduler separately from the direct-download worker.
