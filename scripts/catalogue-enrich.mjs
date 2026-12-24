// Widens and cleans the title ingest database (runtime/catalogue-ingest.sqlite). Metadata only.
//
//   node scripts/catalogue-enrich.mjs enrich [--minutes 8] [--min-sitelinks 1]
//   node scripts/catalogue-enrich.mjs misses [--minutes 3]
//   node scripts/catalogue-enrich.mjs clean
//
// enrich: asks Wikidata for every item whose class is magazine or a subclass of magazine,
//   most-linked first, and stores alternative labels, ISSN, ISSN-L, publisher, country, language,
//   publication interval, inception and dissolution dates, official website, logo file name and
//   the sitelink count. One request at a time; a 429 or 5xx waits and retries.
// misses: looks up titles from test/fixtures/mainstream-coverage.json that the database lacks.
// clean: merges duplicate rows, marks junk, records where each field came from. No network.
//
// Every batch is one transaction and the queue is kept in the database, so a stopped run
// resumes where it ended and never leaves a half-written batch.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {buildSummary, catalogueIngestPaths, normalizeIssn, normalizeTitle, openCatalogueIngest, saveCheckpoint, tidyTitle, statement, titleSearchText, upsertCatalogueTitle} from './catalogue-ingest.mjs';

export const ENRICH_USER_AGENT = 'title-metadata-client/1.0';
const SPARQL = 'https://query.wikidata.org/sparql';
const API = 'https://www.wikidata.org/w/api.php';
const BATCH = 100;
const PERIODICAL = /magazine|periodical|journal|comic|newspaper|weekly|monthly|quarterly|fanzine|zine|gazette|review|publication|serial|supplement|anthology/i;
const NOT_A_TITLE = /^(?:website|web portal|business|company|organization|publisher|television|radio|film|book|human|event|award|blog|podcast|online database|mobile app)/i;
const ARTICLE = /^(?:the|der|die|das|le|la|les|l|el|il|de|het) /;

export function looseKey(value) {
  return normalizeTitle(String(value || '').replace(/&/g, ' and ')).replace(ARTICLE, '').replace(/ (?:magazine|magazin|mag)$/, '').trim();
}

export function frequencyFrom(amount, unit) {
  const count = Number(amount);
  const name = String(unit || '').toLowerCase();
  if (!Number.isFinite(count) || count <= 0 || !name) return null;
  const days = count * (name.startsWith('day') ? 1 : name.startsWith('week') ? 7 : name.startsWith('month') ? 30 : name.startsWith('year') || name === 'annum' ? 365 : NaN);
  if (!Number.isFinite(days)) return null;
  if (days <= 1) return 'daily';
  if (days <= 7) return 'weekly';
  if (days <= 16) return 'fortnightly';
  if (days <= 31) return 'monthly';
  if (days <= 62) return 'bimonthly';
  if (days <= 93) return 'quarterly';
  if (days <= 190) return 'semiannual';
  return 'annual';
}

export function detailQuery(qids) {
  const values = qids.filter(qid => /^Q[1-9]\d{0,11}$/.test(qid)).map(qid => `wd:${qid}`).join(' ');
  return `SELECT ?item (SAMPLE(?en) AS ?label) (SAMPLE(?any) AS ?anyLabel) (GROUP_CONCAT(DISTINCT ?alt; separator="\\u001f") AS ?alts)
 (GROUP_CONCAT(DISTINCT ?issn; separator="|") AS ?issns) (SAMPLE(?issnL) AS ?issnL) (SAMPLE(?pubLabel) AS ?publisher) (SAMPLE(?countryLabel) AS ?country)
 (SAMPLE(?langLabel) AS ?language) (SAMPLE(?famount) AS ?freqAmount) (SAMPLE(?funitLabel) AS ?freqUnit) (MIN(?inc) AS ?inception) (MAX(?end) AS ?ended)
 (SAMPLE(?site) AS ?website) (SAMPLE(?logo) AS ?logo) (SAMPLE(?sl) AS ?sitelinks) (GROUP_CONCAT(DISTINCT ?clsLabel; separator="|") AS ?classes)
WHERE {
 VALUES ?item { ${values} }
 OPTIONAL { ?item wikibase:sitelinks ?sl }
 OPTIONAL { ?item rdfs:label ?en . FILTER(LANG(?en)="en") }
 OPTIONAL { ?item rdfs:label ?any . FILTER(LANG(?any) IN ("de", "fr", "es", "it", "nl")) }
 OPTIONAL { ?item skos:altLabel ?alt . FILTER(LANG(?alt)="en") }
 OPTIONAL { ?item wdt:P236 ?issn }
 OPTIONAL { ?item wdt:P7363 ?issnL }
 OPTIONAL { ?item wdt:P123 ?pub . ?pub rdfs:label ?pubLabel . FILTER(LANG(?pubLabel)="en") }
 OPTIONAL { ?item wdt:P495 ?c . ?c rdfs:label ?countryLabel . FILTER(LANG(?countryLabel)="en") }
 OPTIONAL { ?item wdt:P407 ?l . ?l rdfs:label ?langLabel . FILTER(LANG(?langLabel)="en") }
 OPTIONAL { ?item p:P2896/psv:P2896 ?fv . ?fv wikibase:quantityAmount ?famount ; wikibase:quantityUnit ?funit . ?funit rdfs:label ?funitLabel . FILTER(LANG(?funitLabel)="en") }
 OPTIONAL { ?item wdt:P571 ?inc }
 OPTIONAL { ?item wdt:P576 ?end }
 OPTIONAL { ?item wdt:P856 ?site }
 OPTIONAL { ?item wdt:P154 ?logo }
 OPTIONAL { ?item wdt:P31 ?cls . ?cls rdfs:label ?clsLabel . FILTER(LANG(?clsLabel)="en") }
}
GROUP BY ?item`;
}

