// Magazines of every country, collected in bulk from the Wikidata query service. Metadata only.
//
//   node scripts/catalogue-world.mjs fetch [--minutes 30]   collect into staging tables (network)
//   node scripts/catalogue-world.mjs apply                  merge the staged facts into ingest_titles (offline)
//
// fetch asks for whole groups of titles at once instead of one title at a time:
//   1. every Wikidata item that is a magazine and not a scholarly journal, plus the periodicals
//      that at least one Wikipedia has an article about,
//   2. the pages that each Wikipedia files under "Magazines by country", with that country,
//   3. the facts of all those items, 400 items to a query, with their names in the language
//      the magazine is published in.
// Each answer is committed with its place in the queue, so a stopped run resumes.
// apply fills empty fields, adds local-language names as aliases, and adds the missing titles.
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {catalogueIngestPaths, normalizeIssn, normalizeTitle, openCatalogueIngest, tidyTitle} from './catalogue-ingest.mjs';
import {applyDetail, frequencyFrom, sparql} from './catalogue-enrich.mjs';

const BATCH = 600;
const CATEGORY_BATCH = 40;
const DEPTH = 2;
const MAGAZINE = 'wd:Q41298';
const COUNTRY_INDEX = 'wd:Q6819581';
const QID = /(Q[1-9]\d*)$/;
const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });

export const WORLD_SQL = `
CREATE TABLE IF NOT EXISTS world_items (qid TEXT PRIMARY KEY, sitelinks INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS world_facts (qid TEXT NOT NULL, kind TEXT NOT NULL, lang TEXT NOT NULL DEFAULT '', value TEXT NOT NULL, PRIMARY KEY (qid, kind, lang, value)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS world_categories (wiki TEXT NOT NULL, title TEXT NOT NULL, qid TEXT, country TEXT, depth INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (wiki, title));
CREATE TABLE IF NOT EXISTS world_pages (qid TEXT NOT NULL, wiki TEXT NOT NULL, country TEXT, depth INTEGER NOT NULL, PRIMARY KEY (qid, wiki));
CREATE TABLE IF NOT EXISTS world_state (name TEXT PRIMARY KEY, value TEXT NOT NULL);`;

// Q737498 academic journal and Q5633421 scientific journal are subclasses of magazine on Wikidata.
export const MAGAZINES_QUERY = `SELECT ?i (SAMPLE(?s) AS ?sl) WHERE { ?cl wdt:P279* ${MAGAZINE} . FILTER NOT EXISTS { ?cl wdt:P279* wd:Q737498 } FILTER NOT EXISTS { ?cl wdt:P279* wd:Q5633421 } ?i wdt:P31 ?cl ; wikibase:sitelinks ?s } GROUP BY ?i`;
export const PERIODICALS_QUERY = 'SELECT DISTINCT ?i (?s AS ?sl) WHERE { ?i wdt:P31 wd:Q1002697 ; wikibase:sitelinks ?s . FILTER(?s > 0) }';
const INDEX_QUERY = `SELECT ?site ?title WHERE { ?page schema:about ${COUNTRY_INDEX} ; schema:isPartOf ?site ; schema:name ?title . FILTER(CONTAINS(STR(?site), ".wikipedia.org")) }`;

const quoted = value => `"${String(value).replace(/[\\"]/g, '\\$&').replace(/[\r\n]/g, ' ')}"`;

// The members of several categories of one Wikipedia.
export function categoryQuery(host, titles) {
  return `SELECT ?cat ?title ?ns ?item WHERE {
 VALUES ?cat { ${titles.map(quoted).join(' ')} }
 SERVICE wikibase:mwapi { bd:serviceParam wikibase:endpoint ${quoted(host)} ; wikibase:api "Generator" . bd:serviceParam mwapi:generator "categorymembers" ; mwapi:gcmtitle ?cat ; mwapi:gcmtype "page|subcat" ; mwapi:gcmlimit "max" .
  ?title wikibase:apiOutput mwapi:title . ?ns wikibase:apiOutput "@ns" . ?item wikibase:apiOutputItem mwapi:item . }
}`.replace('', '');
}

// The country each category is about: a topic with a two-letter country code (P297).
export function categoryCountryQuery(qids) {
  return `SELECT ?i ?country WHERE { VALUES ?i { ${qids.map(qid => `wd:${qid}`).join(' ')} } ?i wdt:P971|wdt:P301 ?topic . ?topic wdt:P297 ?code ; rdfs:label ?country . FILTER(LANG(?country) = "en") }`;
}

