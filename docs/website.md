# Website

Public pages live in `site/` and are served at https://magarr.media/.

Agents finishing the Windows release also use this host for static catalogue/seed assets when that fits the app design. See [windows-public-release.md](windows-public-release.md).

## Hosting

- Source and release files stay on GitHub: https://github.com/oceanmasterza/magarr
- The website is published over FTPS to the domains.co.za web host
- DNS for `magarr.media` is live (A → hosting IP); Magarr has its own addon domain document root `public_html/magarr.media` (not shared with readarr.media)
- FTPS host for TLS/SNI is typically `cp65.domains.co.za`; credentials stay in local `deploy.local.json` (ignored by git). Copy `deploy.local.example.json` to create it
- Standing approval allows FTPS publish without re-asking

## Check the public pages

Run from the repository root. The Node tests check links, fragments, download checksums, support destinations, API references and (on Windows) selective upload behavior.

```powershell
node --test test/public-site.test.mjs test/support-surface.test.mjs
node scripts/check-site-layout.mjs --screenshots
node scripts/check-site-layout.mjs --fallback-font
```

The layout check uses Chrome and an optional developer install of Playwright, not the application or another HTTP listener. To keep it out of the application dependencies, use `npm install --prefix "$env:TEMP\magarr-site-tools" --ignore-scripts playwright` and set `$env:NODE_PATH = "$env:TEMP\magarr-site-tools\node_modules"` in that shell. Set `SITE_BROWSER=msedge` to use Edge. `--screenshots` saves phone, 930px and wide captures under the OS temporary directory.

The browser check covers 320–1920px including both sides of the layout breakpoints. It measures all four slides, cover aspect ratios, brand separation, header clearance, menu focus, tab selection, deep links, invite expiry and horizontal overflow on all sitemap pages. Run `node scripts/build-site-images.mjs` only when updating the public originals. It regenerates the small PNG icon and four WebP covers, leaving the originals intact.

## Publish

Check the changed paths first. Pass only reviewed, tested files relative to `site/`, assets first, landing page last. Example for a CSS and homepage change:

```powershell
$paths = @('css/site.css', 'index.html')
.\scripts\Publish-Site.ps1 -IncludePath $paths -Preview
.\scripts\Publish-Site.ps1 -IncludePath $paths
node scripts/check-site-layout.mjs --live --screenshots
```

`-Preview` lists the files without loading deployment credentials. `-IncludePath` accepts only existing exact paths, never globs. Omitting `-IncludePath` uploads **every file** under `site/` including the catalogue; reserve this for an intentional full deployment. The script uses curl FTPS and checks that the configured public URL returns Magarr.

## Community links

- GitHub Discussions is the forum. Check that Discussions and Issues remain enabled and that template labels exist with `gh repo view oceanmasterza/magarr --json hasDiscussionsEnabled,hasIssuesEnabled` and `gh api repos/oceanmasterza/magarr/labels --jq '.[].name'`.
- Always link to [Discord](https://magarr.media/wiki/asking-for-help.html#discord), never an invitation code. The help page displays the invitation only before expiry and always offers Forums and IRC. The verified invite opens **Magarr Discord Server**, `#general`, until **20 December 2026 at 15:08:29 UTC**.
- A server administrator must provide a permanent invitation. Verify the server, channel and expiry with the public `https://discord.com/api/v10/invites/{code}` endpoint, not just the landing page status. It cannot confirm member-only setup. For a renewed temporary invite change only `data-invite-code` and `data-expires` in `site/wiki/asking-for-help.html` and rerun the browser check. For a permanent invite update the expiry handling and check accordingly. Never substitute another project's invitation.
- Libera.Chat uses `https://web.libera.chat/?channels=#magarr`. Confirm that the browser prefills `#magarr` without joining. Encoding `#` as `%23` did not prefill the channel in the public web client.

## Pages

- Every page in `site/` except `404.html` is listed in `site/sitemap.xml` and has a title, a description, a canonical address and Open Graph tags. `test/docs-links.test.mjs` fails when one is missing.
- `site/404.html` is the page for an address that does not exist. `site/.htaccess` tells the web server to send it (`ErrorDocument 404 /404.html`). The host keeps its own settings in the server's `.htaccess` (cPanel writes PHP settings there), so `Publish-Site.ps1` reads that file first and replaces only the lines between `# BEGIN Magarr` and `# END Magarr`. Its links start at the site root because it is served for any path. After the next publish, open an address that does not exist and confirm the Magarr page appears; this has not been checked on the live host.
- The wiki pages under `site/wiki/` are the user guides. `docs/user-guide.md` repeats them for readers on GitHub. Each message on System → Status links to its own heading on `site/wiki/health-checks.html`; keep the `id` of each heading when editing that page.
- The four `site/img/ui-*.png` screenshots show an older sidebar and need retaking from the current app with sample catalogue data.

## API reference

`site/docs/api/` is the public reference for the HTTP API a Magarr install serves under `/api/v1`. The default address in the examples is `http://127.0.0.1:8786`. The machine-readable description is `site/docs/api/openapi.json`.

The website does not proxy those routes and does not accept an API token. Calls go to the install. The listed routes are the ones the application implements. Publishing the site does not add application endpoints.

## Content rules

- Keep download and support copy honest: no fake installer, donate, or package links. Cross-check GitHub Release asset names and SHA-256 digests before changing any download.
- Windows x64 is the primary supported path (unsigned beta). Linux x64 is an experimental manual installation.
- Docker and NAS tabs may link the compose file and the NAS install notes. Do not link a Docker Hub image, a Package Center package, or an App Center package
- Poster images in `site/img/cover-*.jpg` are display copies of covers already cited for mainstream-catalogue issues: Raspberry Pi Official Magazine 161 (the issue page in `data/verified-issues.json`), PC Gamer UK 406 and Linux Format 325 (the image URLs in the provenance notes), and BBC History Magazine January 2024 (the 2024 issues page cited for that seed). They are not drawn or generated art.
- App UI screenshots that show a user's library stay off this public site. The homepage slider and feature images are captures of the Magarr UI filled only with the public catalogue titles already cited above.
- Do not publish copyrighted magazine PDFs; metadata/catalogue JSON for mainstream titles is fine when intended for the public seed
