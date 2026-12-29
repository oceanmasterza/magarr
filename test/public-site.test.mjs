import test from 'node:test';
import assert from 'node:assert/strict';
import {glob, readFile, stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';

const root = path.resolve('site');
const read = name => readFile(path.join(root, name), 'utf8');

test('public site has the Arr page sections and working platform tabs', async () => {
  const html = await read('index.html');
  for (const id of ['home', 'features', 'download', 'support', 'downloads-windows', 'downloads-linux', 'downloads-nas', 'downloads-docker']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(html, /downloads-(macos|others)/);
  const platforms = html.split('<div id="downloads-').slice(1);
  assert.equal(platforms.length, 4);
  for (const markup of platforms) {
    const panel = markup.split('"')[0];
    assert.match(html, new RegExp(`aria-controls="downloads-${panel}"`));
    assert.match(markup, /class="download-link" href="https:\/\/github.com\/oceanmasterza\/magarr\//);
  }
  assert.match(html, /data-slider/);
  assert.match(html, /data-tabs/);
  assert.doesNotMatch(html, /services\.sonarr\.tv|opencollective|github\.com\/Magarr/i);
  assert.match(html, /href="\/wiki\/asking-for-help\.html#discord"/);
  const syntax = spawnSync(process.execPath, ['--check', path.join(root, 'js', 'site.js')], {encoding: 'utf8'});
  assert.equal(syntax.status, 0, syntax.stderr);
  for (const page of ['donate.html', 'privacy.html', 'source.html', 'css/site.css']) {
    assert.ok((await read(page)).length > 80, page);
  }
  assert.match(await read('robots.txt'), /Sitemap: https:\/\/magarr\.media\/sitemap\.xml/);
  assert.match(await read('sitemap.xml'), /https:\/\/magarr\.media\//);
  const sitemap = await read('sitemap.xml');
  for (const loc of sitemap.matchAll(/https:\/\/magarr\.media\/wiki\/([^<]*)/g)) {
    const file = loc[1] ? `wiki/${loc[1]}` : 'wiki/index.html';
    assert.match(await read(file), /<h1>/, file);
  }
  assert.match(html, /M5 6h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H9l-4 3v-3H5a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z/);
  assert.match(html, /<a class="download-link" href="https:\/\/github.com\/oceanmasterza\/magarr\/releases\/download\/v0\.1\.0-windows-beta\/Magarr-0\.1\.0-windows-x64-beta\.exe">Download Windows \(x64\) Installer<\/a>/);
  assert.doesNotMatch(html, /download-link" href="https:\/\/github.com\/oceanmasterza\/magarr\/releases\/tag\/v0\.1\.0-windows-beta"/);
  assert.match(html, /67f0e01a54302e87aeb3b3342b88a4859b5c7d4b9c8bd58ef88862600670f624/);
  assert.match(html, /keeps seeding until its seed goal is met/);
  assert.doesNotMatch(html, /Completed torrents stay available|SABnzbd and qBittorrent are integrated/);
  assert.match(html, /a83c69b4b010b4a25fb16c1a81ae73e571c1ee8743070a388a6ad2e3f053e398/);
  assert.match(html, /0ba9c9ea666b72c764efa756455ae952da1ec8cc2c782045a3b46c4139e87ab1/);
  assert.match(html, /1c352e3805482e887815d8f1a7569b1d6a6060c168f577d1e7d8713fa60b54dd/);
  assert.match(html, /unsigned/);
  assert.match(html, /not a supported package/);
  assert.doesNotMatch(html, /cover-sample-weekly|Sample Weekly|Field Journal|City Review|North Notes|Prefer the SHA-256 on the release page/);
  const css = await read('css/site.css');
  assert.doesNotMatch(css, /cover-sample-weekly|cover-field-journal|cover-city-review|cover-north-notes/);
  assert.doesNotMatch(css, /--slide-art-w/);
  assert.match(css, /\.slide\.media \.slide-art \{[^}]*repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(html, /<h1>Magarr /);
  assert.match(html, /class="slider-toggle"/);
  assert.equal(html.match(/aria-roledescription="slide"/g).length, 4);
  assert.equal(html.match(/class="feature-shot" loading="lazy"/g).length, 4);
  assert.match(css, /\.slide-art img \{[^}]*width:\s*100%/);
  assert.match(css, /\.api-page \{/);
  assert.equal(html.match(/class="slide-art"/g).length, 4);
  assert.match(html, /href="docs\/api\/"/);
  assert.match(html, /href="https:\/\/web\.libera\.chat\/\?channels=#magarr"/);
  const faq = await read('wiki/faq.html');
  assert.match(faq, /href="asking-for-help\.html#discord"/);
  const wiki = await read('wiki/index.html');
  assert.match(wiki, /href="asking-for-help\.html#discord"/);
  const help = await read('wiki/asking-for-help.html');
  assert.match(help, /<section id="discord">[\s\S]*data-invite-code="[\w-]+" data-expires="[^"]+" hidden/);
  assert.match(help, /href="https:\/\/github.com\/oceanmasterza\/magarr\/discussions"/);
  for (const page of ['library.html', 'calendar.html', 'activity.html', 'wanted.html', 'settings.html', 'first-login.html', 'download-clients.html', 'telegram.html', 'irc-downloads.html', 'asking-for-help.html', 'faq.html']) {
    assert.match(wiki, new RegExp(`href="${page}"`));
    assert.match(await read('wiki/' + page), /<h1>/);
  }
  const activityPage = await read('wiki/activity.html');
  assert.match(activityPage, /href="telegram\.html"/);
  assert.match(activityPage, /href="irc-downloads\.html"/);
  const telegramWiki = await read('wiki/telegram.html');
  assert.match(telegramWiki, /List my channels/);
  assert.match(telegramWiki, /Settings → Connect/);
  const ircWiki = await read('wiki/irc-downloads.html');
  assert.match(ircWiki, /irc\.irchighway\.net/);
  assert.match(ircWiki, /#magarr/);
  assert.match(ircWiki, /Libera/);
  const downloadClientsPage = await read('wiki/download-clients.html');
  assert.match(downloadClientsPage, /NZBGet/);
  assert.match(downloadClientsPage, /Usenet Blackhole/);
  assert.match(html, /href="https:\/\/github.com\/oceanmasterza\/magarr\/blob\/main\/docs\/nas-installer.md"/);
  assert.match(html, /href="https:\/\/github.com\/oceanmasterza\/magarr\/blob\/main\/distribution\/docker\/docker-compose.yml"/);
  assert.doesNotMatch(html, /Publication posters and issue progress|Review a release, then send it on|Issues by cover month/);
  for (const cover of ['cover-magpi-161.jpg', 'cover-pc-gamer-406.jpg', 'cover-linux-format-325.jpg', 'cover-bbc-history-2024-01.jpg']) {
    const bytes = await readFile(path.join(root, 'img', cover));
    assert.ok(bytes.length > 10000, cover);
    assert.equal(bytes[0], 0xff, cover);
    assert.equal(bytes[1], 0xd8, cover);
    assert.match(html, new RegExp(cover));
  }
});

test('every public page has working local links, assets and fragment targets', async () => {
  const origin = 'https://magarr.media';
  for await (const page of glob('**/*.html', {cwd: root})) {
    const html = await read(page);
    const base = new URL(page.replaceAll('\\', '/'), origin);
    assert.match(html, /class="skip"/, page);
    assert.match(html, /img\/magarr-icon-96\.png/, page);
    assert.doesNotMatch(html, /discord\.gg\/|discord(?:app)?\.com\/invite\//i, page);
    for (const [, link] of html.matchAll(/(?:src|srcset|href)="([^"]+)"/g)) {
      const url = new URL(link, base);
      if (url.origin !== origin) continue;
      const file = url.pathname.slice(1) + (url.pathname.endsWith('/') ? 'index.html' : '');
      const label = `${page} → ${link}`;
      assert.ok((await stat(path.join(root, file))).isFile(), label);
      if (url.hash) assert.ok((await read(file)).includes(`id="${url.hash.slice(1)}"`), label);
    }
  }
});

test('selective site deployment previews exact ordered files and fails closed', {skip: process.platform !== 'win32'}, () => {
  const preview = paths => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `& ./scripts/Publish-Site.ps1 -Preview -IncludePath ${paths}`], {encoding: 'utf8'});
  const result = preview("@('js/site.js','index.html')");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), ['js/site.js', 'index.html']);
  for (const paths of ["@('index.html','../README.md')", "@('*.html')", '@()']) {
    const invalid = preview(paths);
    assert.notEqual(invalid.status, 0);
    assert.equal(invalid.stdout.trim(), '');
  }
});

test('API page lists install routes that the application implements', async () => {
  const page = await read('docs/api/index.html');
  const spec = JSON.parse(await read('docs/api/openapi.json'));
  const api = await readFile(path.resolve('src/api.mjs'), 'utf8');
  const telegram = await readFile(path.resolve('src/telegram-service.mjs'), 'utf8');
  const apiNorm = api.replace(/\\\//g, '/');
  const telegramNorm = telegram.replace(/\\\//g, '/');
  const exact = new Set([...api.matchAll(/['"`](\/api\/v1\/[^'"`]+)['"`]/g)].map(match => match[1]));
  const patterns = [
    /^\/api\/v1\/notifications\/(\d+)\/read$/,
    /^\/api\/v1\/profiles\/([a-z0-9-]{1,64})$/,
    /^\/api\/v1\/jobs\/([a-zA-Z0-9-]{1,128})\/(history|retry|fail|import)$/,
    /^\/api\/v1\/(publications|editions|issues)(?:\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127}))?(?:\/(overrides|clear-overrides))?$/,
    /^\/api\/v1\/irc-downloads\/(irc-[a-f0-9-]{36})\/(cancel|retry|import|remove)$/,
    /^\/api\/v1\/relay-downloads\/(relay-[a-f0-9-]{36})\/remove$/,
    /^\/api\/v1\/direct-feeds\/([a-zA-Z0-9-]{1,64})\/preview$/,
    /^\/api\/v1\/direct-downloads\/(direct-[a-f0-9-]{36})\/(cancel|retry|import|resume|remove)$/
  ];
  for (const source of [
    String.raw`/^\/api\/v1\/notifications\/(\d+)\/read$/`,
    String.raw`/^\/api\/v1\/profiles\/([a-z0-9-]{1,64})$/`,
    String.raw`/^\/api\/v1\/jobs\/([a-zA-Z0-9-]{1,128})\/(history|retry|fail|import)$/`,
    String.raw`/^\/api\/v1\/(publications|editions|issues)(?:\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127}))?(?:\/(overrides|clear-overrides))?$/`,
    String.raw`/^\/api\/v1\/irc-downloads\/(irc-[a-f0-9-]{36})\/(cancel|retry|import|remove)$/`,
    String.raw`/^(relay-[a-f0-9-]{36})\/(pause|resume|cancel|retry|remove)$/`,
    String.raw`/^\/api\/v1\/direct-feeds\/([a-zA-Z0-9-]{1,64})\/preview$/`,
    String.raw`/^\/api\/v1\/direct-downloads\/(direct-[a-f0-9-]{36})\/(cancel|retry|import|resume|remove)$/`
  ]) assert.ok(api.includes(source), source);

  const sample = route => route
    .replace('/api/v1/notifications/{id}/read', '/api/v1/notifications/1/read')
    .replace('/api/v1/profiles/{id}', '/api/v1/profiles/profile-id')
    .replace('/api/v1/jobs/{id}/', '/api/v1/jobs/job-id/')
    .replace(/\/api\/v1\/(publications|editions|issues)\/\{id\}/g, '/api/v1/$1/record-id')
    .replace('/api/v1/irc-downloads/{id}/', '/api/v1/irc-downloads/irc-00000000-0000-4000-8000-000000000000/')
    .replace('/api/v1/relay-downloads/{id}/', '/api/v1/relay-downloads/relay-00000000-0000-4000-8000-000000000000/')
    .replace('/api/v1/direct-downloads/{id}/', '/api/v1/direct-downloads/direct-00000000-0000-4000-8000-000000000000/')
    .replace('/api/v1/direct-feeds/{id}/preview', '/api/v1/direct-feeds/feed-id/preview');

  function implemented(route) {
    if (exact.has(route)) return true;
    if (patterns.some(pattern => pattern.test(sample(route)))) return true;
    if (route.startsWith('/api/v1/covers/')) return api.includes("'/api/v1/covers/'");
    if (route.startsWith('/api/v1/blocklist/')) return api.includes("'/api/v1/blocklist/'");
    if (route.startsWith('/api/v1/magazine-add/bulk/')) return api.includes("'/api/v1/magazine-add/bulk/'");
    if (route.startsWith('/api/v1/opds/files/')) return api.includes("'/api/v1/opds/files/'");
    if (route.startsWith('/api/v1/backups/{')) return api.includes("'/api/v1/backups/secure-backup-'");
    if (route.startsWith('/api/v1/metadata-reconciliation/')) {
      const action = route.split('/').pop();
      return api.includes("'/api/v1/metadata-reconciliation/'") && api.includes(`'${action}'`);
    }
    if (route.startsWith('/api/v1/telegram/')) {
      if (!apiNorm.includes('/api/v1/telegram/')) return false;
      const rest = route.slice('/api/v1/telegram/'.length);
      const [head, child] = rest.split('/');
      const known = {
        'public-search': telegram.includes("'public-search'"),
        status: telegram.includes("pathname==='status'"),
        credentials: telegram.includes("'credentials'"),
        settings: telegram.includes("pathname==='settings'"),
        auth: telegram.includes("pathname.startsWith('auth/')") && telegram.includes(`action==='${child}'`),
        dialogs: telegram.includes("pathname==='dialogs'"),
        'search-groups': telegram.includes("pathname==='search-groups'") && (rest === 'search-groups' || telegramNorm.includes('search-groups/')),
        channels: telegram.includes("pathname==='channels'") && (rest === 'channels' || telegramNorm.includes('(sync|history)')),
        media: telegram.includes("pathname==='media'"),
        jobs: telegram.includes("pathname==='jobs'"),
        'job-action': telegram.includes("pathname==='job-action'")
      };
      return known[head] === true;
    }
    return false;
  }

  assert.equal(spec.openapi, '3.0.3');
  assert.equal(spec.info.version, '1');
  assert.equal(spec.servers[0].url, 'http://127.0.0.1:8786');
  assert.equal(spec.components.securitySchemes.bearerAuth.scheme, 'bearer');
  assert.equal(spec.paths['/api/v1/status'].get.responses['200'].content['application/json'].schema.example.torrentRetention, 'forever');
  assert.ok(spec.paths['/api/v1/auth/options'].get);
  assert.deepEqual(spec.paths['/api/v1/auth/options'].get.security, []);
  assert.ok(spec.paths['/api/v1/auth/login'].post);
  assert.ok(spec.paths['/api/v1/publications'].get);
  assert.equal(spec.paths['/api/v1/publications'].post.responses['201'] !== undefined, true);
  assert.ok(spec.paths['/api/v1/grab'].post);
  assert.ok(spec.paths['/api/v1/calendar.ics'].get);
  assert.ok(spec.paths['/api/v1/download-client-instances'].get);
  assert.equal(Object.keys(spec.paths).length > 100, true);
  const text = JSON.stringify(spec) + page;
  assert.doesNotMatch(text, /X-Api-Key|thing of the past|fully customizable quality profiles/);
  for (const route of Object.keys(spec.paths)) {
    assert.equal(route.startsWith('/api/v1/'), true, route);
    assert.doesNotMatch(route, /movie|series|episode|\/api\/v3|aria2/);
    assert.equal(implemented(route), true, route);
    for (const method of Object.keys(spec.paths[route])) {
      assert.ok(['get', 'post', 'put', 'patch', 'delete'].includes(method), `${method} ${route}`);
    }
  }
  assert.match(page, /id="api-search"/);
  assert.match(page, /href="openapi\.json"/);
  assert.match(page, /runtime\/api-token/);
  assert.match(page, /Authorization: Bearer/);
  assert.doesNotMatch(page, /class="download-link"/);
  assert.match(await read('sitemap.xml'), /https:\/\/magarr\.media\/docs\/api\//);
  const syntax = spawnSync(process.execPath, ['--check', path.join(root, 'js', 'api-docs.js')], {encoding: 'utf8'});
  assert.equal(syntax.status, 0, syntax.stderr);
});