export function factsQuery(qids) {
  const named = (kind, path) => `{ ?i ${path} ?x . ?x rdfs:label ?v . FILTER(LANG(?v) IN ("en", "mul")) BIND("${kind}" AS ?k) }`;
  const plain = (kind, path) => `{ ?i ${path} ?v . BIND("${kind}" AS ?k) }`;
  // The hint keeps the item list first; without it the service plans each branch over everything.
  return `SELECT DISTINCT ?i ?k ?v WHERE {
 hint:Query hint:optimizer "None" .
 VALUES ?i { ${qids.map(qid => `wd:${qid}`).join(' ')} }
 { ${[
    plain('label', 'rdfs:label'),
    '{ ?i skos:altLabel ?v . FILTER(LANG(?v) IN ("en", "mul")) BIND("alias" AS ?k) }',
    '{ ?i wdt:P407/wdt:P424 ?code . ?i skos:altLabel ?v . FILTER(LANG(?v) = ?code) BIND("alias" AS ?k) }',
    plain('title', 'wdt:P1476|wdt:P1705'), plain('code', 'wdt:P407/wdt:P424'), plain('issn', 'wdt:P236'), plain('issnL', 'wdt:P7363'),
    named('publisher', 'wdt:P123'), named('country', 'wdt:P495'), named('country2', '(wdt:P17|wdt:P291/wdt:P17)'), named('language', 'wdt:P407'), named('class', 'wdt:P31'),
    plain('start', 'wdt:P571'), plain('end', 'wdt:P576'), plain('website', 'wdt:P856'),
    '{ ?i p:P2896/psv:P2896 ?f . ?f wikibase:quantityAmount ?n ; wikibase:quantityUnit/rdfs:label ?u . FILTER(LANG(?u) = "en") BIND(CONCAT(STR(?n), " ", ?u) AS ?v) BIND("interval" AS ?k) }',
  ].join('\n UNION ')} }
}`;
}

function transact(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const value = fn(); db.exec('COMMIT'); return value; } catch (error) { try { db.exec('ROLLBACK'); } catch { /* keep the first failure */ } throw error; }
}

const bindings = payload => { if (!Array.isArray(payload?.results?.bindings)) throw new Error('invalid_wikidata_page'); return payload.results.bindings; };

