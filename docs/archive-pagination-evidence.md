# Archive pagination source evidence

Checked 2026-12-04 with bounded, read-only source requests. No catalogue/runtime settings, downloads or originals changed.

Pocketmags public title-page links lead to `/birdwatch-magazine/issues` and `/birdwatch-magazine/specialissues`. The regular listing includes actual `?p=2` onward links and Nuxt paging metadata. The implementation follows this observed route contract, validates title ID/slug, page index, fixed source page size (48), total count and page count, and rejects missing/duplicate/misidentified records or changed totals. Cursors cannot supply arbitrary hosts or paths. The regular listing includes the current issue.

Live Birdwatch traversal exhausted six regular pages (48,48,48,48,48,32) with 272 distinct IDs, exactly matching its advertised 272 records. The special listing exhausted one page of 15 distinct records. Evidence: `assessment/archive-pagination/live-birdwatch.json`. This proves completeness of that retailer listing at the check time, not completeness of Birdwatch publication history or any other title.

New Scientist's public archive includes a real year selector whose navigation is `/issues/YYYY/`. At the check it advertised 37 years, 2026 through 1990. `/issues/2026/` returned 49 parsed issues; `/issues/2025/` returned 51 issue cards. The helper discovers years from the selector, checks exact year heading and per-issue dates, and rejects changed or gapped year selectors. It makes two bounded requests initially (selector plus first year), one per continuation. It reports `total:null` because no authoritative issue count was observed. Exhausting year pages is distinct from proving that every historical issue is present. Source URLs: https://www.newscientist.com/issue/ and https://www.newscientist.com/issues/2025/ .

National Geographic's current magazine page links to https://archive.nationalgeographic.com/ ; that endpoint returned HTTP 404 with an empty body during this check. No archive URL pattern or completeness was invented. Current-issue adapter remains separate.

`PublicationIssues.archivePage` and `NewScientistArchive.archivePage` fetch one archive page per call, with a bounded initial discovery exception above. Each returns normalized source records, source evidence, nextCursor, page, totalPages, total (nullable), pageExhausted and complete:false. The coordinating persistence layer must validate contiguous page numbers, stable source totals and unique source IDs before setting sourceTraversalComplete, retain reviewable pages/cursor across restart and require explicit restart when source data changes. Never equate sourceTraversalComplete with a complete publication issue inventory.

## National Geographic distributor fallback (2026-12-04)

A separate `national-geographic-overdrive` adapter now reads the public licensed library-distributor listing at https://ebccls.overdrive.com/ebccls-bloomfield/content/media/11844526 . It does not replace the National Geographic publisher adapter or assume that a local print/regional edition equals this English digital edition.

The listing embeds `window.OverDrive.titleCollection.recentIssues` as JSON. Its deployed public UI JavaScript uses `/rest/media/recentIssues/:id?pageNumber=N` for Load more. The adapter uses only the observed fixed host, parent title ID 5838492 and route; it does not evaluate source JavaScript or request magazine files. Publisher, language, title, type and parent ID are checked on every record. HTTP redirects are rejected; each response is limited to 2 MiB, with a 12-second timeout and local request pacing. Remote quota cooldown is distinguished from local pacing.

Live two-page evidence yielded 24 + 23 = 47 unique records, matching advertised total 47, from December 2026 through February 2023. See `assessment/archive-pagination/live-national-geographic.json`. The first page was also rechecked through the actual adapter. Metadata is distributor-supplied and requires review; full publication history remains unproven. Source labels like `Dec 01 2026` are normalized to month precision, never asserted as a confirmed release date. Cursor shape, source identity, source-total drift, page holes and duplicate IDs are checked; root traversal checks cross-page duplicates.

No credentials, library loans, samples or magazine files were accessed. Public metadata availability does not grant redistribution rights to cover images or descriptions; this adapter retains only normalized bibliographic fields and source references.

## Economist Fujisan archive (2026-12-04)

The separate review-only `economist-fujisan` adapter follows the public UK-labelled product listing at https://www.fujisan.co.jp/product/1281679816/b/list/ . The source advertises 1,056 records across 71 pages. It checks the product heading, exact card URLs, contiguous page ranges, record counts, release-label ordering and unchanged totals. Only the fixed observed rel-next URL is accepted; arbitrary query parameters and redirects are rejected. Responses are bounded to 2 MiB with a 12-second timeout.

The older archive changes label format on page 48: examples include `Oct20th2012 (発売日2012年10月20日)`. Both this explicit parenthesized release field and the recent Japanese-only release labels are supported. The original label is retained. Neither its date nor an English prefix is promoted to a confirmed cover date. The page-48 regression verifies this distinction, and invalid calendar dates fail closed.

Historical metadata is cached locally, including source record references and retailer on-sale evidence. No magazine content or covers are downloaded by this adapter. Source inventory completeness is distinct from global publication history; edition identity and date interpretation remain review requirements.
