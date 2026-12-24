import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {openCatalogueIngest, upsertCatalogueTitle} from '../scripts/catalogue-ingest.mjs';
import {clean} from '../scripts/catalogue-enrich.mjs';
import {applyWorld, factsQuery, fetchWorld, recordFromFacts} from '../scripts/catalogue-world.mjs';
import {applyLibrary, marcCountry, parseMarc, readLibrary} from '../scripts/catalogue-library.mjs';
import {applyLists, fetchLists, listNames, LISTS_SQL} from '../scripts/catalogue-lists.mjs';

const fact = (kind, value, lang = '') => ({kind, value, lang});
const uri = value => ({type: 'uri', value: `http://www.wikidata.org/entity/${value}`});
const literal = (value, lang) => ({type: 'literal', value, ...(lang ? {'xml:lang': lang} : {})});
const answer = rows => ({results: {bindings: rows}});

test('a magazine with no Latin-script name is kept, under its own name', () => {
  const record = recordFromFacts('Q1', [fact('label', 'நக்கீரன்', 'ta'), fact('class', 'magazine', 'en'), fact('code', 'ta'), fact('language', 'Tamil', 'en'), fact('country', 'India', 'en')], {sitelinks: 1});
  assert.equal(record.title, 'நக்கீரன்');
  assert.equal(record.language, 'Tamil');
});

test('the name in the language of the magazine becomes an alias', () => {
  const byLanguage = recordFromFacts('Q2', [fact('label', 'Sanlian Lifeweek', 'en'), fact('label', '三联生活周刊', 'zh-hans'), fact('label', 'Sanlian-Magazin', 'de'), fact('class', 'magazine', 'en'), fact('code', 'zh')], {sitelinks: 2});
  assert.equal(byLanguage.title, 'Sanlian Lifeweek');
  assert.deepEqual(byLanguage.aliases, ['三联生活周刊']);
  const byCountry = recordFromFacts('Q3', [fact('label', 'Shūkan Bunshun', 'en'), fact('label', '週刊文春', 'ja'), fact('class', 'magazine', 'en'), fact('country', 'Japan', 'en')], {sitelinks: 2});
  assert.deepEqual(byCountry.aliases, ['週刊文春']);
});

test('single comics, newsletters and items nothing is known about are left out', () => {
  assert.equal(recordFromFacts('Q4', [fact('label', 'Hero No. 4', 'en'), fact('class', 'comic book issue', 'en')], {sitelinks: 3}).skip, 'single-issue');
  assert.equal(recordFromFacts('Q5', [fact('label', 'Stub', 'en'), fact('class', 'magazine', 'en')]).skip, 'too-little-known');
  assert.equal(recordFromFacts('Q6', [fact('label', 'Village Notes', 'en'), fact('class', 'newsletter', 'en'), fact('country', 'France', 'en')]).skip, 'not-a-magazine');
  assert.equal(recordFromFacts('Q9', [fact('label', 'mBio', 'en'), fact('class', 'scientific journal', 'en'), fact('class', 'periodical', 'en')], {origin: 'periodical', sitelinks: 2}).skip, 'not-a-magazine');
  assert.equal(recordFromFacts('Q12', [fact('label', 'Droga (czasopismo)', 'pl'), fact('class', 'periodical', 'en'), fact('code', 'pl')], {origin: 'periodical', sitelinks: 1, filed: true}).title, 'Droga');
  const paper = [fact('label', 'HVG', 'en'), fact('class', 'weekly newspaper', 'en'), fact('country', 'Hungary', 'en')];
  assert.equal(recordFromFacts('Q14', paper, {origin: 'wikipedia', sitelinks: 2, filed: true, trusted: true}).title, 'HVG');
  assert.equal(recordFromFacts('Q14', paper, {origin: 'wikipedia', sitelinks: 2, filed: true}).skip, 'not-a-magazine');
  assert.equal(recordFromFacts('Q15', [...paper, fact('class', 'daily newspaper', 'en')].filter(item => item.value !== 'weekly newspaper'), {origin: 'wikipedia', sitelinks: 2, filed: true, trusted: true}).skip, 'not-a-magazine');
  assert.equal(recordFromFacts('Q13', [fact('label', 'The Ocilla Star', 'en'), fact('class', 'periodical', 'en')], {origin: 'periodical', sitelinks: 1}).skip, 'unclear-periodical');
  assert.equal(recordFromFacts('Q7', [fact('label', 'List of magazines in Peru', 'en')], {origin: 'wikipedia', filedUnder: 'Peru', sitelinks: 1}).skip, 'no-label');
  assert.equal(recordFromFacts('Q8', [fact('label', 'Caretas', 'en')], {origin: 'wikipedia', filedUnder: 'Peru', sitelinks: 1}).classes[0], 'magazine');
});

