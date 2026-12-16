import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {NationalGeographicArchive} from '../src/national-geographic-archive.mjs';
import {EconomistNewsstandArchive} from '../src/economist-newsstand-archive.mjs';
import {EconomistFujisanArchive, FUJISAN_ECONOMIST_URL} from '../src/economist-fujisan-archive.mjs';
import {economistNewsstandUrl, historyExtraUrl} from '../src/history-economist-issues.mjs';
import {HistoryExtraArchive} from '../src/history-extra-archive.mjs';
import {NewScientistArchive} from '../src/new-scientist-archive.mjs';
import {coverDate, parsePublisherIssues} from '../src/publisher-issues.mjs';
import {
  MYSQL_SCHEMA,
  SUPPLEMENTS,
  applySupplements,
  archiveIssueRows,
  editionFor,
  mergeIssues,
  missingMysqlKeys,
  openDatabase,
  publicationByTitle,
  recordsPhp,
  replaceAll,
  rowsFromCatalogue,
  safeStatus,
} from '../src/mainstream-database.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cataloguePath = path.join(root, 'site', 'catalogue', 'mainstream-v1.json');
const directory = path.join(root, 'site', 'catalogue', 'v1');
const sqlitePath = path.join(directory, 'mainstream.sqlite');
const schemaPath = path.join(directory, 'schema.sql');
const recordsPath = path.join(directory, 'records.php');
const deployPath = path.join(root, 'deploy.local.json');

function errorCode(error) {
  return typeof error?.code === 'string' && /^[a-z0-9_-]{1,80}$/i.test(error.code) ? error.code : 'unavailable';
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('timeout'), {code: 'timeout'})), ms);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

const fetcher = (url, options = {}) => fetch(url, {
  ...options,
  headers: {...options.headers, 'User-Agent': 'MagarrCatalogueLoader/0.1 (+https://magarr.media)'},
});

async function sourceFiles() {
  const names = new Set([
    ...SUPPLEMENTS.map(item => item.source),
    ...SUPPLEMENTS.flatMap(item => (item.aliases || []).map(alias => alias.source)),
    'src/publisher-issues.mjs',
  ]);
  const files = {};
  for (const name of names) files[name] = await readFile(path.join(root, name), 'utf8');
  return files;
}

async function livePages() {
  const jobs = [
    ['national-geographic', () => new NationalGeographicArchive({fetcher}).archivePage()],
    ['economist-newsstand', () => new EconomistNewsstandArchive({fetcher}).archivePage({sourceUrl: economistNewsstandUrl})],
    ['economist-fujisan', () => new EconomistFujisanArchive({fetcher}).archivePage({sourceUrl: FUJISAN_ECONOMIST_URL})],
    ['history-extra', () => new HistoryExtraArchive({fetcher, parseDate: coverDate}).archivePage({sourceUrl: historyExtraUrl})],
    ['new-scientist', () => new NewScientistArchive({fetcher, parseIssues: parsePublisherIssues}).archivePage()],
  ];
  return Promise.all(jobs.map(async ([name, run]) => {
    try {
      return {name, page: await withTimeout(run(), 40000)};
    } catch (error) {
      return {name, error: errorCode(error)};
    }
  }));
}

function attach(bundle, page, publicationTitle, preferredEdition, idFor) {
  const publication = publicationByTitle(bundle, publicationTitle);
  if (!publication || !page?.issues) return 0;
  const editionId = editionFor(bundle, publication.id, preferredEdition);
  if (!editionId) return 0;
  const rows = archiveIssueRows(page.issues, {
    publicationId: publication.id,
    editionId,
    status: safeStatus(page.verification, 'publisher-metadata'),
    idFor,
  });
  return mergeIssues(bundle, rows);
}

async function readDeployKeys() {
  try {
    return JSON.parse(await readFile(deployPath, 'utf8'));
  } catch {
    return null;
  }
}

const catalogue = JSON.parse(await readFile(cataloguePath, 'utf8'));
const bundle = rowsFromCatalogue(catalogue);
const addedTitles = applySupplements(bundle, await sourceFiles());
const publishers = {};
if (!process.argv.includes('--seed-only')) {
  for (const result of await livePages()) {
    if (result.error) {
      publishers[result.name] = result.error;
      continue;
    }
    let added = 0;
    if (result.name === 'national-geographic') {
      added = attach(bundle, result.page, 'National Geographic Magazine', 'national-geographic-magazine-en', issue => /^\d{1,12}$/.test(issue.sourceIssueId) ? `national-geographic-magazine-${issue.sourceIssueId}` : null);
    } else if (result.name === 'economist-newsstand') {
      added = attach(bundle, result.page, 'The Economist', 'the-economist-en', issue => /^\d{4}-\d{2}-\d{2}$/.test(issue.coverDate) ? `the-economist-${issue.coverDate}` : null);
    } else if (result.name === 'economist-fujisan') {
      added = attach(bundle, result.page, 'The Economist', 'the-economist-en', issue => /^\d{4}-\d{2}-\d{2}$/.test(issue.sourceIssueId) ? `the-economist-${issue.sourceIssueId}` : null);
    } else if (result.name === 'history-extra') {
      added = attach(bundle, result.page, 'BBC History Magazine', 'bbc-history-unresolved', issue => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(issue.sourceIssueId || '') && String(issue.sourceIssueId).length <= 80 ? `history-extra-${issue.sourceIssueId}` : null);
    } else if (result.name === 'new-scientist') {
      added = attach(bundle, result.page, 'New Scientist', 'new-scientist-unresolved', issue => /^\d{1,8}$/.test(String(issue.number ?? '')) ? `new-scientist-unresolved-${issue.number}` : null);
    }
    publishers[result.name] = {issues: added};
  }
}

await mkdir(directory, {recursive: true});
await writeFile(schemaPath, MYSQL_SCHEMA);
await rm(sqlitePath, {force: true});
await rm(sqlitePath + '-wal', {force: true});
await rm(sqlitePath + '-shm', {force: true});
const db = openDatabase(sqlitePath);
try {
  replaceAll(db, bundle);
} finally {
  db.close();
}
await writeFile(recordsPath, recordsPhp(bundle.publications));

const missing = missingMysqlKeys(await readDeployKeys());
let mysql = missing.length ? 'blocked' : 'not-run';
if (!missing.length) {
  const bundlePath = path.join(os.tmpdir(), `magarr-catalogue-${process.pid}.json`);
  try {
    await writeFile(bundlePath, JSON.stringify(bundle));
    const php = spawnSync('php', [path.join(root, 'scripts', 'load-mainstream-catalogue.php'), deployPath, bundlePath, schemaPath], {encoding: 'utf8'});
    if (php.error) mysql = 'php-not-found';
    else if (php.status === 0) mysql = 'loaded';
    else mysql = 'failed';
  } finally {
    await rm(bundlePath, {force: true});
  }
}

console.log(JSON.stringify({
  publications: bundle.publications.length,
  editions: bundle.editions.length,
  issues: bundle.issues.length,
  addedTitles,
  publishers,
  mysql,
  missing,
  searchUrl: 'https://magarr.media/catalogue/v1/search',
}));
