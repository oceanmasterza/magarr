# Performance and recovery

What keeps Magarr quick with a large library, how it behaves when something is damaged or missing, and how to measure both.

## Measure

```powershell
node scripts/benchmark-app.mjs --issues 20000 --rounds 6 --json result.json
```

The script builds a synthetic library in a temporary folder and calls the real API over a local socket. It does not touch `runtime/` or a running Magarr. Compare two JSON files from the same computer; disk speed changes the write figures from run to run.

## Rules for changes

- **Caches follow the database, not the caller.** `src/row-cache.mjs`, `src/text-index.mjs` and `src/local-catalogue-search.mjs` learn about changes through temporary triggers and `PRAGMA data_version`, so a write from another connection is seen too. Write to the tables normally. Do not add a cache that needs a manual reset.
- **Read only what the screen shows.** Use `childRecords` or `get` instead of `list('issue')` for part of the library.
- **Pages refresh in place.** Progress changes only the numbers, so a button keeps its focus. A page does not poll while its tab is hidden, and `retryDelay` in `web/api-client.js` spaces out retries, up to 30 seconds.
- **Private settings are written through `writeFileAtomic`** in `src/private-json.mjs`. A power cut leaves the old file or the new one. The writes are synchronous because slow DNS lookups can hold every worker thread.
- `scripts/start-server.mjs` sets `UV_THREADPOOL_SIZE` to 16 unless it is already set.

## Damaged records

A damaged job or magazine record does not stop Magarr or hide the healthy ones. It is left unchanged, named in the log, and refused as the target of an edit. **System → Status** reports damaged magazine records. Restore them from a backup taken before the damage.

Damage in the catalogue, identity or issue-metadata database can still stop Magarr from starting.
