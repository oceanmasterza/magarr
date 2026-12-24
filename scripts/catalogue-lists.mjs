// Magazine names from Wikipedia's "List of magazines in ..." pages. They name many newsstand
// titles that have no article, and so no Wikidata item, of their own. Names only.
//
//   node scripts/catalogue-lists.mjs fetch   read the pages, 40 to a request (network)
//   node scripts/catalogue-lists.mjs apply   merge the names into ingest_titles (offline)
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {catalogueIngestPaths, normalizeTitle, openCatalogueIngest, tidyTitle, upsertCatalogueTitle} from './catalogue-ingest.mjs';
import {politeJson} from './catalogue-enrich.mjs';

const COUNTRIES = ['Albania', 'Argentina', 'Australia', 'Austria', 'Belarus', 'Belgium', 'Brazil', 'Bulgaria', 'China', 'Croatia', 'the Czech Republic', 'Denmark', 'Egypt', 'Estonia', 'France', 'Germany', 'Greece', 'Hong Kong', 'Hungary', 'Iceland', 'India', 'Indonesia', 'Iran', 'Ireland', 'Italy', 'Japan', 'Latvia', 'Lebanon', 'Lithuania', 'Malaysia', 'Mauritius', 'the Netherlands', 'Nigeria', 'North Macedonia', 'Pakistan', 'the Philippines', 'Poland', 'Portugal', 'Romania', 'Saudi Arabia', 'Serbia', 'Singapore', 'Slovenia', 'South Africa', 'South Korea', 'Spain', 'Sweden', 'Switzerland', 'Thailand', 'Turkey', 'Turkmenistan', 'Ukraine', 'the United Kingdom'];
// Pages named after a people instead of a country.
const PEOPLES = {'List of American magazines': 'United States', 'List of Canadian magazines': 'Canada', 'List of Mexican magazines': 'Mexico', 'List of Chilean magazines': 'Chile', 'List of Moroccan magazines': 'Morocco', 'List of Norwegian magazines': 'Norway', 'List of Finnish magazines': 'Finland'};
export const LIST_PAGES = new Map([...COUNTRIES.map(name => [`List of magazines in ${name}`, name.replace(/^the /, '')]), ...Object.entries(PEOPLES)]);
const END = /^=+\s*(?:see also|references|notes|external links|further reading|sources|bibliography|footnotes)\s*=+\s*$/im;
const NOT_A_NAME = /^(?:lists? of|category:|file:|image:|media of|mass media|magazines? |history of|title|name|n\/a|none|unknown|yes|no|weekly|monthly|bimonthly|quarterly|fortnightly|defunct|see )/i;