test('fetch reads items, country listings and facts, resumes, and apply adds the titles with their country', async () => {
  const db = openCatalogueIngest(':memory:');
  const asked = [];
  const ask = async query => {
    asked.push(query);
    if (query.includes('Q5633421')) return answer([{i: uri('Q10'), sl: literal('3')}]);
    if (query.includes('wd:Q1002697')) return answer([]);
    if (query.includes('schema:about')) return answer([{site: literal('https://en.wikipedia.org/'), title: literal('Category:Magazines by country')}]);
    if (query.includes('wdt:P297')) return answer([{i: uri('Q90'), country: literal('Kenya', 'en')}]);
    if (query.includes('mwapi')) return query.includes('by country')
      ? answer([{cat: literal('Category:Magazines by country'), title: literal('Category:Magazines published in Kenya'), ns: literal('14'), item: uri('Q90')}])
      : answer([{cat: literal('Category:Magazines published in Kenya'), title: literal('Parents'), ns: literal('0'), item: uri('Q11')}, {cat: literal('Category:Magazines published in Kenya'), title: literal('Drum'), ns: literal('0'), item: uri('Q10')}]);
    const rows = [];
    if (query.includes('wd:Q10 ') || query.includes('wd:Q10\n')) rows.push({i: uri('Q10'), k: literal('label'), v: literal('Drum East', 'en')}, {i: uri('Q10'), k: literal('class'), v: literal('magazine', 'en')});
    if (query.includes('wd:Q11')) rows.push({i: uri('Q11'), k: literal('label'), v: literal('Parents Africa', 'en')});
    return answer(rows);
  };
  const first = await fetchWorld(db, {ask, pause: 0, log: () => {}});
  assert.equal(first.waitingItems, 0);
  assert.equal(first.waitingCategories, 0);
  const before = asked.length;
  await fetchWorld(db, {ask, pause: 0, log: () => {}});
  assert.equal(asked.length, before, 'a finished run asks for nothing again');
  applyWorld(db, '2026-12-24T00:00:00.000Z');
  assert.deepEqual(db.prepare('SELECT title, country FROM ingest_titles ORDER BY title').all().map(row => ({...row})), [{title: 'Drum East', country: 'Kenya'}, {title: 'Parents Africa', country: 'Kenya'}]);
  assert.equal(JSON.parse(db.prepare("SELECT identifiers_json AS j FROM ingest_titles WHERE title='Drum East'").get().j).provenance.country, 'wikidata:wikipedia-category');
  db.close();
});

test('a failed facts query is asked again in smaller parts', async () => {
  const db = openCatalogueIngest(':memory:');
  let largest = Infinity;
  const ask = async query => {
    if (query.includes('Q5633421')) return answer(Array.from({length: 600}, (_, index) => ({i: uri(`Q${index + 1}`), sl: literal('1')})));
    if (query.includes('wd:Q1002697') || query.includes('schema:about')) return answer([]);
    const size = (/VALUES \?i \{ ([^}]*)\}/.exec(query)[1].match(/wd:/g) || []).length;
    if (size > 300) throw new Error('http_500');
    largest = size;
    return answer([]);
  };
  const result = await fetchWorld(db, {ask, pause: 0, log: () => {}});
  assert.equal(result.waitingItems, 0);
  assert.equal(largest, 300);
  assert.match(factsQuery(['Q1']), /VALUES \?i \{ wd:Q1 \}/);
  db.close();
});

const marc = ({id = '1', type = 's', fixed = '930826c19939999nr mr p       0   a0eng c', extra = ''} = {}) => `<record xmlns="http://www.loc.gov/MARC21/slim"><leader>01740ca${type} a2200481 a 4500</leader><controlfield tag="001">${id}</controlfield><controlfield tag="008">${fixed}</controlfield>${extra}</record>`;
const field = (tag, parts) => `<datafield tag="${tag}" ind1=" " ind2=" ">${Object.entries(parts).map(([code, value]) => `<subfield code="${code}">${value}</subfield>`).join('')}</datafield>`;

test('a library record is read with country, interval, publisher and original-script name', () => {
  const record = parseMarc(marc({fixed: '930826c19709999ja er p       0   b0jpn c', extra: field('245', {a: 'An an.'}) + field('880', {6: '245-01/$1', a: 'アンアン.'}) + field('260', {a: 'Tokyo', b: 'Magajin Hausu,'}) + field('650', {a: 'Fashion', v: 'Periodicals.'}) + field('022', {a: '0385-3535'})}));
  assert.equal(record.title, 'An an');
  assert.deepEqual(record.aliases, ['アンアン']);
  assert.deepEqual([record.country, record.language, record.frequency, record.publisher, record.startYear], ['Japan', 'Japanese', 'fortnightly', 'Magajin Hausu', 1970]);
  assert.equal(marcCountry('nyu'), 'United States');
  assert.equal(marcCountry('enk'), 'United Kingdom');
});