export async function fetchWorld(db, {minutes = 30, log = console.log, options = {}, ask = sparql, pause = 500} = {}) {
  db.exec(WORLD_SQL);
  const deadline = Date.now() + minutes * 60000;
  const query = async text => { const rows = bindings(await ask(text, {deadline, ...options})); await sleep(pause); return rows; };
  const state = name => db.prepare('SELECT value FROM world_state WHERE name=?').get(name)?.value;
  const finish = name => db.prepare('INSERT OR REPLACE INTO world_state(name, value) VALUES(?, ?)').run(name, new Date().toISOString());
  const addItem = db.prepare('INSERT INTO world_items(qid, sitelinks, origin) VALUES(?, ?, ?) ON CONFLICT(qid) DO NOTHING');
  const counts = {items: 0, categories: 0, batches: 0, failed: 0};

  for (const [origin, text] of [['magazine', MAGAZINES_QUERY], ['periodical', PERIODICALS_QUERY]]) {
    if (state(origin)) continue;
    const rows = await query(text);
    transact(db, () => { for (const row of rows) { const qid = QID.exec(row.i?.value || '')?.[1]; if (qid) counts.items += Number(addItem.run(qid, Number.parseInt(row.sl?.value, 10) || 0, origin).changes); } finish(origin); });
    log(`${origin}: ${rows.length} items`);
  }

  const addCategory = db.prepare('INSERT OR IGNORE INTO world_categories(wiki, title, qid, country, depth) VALUES(?, ?, ?, ?, ?)');
  const addPage = db.prepare('INSERT INTO world_pages(qid, wiki, country, depth) VALUES(?, ?, ?, ?) ON CONFLICT(qid, wiki) DO UPDATE SET country=COALESCE(country, excluded.country), depth=MIN(depth, excluded.depth)');
  if (!state('index')) {
    const rows = await query(INDEX_QUERY);
    transact(db, () => { for (const row of rows) addCategory.run(new URL(row.site.value).hostname, row.title.value, null, null, 0); finish('index'); });
    log(`country index in ${rows.length} Wikipedias`);
  }
  const resolveCountries = async depth => {
    const qids = db.prepare('SELECT DISTINCT qid FROM world_categories WHERE depth=? AND country IS NULL AND qid IS NOT NULL').all(depth).map(row => row.qid);
    for (let index = 0; index < qids.length; index += BATCH) {
      const rows = await query(categoryCountryQuery(qids.slice(index, index + BATCH)));
      transact(db, () => { const set = db.prepare('UPDATE world_categories SET country=? WHERE qid=? AND country IS NULL'); for (const row of rows) set.run(row.country.value, QID.exec(row.i.value)[1]); });
    }
    finish(`countries-${depth}`);
  };
  const readCategories = async () => {
    let size = CATEGORY_BATCH;
    while (Date.now() < deadline) {
      const first = db.prepare('SELECT wiki, depth FROM world_categories WHERE done=0 ORDER BY depth, wiki LIMIT 1').get();
      if (!first) break;
      if (first.depth === 1 && !state('countries-1')) { await resolveCountries(1); continue; }
      const group = db.prepare('SELECT title, country FROM world_categories WHERE done=0 AND wiki=? AND depth=? LIMIT ?').all(first.wiki, first.depth, size);
      const mark = value => { const run = db.prepare('UPDATE world_categories SET done=? WHERE wiki=? AND title=?'); for (const item of group) run.run(value, first.wiki, item.title); };
      let rows;
      try { rows = await query(categoryQuery(first.wiki, group.map(item => item.title))); } catch (error) {
        if (error.code === 'deadline') break;
        if (group.length > 1) { size = Math.max(1, Math.floor(group.length / 4)); continue; }
        mark(2); counts.failed += 1; log(`${first.wiki} ${group[0].title}: ${error.message}`); continue;
      }
      size = Math.min(CATEGORY_BATCH, size * 2);
      const country = new Map(group.map(item => [item.title, item.country]));
      transact(db, () => {
        for (const row of rows) {
          const qid = QID.exec(row.item?.value || '')?.[1];
          const inherited = country.get(row.cat?.value) || null;
          if (row.ns?.value === '14') { if (first.depth < DEPTH) addCategory.run(first.wiki, row.title.value, qid || null, inherited, first.depth + 1); }
          else if (row.ns?.value === '0' && qid) addPage.run(qid, first.wiki, inherited, first.depth);
        }
        mark(1);
      });
      counts.categories += group.length;
      if (counts.categories % 400 < group.length) log(JSON.stringify({...counts, waiting: db.prepare('SELECT COUNT(*) AS n FROM world_categories WHERE done=0').get().n}));
    }
    if (!db.prepare('SELECT 1 FROM world_categories WHERE done=0').get()) {
      counts.items += Number(db.prepare("INSERT OR IGNORE INTO world_items(qid, sitelinks, origin) SELECT qid, COUNT(*), 'wikipedia' FROM world_pages GROUP BY qid").run().changes);
    }
  };

  const readFacts = async () => {
    let size = BATCH;
    while (Date.now() < deadline) {
      const qids = db.prepare('SELECT qid FROM world_items WHERE done=0 ORDER BY sitelinks DESC, qid LIMIT ?').all(size).map(row => row.qid);
      if (!qids.length) break;
      let rows;
      try { rows = await query(factsQuery(qids)); } catch (error) {
        if (error.code === 'deadline') break;
        if (size > 25) { size = Math.floor(size / 2); log(`smaller batches of ${size}: ${error.message}`); continue; }
        log(`stopped: ${error.message}`); break;
      }
      transact(db, () => {
        const save = db.prepare('INSERT OR IGNORE INTO world_facts(qid, kind, lang, value) VALUES(?, ?, ?, ?)');
        for (const row of rows) { const qid = QID.exec(row.i?.value || '')?.[1]; if (qid && row.v?.value) save.run(qid, row.k.value, row.v['xml:lang'] || '', row.v.value.slice(0, 500)); }
        const done = db.prepare('UPDATE world_items SET done=1 WHERE qid=?');
        for (const qid of qids) done.run(qid);
      });
      counts.batches += 1;
      if (counts.batches % 10 === 0) log(JSON.stringify({...counts, waiting: db.prepare('SELECT COUNT(*) AS n FROM world_items WHERE done=0').get().n}));
    }
  };
  // In turn, not side by side: the service gives each client one minute of work a minute, and
  // the category listings use most of it.
  await readFacts();
  await readCategories();
  await readFacts();
  return {...counts, waitingCategories: db.prepare('SELECT COUNT(*) AS n FROM world_categories WHERE done=0').get().n, waitingItems: db.prepare('SELECT COUNT(*) AS n FROM world_items WHERE done=0').get().n};
}

