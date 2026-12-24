import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {openCatalogueIngest, upsertCatalogueTitle} from '../scripts/catalogue-ingest.mjs';
import {applyDetail, clean, detailQuery, frequencyFrom, parseDetailBindings, politeJson, ENRICH_USER_AGENT} from '../scripts/catalogue-enrich.mjs';
import {buildTitleDatabase, oneEditApart, searchWords, TitleDatabase} from '../src/mainstream-database.mjs';
import {checkIngest, checkShipped, validIssn} from '../scripts/check-title-database.mjs';
import {measureCoverage} from '../scripts/catalogue-coverage.mjs';
import {percentile, sampleQueries, timeQueries} from '../scripts/bench-title-search.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/mainstream-coverage.json', import.meta.url), 'utf8'));

function issnFor(number) {
  const digits = String(number).padStart(7, '0');
  let sum = 0;
  for (let index = 0; index < 7; index += 1) sum += Number(digits[index]) * (8 - index);
  const check = (11 - (sum % 11)) % 11;
  return `${digits.slice(0, 4)}-${digits.slice(4)}${check === 10 ? 'X' : check}`;
}

function seed(db) {
  const add = (id, title, extra = {}) => upsertCatalogueTitle(db, {source: 'wikidata', externalId: id, title, sourceUrl: `https://www.wikidata.org/wiki/${id}`, identifiers: {wikidata: id}, ...extra});
  add('Q1', 'National Geographic', {aliases: ['Nat Geo', 'NatGeo'], issn: '0027-9358', publisher: 'National Geographic Partners', country: 'United States', language: 'English', startYear: 1888});
  add('Q2', 'National Geographic Kids', {publisher: 'National Geographic Partners', country: 'United States'});
  add('Q3', 'Wired', {issn: '1059-1028', publisher: 'Condé Nast', country: 'United States', startYear: 1993});
  add('Q4', 'Wired', {country: 'Japan', coverStart: '1994-01', coverEnd: '1998-01', startYear: 1994});
  add('Q5', 'The Wired Review');
  add('Q6', 'T3', {issn: '1364-2642', country: 'United Kingdom'});
  add('Q7', "BBC Gardeners' World", {publisher: 'Immediate Media', country: 'United Kingdom'});
  add('Q8', 'Der Spiegel', {publisher: 'Spiegel-Verlag', country: 'Germany', issn: '0038-7452'});
  add('Q9', 'Der Spiegel', {coverStart: '1848-01', coverEnd: '1852-01', startYear: 1848});
  add('Q10', 'Bon Appétit', {publisher: 'Condé Nast'});
  add('Q11', 'Journal of Applied Physics');
  add('Q12', 'PCWorld', {aliases: ['PC World'], publisher: 'IDG'});
  add('Q13', 'Science & Vie', {publisher: 'Reworld Media', country: 'France'});
}

function shipped(db, options) {
  return new TitleDatabase(buildTitleDatabase(db, ':memory:', options).db);
}

test('the coverage list is large, spread across countries, and carries only valid ISSNs', () => {
  assert.ok(fixture.titles.length >= 300);
  for (const country of ['US', 'GB', 'AU', 'CA', 'DE', 'FR', 'IT', 'ES', 'NL', 'ZA', 'IN']) assert.ok(fixture.titles.filter(entry => entry.country === country).length >= 10, country);
  for (const entry of fixture.titles) if (entry.issn) assert.ok(validIssn(entry.issn), `${entry.title} ${entry.issn}`);
  assert.ok(fixture.shortNames.length >= 30);
});