const plain = text => text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[https?:\S+ ([^\]]*)\]/g, '$1').replace(/'{2,}/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&ndash;/g, '–');

// The names at the start of each bullet, and in the first cell of each table row, of a list page.
export function listNames(wikitext) {
  let text = String(wikitext || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/gi, '').replace(/<ref[\s\S]*?<\/ref>/gi, '');
  const end = END.exec(text);
  if (end) text = text.slice(0, end.index);
  for (let depth = 0; depth < 4; depth += 1) text = text.replace(/\{\{(?:lang|transl|transliteration)\|[^{}|]*\|([^{}|]*)[^{}]*\}\}/gi, '$1').replace(/\{\{[^{}]*\}\}/g, '');
  const lines = text.split('\n');
  const names = new Map();
  const add = raw => {
    const line = raw.trim();
    // An italic or linked name ends where its mark-up ends; a plain one at the first dash, comma or bracket.
    const marked = /^'{2,}(.+?)'{2,}/.exec(line)?.[1] || /^(\[\[[^\]]+\]\])/.exec(line)?.[1];
    const name = tidyTitle(plain(marked || line.split(/\s[-–—]\s|[,;:(–—]|<br/)[0]).replace(/\s*\((?:[^()]*\s)?(?:magazine|journal|periodical)\)$/i, '').replace(/^["“]|["”]$/g, '').trim());
    if (!name || name.length > 60 || normalizeTitle(name).length < 2 || name.split(' ').length > 8 || NOT_A_NAME.test(name) || /[{}|<>=[\]]|https?:/.test(name) || /^\d+$/.test(name)) return;
    if (!marked && /^\p{Ll}/u.test(name)) return;
    names.set(normalizeTitle(name), name);
  };
  let row = false;
  for (const line of lines) {
    if (/^\*+/.test(line)) { add(line.replace(/^\*+\s*/, '')); continue; }
    if (/^\|-/.test(line) || /^\{\|/.test(line)) { row = /^\|-/.test(line); continue; }
    // The first cell of a row, which may carry its own attributes ("| scope=row | ''Name''").
    if (row && /^[|!][^}+-]/.test(line)) {
      row = false;
      const cell = line.replace(/^[|!]\s*/, '').split('||')[0].replace(/^[^|[\]']*=[^|[\]]*\|\s*/, '');
      if (/''|\[\[/.test(cell) && line[0] === '|') add(cell);
      else if (line[0] === '!' && /''|\[\[/.test(cell) && !line.includes('!!')) add(cell);
    }
  }
  return [...names.values()];
}

export const LISTS_SQL = 'CREATE TABLE IF NOT EXISTS list_titles (country TEXT NOT NULL, name TEXT NOT NULL, page TEXT NOT NULL, PRIMARY KEY (country, name));';

export async function fetchLists(db, {options = {}, log = console.log, pages = LIST_PAGES} = {}) {
  db.exec(LISTS_SQL);
  const counts = {pages: 0, names: 0};
  const titles = [...pages.keys()];
  for (let index = 0; index < titles.length; index += 40) {
    const payload = await politeJson(`https://en.wikipedia.org/w/api.php?${new URLSearchParams({action: 'query', format: 'json', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: titles.slice(index, index + 40).join('|')})}`, options);
    for (const page of Object.values(payload?.query?.pages || {})) {
      const text = page?.revisions?.[0]?.slots?.main?.['*'];
      if (!text || !pages.has(page.title)) { log(`not read: ${page?.title}`); continue; }
      counts.pages += 1;
      for (const name of listNames(text)) counts.names += Number(db.prepare('INSERT OR IGNORE INTO list_titles(country, name, page) VALUES(?, ?, ?)').run(pages.get(page.title), name, page.title).changes);
    }
  }
  return counts;
}

// A name already known in that country, or known once with no country, is that magazine.
export function applyLists(db, now = new Date().toISOString()) {
  const counts = {known: 0, located: 0, added: 0, skipped: 0};
  const rows = db.prepare('SELECT id, title, aliases_json, country, identifiers_json FROM ingest_titles').all();
  const byName = new Map();
  const forms = name => { const norm = normalizeTitle(name.replace(/&/g, ' and ')); return new Set([norm, norm.replace(/^(?:the|der|die|das|le|la|les|l|el|il|de|het) /, '').replace(/ (?:magazine|magazin|majalah)$/, '')]); };
  for (const row of rows) for (const name of [row.title, ...JSON.parse(row.aliases_json || '[]')]) for (const form of forms(name)) { const list = byName.get(form) || []; if (!list.includes(row)) list.push(row); byName.set(form, list); }
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const {country, name, page} of db.prepare('SELECT * FROM list_titles ORDER BY country, name').all()) {
      const matches = [...new Set([...forms(name)].flatMap(form => byName.get(form) || []))];
      if (matches.some(row => row.country === country)) { counts.known += 1; continue; }
      if (matches.length === 1 && !matches[0].country) { db.prepare("UPDATE ingest_titles SET country=?, identifiers_json=json_set(COALESCE(identifiers_json, '{}'), '$.provenance.country', 'wikipedia-list'), updated_at=? WHERE id=?").run(country, now, matches[0].id); matches[0].country = country; counts.located += 1; continue; }
      const result = upsertCatalogueTitle(db, {source: 'wikipedia-list', externalId: `${country}: ${name}`, title: name, country, sourceUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.replace(/ /g, '_'))}`, identifiers: {wikipediaList: page}}, now);
      if (result.action === 'accepted') counts.added += 1; else counts.skipped += 1;
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return counts;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const command = process.argv[2];
  const db = openCatalogueIngest(catalogueIngestPaths(root).database);
  try {
    if (command === 'fetch') console.log(JSON.stringify(await fetchLists(db)));
    else if (command === 'apply') console.log(JSON.stringify(applyLists(db)));
    else { console.error('usage: catalogue-lists.mjs fetch | apply'); process.exitCode = 2; }
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