// Languages whose own-script name is worth keeping when an item names a country but no language.
const COUNTRY_CODE = {China: 'zh', Taiwan: 'zh', 'Hong Kong': 'zh', Japan: 'ja', 'South Korea': 'ko', 'North Korea': 'ko', Thailand: 'th', Vietnam: 'vi', Iran: 'fa', Israel: 'he', Greece: 'el', Russia: 'ru', Ukraine: 'uk', Bulgaria: 'bg', Serbia: 'sr', 'North Macedonia': 'mk', Belarus: 'be', Georgia: 'ka', Armenia: 'hy', Pakistan: 'ur', Bangladesh: 'bn', Myanmar: 'my', Cambodia: 'km', Mongolia: 'mn', Egypt: 'ar', Lebanon: 'ar', 'Saudi Arabia': 'ar', Syria: 'ar', Iraq: 'ar', Jordan: 'ar', Kuwait: 'ar', Morocco: 'ar', Algeria: 'ar', Tunisia: 'ar', 'United Arab Emirates': 'ar', Qatar: 'ar', Sudan: 'ar', Libya: 'ar', Yemen: 'ar'};
const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{M}\s]+$/u;
// Wikipedia tells namesakes apart with a note in brackets: "Droga (czasopismo)". Years stay.
const NOTE = / \([^()\d]{2,40}\)$/;
const NOT_ONE_MAGAZINE = /^(?:list|lists|magazines|media|mass media|category|history) (?:of|in)\b/i;
// Kinds of periodical nobody buys at a newsstand; the first group is not even a series.
const SINGLE_ISSUE = /^(?:comic book issue|star trek comic|comic book|comic book series|comic strip|comics|comics title|comic book storyline|limited series|graphic novel|one-shot|special issue|magazine issue)$/i;
const NOT_NEWSSTAND = /^(?:municipal newsletter|newsletter|kiyō|student newspaper|school newspaper|science fiction fanzine|fanzine|law review|society journal|parish magazine)$/i;

// What the broader lists also hold. A class that says magazine outweighs these.
const MAGAZINE_KIND = /magazine|manga|zine\b|illustrated|weekly(?! newspaper)|monthly(?! newspaper)|tabloid|satirical|comics? anthology/i;
const OTHER_KIND = /journal|newspaper|yearbook|almanac|exsiccat|\bbooks?\b|encyclop|database|website|web portal|proceedings|bulletin|newsletter|series|organi[sz]ation|company|business|enterprise|publisher|catalogue?|gazette|agency|party|television|radio|podcast|film|human|building|event|award/i;

const day = value => /^(\d{4}-\d{2})-\d{2}T/.exec(value || '')?.[1] || null;
const earliest = values => values.map(day).filter(value => value && Number(value.slice(0, 4)) >= 1500).sort();

// The staged facts of one item in the shape applyDetail() reads, or {skip: reason}.
export function recordFromFacts(qid, facts, {sitelinks = 0, origin = 'magazine', filedUnder = null, filed = Boolean(filedUnder), trusted = false} = {}) {
  const all = kind => facts.filter(fact => fact.kind === kind);
  const text = kind => all(kind).map(fact => fact.value);
  let classes = [...new Set(text('class'))].slice(0, 8);
  const country = all('country').sort((a, b) => a.lang.localeCompare(b.lang))[0]?.value || filedUnder || text('country2')[0] || null;
  const codes = new Set(text('code').length ? text('code') : [COUNTRY_CODE[country]].filter(Boolean));
  const local = all('label').filter(fact => [...codes].some(code => fact.lang === code || fact.lang.startsWith(`${code}-`))).map(fact => fact.value);
  const label = lang => all('label').find(fact => fact.lang === lang)?.value;
  const own = text('title');
  const title = tidyTitle((['en', 'mul', 'de', 'fr', 'es', 'it', 'nl'].map(label).find(Boolean) || own.find(value => LATIN.test(value)) || own[0] || local[0] || text('label').find(value => LATIN.test(value)) || text('label')[0] || '').replace(NOTE, ''));
  if (!title || NOT_ONE_MAGAZINE.test(title)) return {skip: 'no-label'};
  if (classes.length && classes.every(name => SINGLE_ISSUE.test(name))) return {skip: 'single-issue'};
  // Wikidata calls many weekly magazines newspapers (Challenges, HVG). A trusted filing wins.
  if (trusted && classes.some(name => /newspaper|news media/i.test(name)) && !classes.some(name => /daily|journal/i.test(name))) classes.push('magazine, as filed by Wikipedia');
  if (sitelinks < 8 && classes.some(name => OTHER_KIND.test(name)) && !classes.some(name => MAGAZINE_KIND.test(name))) return {skip: 'not-a-magazine'};
  // "Periodical" alone also covers newspapers and scholarly series: it takes a Wikipedia that
  // files the title with the magazines, or several that write about it.
  if (!filed && sitelinks < 3 && classes.length && classes.every(name => /^(?:periodical|serial|publication)$/i.test(name)) && !/magazin|revista|review|illustr/i.test(title)) return {skip: 'unclear-periodical'};
  // An item without a class is a magazine when a Wikipedia files it directly under a country.
  if (!classes.length && origin === 'wikipedia' && filedUnder) classes = ['magazine'];
  const issns = [...new Set(text('issn').map(normalizeIssn).filter(Boolean))];
  const website = text('website').find(value => /^https?:\/\/[^\s]{4,300}$/i.test(value)) || null;
  const publisher = all('publisher').sort((a, b) => a.lang.localeCompare(b.lang))[0]?.value || null;
  if (!sitelinks && (classes.every(name => NOT_NEWSSTAND.test(name)) || !(issns.length || website || publisher || country))) return {skip: 'too-little-known'};
  const known = new Set([normalizeTitle(title)]);
  const aliases = [];
  for (const value of [...local, ...own, ...text('alias')]) {
    const alias = tidyTitle(value.replace(NOTE, ''));
    const norm = normalizeTitle(alias || '');
    if (!alias || alias.length > 80 || norm.length < 2 || known.has(norm)) continue;
    known.add(norm); aliases.push(alias);
  }
  const started = earliest(text('start'))[0] || null;
  const ended = earliest(text('end')).at(-1) || null;
  const [amount, unit] = (text('interval')[0] || '').split(' ');
  return {
    qid, title, aliases: aliases.slice(0, 12), issns, issnL: normalizeIssn(text('issnL')[0] || ''), publisher, country,
    countryFrom: all('country').length ? 'P495' : filedUnder ? 'wikipedia-category' : 'P17',
    language: all('language').sort((a, b) => a.lang.localeCompare(b.lang))[0]?.value || null, frequency: unit ? frequencyFrom(amount, unit) : null,
    startYear: started ? Number(started.slice(0, 4)) : null, coverStart: started, coverEnd: ended && (!started || ended >= started) ? ended : null,
    website, logo: null, sitelinks, classes,
  };
}