function yearMonth(value) {
  const match = /^(\d{4})-(\d{2})/.exec(String(value || ''));
  if (!match) return {year: null, cover: null};
  const year = Number(match[1]);
  if (year < 1500 || year > 2100) return {year: null, cover: null};
  return {year, cover: `${match[1]}-${match[2]}`};
}

export function parseDetailBindings(payload) {
  const rows = payload?.results?.bindings;
  if (!Array.isArray(rows)) throw new Error('invalid_wikidata_page');
  const text = (row, key) => (typeof row?.[key]?.value === 'string' && row[key].value.trim() ? row[key].value.trim() : null);
  const records = [];
  for (const row of rows) {
    const qid = /\/entity\/(Q[1-9]\d*)$/.exec(text(row, 'item') || '')?.[1];
    const title = tidyTitle(text(row, 'label') || text(row, 'anyLabel'));
    if (!qid || !title || /^Q\d+$/.test(title)) continue;
    const issns = [...new Set((text(row, 'issns') || '').split('|').map(normalizeIssn).filter(Boolean))];
    const started = yearMonth(text(row, 'inception'));
    const ended = yearMonth(text(row, 'ended'));
    const website = text(row, 'website');
    const logo = text(row, 'logo');
    records.push({
      qid,
      title,
      aliases: [...new Set((text(row, 'alts') || '').split('\u001f').map(tidyTitle).filter(alias => alias && alias.length <= 80 && normalizeTitle(alias).length >= 2 && normalizeTitle(alias) !== normalizeTitle(title)))].slice(0, 12),
      issns,
      issnL: normalizeIssn(text(row, 'issnL') || ''),
      publisher: text(row, 'publisher'),
      country: text(row, 'country'),
      language: text(row, 'language'),
      frequency: frequencyFrom(text(row, 'freqAmount'), text(row, 'freqUnit')),
      startYear: started.year,
      coverStart: started.cover,
      coverEnd: ended.cover,
      website: website && /^https?:\/\/[^\s]{4,300}$/i.test(website) ? website : null,
      logo: logo ? decodeURIComponent(logo.split('/Special:FilePath/')[1] || '').slice(0, 200) || null : null,
      sitelinks: Number.parseInt(text(row, 'sitelinks') || '0', 10) || 0,
      classes: (text(row, 'classes') || '').split('|').filter(Boolean).slice(0, 8),
    });
  }
  return records;
}

export function isPeriodical(record) {
  return record.classes.some(name => PERIODICAL.test(name)) && !record.classes.every(name => NOT_A_TITLE.test(name));
}

const json = (value, fallback) => { try { const parsed = JSON.parse(value || ''); return parsed && typeof parsed === 'object' ? parsed : fallback; } catch { return fallback; } };

