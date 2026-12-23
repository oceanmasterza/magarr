// Internet Archive magazine titles for the title ingest database. Metadata only: the public
// search API is read; no item file, cover or page image is requested.
//
//   node scripts/catalogue-archive.mjs fetch [--minutes 10]   collect into staging tables (network)
//   node scripts/catalogue-archive.mjs apply                  merge staged titles into ingest_titles (offline)
//
// fetch reads, one request at a time with a pause and back-off on 429/5xx:
//   1. sub-collections of magazine_rack (one collection per magazine; category shelves are skipped),
//   2. collections of the Periodicals shelf (pub_*: one serial each, with ISSN, publisher, language, subjects),
//   3. the items of magazine_rack, grouped into runs by stripping issue text from each item title.
// Each page is committed with its cursor, so a stopped run resumes at the next page.
// apply keeps a title only when it has a collection of its own or at least three dated issues,
// matches it to an existing row by ISSN or loose title, and otherwise adds a new row.
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {catalogueIngestPaths, normalizeIssn, normalizeTitle, openCatalogueIngest, tidyTitle, titleSearchText, upsertCatalogueTitle} from './catalogue-ingest.mjs';
import {looseKey, politeJson} from './catalogue-enrich.mjs';
import {publicationTitleFromRelease} from '../src/release-title-group.mjs';

const SCRAPE = 'https://archive.org/services/search/v1/scrape';
// "magazines" is every other collection on the site that calls itself a magazine.
const SHELVES = {
  magazine_rack: 'collection:magazine_rack AND mediatype:collection',
  periodicals: 'collection:periodicals AND mediatype:collection',
  magazines: 'mediatype:collection AND (title:magazine OR subject:magazine OR subject:magazines) AND NOT collection:magazine_rack AND NOT collection:periodicals',
};
// A serial on the Periodicals shelf whose own title names a pastime is kept whatever its subject heading.
const PASTIME = /\b(?:garden(?:s|er|ers|ing)?|flowers?|knit(?:ting|ter|ters)?|crochet|sewing|quilt(?:s|ing|er|ers)?|cook(?:s|ing|ery)?|recipes?|baking|fishing|angl(?:er|ers|ing)|photo|photograph(?:y|er|ers|ic)|camera|cars?|motor(?:ing|ist|cycle|cycles|cyclist)?|automobiles?|cycling|bicycl(?:e|ing)|hobb(?:y|ies)|crafts?|woodwork(?:er|ing)?|homes?|house|travel(?:er|ler)?|sports?|golf|tennis|football|baseball|cricket|music|films?|movies?|cinema|games?|gaming|fashion|beauty|yachting|boating|sailing|hunting|outdoors?|camping|railway|railroad|aviation|flying|horses?|dogs?|cats?|pets|birds?|antiques?|collectors?|stamps?|coins?|comics?|radio|television|hi-?fi|audio|video|computer|computing|magazine)\b/i;
const SHELF = /\bmagazines\b|\bmisc(?:ellaneous)?\b|\bcollections?\b|\barchives?\b|contributions|\bpacks?\b|\blibrary\b|uploads|\bbooks\b|\bcomics\b|\bnewspapers\b|\bmanuals\b|\bcatalogs?\b|\bvarious\b|\bassorted\b|\band other\b/i;
// Ulrich-style subject headings on the Periodicals shelf that mark consumer and hobby titles.
const CONSUMER = /historical periodical|^magic|hobb|garden|horticult|photograph|sports and games|outdoor life|home economics|women's interests|men's interests|general interest|travel and tourism|motion pictures|^music|needlework|arts and handicrafts|handicraft|automobiles|motorcycle|children and youth--for|computer games|personal computers|microcomputers|cook|food and food|fish and fisheries|^history|antiques|^pets|lifestyle|leisure and recreation|interior design|fashions|beauty culture|physical fitness|boats and boating|aeronautics|^electronics|television and cable|^radio|humor|comic|consumer|hunting|bicycl|camping|collect|model|railroad|aviation|astronomy|nature|wildlife|horses|^art$|^art--|architecture|^dance|^theater|games|science fiction|ethnic interests|beverages|wine|building and construction--carpentry|how-to|matrimony|parenting|teen|nutrition and dietetics|sound recording|numismatic|philatel|genealog|^geography|folklore|homosexuality|singles|military$|literary and political reviews|popular|crafts|knit|sewing|ceramics|jewelry|toys|dolls|woodwork|do-it-yourself|house and home|country life|giftware|conservation/i;
const SCHOLARLY = /\b(?:journal|proceedings|bulletin|annals|transactions|abstracts?|studies|research|review of|yearbook|annual report|report|index|newsletter|statistics|quarterly review|archiv|zeitschrift|jahrbuch|revue|rivista|anales|boletin|bollettino|memoirs|papers|gazette|directory|handbook|survey|law|medical|medicine|clinical|engineering|chemistry|physics|theolog|librar)\b/i;