test('library records no newsstand would carry are rejected', () => {
  const popular = field('650', {a: 'Popular culture'});
  const reason = options => parseMarc(marc(options)).rejected;
  assert.equal(reason({type: 'm', extra: field('245', {a: 'A book'})}), 'not-a-periodical');
  assert.equal(reason({extra: field('245', {a: 'Journal of film'}) + popular}), 'not-newsstand');
  assert.equal(reason({extra: field('245', {a: 'Campus life'}) + field('260', {b: 'University of Lagos'}) + popular}), 'institution');
  assert.equal(reason({extra: field('245', {a: 'Soil notes'}) + field('650', {a: 'Soil mechanics'})}), 'subject');
  assert.equal(reason({fixed: '930826c19939999nr ar p       0   a0eng c', extra: field('245', {a: 'Yearly'}) + popular}), 'infrequent');
  // An interval nobody recorded is accepted from abroad, where it is common.
  assert.equal(reason({fixed: '930826c19939999nr  r p       0   a0eng c', extra: field('245', {a: 'Hints'}) + popular}), undefined);
  assert.equal(reason({fixed: '930826c19939999nyu r p       0   a0eng c', extra: field('245', {a: 'Hints'}) + popular}), 'infrequent');
  assert.equal(reason({fixed: '930826d19501960nr mr p       0   a0eng c', extra: field('245', {a: 'Old times'}) + popular}), 'long-ended');
});

test('the library file is read record by record and merged by name and country', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'magarr-library-'));
  try {
    const file = path.join(folder, 'serials.xml.gz');
    const subject = field('650', {a: 'Popular culture'});
    writeFileSync(file, gzipSync(`<collection>${marc({id: '1', extra: field('245', {a: 'Hints'}) + subject})}${marc({id: '2', extra: field('245', {a: 'City people'}) + field('260', {b: 'New Age Pub.'}) + subject})}${marc({id: '3', extra: field('245', {a: 'Bulletin'}) + subject})}</collection>`));
    const db = openCatalogueIngest(':memory:');
    upsertCatalogueTitle(db, {source: 'wikidata', externalId: 'Q20', title: 'Hints', country: 'Nigeria'});
    const counts = await readLibrary(db, file, {log: () => {}});
    assert.deepEqual([counts.read, counts.kept], [3, 2]);
    assert.deepEqual(applyLibrary(db), {merged: 1, added: 1, unclear: 0});
    assert.deepEqual(db.prepare('SELECT title, country, frequency FROM ingest_titles ORDER BY title').all().map(row => ({...row})), [{title: 'City People', country: 'Nigeria', frequency: 'monthly'}, {title: 'Hints', country: 'Nigeria', frequency: 'monthly'}]);
    db.close();
  } finally { rmSync(folder, {recursive: true, force: true}); }
});

test('names are read from bullets and table rows of a list page, up to its notes', () => {
  assert.deepEqual(listNames(`Intro with ''[[Time (magazine)|Time]]''.
== News ==
* ''[[Gatra (magazine)|Gatra]]'' – weekly
*''Warta Ekonomi''<ref name=a />
* Infobank, a business title
* {{lang|zh|三联}}
{| class="wikitable"
! Name !! Year
|-
| ''[[Intisari]]'' || 1963
|-
| 1987 || ''Not first''
|}
* [[List of newspapers in Indonesia]]
== See also ==
* [[Media of Indonesia]]`), ['Gatra', 'Warta Ekonomi', 'Infobank', '三联', 'Intisari']);
});

test('a listed name joins the magazine of that country, locates one without a country, or is added', async () => {
  const db = openCatalogueIngest(':memory:');
  upsertCatalogueTitle(db, {source: 'wikidata', externalId: 'Q30', title: 'Gatra', country: 'Indonesia'});
  upsertCatalogueTitle(db, {source: 'wikidata', externalId: 'Q31', title: 'Tempo Magazine'});
  upsertCatalogueTitle(db, {source: 'wikidata', externalId: 'Q32', title: 'Investor', country: 'Sweden'});
  const fetcher = async () => new Response(JSON.stringify({query: {pages: {1: {title: 'List of magazines in Indonesia', revisions: [{slots: {main: {'*': "* ''Gatra''\n* ''Tempo''\n* ''Investor''"}}}]}}}}));
  assert.deepEqual(await fetchLists(db, {options: {fetcher}, log: () => {}, pages: new Map([['List of magazines in Indonesia', 'Indonesia']])}), {pages: 1, names: 3});
  assert.deepEqual(applyLists(db), {known: 1, located: 1, added: 1, skipped: 0});
  assert.equal(db.prepare("SELECT country FROM ingest_titles WHERE title='Tempo Magazine'").get().country, 'Indonesia');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ingest_titles WHERE title='Investor'").get().n, 2);
  assert.deepEqual(applyLists(db), {known: 3, located: 0, added: 0, skipped: 0}, 'a second run changes nothing');
  db.close();
  assert.match(LISTS_SQL, /list_titles/);
});

test('clean gives each country and language one name', () => {
  const db = openCatalogueIngest(':memory:');
  upsertCatalogueTitle(db, {source: 'wikidata', externalId: 'Q40', title: 'Du ku', country: "People's Republic of China", language: 'Simplified Chinese'});
  clean(db);
  assert.deepEqual({...db.prepare('SELECT country, language FROM ingest_titles').get()}, {country: 'China', language: 'Chinese'});
  db.close();
});