// Fills empty fields only, unions aliases, and notes the Wikidata property behind each field it set.
export function applyDetail(db, record, now = new Date().toISOString(), {insert = true, added = null} = {}) {
  let row = statement(db, "SELECT t.* FROM ingest_aliases a JOIN ingest_titles t ON t.id=a.title_id WHERE a.source='wikidata' AND a.external_id=?").get(record.qid);
  let created = Boolean(added?.has(record.qid));
  if (!row) {
    if (!isPeriodical(record)) return {action: 'skipped', reason: 'not-a-periodical'};
    if (!insert) return {action: 'skipped', reason: 'invalid'};
    const result = upsertCatalogueTitle(db, {
      source: 'wikidata', externalId: record.qid, title: record.title, aliases: record.aliases, issn: record.issns[0] || null, issns: record.issns, issnL: record.issnL,
      publisher: record.publisher, country: record.country, language: record.language, frequency: record.frequency, startYear: record.startYear,
      coverStart: record.coverStart, coverEnd: record.coverEnd, sourceUrl: `https://www.wikidata.org/wiki/${record.qid}`,
      identifiers: {wikidata: record.qid, wikidataClass: record.classes[0] || 'magazine', publishers: record.publisher ? [record.publisher] : [], ...(record.country && record.countryFrom ? {provenance: {country: `wikidata:${record.countryFrom}`}} : {})},
    }, now);
    if (!result.id) return {action: 'skipped', reason: result.reason || 'invalid'};
    row = statement(db, 'SELECT * FROM ingest_titles WHERE id=?').get(result.id);
    created = !result.merged;
    if (created) added?.add(record.qid);
    if (added) return {action: 'pending', id: row.id};
  } else if (added && insert) return {action: 'exists', id: row.id};
  const identifiers = json(row.identifiers_json, {});
  const provenance = identifiers.provenance && typeof identifiers.provenance === 'object' ? identifiers.provenance : {};
  const next = {...row};
  const fill = (column, value, property) => { if ((next[column] == null || next[column] === '') && value != null && value !== '') { next[column] = value; provenance[column] = `wikidata:${property}`; } };
  const issn = record.issns.find(value => !statement(db, 'SELECT 1 FROM ingest_titles WHERE issn=? AND id<>?').get(value, row.id)) || null;
  fill('issn', issn, 'P236');
  fill('issn_l', record.issnL, 'P7363');
  fill('publisher', record.publisher, 'P123');
  if (next.publisher && !next.publisher_norm) next.publisher_norm = normalizeTitle(next.publisher);
  fill('country', record.country, record.countryFrom || 'P495');
  fill('language', record.language, 'P407');
  fill('frequency', record.frequency, 'P2896');
  fill('start_year', record.startYear, 'P571');
  fill('cover_start', record.coverStart, 'P571');
  fill('cover_end', record.coverEnd, 'P576');
  const known = new Set([normalizeTitle(row.title)]);
  const aliases = [];
  for (const alias of [...json(row.aliases_json, []), ...record.aliases, record.title]) {
    const norm = normalizeTitle(alias);
    if (typeof alias !== 'string' || !norm || known.has(norm)) continue;
    known.add(norm);
    aliases.push(alias);
  }
  next.aliases_json = aliases.length ? JSON.stringify(aliases.slice(0, 12)) : null;
  if (next.aliases_json !== row.aliases_json) provenance.aliases = 'wikidata:altLabel';
  if (record.issns.length) identifiers.issns = [...new Set([...(identifiers.issns || []), ...record.issns])];
  if (record.website) { identifiers.website = record.website; provenance.website = 'wikidata:P856'; }
  if (record.logo) { identifiers.logo = record.logo; provenance.logo = 'wikidata:P154'; }
  if (record.classes.length) identifiers.classes = record.classes;
  identifiers.sitelinks = Math.max(Number(identifiers.sitelinks) || 0, record.sitelinks);
  identifiers.enrichedAt = now.slice(0, 10);
  identifiers.provenance = provenance;
  next.identifiers_json = JSON.stringify(identifiers);
  next.title_search = titleSearchText({title: next.title, publisher: next.publisher, issn: next.issn, issnL: next.issn_l, aliases: aliases.slice(0, 12)});
  next.summary = buildSummary({country: next.country, frequency: next.frequency, startYear: next.start_year, coverStart: next.cover_start, coverEnd: next.cover_end, sourceUrl: next.source_url});
  statement(db, 'UPDATE ingest_titles SET title_search=?, aliases_json=?, publisher=?, publisher_norm=?, issn=?, issn_l=?, language=?, country=?, frequency=?, start_year=?, cover_start=?, cover_end=?, identifiers_json=?, summary=?, updated_at=? WHERE id=?')
    .run(next.title_search, next.aliases_json, next.publisher, next.publisher_norm, next.issn, next.issn_l, next.language, next.country, next.frequency, next.start_year, next.cover_start, next.cover_end, next.identifiers_json, next.summary, now, row.id);
  return {action: created ? 'added' : 'updated', id: row.id};
}

function transact(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const value = fn(); db.exec('COMMIT'); return value; } catch (error) { try { db.exec('ROLLBACK'); } catch { /* keep the first failure */ } throw error; }
}

const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });

// One request at a time. 429 and 5xx wait (Retry-After when given) and retry up to four times.
export async function politeJson(url, {method = 'GET', body = null, fetcher = fetch, deadline = Infinity, pause = sleep} = {}) {
  let wait = 5000;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (Date.now() > deadline) throw Object.assign(new Error('deadline'), {code: 'deadline'});
    let response;
    try {
      response = await fetcher(url, {method, body, headers: {'User-Agent': ENRICH_USER_AGENT, Accept: 'application/sparql-results+json, application/json', ...(body ? {'Content-Type': 'application/x-www-form-urlencoded'} : {})}, signal: AbortSignal.timeout(70000)});
    } catch (error) {
      if (attempt === 4) throw error;
      await pause(wait); wait *= 2; continue;
    }
    if (response.status === 429 || response.status >= 500) {
      const retry = Number(response.headers.get('retry-after'));
      await response.arrayBuffer().catch(() => null);
      if (attempt === 4) throw new Error(`http_${response.status}`);
      await pause(Math.min(120000, Number.isFinite(retry) && retry > 0 ? retry * 1000 : wait)); wait *= 2; continue;
    }
    if (!response.ok) throw new Error(`http_${response.status}`);
    return response.json();
  }
  throw new Error('unreachable');
}

export const sparql = (query, options) => politeJson(SPARQL, {method: 'POST', body: new URLSearchParams({query, format: 'json'}).toString(), ...options});

const API_BATCH = 50;
const UNITS = {Q573: 'day', Q23387: 'week', Q5151: 'month', Q577: 'year'};
const entityId = value => (value && typeof value === 'object' && typeof value.id === 'string' && /^Q[1-9]\d*$/.test(value.id) ? value.id : null);

