# Library parity review

This is a code comparison, not a claim of complete visual parity. No live downloads, original files, or installer were changed for this review.

## Pinned source evidence

The reviewed upstream bulk editors expose unchanged-field defaults, monitored state, quality profile and root folder selection:

- [Sonarr bulk editor](https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/frontend/src/Series/Index/Select/Edit/EditSeriesModalContent.tsx), commit `03f822c78293981e6e1459fbce59d11476b2107f`.
- [Radarr bulk editor](https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/frontend/src/Movie/Index/Select/Edit/EditMoviesModalContent.tsx), commit `33b361f3b2dffe73535387a6798c43c20e48147e`.
- [Lidarr bulk editor](https://github.com/Lidarr/Lidarr/blob/fddd87f9a2eef3d5abfc6173d62cae15e41926ba/frontend/src/Artist/Index/Select/Edit/EditArtistModalContent.tsx), commit `fddd87f9a2eef3d5abfc6173d62cae15e41926ba`.

Downloaded source copies are in `tmp/library-parity/*-bulk.tsx`. Retained Sonarr `Series/Edit/EditSeriesModalContent.tsx` also exposes tags. Retained Lidarr `Artist/Details/ArtistDetails.js` exposes monitoring, profile, tags, history, organize preview and file editing. Music metadata profiles and audio retagging do not directly apply to magazine documents.

## Concrete gap and implementation

Magarr's existing `bulkMagazineEditor` updates selected editions' monitoring, issue modes, issue kinds, quality profile and download protocol. It lacks bulk publication roots and tag operations. The new `web/bulk-library-options.js` adds these as separate explicit operations so it does not imply a transaction across independent stores.

`renderBulkLibraryOptions(host,{api,publicationIds,onChanged,document})` reads root/tag settings. `publicationIds()` derives unique publication identities from the selected editions. Root assignment affects every edition of those publications and only future imports; it never moves existing files. Tag operations add, remove, replace or explicitly clear selected publications' tags, preserving unselected publications.

Root integration requires the `bulk-library-options.js` asset and mounting the component inside the existing bulk editor. Add authenticated POST `/api/v1/root-folders/assign-bulk`, calling `RootFolders.assignBatch({expectedRevision,publicationIds,rootFolderId})`. The method validates every selected publication before writing, applies one revision-controlled private settings update, and preserves existing assignments if persistence fails. Tag editing uses existing revision-controlled PUT `/api/v1/tags`.

## Other relevant behavior checked

- Publication details now have explicit monitoring, issue search, reviewed upgrade search, history, scoped verification and retained-copy organization. Source-specific release certainty must remain visible; a magazine cover month is not a TV air date.
- Calendar exact-day spillover entries now appear in visible adjacent-month cells. Month-only issues remain separate. Export includes only confirmed day dates.
- Library views retain display, sorting, filtering and column preferences; history uses global date/time formatting. Neither establishes complete visual equivalence without browser comparison.
- Root movement/deletion options in upstream apps must not be copied as destructive defaults: the user's required behavior retains seeding sources and existing copies. Magarr exposes reviewed additional-copy organization instead.

## Verification and remaining acceptance

`test/bulk-library-options.test.mjs` covers actual controls, deduplicated publication scope, unrelated tag preservation, clear-tag intent, optimistic conflicts, atomic root assignment and failed-persistence preservation. Existing root-folder tests cover protected paths and junction rejection. Root route and app integration must be tested after wiring. Bulk metadata-source policy editing and library-grid multi-selection are still separate potential parity work; this change does not claim to implement them.
