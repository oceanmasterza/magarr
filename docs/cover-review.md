# Reviewing uncertain PDF imports

Open Library Import and expand Cover OCR and vision server. Test the connection before enabling automatic analysis. When enabled, the bulk scan requests suggestions for unresolved PDFs. Reviewed content matches remain selected. You can also use Read front cover with AI on an individual row.

The local GPU integration sends a rendered first page to the configured OCR and vision workers. The PDF stays on its source drive. Magarr checks the text layer of up to 300 pages locally for publication statements and printed ISSNs. Scans without a text layer can have less evidence. The optional Windows barcode helper examines a separate 2,000-pixel first-page image for a serial EAN-13. Ordinary retail codes and ISBNs are excluded.

Review the masthead and edition against the preview. A headline, supplement, country edition or parent newspaper can resemble a magazine title. A valid check digit does not verify the publication. Compare the publication statement with the proposed title, date and issue number. Use Review cover suggestion to load an editable proposal. Only confirm imports after checking the selections.

To find further identifiers, edit the public title and select Look up ISSN online. The title goes to Wikipedia and Wikidata. Follow the linked records to check language, market, print and digital editions. Online candidates are for review and do not overwrite local evidence. The optional reviewed ISSN field applies when creating a new edition. Existing editions are unchanged.

## Local setup notes

The GPU adapter now targets the GPU Hub address set in the `MAGARR_GPU_HUB_URL` environment variable (HTTPS only) using the fixed `magazine-cover-v1` profile. This requires the updated Hub API and image worker; the source change alone does not activate either service. Provision the **Magarr Covers** project key as `GPU_HUB_KEY` with `scripts/Set-GpuHubKey.ps1` from the local MediaPC backend folder. It uses a hidden prompt and the existing backend secret store. Do not put the Hub key in the Home client or generic recognition token field. TLS verification stays on using the system trust store or an IT-approved `GPU_HUB_CA` PEM bundle.

One raw JPEG/PNG submission runs both OCR and structured cover identification. Magarr saves the job ID in its private `gpu-hub-jobs.json` ledger, polls every four seconds, backs off under load and reports pending after five minutes. Repeating an image resumes its saved job. An uncertain POST is never automatically repeated; inspect Hub activity before resolving it. Existing LAN settings are not automatically migrated. Test one non-sensitive cover with `runtime/service-node/node.exe scripts/test-gpu-hub.mjs <image> <expected-title>` before selecting the Hub endpoint and enabling automatic analysis.

The optional Windows barcode reader uses a separate Python environment at runtime/cover-barcode with Pillow 13.0.0 and zxing-cpp 3.2.2. When unavailable, Hub OCR, Hub codes and PDF text analysis can still return suggestions. The barcode reader uses the [ISSN International Centre serial barcode format](https://www.issn.org/understanding-the-issn/issn-uses/identification-with-the-ean-13-barcode/).

## Magazine identity database

Open **Library Import → Cover OCR and vision server → Magazine identity database**. A blank search lists your confirmations. Find other records by title, publisher, masthead text or ISSN, with or without the hyphen. Results are limited to 50 at a time.

Use **Remember a magazine identity** in the database panel or below a cover result to enter the canonical title, edition, publisher, aliases, distinctive masthead text and any confirmed ISSNs. Separate aliases with semicolons and identifiers with commas. Keep print and digital editions separate. Check the confirmation box and save. Rerun recognition to use the new information. To correct a saved identity, remove your record and save the corrected details. This does not change publication metadata or import any files.

The local SQLite database lives in runtime/magazine-identities.sqlite. The records are private to this installation. Treat the database and its journal files as private when backing up. Close Magarr before copying the database or use a SQLite backup tool. External data and test results are never automatically promoted to reviewed identities.

- **reviewed** records are explicit user confirmations.
- **library** records come from editions already in Magarr and refresh at start.
- **catalogue** records are local discovery titles.
- **wikidata** records are magazine titles, English aliases and serial identifiers from [Wikidata](https://www.wikidata.org/wiki/Property:P236). These identifiers may refer to different media or markets.
- **wikipedia** records are magazine infobox candidates from the previous pilot.
- **previous** records are suggestions from the earlier sample where the title and at least one local and online identifier agreed.

Only the library and reviewed records are created by default on a fresh installation. Reference snapshots in the test installation are local. Reference matches are shown separately from printed and barcode identifiers. Title evidence may come from issue publication statements, matching aliases, cover text, recurring headings and domains. A candidate can be wrong, especially for related series, supplements and short generic names.

The local CPU benchmark uses an additional offline layout adapter. Its results are not claims about GPU performance. The interactive cover analysis still requires the configured service.
