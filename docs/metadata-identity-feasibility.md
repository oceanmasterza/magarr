# Magazine identity metadata feasibility

Assessed 2026-12-04. Research only: no production configuration, catalogue, service, installer, downloads or originals changed.

## Recommendation

Use Wikidata for discovery and cross-identifiers, licensed ISSN data as an optional authority, Wikipedia for attributed descriptions/source navigation, and publisher issue archives for confirmed issue records. None of the identity sources provides a complete current issue schedule. Keep identity confidence, catalogue coverage and latest-issue freshness as separate fields.

## Bounded live evidence

Five Wikidata searches (three candidates each), one batched entity fetch and one Wikipedia REST search returned HTTP 200. Snapshots with timestamps are in `assessment/metadata-identity/search.json`, `entities.json`, and `wikipedia-search.json`. This is a small feasibility sample, not coverage certification.

- [National Geographic Q5973845](https://www.wikidata.org/wiki/Q5973845): four non-deprecated ISSNs with media/title qualifiers, ISSN-L 0027-9358, P2896 quantity 1 month. The FIRST title-search result was its television channel Q157118; the magazine was second.
- [New Scientist Q525592](https://www.wikidata.org/wiki/Q525592): three ISSNs, ISSN-L 0262-4079; no P2896 statement in this snapshot.
- [The Economist Q180089](https://www.wikidata.org/wiki/Q180089): two ISSNs, ISSN-L 0013-0613; P2896 quantity 1 week. Search also returned a Kansas newspaper and a television episode.
- [BBC History Q3631715](https://www.wikidata.org/wiki/Q3631715): print and online ISSNs, ISSN-L 1469-8552; no P2896. Search separately returned a Hungarian magazine. The selected item itself has several language claims, so it cannot establish an exact market/language edition alone.
- [PC Gamer Q2283786](https://www.wikidata.org/wiki/Q2283786): one non-deprecated ISSN 1351-3540 and matching ISSN-L; no P2896. A second ISSN is deprecated and must not be flattened into an active identifier. Requested English label was absent from this entity response despite the search label: retain search/display fallback.

All five selected entities had ISSN and ISSN-L claims; only two had publication interval. These are community statements, not independent registry verification. Wikipedia REST search for BBC History returned History Extra first, followed by BBC and BBC One: preserve redirects, revision provenance and identity checks rather than title-only joins.

## ISSN and ISSN-L access

ISSN-L groups media versions of the same serial; it is not an individual issue identifier and does not justify merging every language/market edition. The official ISSN-L matching table contains numbers only, no titles or publisher descriptions. Access requires a request and approved login; the page describes daily updates. [Official table access](https://www.issn.org/services/online-services/access-to-issn-l-table/) and [ISSN-L explanation](https://www.issn.org/understanding-the-issn/assignment-rules/the-issn-l-for-publications-on-multiple-media/).

Full registry access is subscription-based. The currently accessible terms page is dated December 2019: it lists released data as CC-BY-NC-SA 4.0 and complete data under restrictive licensed reuse, including limitations on public redistribution. Do not bundle an ISSN registry mirror with an open-source/public metadata service; verify the current written licence and permitted deployment with ISSN before enabling redistribution. An API entitlement is not a blanket public dataset licence. [Subscription options](https://www.issn.org/services/subscribe-to-the-register/subscription-options/), [published terms, sections 2.2.1–2.2.2](https://publishers.issn.org/content/cgu).

Direct access to the Portal Essential page returned an Anubis Access Denied response during this assessment. No challenge bypass was attempted and no authenticated ISSN API was tested. Treat it as an optional credentialled provider, not an unauthenticated baseline dependency.

## Wikidata interval and provenance

[P2896](https://www.wikidata.org/wiki/Property:P2896) is a quantity representing publication interval, with a time unit, not a plain string or issues-per-year count. Store amount, unit, rank, start/end qualifiers, references and revision. A month is a calendar period, not a fixed 30-day delay. An interval can change; skipped, combined and special issues make synthetic issue numbering unreliable. Use it for clearly labelled expected cadence and refresh scheduling, never to assert an issue exists or has been released.

Structured Wikidata entity data is CC0; other page text has different terms. Source attribution remains useful for debugging and user trust. [Official Wikidata licensing](https://www.wikidata.org/wiki/Wikidata:Licensing). Select candidate entities using serial class/ISSN evidence plus title, publisher, language and country; reject deprecated claims and keep ambiguous matches for user review. Preserve raw claims separately from normalized edition records.

## Wikipedia APIs

The tested endpoint was `https://en.wikipedia.org/w/rest.php/v1/search/page?q=BBC%20History&limit=3`. Use documented REST search/content endpoints or Action API pageprops for Wikidata identity links; do not depend on scraped infobox HTML. REST documentation recommends conditional requests. Wikimedia access policy requires appropriate client identification and respecting rate limits; configure a real support URL/contact before public distribution, cache results and back off on 429/Retry-After. [REST getting started](https://www.mediawiki.org/wiki/API:REST_API/Get_started), [access policy](https://www.mediawiki.org/wiki/Wikimedia_APIs/Access_policy), [rate limits](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits).

Article prose and images are not covered by Wikidata CC0. Keep source/revision and content licence attribution for reused descriptions, and verify each image licence separately. Wikipedia facts can help resolve identity, but a publication infobox frequency is not a latest-issue feed.

## Suggested next acceptance tests

1. Search sample names and show magazine candidates rather than selecting the first result; explicitly test TV-channel and regional-edition collisions.
2. Retain active/historical identifiers with medium and validity qualifiers; require edition review before automatic acquisition.
3. Display known versus unknown cadence and show metadata source/fetched time; no fabricated missing issues from cadence.
4. Independently compare publisher archives for latest issue number, cover label, market and actual publication date. Track completeness and freshness separately.
5. Test throttling, cache expiry, missing labels, deprecated identifiers, redirects, provider outage and field locks using captured fixtures. Public ISSN-provider integration remains unverified pending entitlement/licensing.
