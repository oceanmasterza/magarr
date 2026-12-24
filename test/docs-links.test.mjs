import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const textFile = /\.(md|html|js|mjs|css|ps1|iss|cs|sh|yml|yaml|json|txt|toml|xml|php|sql|cfg|service)$|^(Dockerfile|INFO|LICENSE)$|\/(Dockerfile[^/]*|INFO|postinst|preuninst|start-stop-status)$/;

// Only files in the repository count. The main checkout also holds untracked upstream source and private runtime data.
function tracked() {
  try {
    const git = process.platform === 'win32' ? path.join(process.env.ProgramFiles, 'Git/cmd/git.exe') : 'git';
    const names = execFileSync(git, ['--no-optional-locks', 'ls-files', '-z'], {cwd: root, windowsHide: true, maxBuffer: 1 << 26}).toString().split('\0').filter(Boolean);
    if (names.length) return names;
  } catch {}
  const names = [];
  const walk = folder => {
    for (const entry of readdirSync(path.join(root, folder), {withFileTypes: true})) {
      const name = folder ? folder + '/' + entry.name : entry.name;
      if (entry.isDirectory()) { if (folder || ['docs', 'site', 'web', 'src', 'distribution', 'scripts', 'config', 'licenses'].includes(entry.name)) walk(name); }
      else names.push(name);
    }
  };
  walk('');
  return names;
}
const files = tracked().filter(name => existsSync(path.join(root, name)));
const fileSet = new Set(files);
const folders = new Set(files.flatMap(name => name.split('/').slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join('/'))));
const read = name => readFileSync(path.join(root, name), 'utf8');
const prose = files.filter(name => textFile.test(name) && !/^(test|assessment|licenses|vendor|data)\/|^package-lock\.json$|^LICENSE$|^site\/catalogue\/[^/]+\.json$/.test(name));

// GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens, a number added to a repeat.
function headingAnchors(markdown) {
  const seen = new Map(), anchors = new Set();
  let fenced = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    const heading = !fenced && /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!heading) continue;
    const text = heading[1].replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/[`*]/g, '');
    const slug = text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
    const count = seen.get(slug) || 0;
    seen.set(slug, count + 1);
    anchors.add(count ? slug + '-' + count : slug);
  }
  for (const [, id] of markdown.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) anchors.add(id);
  return anchors;
}
const withoutCode = markdown => markdown.replace(/^(\s*)(```|~~~)[\s\S]*?^\1\2\s*$/gm, '').replace(/`[^`\n]*`/g, '');

test('every Markdown link to a file or a heading in this repository leads somewhere', () => {
  const dead = [];
  for (const name of files.filter(name => name.endsWith('.md'))) {
    const markdown = read(name), body = withoutCode(markdown);
    const links = [...body.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g), ...body.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(match => match[1]);
    for (const link of links) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue;
      const [target, fragment] = link.split('#');
      const file = target ? path.posix.normalize(path.posix.join(path.posix.dirname(name), decodeURI(target.split('?')[0]))).replace(/\/$/, '') : name;
      if (file.startsWith('..')) { dead.push(`${name}: ${link} leaves the repository`); continue; }
      if (!fileSet.has(file) && !folders.has(file)) { dead.push(`${name}: ${link} does not exist`); continue; }
      if (fragment && file.endsWith('.md') && !headingAnchors(read(file)).has(decodeURIComponent(fragment).toLowerCase())) dead.push(`${name}: ${link} has no such heading`);
    }
  }
  assert.deepEqual(dead, []);
});

// Release files that were checked on GitHub Releases. Add a file here when it is published.
const releaseFiles = {
  'v0.1.0-windows-beta': ['Magarr-0.1.0-windows-x64-beta.exe', 'Magarr-0.1.0-windows-x64-beta.exe.sha256'],
  'v0.1.0-linux-experimental': ['magarr-0.1.0-linux-x64.tar.gz', 'magarr-0.1.0-linux-x64.tar.gz.sha256', 'magarr-0.1.0-synology-x64.spk', 'magarr-0.1.0-qnap-x64.tar']
};

test('links to magarr.media and to this repository on GitHub name pages and files that exist', () => {
  const dead = [];
  const sitePage = (pathname, fragment) => {
    const clean = decodeURI(pathname).replace(/^\//, '');
    const base = 'site/' + clean;
    const file = clean === '' || clean.endsWith('/') ? ['index.html', 'index.php'].map(index => base + index).find(candidate => fileSet.has(candidate))
      : fileSet.has(base) ? base : ['/index.html', '/index.php'].map(index => base + index).find(candidate => fileSet.has(candidate));
    if (!file) return 'no such page in site/';
    if (fragment && file.endsWith('.html') && !read(file).includes(`id="${fragment}"`)) return 'no such id on ' + file;
    return null;
  };
  for (const name of prose) {
    const text = read(name);
    for (const [url] of text.matchAll(/https?:\/\/(?:www\.)?(?:magarr\.media|github\.com\/oceanmasterza\/magarr|raw\.githubusercontent\.com\/oceanmasterza\/magarr)(?![\w.-])[^\s"'`<>)\]\\,;|]*/g)) {
      const link = url.replace(/[.:!?*]+$/, '');
      if (/[{}$]/.test(link)) continue;
      const parsed = new URL(link), fragment = parsed.hash.slice(1);
      let problem = null;
      if (parsed.protocol !== 'https:') problem = 'must be https';
      else if (parsed.hostname.endsWith('magarr.media')) problem = sitePage(parsed.pathname, fragment);
      else if (parsed.hostname === 'raw.githubusercontent.com') {
        const file = decodeURI(parsed.pathname).split('/').slice(4).join('/');
        if (!/^\/oceanmasterza\/magarr\/main\//.test(parsed.pathname) || !fileSet.has(file)) problem = 'no such file on main';
      } else {
        const rest = decodeURI(parsed.pathname).replace(/^\/oceanmasterza\/magarr(?:\.git)?\/?/, '').replace(/\/$/, '');
        const [kind, ...more] = rest.split('/');
        if (rest === '' || ['issues', 'discussions', 'releases', 'releases/latest', 'issues/new', 'issues/new/choose', 'security', 'security/advisories/new', 'actions', 'commits/main'].includes(rest)) problem = null;
        else if (kind === 'blob' || kind === 'tree') {
          const file = more.slice(1).join('/');
          if (more[0] !== 'main') problem = 'must name the main branch';
          else if (kind === 'blob' ? !fileSet.has(file) : file !== '' && !folders.has(file)) problem = 'no such ' + (kind === 'blob' ? 'file' : 'folder') + ' on main';
          else if (fragment && file.endsWith('.md') && !/^L\d+/.test(fragment) && !headingAnchors(read(file)).has(fragment.toLowerCase())) problem = 'no such heading';
        } else if (kind === 'releases' && more[0] === 'tag') problem = Object.hasOwn(releaseFiles, more[1]) && more.length === 2 ? null : 'unknown release';
        else if (kind === 'releases' && more[0] === 'download') problem = releaseFiles[more[1]]?.includes(more[2]) && more.length === 3 ? null : 'unknown release file';
        else problem = 'unknown GitHub page';
      }
      if (problem) dead.push(`${name}: ${link} (${problem})`);
    }
  }
  assert.deepEqual(dead, []);
});