export const STAGING_SQL = `
CREATE TABLE IF NOT EXISTS archive_collections (identifier TEXT PRIMARY KEY, shelf TEXT NOT NULL, title TEXT NOT NULL, issn TEXT, language TEXT, publisher TEXT, subjects TEXT, item_count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS archive_runs (key TEXT PRIMARY KEY, title TEXT NOT NULL, issues INTEGER NOT NULL, first_year INTEGER, last_year INTEGER, language TEXT, publisher TEXT, sample TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS archive_state (name TEXT PRIMARY KEY, value TEXT NOT NULL);`;

const first = value => (Array.isArray(value) ? value.find(item => typeof item === 'string' && item.trim()) : typeof value === 'string' ? value : null) || null;
const list = value => (Array.isArray(value) ? value : value == null ? [] : [value]).filter(item => typeof item === 'string' && item.trim()).map(item => item.trim());
const LANGUAGES = {eng: 'English', en: 'English', english: 'English', ger: 'German', deu: 'German', de: 'German', german: 'German', fre: 'French', fra: 'French', fr: 'French', french: 'French', spa: 'Spanish', es: 'Spanish', spanish: 'Spanish', ita: 'Italian', it: 'Italian', italian: 'Italian', dut: 'Dutch', nld: 'Dutch', nl: 'Dutch', dutch: 'Dutch', por: 'Portuguese', pt: 'Portuguese', portuguese: 'Portuguese', jpn: 'Japanese', ja: 'Japanese', japanese: 'Japanese', rus: 'Russian', ru: 'Russian', russian: 'Russian', swe: 'Swedish', pol: 'Polish', afr: 'Afrikaans', hin: 'Hindi'};
export const languageName = value => { const text = String(first(value) || '').trim(); return text ? LANGUAGES[text.toLowerCase()] || (text.length > 3 ? text.slice(0, 40) : null) : null; };

export function parseCollections(payload, shelf) {
  const docs = payload?.response?.docs;
  if (!Array.isArray(docs)) throw new Error('invalid_archive_page');
  const rows = [];
  for (const doc of docs) {
    const identifier = typeof doc?.identifier === 'string' && /^[A-Za-z0-9._-]{1,150}$/.test(doc.identifier) ? doc.identifier : null;
    const title = tidyTitle(first(doc?.title));
    if (!identifier || !title || normalizeTitle(title).length < 2 || title.length > 150) continue;
    rows.push({identifier, shelf, title, issn: normalizeIssn(first(doc.issn) || ''), language: languageName(doc.language), publisher: tidyTitle(first(doc.publisher)), subjects: list(doc.subject).slice(0, 8), itemCount: Number.isInteger(doc.item_count) ? doc.item_count : 0});
  }
  return {rows, total: Number(payload.response.numFound) || 0};
}

const NOT_A_MAGAZINE = /newsletter|\bclub\b|users? group|\bministry\b|\bsociety\b|\bassociation\b|bookshelf|unsorted|\bchurch\b|\buniversity\b|\bcollege\b|\bschool\b|\bdepartment\b|\bbulletin\b|\breports?\b|\bpapers\b|\bdocuments\b|\bpodcast\b|\bvideos?\b/i;