test('search ranks exact, alias, prefix, word, then one-edit matches, current titles first', () => {
  const ingest = openCatalogueIngest();
  seed(ingest);
  clean(ingest);
  const database = shipped(ingest);
  const titles = query => database.search(query).items.map(item => `${item.title}|${item.match}|${item.lastYear ?? ''}`);
  assert.deepEqual(titles('wired'), ['Wired|exact|', 'Wired|exact|1998', 'The Wired Review|prefix|']);
  assert.deepEqual(titles('National Geographic').slice(0, 2), ['National Geographic|exact|', 'National Geographic Kids|prefix|']);
  assert.equal(titles('nation')[0], 'National Geographic|prefix|');
  assert.equal(titles('nat g')[0], 'National Geographic|word|');
  assert.equal(titles('Nat Geo')[0], 'National Geographic|alias|');
  assert.equal(titles('geographic')[0], 'National Geographic|word|');
  assert.equal(titles('T3')[0], 'T3|exact|');
  assert.equal(titles('BBC Gardeners World')[0], "BBC Gardeners' World|exact|");
  assert.equal(titles('gardeners world')[0], "BBC Gardeners' World|word|");
  assert.equal(titles('Spiegel')[0], 'Der Spiegel|exact|');
  assert.equal(database.search('spiegel').items[0].publisher, 'Spiegel-Verlag');
  assert.equal(titles('bon appetit')[0], 'Bon Appétit|exact|');
  assert.equal(titles('PC World')[0], 'PCWorld|exact|');
  assert.equal(titles('Science et Vie')[0], 'Science & Vie|exact|');
  assert.equal(titles('1364-2642')[0], 'T3|exact|');
  assert.equal(titles('10591028')[0], 'Wired|exact|');
  assert.equal(titles('natoinal geographic')[0], 'National Geographic|fuzzy|');
  assert.equal(titles('wierd')[0], 'Wired|fuzzy|');
  assert.equal(titles('wiredd')[0], 'Wired|fuzzy|');
  assert.deepEqual(titles('zzzz'), []);
  assert.deepEqual(database.search('   ').items, []);
  assert.throws(() => database.search('x'.repeat(201)), {code: 'invalid_catalogue_query'});
  const item = database.search('wired').items[0];
  assert.deepEqual({id: item.id, issn: item.issn, country: item.country, firstYear: item.firstYear, sourceUrl: item.sourceUrl}, {id: 'wd:Q3', issn: '1059-1028', country: 'United States', firstYear: 1993, sourceUrl: 'https://www.wikidata.org/wiki/Q3'});
});

test('a part of a name is found in scripts that run words together', () => {
  const ingest = openCatalogueIngest();
  const add = (id, title, aliases = []) => upsertCatalogueTitle(ingest, {source: 'wikidata', externalId: id, title, aliases});
  add('Q1', 'Shūkan Bunshun', ['週刊文春']);
  add('Q2', 'Monthly Chosun', ['월간조선']);
  add('Q3', 'กุลสตรี');
  add('Q4', 'Bunte');
  const database = shipped(ingest);
  const found = query => database.search(query).items.map(item => item.title);
  assert.deepEqual(found('文春'), ['Shūkan Bunshun']);
  assert.deepEqual(found('조선'), ['Monthly Chosun']);
  assert.deepEqual(found('สตรี'), ['กุลสตรี']);
  assert.deepEqual(found('nte'), [], 'names with spaces between words still match from the start of a word');
  assert.equal(searchWords('der spiegel'), 'der spiegel');
});

test('junk is left out and the mainstream tier keeps current titles with an ISSN or publisher', () => {
  const ingest = openCatalogueIngest();
  seed(ingest);
  clean(ingest);
  assert.equal(shipped(ingest).search('journal of applied physics').items.length, 0);
  const mainstream = shipped(ingest, {tier: 'mainstream', coverage: new Set(['wired review'])});
  assert.equal(mainstream.info().tier, 'mainstream');
  assert.deepEqual(mainstream.search('wired').items.map(item => item.title), ['Wired', 'The Wired Review']);
  assert.equal(mainstream.search('national geographic kids').items.length, 1);
});

test('one-edit comparison covers insert, delete, substitute and swap', () => {
  assert.ok(oneEditApart('wired', 'wird'));
  assert.ok(oneEditApart('wired', 'wiredd'));
  assert.ok(oneEditApart('wired', 'wirad'));
  assert.ok(oneEditApart('wired', 'wierd'));
  assert.ok(!oneEditApart('wired', 'wired'));
  assert.ok(!oneEditApart('wired', 'weird1'));
});

