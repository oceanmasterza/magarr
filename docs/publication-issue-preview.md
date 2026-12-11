# Retailer issue preview

`PublicationIssues.preview({sourceUrl})` reads a Pocketmags title page on demand. It never persists catalogue changes, enables monitoring, or downloads magazine content. URLs are restricted to the HTTPS Pocketmags host and title paths; redirects are rejected and HTML is bounded to 2 MiB with a 12 second deadline. Results are cached for five minutes and uncached requests are separated by two seconds.

The adapter reads the page's JSON Nuxt data, never executes scripts, and requires the current cover's title ID, latest flag and issue ID to agree with the title record. It preserves retailer issue labels and valid `onSaleDate` values. Provider IDs are not issue numbers. Storefront region is not an edition. Scheduled next dates are estimates without an inferred issue label. Back issue rails are usually incomplete and expose their returned count and stated total separately.

All results are marked `retailer-supplied-unverified`; `publisherReleaseDate` and publication `edition` remain null. Conflicting dates from other providers should be retained with provenance for review, not silently overwritten. This source cannot establish all magazines in circulation or download availability.

Live evidence checked 2026-12-03: https://pocketmags.com/birdwatch-magazine reports cover label December 2026, on-sale date 2026-11-19 and scheduled next date 2026-12-24. https://pocketmags.com/bird-watching-magazine reports Dec-26, on-sale date 2026-11-26 and scheduled next date 2026-12-24. These are retailer claims at retrieval time, not independently verified publisher facts.