function claimValues(entity, property) {
  return (Array.isArray(entity?.claims?.[property]) ? entity.claims[property] : [])
    .filter(claim => claim?.rank !== 'deprecated' && claim?.mainsnak?.snaktype === 'value')
    .sort((a, b) => (b.rank === 'preferred' ? 1 : 0) - (a.rank === 'preferred' ? 1 : 0))
    .map(claim => claim.mainsnak.datavalue?.value)
    .filter(value => value != null);
}

// Entity ids whose English label a record needs: publisher, country, language and classes.
export function entityReferences(entity) {
  return [...new Set(['P123', 'P495', 'P407', 'P31'].flatMap(property => claimValues(entity, property).map(entityId).filter(Boolean)))];
}

// Same record shape as parseDetailBindings, read from a wbgetentities entity.
export function recordFromEntity(entity, labels = new Map(), sitelinks = 0) {
  const qid = typeof entity?.id === 'string' && /^Q[1-9]\d*$/.test(entity.id) ? entity.id : null;
  const label = ['en', 'de', 'fr', 'es', 'it', 'nl'].map(code => entity?.labels?.[code]?.value).find(value => typeof value === 'string' && value.trim());
  const title = tidyTitle(label || '');
  if (!qid || !title || 'missing' in (entity || {})) return null;
  const named = property => claimValues(entity, property).map(entityId).map(id => labels.get(id)).filter(Boolean);
  const time = property => claimValues(entity, property).map(value => String(value?.time || '').replace(/^\+/, '').replace(/^(\d{4})-00/, '$1-01')).filter(Boolean).sort();
  const started = yearMonth(time('P571')[0]);
  const ended = yearMonth(time('P576').at(-1));
  const interval = claimValues(entity, 'P2896')[0];
  const website = claimValues(entity, 'P856').find(value => typeof value === 'string');
  const logo = claimValues(entity, 'P154').find(value => typeof value === 'string');
  const count = entity.sitelinks && typeof entity.sitelinks === 'object' ? Object.keys(entity.sitelinks).length : 0;
  return {
    qid,
    title,
    aliases: [...new Set((Array.isArray(entity.aliases?.en) ? entity.aliases.en : []).map(alias => tidyTitle(alias?.value)).filter(alias => alias && alias.length <= 80 && normalizeTitle(alias).length >= 2 && normalizeTitle(alias) !== normalizeTitle(title)))].slice(0, 12),
    issns: [...new Set(claimValues(entity, 'P236').map(value => normalizeIssn(String(value))).filter(Boolean))],
    issnL: normalizeIssn(String(claimValues(entity, 'P7363')[0] || '')),
    publisher: named('P123')[0] || null,
    country: named('P495')[0] || null,
    language: named('P407')[0] || null,
    frequency: interval ? frequencyFrom(String(interval.amount || '').replace(/^\+/, ''), UNITS[String(interval.unit || '').split('/').pop()]) : null,
    startYear: started.year,
    coverStart: started.cover,
    coverEnd: ended.cover,
    website: website && /^https?:\/\/[^\s]{4,300}$/i.test(website) ? website : null,
    logo: logo ? logo.slice(0, 200) : null,
    sitelinks: Math.max(count, Number(sitelinks) || 0),
    classes: named('P31').slice(0, 8),
  };
}

// Two kinds of request, both to the Wikidata API: the entities, then the English labels of
// the things they point at. Labels are kept in the database so each is asked once.
export async function entityRecords(db, qids, options = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS enrich_labels (qid TEXT PRIMARY KEY, label TEXT NOT NULL)');
  const wanted = qids.filter(qid => /^Q[1-9]\d*$/.test(qid));
  if (!wanted.length) return [];
  const queued = new Map(db.prepare(`SELECT qid, sitelinks FROM enrich_queue WHERE qid IN (${wanted.map(() => '?').join(',')})`).all(...wanted).map(row => [row.qid, row.sitelinks]));
  const counted = wanted.some(qid => (queued.get(qid) ?? 1000) >= 1000);
  const payload = await politeJson(`${API}?${new URLSearchParams({action: 'wbgetentities', ids: wanted.join('|'), props: counted ? 'labels|aliases|claims|sitelinks' : 'labels|aliases|claims', languages: 'en|de|fr|es|it|nl', format: 'json'})}`, options);
  const entities = Object.values(payload?.entities || {});
  const labels = new Map();
  const readLabel = db.prepare('SELECT label FROM enrich_labels WHERE qid=?');
  const missing = [];
  for (const id of new Set(entities.flatMap(entityReferences))) {
    const row = readLabel.get(id);
    if (row) { if (row.label) labels.set(id, row.label); } else missing.push(id);
  }
  for (let index = 0; index < missing.length; index += 50) {
    await sleep(200);
    const chunk = missing.slice(index, index + 50);
    const found = await politeJson(`${API}?${new URLSearchParams({action: 'wbgetentities', ids: chunk.join('|'), props: 'labels', languages: 'en', format: 'json'})}`, options);
    const save = db.prepare('INSERT OR REPLACE INTO enrich_labels(qid, label) VALUES(?, ?)');
    for (const id of chunk) {
      const label = typeof found?.entities?.[id]?.labels?.en?.value === 'string' ? found.entities[id].labels.en.value.trim().slice(0, 300) : '';
      save.run(id, label);
      if (label) labels.set(id, label);
    }
  }
  return entities.map(entity => recordFromEntity(entity, labels, (queued.get(entity?.id) ?? 0) >= 1000 ? 0 : queued.get(entity?.id))).filter(Boolean);
}