test('the app and the site link to their own pages, images and scripts', () => {
  const dead = [];
  for (const name of files.filter(name => /^web\/[^/]+\.html$/.test(name))) {
    for (const [, link] of read(name).matchAll(/\b(?:src|href)="([^"#][^"]*)"/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue;
      const file = 'web/' + link.replace(/^\//, '').split(/[?#]/)[0];
      if (!fileSet.has(file)) dead.push(`${name}: ${link}`);
    }
  }
  const sitemap = read('site/sitemap.xml'), pages = files.filter(name => /^site\/.*\.html$/.test(name));
  for (const [, location] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const pathname = new URL(location).pathname, file = 'site' + pathname + (pathname.endsWith('/') ? 'index.html' : '');
    if (!fileSet.has(file)) dead.push('site/sitemap.xml: ' + location);
  }
  for (const page of pages) {
    if (page === 'site/404.html') continue;
    const location = 'https://magarr.media/' + page.slice(5).replace(/(^|\/)index\.html$/, '$1');
    if (!sitemap.includes(`<loc>${location}</loc>`)) dead.push('site/sitemap.xml lacks ' + location);
  }
  assert.deepEqual(dead, []);
});

const userFacing = name => /^(README|CONTRIBUTING)\.md$|^distribution\/(README\.md|Magarr\.iss|Launcher\.cs)$|^(site|web|src)\//.test(name);

test('nothing sends a Magarr user to another project\'s wiki, forum, chat or donation page', () => {
  const theirs = /wiki\.servarr\.com|forums?\.sonarr\.tv|(?<!services\.)sonarr\.tv|radarr\.video|lidarr\.audio|prowlarr\.com|reddit\.com\/r\/(?:sonarr|radarr|lidarr|prowlarr)|github\.com\/(?:Sonarr|Radarr|Lidarr|Prowlarr)\/\w+\/(?:issues|discussions|wiki)|opencollective\.com|discord\.gg\/[\w-]{2,}|discord(?:app)?\.com\/invite\/[\w-]{2,}/i;
  const found = [];
  for (const name of prose) {
    // The Linux and Docker notes compare Magarr's packages with what the Servarr wiki documents.
    if (/^docs\/(linux|docker)-installer\.md$/.test(name) || !(userFacing(name) || name.startsWith('docs/'))) continue;
    read(name).split(/\r?\n/).forEach((line, index) => { const hit = theirs.exec(line); if (hit) found.push(`${name}:${index + 1}: ${hit[0]}`); });
  }
  assert.deepEqual(found, []);
});

test('no page offers a Docker Hub image, a Package Center or App Center package, a supported .deb or a macOS build', () => {
  const claim = /docker hub|hub\.docker\.com|docker pull|(?:lscr|ghcr|quay)\.io\/[\w.-]+\/magarr|package center|app center|\.deb\b|\bapt(?:-get)? install magarr|mac ?os\b|os x\b|\.dmg\b|homebrew|brew install/i;
  const denial = /\b(?:no|not|never|neither|nor|without|unsupported|experimental|cannot|none)\b|n't\b|out of scope/i;
  const found = [];
  for (const name of prose) {
    if (!(userFacing(name) || /^docs\/[^/]+\.md$/.test(name))) continue;
    const lines = read(name).split(/\r?\n/).map(line => name.endsWith('.html') ? line.replace(/<[^>]+>/g, ' ') : line);
    lines.forEach((line, index) => {
      const hit = claim.exec(line);
      if (hit && !denial.test(line) && !denial.test(lines[index + 1] || '')) found.push(`${name}:${index + 1}: ${hit[0]}`);
    });
  }
  assert.deepEqual(found, []);
});

test('no file in the repository names a private network address', () => {
  // A range such as 192.168.0.0/16 is not an address. Tests use made-up addresses for their own checks.
  const address = /(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?![\d/]|\.\d)/;
  const hosts = String(process.env.MAGARR_PRIVATE_HOSTS || '').toLowerCase().split(',').map(value => value.trim()).filter(value => /^[a-z0-9.-]{4,253}$/.test(value));
  const found = [];
  for (const name of files) {
    if (!textFile.test(name) || /^(test|vendor)\/|^package-lock\.json$/.test(name)) continue;
    const text = read(name), lower = text.toLowerCase();
    if (address.test(text)) found.push(name + ': private address');
    if (hosts.some(host => lower.includes(host))) found.push(name + ': private host name');
  }
  assert.deepEqual(found, []);
});

test('heading anchors follow GitHub\'s rules', () => {
  const anchors = headingAnchors('# Magarr\n## Getting Started\n## What\'s new: 0.1.0 (beta)\n```\n# not a heading\n```\n## Getting Started\n### `scripts/a_b.mjs` & more\n');
  assert.deepEqual([...anchors], ['magarr', 'getting-started', 'whats-new-010-beta', 'getting-started-1', 'scriptsa_bmjs--more']);
  assert.equal(statSync(path.join(root, 'site/index.html')).isFile(), true);
});

test('every health check links to its own section of the wiki', async () => {
  const {systemHealth} = await import('../src/system-health.mjs');
  const report = systemHealth({
    roots: [{id: 'a', label: 'Archive', available: false}, {id: 'b', label: 'Library', available: true, freeSpace: 1}],
    disks: [{label: 'Downloads', unavailable: true}, {label: 'Downloads', free: 1}],
    jobs: [{state: 'attention'}], clients: [{restartRequired: true}], damagedRecords: 1, profileCount: 0, pdfInspector: false,
    tasks: [{id: 'rss', name: 'RSS Sync', enabled: true, state: 'failed'}, {id: 'scan', name: 'Scan', enabled: true, state: 'interrupted'}],
    minimumFreeSpaceMiB: 100, failingConnections: [{name: 'Discord'}], titleServer: {configured: true, state: 'unreachable'},
    failingClients: [{id: 'q', name: 'qBittorrent', reason: 'timeout'}], failingIndexers: [{id: 'n', name: 'Newznab', reason: 'timeout'}], noDownloadClient: true, noIndexer: true,
    additions: [{title: 'Country Living', stage: 'details'}], dataFolder: {free: 1}, recovered: [{kind: 'replaced', file: 'catalogue.sqlite', keptAs: 'catalogue.sqlite.damaged-1'}, {kind: 'unavailable', file: 'sessions.sqlite', reason: 'EBUSY', label: 'Sign-in'}]
  });
  assert.equal(report.items.length, 21);
  const page = read('site/wiki/health-checks.html');
  for (const item of report.items) {
    const [address, section] = item.wikiUrl.split('#');
    assert.equal(address, 'https://magarr.media/wiki/health-checks.html', item.id);
    assert.ok(section && page.includes(`<h2 id="${section}">`), item.id + ' → ' + section);
  }
  // Every section of the page is one a health check can open.
  const used = new Set(report.items.map(item => item.wikiUrl.split('#')[1]));
  for (const [, id] of page.matchAll(/<h2 id="([^"]+)">/g)) assert.ok(used.has(id), id);
});

test('the site answers an unknown address with its own page', () => {
  assert.match(read('site/.htaccess'), /^ErrorDocument 404 \/404\.html$/m);
  const page = read('site/404.html');
  assert.match(page, /<meta name="robots" content="noindex">/);
  // The page is served for any path, so every address in it starts at the site root.
  for (const [, link] of page.matchAll(/\b(?:src|href)="([^"#][^"]*)"/g)) assert.match(link, /^(?:\/|https:\/\/)/, link);
});

test('every site page has a description, its own address and a share card', () => {
  const missing = [];
  for (const name of files.filter(name => /^site\/.*\.html$/.test(name) && name !== 'site/404.html')) {
    const html = read(name), page = name.slice('site/'.length).replace(/(^|\/)index\.html$/, '$1');
    if (!/<title>[^<]{5,70}<\/title>/.test(html)) missing.push(name + ': title');
    if (!/<meta name="description" content="[^"]{20,200}">/.test(html)) missing.push(name + ': description');
    if (!html.includes(`<link rel="canonical" href="https://magarr.media/${page}">`)) missing.push(name + ': canonical');
    for (const property of ['og:title', 'og:description', 'og:url', 'og:image']) {
      if (!html.includes(`<meta property="${property}" content="`)) missing.push(name + ': ' + property);
    }
    const image = /<meta property="og:image" content="https:\/\/magarr\.media\/([^"]+)">/.exec(html)?.[1];
    if (!image || !fileSet.has('site/' + image)) missing.push(name + ': og:image file');
    if ((html.match(/<h1[\s>]/g) || []).length !== 1) missing.push(name + ': one h1');
  }
  assert.deepEqual(missing, []);
});