test('a missing or foreign file reports unavailable and a built file opens read-only', () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'title-database-'));
  try {
    assert.equal(new TitleDatabase(path.join(folder, 'none.sqlite')).search('wired').available, false);
    const ingest = openCatalogueIngest();
    seed(ingest);
    const file = path.join(folder, 'title-database.sqlite');
    const built = buildTitleDatabase(ingest, file);
    assert.equal(built.titles, 13);
    assert.ok(!existsSync(`${file}.building`));
    const database = new TitleDatabase(file);
    assert.equal(database.search('t3').items[0].title, 'T3');
    assert.throws(() => database.db.exec("DELETE FROM titles"));
    database.close();
    assert.ok(!existsSync(`${file}-wal`) && !existsSync(`${file}-journal`));
    const foreign = path.join(folder, 'other.sqlite');
    const other = new DatabaseSync(foreign); other.exec('CREATE TABLE x (y)'); other.close();
    assert.equal(new TitleDatabase(foreign).search('t3').available, false);
    // Held in memory it answers the same, and the file can be removed.
    const memory = TitleDatabase.inMemory(readFileSync(file));
    rmSync(file);
    assert.equal(memory.search('t3').items[0].title, 'T3');
    assert.equal(memory.info().titles, 13);
    memory.close();
    assert.equal(memory.search('t3').available, false);
    assert.throws(() => assert.ok(TitleDatabase.inMemory(Buffer.from('not a database')).info()));
  } finally { rmSync(folder, {recursive: true, force: true}); }
});

test('search stays fast on twenty thousand synthetic titles', () => {
  const ingest = openCatalogueIngest();
  const first = ['Modern', 'Classic', 'Practical', 'Total', 'World', 'Digital', 'Country', 'Popular', 'Weekly', 'Monthly', 'Urban', 'Garden', 'Motor', 'Photo', 'Music', 'Travel', 'History', 'Science', 'Computer', 'Kitchen'];
  const second = ['Living', 'Review', 'Digest', 'Times', 'Life', 'Gazette', 'Guide', 'Express', 'Illustrated', 'Today', 'Trader', 'Collector', 'Builder', 'Enthusiast', 'Monthly', 'Weekly', 'Journal', 'Quarterly', 'News', 'Style'];
  ingest.exec('BEGIN');
  const insert = ingest.prepare("INSERT INTO ingest_titles (id, title, title_norm, title_search, aliases_json, publisher, issn, country, start_year, cover_end, source, external_id, identifiers_json, status, retrieved_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'wikidata', ?, ?, 'metadata-only', '2026-01-01', '2026-01-01')");
  for (let index = 0; index < 20000; index += 1) {
    const title = `${first[index % 20]} ${second[Math.floor(index / 20) % 20]} ${['Magazine', 'Plus', 'International', 'Extra', 'Edition'][Math.floor(index / 400) % 5]} ${index}`;
    insert.run(`wd:Q${index + 100}`, title, title.toLowerCase(), title.toLowerCase(), index % 3 === 0 ? JSON.stringify([`${first[index % 20][0]}${second[Math.floor(index / 20) % 20][0]}${index}`]) : null, index % 2 ? 'Synthetic Press' : null, index % 2 ? issnFor(index + 1) : null, 'United Kingdom', 1950 + (index % 70), index % 7 === 0 ? '2024-01' : null, `Q${index + 100}`, JSON.stringify({sitelinks: index % 40}));
  }
  for (let index = 0; index < 300; index += 1) insert.run(`wd:Q9${index + 100000}`, `Orchid Grower ${index}`, `orchid grower ${index}`, `orchid grower ${index}`, null, null, null, 'United Kingdom', 1990, null, `Q9${index + 100000}`, '{}');
  ingest.exec('COMMIT');
  const built = buildTitleDatabase(ingest, ':memory:');
  const database = new TitleDatabase(built.db);
  // A broad word returns up to 500 titles, best first, and says when there are more.
  const broad = database.search('modern', {limit: 500});
  assert.deepEqual([broad.items.length, broad.limited, new Set(broad.items.map(item => item.id)).size], [500, true, 500]);
  assert.ok(broad.items.every(item => /modern/i.test(item.title)));
  assert.equal(database.search('modern', {limit: 9999}).items.length, 500);
  assert.deepEqual([database.search('orchid', {limit: 500}).items.length, database.search('orchid', {limit: 500}).limited], [300, false]);
  assert.deepEqual([database.search('orchid', {limit: 200}).items.length, database.search('orchid', {limit: 200}).limited], [200, true]);
  assert.deepEqual([database.search('grower orchid', {limit: 500}).items.length, database.search('grower orchid', {limit: 500}).limited], [300, false]);
  const wide = timeQueries(text => database.search(text, {limit: 500}), [{kind: 'word', text: 'modern'}, {kind: 'word', text: 'weekly'}, {kind: 'prefix', text: 'm'}, {kind: 'word', text: 'magazine'}], 5);
  assert.ok(wide.overall.p95 < 100, `500-row p95 ${wide.overall.p95} ms`);
  const queries = sampleQueries(built.db, 300);
  assert.ok(queries.length >= 200);
  assert.deepEqual([...new Set(queries.map(query => query.kind))].sort(), ['alias', 'exact', 'fuzzy', 'issn', 'prefix', 'word']);
  const report = timeQueries(text => database.search(text), queries, 2);
  assert.ok(report.answered >= queries.length * 0.9, `answered ${report.answered} of ${queries.length}`);
  // Measured p95 is well under 5 ms; the bound is loose so a slow build machine does not fail it.
  assert.ok(report.overall.p95 < 50, `p95 ${report.overall.p95} ms`);
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2);
  assert.deepEqual(checkShipped(built.db).filter(check => check.failures.length), []);
});

