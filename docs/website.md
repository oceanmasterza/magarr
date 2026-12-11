# Marketing site

Public pages live in `site/` and are served at https://magarr.media/.

## Hosting

- Source and later release files stay on GitHub: https://github.com/oceanmasterza/magarr
- The marketing site is published over FTPS to the domains.co.za web host
- DNS for `magarr.media` points at the hosting account that also serves `readarr.media`
- Document root for Magarr is `public_html/magarr.media`
- FTPS credentials stay in local `deploy.local.json` (ignored by git). Copy `deploy.local.example.json` to create it

## Publish

```powershell
.\scripts\Publish-Site.ps1
```

That script uploads every file under `site/` with curl FTPS and checks that https://magarr.media/ still returns Magarr.

## Content rules

- Keep download and support copy honest: no fake installer, Discord, donate, or package links
- Poster images in `site/img/cover-*.jpg` are original fictional covers for sample titles, not real magazine art
- App UI screenshots that show real library covers stay off this public site unless separately cleared