function ensureQueue(db) {
  db.exec('CREATE TABLE IF NOT EXISTS enrich_queue (qid TEXT PRIMARY KEY, sitelinks INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, reason TEXT)');
  db.exec('CREATE INDEX IF NOT EXISTS enrich_queue_pending ON enrich_queue(done, sitelinks DESC)');
}

async function drain(db, {deadline, log, options}) {
  const counts = {added: 0, updated: 0, skipped: 0, batches: 0};
  for (;;) {
    if (Date.now() > deadline) break;
    const qids = db.prepare('SELECT qid FROM enrich_queue WHERE done=0 ORDER BY sitelinks DESC, qid LIMIT ?').all(API_BATCH).map(row => row.qid);
    if (!qids.length) break;
    let found;
    try { found = await entityRecords(db, qids, {deadline, ...options}); } catch (error) { log(`stopped: ${error.code || error.message}`); break; }
    const records = new Map(found.map(record => [record.qid, record]));
    const now = new Date().toISOString();
    // A new title is inserted by the ingest in its own transaction; the batch below then fills it.
    const added = new Set();
    for (const qid of qids) { const record = records.get(qid); if (record) applyDetail(db, record, now, {added}); }
    transact(db, () => {
      for (const qid of qids) {
        const record = records.get(qid);
        const result = record ? applyDetail(db, record, now, {insert: false, added}) : {action: 'skipped', reason: 'no-label'};
        counts[result.action] += 1;
        db.prepare('UPDATE enrich_queue SET done=1, reason=? WHERE qid=?').run(result.reason || result.action, qid);
      }
      saveCheckpoint(db, 'wikidata-enrich', {status: 'running', cursor: {pending: db.prepare('SELECT COUNT(*) AS n FROM enrich_queue WHERE done=0').get().n}, accepted: counts.added + counts.updated, skipped: counts.skipped, errors: 0, note: null}, now);
    });
    counts.batches += 1;
    if (counts.batches % 20 === 0) log(JSON.stringify(counts));
    await sleep(300);
  }
  return counts;
}

export async function enrich(db, {minutes = 8, minSitelinks = 1, log = console.log, options = {}} = {}) {
  const deadline = Date.now() + minutes * 60000;
  ensureQueue(db);
  if (!db.prepare("SELECT 1 FROM enrich_queue WHERE qid GLOB 'Q*' AND sitelinks < 1000 LIMIT 1").get()) {
    // Magazine and every subclass of magazine (news magazine, women's magazine, computer magazine, ...).
    const payload = await sparql(`SELECT ?item ?sl WHERE { ?item wdt:P31/wdt:P279* wd:Q41298 ; wikibase:sitelinks ?sl . FILTER(?sl >= ${Number(minSitelinks) || 0}) }`, {deadline, ...options});
    const insert = db.prepare('INSERT OR IGNORE INTO enrich_queue(qid, sitelinks) VALUES(?, ?)');
    transact(db, () => {
      for (const row of payload.results.bindings) {
        const qid = /(Q[1-9]\d*)$/.exec(row.item?.value || '')?.[1];
        if (qid) insert.run(qid, Number.parseInt(row.sl?.value || '0', 10) || 0);
      }
    });
    log(`queued ${db.prepare('SELECT COUNT(*) AS n FROM enrich_queue').get().n} Wikidata items`);
    await sleep(1000);
  }
  const counts = await drain(db, {deadline, log, options});
  const pending = db.prepare('SELECT COUNT(*) AS n FROM enrich_queue WHERE done=0').get().n;
  saveCheckpoint(db, 'wikidata-enrich', {status: pending ? 'running' : 'complete', cursor: {pending}, accepted: counts.added + counts.updated, skipped: counts.skipped, errors: 0, note: null});
  return {...counts, pending};
}

const COUNTRY_LANGUAGE = {DE: 'de', FR: 'fr', IT: 'it', ES: 'es', NL: 'nl', ZA: 'af', IN: 'hi'};