// The magazine a collection holds, or null when it is a shelf of many titles or not a magazine.
// "Game Informer: The Archive" and "Byte Magazine Collection" name one magazine each.
export function collectionTitle(row) {
  if (row.shelf === 'periodicals') {
    if (SCHOLARLY.test(row.title) || row.subjects.some(subject => /newspaper/i.test(subject))) return null;
    return row.subjects.some(subject => CONSUMER.test(subject)) || PASTIME.test(row.title) ? row.title : null;
  }
  const title = row.title.replace(/\s*[:\-–—(]\s*(?:the\s+)?(?:complete\s+)?(?:archives?|collection)\)?\s*$/i, '').replace(/\s+(?:archives?|collection)\s*$/i, '').trim();
  if (!title || normalizeTitle(title).length < 2 || (row.itemCount || 0) < 3) return null;
  if (SHELF.test(title) || NOT_A_MAGAZINE.test(title) || /^[a-z0-9_-]+$/.test(title) && /[_-]/.test(title)) return null;
  return title;
}

export function ownCollection(row) {
  return collectionTitle(row) !== null;
}

export function runOf(item) {
  const raw = first(item?.title);
  const identifier = typeof item?.identifier === 'string' ? item.identifier : null;
  if (!raw || !identifier) return null;
  const title = publicationTitleFromRelease(raw);
  const key = normalizeTitle(title);
  const words = key.split(' ');
  if (key.length < 3 || key.length > 60 || words.length > 7 || !/\p{L}{2}/u.test(key)) return null;
  const year = Number(String(first(item.date) || '').slice(0, 4));
  return {key, title, year: year >= 1700 && year <= 2100 ? year : null, language: languageName(item.language), publisher: tidyTitle(first(item.publisher)), identifier};
}

const RUN_NOISE = /^(?:\d+|no|nr|num|number|issue|issues|vol|volume|part|pt|год|года|january|janurary|february|feburary|febuary|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|spring|summer|autumn|fall|winter|maggio|giugno|complete|full|scan|scans)$/i;
const RUN_JUNK = /newsletter|\bprograms?\b|media guide|annual report|\breports?\b|\bbulletin\b|\bcatalog(?:ue)?s?\b|\bmanual\b|\bconference\b|\bminutes\b|\byearbook\b|\bvs\b|\bat\b.*\bfootball\b|football program/i;

// Issue words that survive the release-title strip ("Antic Magazine Number 12", "Cutie Feburary") are
// cut from the end, so the issues of one magazine collect under one title. Null when nothing usable is left.
export function runTitle(title) {
  const words = String(title || '').split(' ').filter(Boolean);
  while (words.length > 1 && RUN_NOISE.test(words.at(-1))) words.pop();
  while (words.length > 1 && /^\d+$/.test(words[0])) words.shift();
  // The release-title strip drops apostrophes: "Women s Weekly" and "l Institut d Egypte" get theirs back.
  const cleaned = words.join(' ').replace(/(\p{L}{2,}) s(?= |$)/gu, "$1's").replace(/(\p{L}+n) t(?= |$)/gu, "$1't").replace(/(^| )([ld]) (?=\p{L})/gu, "$1$2'");
  if (!/\p{L}{3}/u.test(cleaned) || /^\d{4}\s*no\b/i.test(cleaned) || /^\d/.test(cleaned) && words.length === 1 || RUN_JUNK.test(cleaned) || NOT_A_MAGAZINE.test(cleaned)) return null;
  return cleaned;
}

function state(db, name, value) {
  if (value === undefined) return db.prepare('SELECT value FROM archive_state WHERE name=?').get(name)?.value ?? null;
  db.prepare('INSERT INTO archive_state(name, value) VALUES(?, ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value').run(name, String(value));
  return value;
}

function transact(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const value = fn(); db.exec('COMMIT'); return value; } catch (error) { try { db.exec('ROLLBACK'); } catch { /* keep the first failure */ } throw error; }
}

const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });

export async function fetchArchive(db, {minutes = 10, log = console.log, options = {}, pause = 1500, maxRunPages = 400} = {}) {
  const deadline = Date.now() + minutes * 60000;
  db.exec(STAGING_SQL);
  const counts = {collections: 0, items: 0, requests: 0};
  const insertCollection = db.prepare('INSERT INTO archive_collections(identifier, shelf, title, issn, language, publisher, subjects, item_count) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(identifier) DO UPDATE SET title=excluded.title, issn=excluded.issn, language=excluded.language, publisher=excluded.publisher, subjects=excluded.subjects, item_count=excluded.item_count');
  try {
    // The scrape endpoint pages by cursor, so it is not held to the 10,000-row limit of advancedsearch.
    for (const shelf of ['magazine_rack', 'periodicals', 'magazines']) {
      for (;;) {
        const cursor = state(db, `collections:${shelf}:cursor`);
        if (cursor === 'done') break;
        if (Date.now() > deadline) return counts;
        const query = new URLSearchParams({q: SHELVES[shelf], fields: 'identifier,title,item_count,issn,language,publisher,subject', count: '10000'});
        if (cursor) query.set('cursor', cursor);
        const payload = await politeJson(`${SCRAPE}?${query}`, {deadline, ...options});
        const parsed = parseCollections({response: {docs: payload?.items, numFound: payload?.total}}, shelf);
        counts.requests += 1;
        transact(db, () => {
          for (const row of parsed.rows) insertCollection.run(row.identifier, row.shelf, row.title, row.issn, row.language, row.publisher, JSON.stringify(row.subjects), row.itemCount);
          state(db, `collections:${shelf}:cursor`, typeof payload?.cursor === 'string' && payload.cursor ? payload.cursor : 'done');
        });
        counts.collections += parsed.rows.length;
        await sleep(pause);
      }
      log(`${shelf}: collections staged`);
    }
    const upsertRun = db.prepare(`INSERT INTO archive_runs(key, title, issues, first_year, last_year, language, publisher, sample) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET issues=issues+excluded.issues, first_year=MIN(first_year, excluded.first_year), last_year=MAX(last_year, excluded.last_year),
      language=COALESCE(language, excluded.language), publisher=COALESCE(publisher, excluded.publisher)`);
    // Most-downloaded items first, so a run that stops early has already seen the popular magazines.
    if (state(db, 'runs:order') !== 'downloads') {
      transact(db, () => { db.exec("DELETE FROM archive_runs; DELETE FROM archive_state WHERE name IN ('runs:cursor', 'runs:items', 'runs:total')"); state(db, 'runs:order', 'downloads'); });
    }
    for (let pages = 0; pages < maxRunPages; pages += 1) {
      const cursor = state(db, 'runs:cursor');
      if (cursor === 'done' || Date.now() > deadline) break;
      const query = new URLSearchParams({q: 'collection:magazine_rack AND mediatype:texts', fields: 'identifier,title,date,language,publisher', count: '10000', sorts: 'downloads desc'});
      if (cursor) query.set('cursor', cursor);
      const payload = await politeJson(`${SCRAPE}?${query}`, {deadline, ...options});
      counts.requests += 1;
      const items = Array.isArray(payload?.items) ? payload.items : [];
      transact(db, () => {
        for (const item of items) {
          const run = runOf(item);
          // Only dated items count as issues.
          if (run?.year) upsertRun.run(run.key, run.title, 1, run.year, run.year, run.language, run.publisher, run.identifier);
        }
        state(db, 'runs:cursor', typeof payload?.cursor === 'string' && payload.cursor ? payload.cursor : 'done');
        state(db, 'runs:items', Number(state(db, 'runs:items') || 0) + items.length);
        if (Number.isFinite(payload?.total)) state(db, 'runs:total', payload.total);
      });
      counts.items += items.length;
      if (pages % 5 === 0) log(`items ${state(db, 'runs:items')} of ${state(db, 'runs:total')}`);
      await sleep(pause);
    }
  } catch (error) {
    log(`stopped: ${error.code || error.message}`);
  }
  return counts;
}

const json = (value, fallback) => { try { const parsed = JSON.parse(value || ''); return parsed && typeof parsed === 'object' ? parsed : fallback; } catch { return fallback; } };