test('Wikidata details fill empty fields, add aliases and record where each field came from', () => {
  const ingest = openCatalogueIngest();
  upsertCatalogueTitle(ingest, {source: 'wikidata', externalId: 'Q520154', title: 'Wired', identifiers: {wikidata: 'Q520154'}});
  const bind = values => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, {value}]));
  const payload = {results: {bindings: [
    bind({item: 'http://www.wikidata.org/entity/Q520154', label: 'Wired', alts: 'Wired Magazine\u001fWIRED', issns: '1059-1028|1078-3148', issnL: '1059-1028', publisher: 'Condé Nast', country: 'United States of America', language: 'English', freqAmount: '1', freqUnit: 'month', inception: '1993-01-01T00:00:00Z', website: 'https://www.wired.com/', logo: 'http://commons.wikimedia.org/wiki/Special:FilePath/Wired%20logo.svg', sitelinks: '61', classes: 'magazine|monthly magazine'}),
    bind({item: 'http://www.wikidata.org/entity/Q777', label: 'Some Website', sitelinks: '3', classes: 'website'}),
    bind({item: 'http://www.wikidata.org/entity/Q778', label: 'Paris Match', sitelinks: '30', classes: 'news magazine', ended: '2090-01-01T00:00:00Z'}),
  ]}};
  const records = parseDetailBindings(payload);
  assert.equal(records.length, 3);
  assert.deepEqual(records.map(record => applyDetail(ingest, record, '2026-12-23T00:00:00.000Z').action), ['updated', 'skipped', 'added']);
  const row = ingest.prepare("SELECT * FROM ingest_titles WHERE id='wd:Q520154'").get();
  const identifiers = JSON.parse(row.identifiers_json);
  assert.deepEqual([row.issn, row.issn_l, row.publisher, row.frequency, row.start_year, row.aliases_json], ['1059-1028', '1059-1028', 'Condé Nast', 'monthly', 1993, '["Wired Magazine"]']);
  assert.deepEqual([identifiers.website, identifiers.logo, identifiers.sitelinks], ['https://www.wired.com/', 'Wired logo.svg', 61]);
  assert.deepEqual(identifiers.provenance, {issn: 'wikidata:P236', issn_l: 'wikidata:P7363', publisher: 'wikidata:P123', country: 'wikidata:P495', language: 'wikidata:P407', frequency: 'wikidata:P2896', start_year: 'wikidata:P571', cover_start: 'wikidata:P571', aliases: 'wikidata:altLabel', website: 'wikidata:P856', logo: 'wikidata:P154'});
  assert.equal(ingest.prepare("SELECT COUNT(*) AS n FROM ingest_titles").get().n, 2);
  assert.match(detailQuery(['Q1', 'bad', 'Q2']), /VALUES \?item \{ wd:Q1 wd:Q2 \}/);
  assert.deepEqual([frequencyFrom('1', 'week'), frequencyFrom('2', 'month'), frequencyFrom('1', 'year'), frequencyFrom('x', 'week')], ['weekly', 'bimonthly', 'annual', null]);
});