export function exactLabelQuery(entries) {
  const values = new Set();
  for (const entry of entries.slice(0, 150)) {
    const names = new Set([entry.title, entry.title.replace(/\s*\(.*\)$/, ''), entry.title.replace(/ & /g, ' and '), entry.title.replace(/ et /g, ' & '), entry.title.replace(/ Magazine$/i, ''), `${entry.title} Magazine`]);
    for (const name of names) {
      const text = name.replace(/[\\"\n\r]/g, ' ').trim();
      if (!text) continue;
      for (const language of new Set(['en', COUNTRY_LANGUAGE[entry.country] || 'en'])) values.add(`"${text}"@${language}`);
    }
  }
  return `SELECT DISTINCT ?item WHERE { VALUES ?label { ${[...values].join(' ')} } ?item rdfs:label|skos:altLabel ?label . ?item wdt:P31/wdt:P279* wd:Q1002697 . }`;
}

function knownKeys(db) {
  const keys = new Set();
  for (const row of db.prepare('SELECT title, aliases_json FROM ingest_titles').iterate()) {
    keys.add(looseKey(row.title));
    for (const alias of json(row.aliases_json, [])) if (typeof alias === 'string') keys.add(looseKey(alias));
  }
  return keys;
}

export async function misses(db, {root, minutes = 3, log = console.log, options = {}} = {}) {
  const deadline = Date.now() + minutes * 60000;
  ensureQueue(db);
  const fixture = JSON.parse(await readFile(path.join(root, 'test', 'fixtures', 'mainstream-coverage.json'), 'utf8'));
  const keys = knownKeys(db);
  const wanted = fixture.titles.filter(entry => !keys.has(looseKey(entry.title)));
  // A title that is still missing is asked again: an earlier answer may have been filtered too hard.
  db.exec("DELETE FROM enrich_queue WHERE qid LIKE 'asked:%'");
  log(`${wanted.length} coverage titles missing`);
  let asked = 0;
  // First one query for periodicals whose label or alias is exactly the wanted title, in English
  // and in the language of the title's country. Free-text search below often ranks them too low.
  if (wanted.length && Date.now() < deadline) {
    try {
      const found = await sparql(exactLabelQuery(wanted), {deadline, ...options});
      const queue = db.prepare("INSERT INTO enrich_queue(qid, sitelinks) VALUES(?, 1000) ON CONFLICT(qid) DO UPDATE SET sitelinks=1000, done=0 WHERE reason IS NOT 'added' AND reason IS NOT 'updated'");
      let exact = 0;
      transact(db, () => { for (const row of found?.results?.bindings || []) { const qid = /(Q[1-9]\d*)$/.exec(row.item?.value || '')?.[1]; if (qid) { queue.run(qid); exact += 1; } } });
      log(`exact labels: ${exact} items`);
      await sleep(500);
    } catch (error) { log(`exact labels failed: ${error.code || error.message}`); }
  }
  for (const entry of wanted) {
    if (Date.now() > deadline) break;
    if (db.prepare("SELECT 1 FROM enrich_queue WHERE reason=?").get(`asked:${looseKey(entry.title)}`)) continue;
    let found;
    try { found = await politeJson(`${API}?${new URLSearchParams({action: 'wbsearchentities', search: entry.title.replace(/\s*\(.*\)$/, ''), language: 'en', uselang: 'en', type: 'item', limit: '6', format: 'json'})}`, {deadline, ...options}); } catch (error) { log(`stopped: ${error.code || error.message}`); break; }
    transact(db, () => {
      for (const hit of found?.search || []) {
        // Whether it is a periodical is decided from its classes when the entity is read.
        if (/^Q[1-9]\d*$/.test(hit.id) && (PERIODICAL.test(hit.description || '') || looseKey(hit.label || '') === looseKey(entry.title))) db.prepare('INSERT INTO enrich_queue(qid, sitelinks) VALUES(?, 1000) ON CONFLICT(qid) DO UPDATE SET sitelinks=1000, done=0 WHERE reason IS NOT \'added\' AND reason IS NOT \'updated\'').run(hit.id);
      }
      db.prepare('INSERT OR IGNORE INTO enrich_queue(qid, sitelinks, done, reason) VALUES(?, 0, 1, ?)').run(`asked:${looseKey(entry.title)}`, `asked:${looseKey(entry.title)}`);
    });
    asked += 1;
    await sleep(300);
  }
  log(`asked ${asked}`);
  const counts = await drain(db, {deadline: Math.max(deadline, Date.now() + 60000), log, options});
  return {asked, ...counts};
}

const ACADEMIC = /\b(?:journal of|proceedings|annals of|transactions of|acta|archiv fur|zeitschrift fur|jahrbuch|bulletin of|annales de|studies in|quarterly journal|law review|review of (?:economic|financ|polit|educat|research))\b/;
const NEWSPAPER = /\b(?:newspaper|zeitung|tageblatt|daily (?:news|mail|post|herald|times|telegraph|star|record)|evening (?:news|post|standard))\b/;
const OTHER_JUNK = /\b(?:advertisement|conference|symposium|festival|exhibition|catalogue of|catalog of)\b/;

const ACADEMIC_START = /^(?:international |american |european |british )?(?:journal of|proceedings of|annals of|transactions of|zeitschrift fur|archiv fur|jahrbuch|acta )/;

// A row that Wikidata calls a magazine, or that many Wikipedias write about, is never junk:
// Scientific American and Variety carry journal and newspaper classes too.
export function junkReason(row, identifiers) {
  const norm = row.title_norm;
  const classes = (identifiers.classes || [identifiers.wikidataClass || '']).join('|').toLowerCase();
  const magazine = /magazine|comic|zine/.test(classes);
  if ((Number(identifiers.sitelinks) || 0) >= 8) return null;
  // Library serial records with catalogue-style titles (lists, statistics, parallel titles) are not magazines.
  if (row.source === 'internet-archive' && (/ = | : .* : |\blist of\b|\bcomparison\b|\bdata\b|\bstatistics?\b|\breport\b|\bproceedings\b/i.test(row.title) || row.title.split(' ').length > 9)) return 'not-a-title';
  if (magazine) return ACADEMIC_START.test(norm) && !identifiers.classes ? 'academic-journal' : null;
  if (/academic journal|scientific journal|law review|open-access journal/.test(classes) || ACADEMIC.test(norm)) return 'academic-journal';
  if (/newspaper/.test(classes) || NEWSPAPER.test(norm)) return 'newspaper';
  if (/^(?:website|web portal|blog|podcast)/.test(classes) && !/periodical/.test(classes)) return 'website';
  if (OTHER_JUNK.test(norm)) return 'not-a-title';
  return null;
}

const completeness = row => ['issn', 'issn_l', 'publisher', 'country', 'language', 'frequency', 'start_year', 'aliases_json'].reduce((sum, key) => sum + (row[key] != null && row[key] !== '' ? 1 : 0), 0);

// A duplicate is a row with the same normalised title that adds no conflicting fact.
function absorbable(keeper, other) {
  for (const key of ['issn', 'publisher_norm', 'country', 'language']) if (other[key] && keeper[key] && other[key] !== keeper[key]) return false;
  if (other.issn && !keeper.issn && other.issn !== keeper.issn) return false;
  if (other.start_year && keeper.start_year && Math.abs(other.start_year - keeper.start_year) > 1) return false;
  if (other.start_year && !keeper.start_year) return false;
  if (other.cover_end && other.source === 'wikidata' && (keeper.cover_end || '').slice(0, 4) !== other.cover_end.slice(0, 4)) return false;
  return true;
}

// One name per country and language, so that the same magazine from two sources is recognised.
const COUNTRY_NAME = {"People's Republic of China": 'China', 'Kingdom of the Netherlands': 'Netherlands', 'Kingdom of Denmark': 'Denmark', 'Republic of Ireland': 'Ireland', 'United Kingdom of Great Britain and Ireland': 'United Kingdom', England: 'United Kingdom', Scotland: 'United Kingdom', Wales: 'United Kingdom', 'Northern Ireland': 'United Kingdom', Czechia: 'Czech Republic', Türkiye: 'Turkey', Burma: 'Myanmar', 'State of Palestine': 'Palestine', "Côte d'Ivoire": 'Ivory Coast', Swaziland: 'Eswatini', 'Macau SAR': 'Macau', 'Federal Republic of Germany': 'Germany', 'West Germany': 'Germany'};
const LANGUAGE_NAME = {en: 'English', 'American English': 'English', 'British English': 'English', 'Australian English': 'English', 'Canadian English': 'English', 'Indian English': 'English', 'pt-BR': 'Portuguese', 'Brazilian Portuguese': 'Portuguese', 'European Portuguese': 'Portuguese', 'Standard Taiwanese Mandarin': 'Chinese', 'Traditional Chinese': 'Chinese', 'Simplified Chinese': 'Chinese', 'Standard Chinese': 'Chinese', Mandarin: 'Chinese', 'Modern Greek': 'Greek', 'Swiss Standard German': 'German', Bokmål: 'Norwegian', Nynorsk: 'Norwegian', Multiple: 'multiple languages'};

export function clean(db, now = new Date().toISOString()) {
  const counts = {merged: 0, junk: 0, issnResolved: 0, provenance: 0, renamed: 0};
  for (const [column, names] of [['country', COUNTRY_NAME], ['language', LANGUAGE_NAME]]) for (const [from, to] of Object.entries(names)) counts.renamed += Number(db.prepare(`UPDATE ingest_titles SET ${column}=? WHERE ${column}=?`).run(to, from).changes);
  const latest = new Date(now).getUTCFullYear() + 1;
  transact(db, () => {
    // Years outside 1500 to next year are source errors: drop the value and say so on the row.
    counts.years = Number(db.prepare(`UPDATE ingest_titles SET identifiers_json=json_set(COALESCE(identifiers_json,'{}'),'$.yearDropped','start ' || start_year), start_year=NULL, cover_start=NULL WHERE start_year IS NOT NULL AND (start_year < 1500 OR start_year > ?)`).run(latest).changes)
      + Number(db.prepare(`UPDATE ingest_titles SET identifiers_json=json_set(COALESCE(identifiers_json,'{}'),'$.yearDropped','end ' || cover_end), cover_end=NULL WHERE cover_end IS NOT NULL AND (CAST(substr(cover_end,1,4) AS INTEGER) > ? OR CAST(substr(cover_end,1,4) AS INTEGER) < 1500 OR (cover_start IS NOT NULL AND substr(cover_end,1,4) < substr(cover_start,1,4)))`).run(latest).changes)
      + Number(db.prepare(`UPDATE ingest_titles SET identifiers_json=json_set(COALESCE(identifiers_json,'{}'),'$.yearDropped','start ' || cover_start), cover_start=NULL WHERE cover_start IS NOT NULL AND (CAST(substr(cover_start,1,4) AS INTEGER) > ? OR CAST(substr(cover_start,1,4) AS INTEGER) < 1500)`).run(latest).changes);
    const groups = db.prepare('SELECT title_norm FROM ingest_titles GROUP BY title_norm HAVING COUNT(*) > 1').all();
    for (const group of groups) {
      const rows = db.prepare('SELECT * FROM ingest_titles WHERE title_norm=?').all(group.title_norm)
        .sort((a, b) => completeness(b) - completeness(a) || (a.cover_end ? 1 : 0) - (b.cover_end ? 1 : 0) || a.id.localeCompare(b.id));
      const keeper = rows[0];
      for (const other of rows.slice(1)) {
        // A row matched to scanned issues was kept apart on purpose (same name, different years).
        if (json(other.identifiers_json, {}).archive) continue;
        if (!absorbable(keeper, other)) continue;
        const identifiers = json(keeper.identifiers_json, {});
        const theirs = json(other.identifiers_json, {});
        identifiers.merged = [...new Set([...(identifiers.merged || []), other.id, ...(theirs.merged || [])])].slice(0, 20);
        identifiers.sitelinks = Math.max(Number(identifiers.sitelinks) || 0, Number(theirs.sitelinks) || 0) || undefined;
        const provenance = identifiers.provenance || {};
        for (const key of ['publisher', 'language', 'country', 'frequency', 'issn_l', 'cover_start', 'cover_end', 'source_url']) {
          if (!keeper[key] && other[key]) { keeper[key] = other[key]; provenance[key] = `merged:${other.id}`; }
        }
        keeper.publisher_norm = keeper.publisher ? normalizeTitle(keeper.publisher) : '';
        const aliases = [...new Set([...json(keeper.aliases_json, []), ...json(other.aliases_json, [])])].filter(alias => typeof alias === 'string' && normalizeTitle(alias) !== keeper.title_norm).slice(0, 12);
        keeper.aliases_json = aliases.length ? JSON.stringify(aliases) : null;
        identifiers.provenance = provenance;
        keeper.identifiers_json = JSON.stringify(identifiers);
        db.prepare('UPDATE ingest_aliases SET title_id=? WHERE title_id=?').run(keeper.id, other.id);
        db.prepare('DELETE FROM ingest_titles WHERE id=?').run(other.id);
        counts.merged += 1;
      }
      db.prepare('UPDATE ingest_titles SET publisher=?, publisher_norm=?, language=?, country=?, frequency=?, issn_l=?, cover_start=?, cover_end=?, source_url=?, aliases_json=?, identifiers_json=?, title_search=?, updated_at=? WHERE id=?')
        .run(keeper.publisher, keeper.publisher_norm, keeper.language, keeper.country, keeper.frequency, keeper.issn_l, keeper.cover_start, keeper.cover_end, keeper.source_url, keeper.aliases_json, keeper.identifiers_json,
          titleSearchText({title: keeper.title, publisher: keeper.publisher, issn: keeper.issn, issnL: keeper.issn_l, aliases: json(keeper.aliases_json, [])}), now, keeper.id);
    }
    // One ISSN on two different titles: the more complete row keeps it, the other records why it lost it.
    for (const group of db.prepare('SELECT issn FROM ingest_titles WHERE issn IS NOT NULL GROUP BY issn HAVING COUNT(*) > 1').all()) {
      const rows = db.prepare('SELECT * FROM ingest_titles WHERE issn=?').all(group.issn).sort((a, b) => completeness(b) - completeness(a) || a.id.localeCompare(b.id));
      for (const other of rows.slice(1)) {
        const identifiers = json(other.identifiers_json, {});
        identifiers.issnConflict = true;
        identifiers.issnConflictReason = `ISSN ${group.issn} is also claimed by ${rows[0].id}; kept there`;
        db.prepare('UPDATE ingest_titles SET issn=NULL, identifiers_json=?, updated_at=? WHERE id=?').run(JSON.stringify(identifiers), now, other.id);
        counts.issnResolved += 1;
      }
    }
    const update = db.prepare('UPDATE ingest_titles SET identifiers_json=? WHERE id=?');
    for (const row of db.prepare('SELECT * FROM ingest_titles').all()) {
      const identifiers = json(row.identifiers_json, {});
      const before = JSON.stringify(identifiers);
      const provenance = identifiers.provenance && typeof identifiers.provenance === 'object' ? identifiers.provenance : {};
      for (const key of ['title', 'issn', 'issn_l', 'publisher', 'country', 'language', 'frequency', 'start_year', 'cover_end']) if (row[key] != null && row[key] !== '' && !provenance[key]) provenance[key] = row.source;
      identifiers.provenance = provenance;
      if (identifiers.issnConflict && !identifiers.issnConflictReason) identifiers.issnConflictReason = 'the source ISSN was already held by a different title when this row was ingested; not stored here';
      const reason = junkReason(row, identifiers);
      if (reason) identifiers.junk = reason; else delete identifiers.junk;
      if (reason) counts.junk += 1;
      const after = JSON.stringify(identifiers);
      if (after !== before) { update.run(after, row.id); counts.provenance += 1; }
    }
  });
  return counts;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const [command, ...rest] = process.argv.slice(2);
  const flag = (name, fallback) => { const index = rest.indexOf(`--${name}`); return index >= 0 ? Number(rest[index + 1]) : fallback; };
  const db = openCatalogueIngest(catalogueIngestPaths(root).database);
  try {
    if (command === 'enrich') console.log(JSON.stringify(await enrich(db, {minutes: flag('minutes', 8), minSitelinks: flag('min-sitelinks', 1)})));
    else if (command === 'misses') console.log(JSON.stringify(await misses(db, {root, minutes: flag('minutes', 3)})));
    else if (command === 'clean') console.log(JSON.stringify(clean(db)));
    else { console.error('usage: catalogue-enrich.mjs enrich|misses|clean [--minutes N]'); process.exitCode = 2; }
  } finally {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