// Offline. Collections first (they carry ISSN and publisher), then runs of at least `minIssues` dated issues.
export function applyArchive(db, {minIssues = 3, now = new Date().toISOString()} = {}) {
  db.exec(STAGING_SQL);
  const counts = {staged: 0, kept: 0, merged: 0, added: 0, skipped: 0};
  const byKey = new Map();
  const byIssn = new Map();
  const remember = row => {
    const identifiers = json(row.identifiers_json, {});
    for (const name of [row.title, ...json(row.aliases_json, [])]) {
      if (typeof name !== 'string') continue;
      const key = looseKey(name);
      if (!key) continue;
      if (!byKey.has(key)) byKey.set(key, []);
      if (!byKey.get(key).includes(row.id)) byKey.get(key).push(row.id);
    }
    for (const issn of [row.issn, row.issn_l, ...(Array.isArray(identifiers.issns) ? identifiers.issns : [])]) if (issn && !byIssn.has(issn)) byIssn.set(issn, row.id);
  };
  for (const row of db.prepare('SELECT id, title, aliases_json, issn, issn_l, identifiers_json FROM ingest_titles').iterate()) remember(row);
  const read = db.prepare('SELECT * FROM ingest_titles WHERE id=?');
  const update = db.prepare('UPDATE ingest_titles SET issn=?, publisher=?, publisher_norm=?, language=?, identifiers_json=?, title_search=?, updated_at=? WHERE id=?');
  const issnTaken = db.prepare('SELECT 1 FROM ingest_titles WHERE issn=? AND id<>?');

  const pick = (ids, record) => {
    let best = null;
    for (const id of ids) {
      const row = read.get(id);
      if (!row) continue;
      const identifiers = json(row.identifiers_json, {});
      const ended = Number(String(row.cover_end || '').slice(0, 4)) || null;
      // A title that stopped before the first scanned issue is a different magazine of the same name.
      if (ended && record.firstYear && ended < record.firstYear - 1) continue;
      const score = (Number(identifiers.sitelinks) || 0) * 3 + (row.issn ? 4 : 0) + (row.publisher ? 3 : 0) + (ended ? 0 : 2) - (identifiers.junk ? 100 : 0);
      if (!best || score > best.score) best = {row, identifiers, score};
    }
    return best;
  };

  const merge = (target, record) => {
    const {row, identifiers} = target;
    const provenance = identifiers.provenance && typeof identifiers.provenance === 'object' ? identifiers.provenance : {};
    const mark = `internet-archive:${record.identifier}`;
    let {issn, publisher, language} = row;
    if (!issn && record.issn && !issnTaken.get(record.issn, row.id)) { issn = record.issn; provenance.issn = mark; }
    if (!publisher && record.publisher) { publisher = record.publisher; provenance.publisher = mark; }
    if (!language && record.language) { language = record.language; provenance.language = mark; }
    const previous = identifiers.archive && typeof identifiers.archive === 'object' ? identifiers.archive : {};
    identifiers.archive = {
      ...previous,
      ...(record.collection ? {collection: record.identifier} : {sample: previous.sample || record.identifier}),
      issues: Math.max(Number(previous.issues) || 0, record.issues || 0),
      ...(record.firstYear ? {firstYear: Math.min(previous.firstYear || record.firstYear, record.firstYear)} : {}),
      ...(record.lastYear ? {lastYear: Math.max(previous.lastYear || record.lastYear, record.lastYear)} : {}),
      ...(record.subjects?.length ? {subjects: record.subjects} : {}),
    };
    if (record.issn) identifiers.issns = [...new Set([...(identifiers.issns || []), record.issn])];
    provenance.archive = mark;
    identifiers.provenance = provenance;
    update.run(issn, publisher, publisher ? normalizeTitle(publisher) : '', language, JSON.stringify(identifiers), titleSearchText({title: row.title, publisher, issn, issnL: row.issn_l, aliases: json(row.aliases_json, [])}), now, row.id);
    if (record.issn && !byIssn.has(record.issn)) byIssn.set(record.issn, row.id);
  };

  const place = record => {
    counts.kept += 1;
    const key = looseKey(record.title);
    if (!key) { counts.skipped += 1; return; }
    const issnOwner = record.issn ? byIssn.get(record.issn) : null;
    const target = issnOwner ? pick([issnOwner], {}) : pick(byKey.get(key) || [], record);
    if (target) { merge(target, record); counts.merged += 1; return; }
    const mark = `internet-archive:${record.identifier}`;
    const result = upsertCatalogueTitle(db, {
      source: 'internet-archive', externalId: record.identifier, title: record.title, issn: record.issn, publisher: record.publisher, language: record.language,
      sourceUrl: `https://archive.org/details/${record.identifier}`,
      identifiers: {
        internetArchive: record.identifier,
        archive: {...(record.collection ? {collection: record.identifier} : {sample: record.identifier}), issues: record.issues || 0, ...(record.firstYear ? {firstYear: record.firstYear} : {}), ...(record.lastYear ? {lastYear: record.lastYear} : {}), ...(record.subjects?.length ? {subjects: record.subjects} : {})},
        provenance: {title: mark, archive: mark, ...(record.issn ? {issn: mark} : {}), ...(record.publisher ? {publisher: mark} : {}), ...(record.language ? {language: mark} : {})},
      },
    }, now);
    if (!result.id) { counts.skipped += 1; return; }
    const row = read.get(result.id);
    if (row) remember(row);
    if (result.merged) counts.merged += 1; else counts.added += 1;
  };

  // A collection takes its years and issue count from the run of items with the same title.
  const runFor = db.prepare('SELECT issues, first_year, last_year FROM archive_runs WHERE key=?');
  for (const row of db.prepare('SELECT * FROM archive_collections ORDER BY shelf, identifier').all()) {
    counts.staged += 1;
    const record = {identifier: row.identifier, shelf: row.shelf, title: row.title, issn: row.issn, language: row.language, publisher: row.publisher, subjects: json(row.subjects, []), itemCount: row.item_count};
    const title = collectionTitle(record);
    if (!title) continue;
    const run = runFor.get(normalizeTitle(title)) || runFor.get(normalizeTitle(row.title));
    place({...record, title, collection: true, issues: Math.max(row.item_count, run?.issues || 0), firstYear: run?.first_year || null, lastYear: run?.last_year || null});
  }
  const runs = new Map();
  for (const row of db.prepare('SELECT * FROM archive_runs ORDER BY issues DESC, key').all()) {
    counts.staged += 1;
    const title = runTitle(row.title);
    if (!title || (SHELF.test(title) && title.split(' ').length <= 2)) continue;
    const key = normalizeTitle(title);
    const run = runs.get(key);
    if (!run) runs.set(key, {identifier: row.sample, title, issn: null, language: row.language, publisher: row.publisher, issues: row.issues, firstYear: row.first_year, lastYear: row.last_year, collection: false});
    else { run.issues += row.issues; run.firstYear = Math.min(run.firstYear || row.first_year, row.first_year || run.firstYear); run.lastYear = Math.max(run.lastYear || 0, row.last_year || 0) || null; run.language ||= row.language; run.publisher ||= row.publisher; }
  }
  // Three dated issues in one year can be a single upload split in parts, so a run needs two years or six issues.
  for (const run of [...runs.values()].sort((a, b) => b.issues - a.issues || (a.title < b.title ? -1 : 1))) {
    if (run.issues >= minIssues && (run.lastYear > run.firstYear || run.issues >= 6)) place(run);
  }
  return counts;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const [command, ...rest] = process.argv.slice(2);
  const flag = (name, fallback) => { const index = rest.indexOf(`--${name}`); return index >= 0 ? Number(rest[index + 1]) : fallback; };
  const db = openCatalogueIngest(catalogueIngestPaths(root).database);
  try {
    if (command === 'fetch') console.log(JSON.stringify(await fetchArchive(db, {minutes: flag('minutes', 10)})));
    else if (command === 'apply') console.log(JSON.stringify(applyArchive(db, {minIssues: flag('min-issues', 3)})));
    else { console.error('usage: catalogue-archive.mjs fetch [--minutes N] | apply [--min-issues N]'); process.exitCode = 2; }
  } finally {
    try { db.exec('PRAGMA wal_checkpoint(PASSIVE)'); } catch { /* another writer holds the log */ }
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
