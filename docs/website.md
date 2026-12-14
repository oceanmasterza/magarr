# Website

Public pages live in `site/` and are served at https://magarr.media/.

Agents finishing the Windows release also use this host for static catalogue/seed assets when that fits the app design. See [windows-public-release.md](windows-public-release.md).

## Hosting

- Source and release files stay on GitHub: https://github.com/oceanmasterza/magarr
- The website is published over FTPS to the domains.co.za web host
- DNS for `magarr.media` is live (A → hosting IP); Magarr has its own addon domain document root `public_html/magarr.media` (not shared with readarr.media)
- FTPS host for TLS/SNI is typically `cp65.domains.co.za`; credentials stay in local `deploy.local.json` (ignored by git). Copy `deploy.local.example.json` to create it
- Standing approval allows FTPS publish without re-asking

## Publish

```powershell
.\scripts\Publish-Site.ps1
```

That script uploads every file under `site/` with curl FTPS and checks that https://magarr.media/ still returns Magarr.

## API reference

`site/docs/api/` is the public reference for the HTTP API a Magarr install serves under `/api/v1`. The default address in the examples is `http://127.0.0.1:8787`. The machine-readable description is `site/docs/api/openapi.json`.

The website does not proxy those routes and does not accept an API token. Calls go to the install. The listed routes are the ones the application implements. Publishing the site does not add application endpoints.

## Content rules

- Keep download and support copy honest: no fake installer, donate, or package links; Discord is only https://discord.gg/h8zwRg8j
- Windows is the supported path; Linux is “after Windows”; macOS is permanently out of scope
- Docker and NAS tabs may link the compose file and the NAS install notes. Do not link a Docker Hub image, a Package Center package, or an App Center package
- Poster images in `site/img/cover-*.jpg` are display copies of covers already cited for mainstream-catalogue issues: Raspberry Pi Official Magazine 161 (the issue page in `data/verified-issues.json`), PC Gamer UK 406 and Linux Format 325 (the image URLs in the provenance notes), and BBC History Magazine January 2024 (the 2024 issues page cited for that seed). They are not drawn or generated art.
- App UI screenshots that show a user's library stay off this public site. The homepage slider and feature images are captures of the Magarr UI filled only with the public catalogue titles already cited above.
- Do not publish copyrighted magazine PDFs; metadata/catalogue JSON for mainstream titles is fine when intended for the public seed