// The country most Wikipedias file each page under.
export function filedCountries(db) {
  const votes = new Map();
  for (const row of db.prepare('SELECT qid, country, COUNT(*) AS n FROM world_pages WHERE country IS NOT NULL GROUP BY qid, country ORDER BY n DESC, country').iterate()) if (!votes.has(row.qid)) votes.set(row.qid, row.country);
  return votes;
}

export function applyWorld(db, now = new Date().toISOString()) {
  const counts = {added: 0, updated: 0, skipped: {}};
  const filed = filedCountries(db);
  // Trusted: filed with the magazines by the English Wikipedia, or by two others.
  const listed = new Map(db.prepare("SELECT qid, COUNT(*) >= 2 OR MAX(wiki = 'en.wikipedia.org') AS trusted FROM world_pages GROUP BY qid").all().map(row => [row.qid, Boolean(row.trusted)]));
  const read = db.prepare('SELECT kind, lang, value FROM world_facts WHERE qid=? ORDER BY kind, lang, value');
  const skip = reason => { counts.skipped[reason] = (counts.skipped[reason] || 0) + 1; };
  const items = db.prepare('SELECT qid, sitelinks, origin FROM world_items WHERE done=1 ORDER BY sitelinks DESC, qid').all();
  for (let index = 0; index < items.length; index += 500) {
    const records = [];
    for (const item of items.slice(index, index + 500)) {
      const record = recordFromFacts(item.qid, read.all(item.qid), {...item, filedUnder: filed.get(item.qid) || null, filed: listed.has(item.qid), trusted: listed.get(item.qid) || false});
      if (record.skip) skip(record.skip); else records.push(record);
    }
    transact(db, () => {
      // A new title is inserted first; the second pass then fills it.
      const added = new Set();
      for (const record of records) applyDetail(db, record, now, {added});
      for (const record of records) {
        const result = applyDetail(db, record, now, {insert: false, added});
        if (result.action === 'skipped') skip(result.reason); else counts[result.action] += 1;
      }
    });
  }
  return counts;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const [command, ...rest] = process.argv.slice(2);
  const index = rest.indexOf('--minutes');
  const db = openCatalogueIngest(catalogueIngestPaths(root).database);
  try {
    if (command === 'fetch') console.log(JSON.stringify(await fetchWorld(db, {minutes: index >= 0 ? Number(rest[index + 1]) : 30})));
    else if (command === 'apply') console.log(JSON.stringify(applyWorld(db)));
    else { console.error('usage: catalogue-world.mjs fetch [--minutes N] | apply'); process.exitCode = 2; }
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