test('clean merges empty duplicates, keeps distinct titles, marks junk and passes the integrity checks', () => {
  const ingest = openCatalogueIngest();
  seed(ingest);
  upsertCatalogueTitle(ingest, {source: 'publisher-adapter', externalId: 'natgeo', title: 'National Geographic'});
  upsertCatalogueTitle(ingest, {source: 'wikidata', externalId: 'Q99', title: 'Daily Evening Zeitung', identifiers: {wikidata: 'Q99', wikidataClass: 'periodical'}});
  const counts = clean(ingest, '2026-12-23T00:00:00.000Z');
  assert.equal(counts.merged, 1);
  assert.equal(counts.junk, 2);
  assert.equal(ingest.prepare("SELECT COUNT(*) AS n FROM ingest_titles WHERE title_norm='national geographic'").get().n, 1);
  assert.equal(ingest.prepare("SELECT COUNT(*) AS n FROM ingest_titles WHERE title_norm='der spiegel'").get().n, 2, 'titles with different facts stay separate');
  assert.equal(ingest.prepare("SELECT COUNT(*) AS n FROM ingest_titles WHERE title_norm='wired'").get().n, 2);
  const keeper = JSON.parse(ingest.prepare("SELECT identifiers_json FROM ingest_titles WHERE title_norm='national geographic'").get().identifiers_json);
  assert.deepEqual(keeper.merged, ['pub:natgeo']);
  assert.equal(keeper.provenance.issn, 'wikidata');
  assert.equal(ingest.prepare("SELECT title_id FROM ingest_aliases WHERE source='publisher-adapter'").get().title_id, 'wd:Q1');
  assert.deepEqual(checkIngest(ingest).filter(check => check.failures.length), []);
  ingest.exec("UPDATE ingest_titles SET issn='1234-5678' WHERE id='wd:Q6'");
  ingest.exec("INSERT INTO ingest_aliases (source, external_id, title_id) VALUES ('wikidata', 'Q404', 'wd:Q404')");
  ingest.exec("UPDATE ingest_titles SET start_year=3000 WHERE id='wd:Q3'");
  assert.deepEqual(checkIngest(ingest).filter(check => check.failures.length).map(check => check.name), ['ISSN check digits', 'year ranges', 'every alias points at a title']);
});

test('coverage counts titles, ISSNs and short names', () => {
  const ingest = openCatalogueIngest();
  seed(ingest);
  const result = measureCoverage(shipped(ingest), {titles: [{title: 'Wired', issn: '1059-1028'}, {title: 'The National Geographic Magazine'}, {title: 'Paris Match', issn: '0397-1635'}], shortNames: [{query: 'Nat Geo', title: 'National Geographic'}, {query: 'HBR', title: 'Harvard Business Review'}]});
  assert.deepEqual([result.byTitle, result.byIssn, result.issnListed, result.byShortName, result.missedTitles, result.missedShortNames], [2, 1, 2, 1, ['Paris Match (undefined)'], ['HBR -> Harvard Business Review']]);
});

test('requests carry a generic client name and back off on 429', async () => {
  const seen = [];
  const waits = [];
  const fetcher = async (url, options) => {
    seen.push(options.headers['User-Agent']);
    if (seen.length === 1) return new Response('slow down', {status: 429, headers: {'retry-after': '2'}});
    return new Response('{"ok":true}', {status: 200});
  };
  assert.deepEqual(await politeJson('https://example.invalid/', {fetcher, pause: async ms => { waits.push(ms); }}), {ok: true});
  assert.deepEqual(waits, [2000]);
  assert.deepEqual(seen, [ENRICH_USER_AGENT, ENRICH_USER_AGENT]);
  assert.doesNotMatch(ENRICH_USER_AGENT, /magarr|@|http/i);
});
