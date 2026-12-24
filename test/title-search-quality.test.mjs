// What a search for a magazine name must return, and in what order.
// The first part uses a small database built here. The second runs the same kind of
// search against data/title-database.sqlite when that file is present (it is only on the server).
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {buildTitleDatabase, TitleDatabase, twoEditsApart} from '../src/mainstream-database.mjs';
import {TitleAnswers} from '../src/metadata-server.mjs';
import {AddTitleSearch} from '../src/add-title-search.mjs';

// [title, details]. `links` stands for how widely read a title is: more links, earlier in the list.
const seed = [
  ['National Geographic', {aliases: ['Nat Geo', 'NatGeo'], issn: '0027-9358', publisher: 'National Geographic Partners', country: 'United States', language: 'English', frequency: 'monthly', start: 1888, links: 60}],
  ['National Geographic Kids', {country: 'United States', links: 20}],
  ['National Geographic Traveller', {country: 'United Kingdom', links: 10}],
  ['National Geographic Traveler', {country: 'United States', links: 12}],
  ['Wired', {issn: '1059-1028', publisher: 'Condé Nast', country: 'United States', start: 1993, links: 50}],
  ['Wired UK', {country: 'United Kingdom', start: 2009, links: 15}],
  ['Vogue', {aliases: ['Vogue USA', 'American Vogue'], issn: '0042-8000', country: 'United States', links: 55}],
  ['British Vogue', {aliases: ['Vogue UK'], issn: '0262-2130', country: 'United Kingdom', links: 30}],
  ['Vogue Ukraine', {country: 'Ukraine', links: 8}],
  ['Vog Volapuka', {links: 1}],
  ['Der Spiegel', {publisher: 'Spiegel-Verlag', country: 'Germany', issn: '0038-7452', links: 58}],
  ['Der Spiegel', {start: 1828, end: '1852-01'}],
  ['Spiegel der Historie', {}],
  ['Frau im Spiegel', {country: 'Germany', links: 6}],
  ['Eulenspiegel', {country: 'Germany', links: 9}],
  ['Car and Driver', {issn: '0008-6002', country: 'United States', links: 30}],
  ['Car', {aliases: ['Car Magazine'], country: 'United Kingdom', links: 25}],
  ['Classic Cars', {country: 'United Kingdom', links: 10}],
  ['Cars and Trucks', {links: 2}],
  ['CarStage', {country: 'Japan', links: 3}],
  ['Car Sensor', {country: 'Japan', links: 4}],
  ['Carn', {country: 'United Kingdom', links: 5}],
  ["c't", {aliases: ['Magazin für Computertechnik'], publisher: 'Heise', country: 'Germany', links: 30}],
  ['Communications Today', {links: 40}],
  ['Čtenář', {country: 'Czech Republic', links: 5}],
  ['The Economist', {aliases: ['Economist'], issn: '0013-0613', publisher: 'The Economist Group', country: 'United Kingdom', frequency: 'weekly', start: 1843, links: 60}],
  ['Weekly Economist', {country: 'Japan', links: 5}],
  ['Flower Magazine', {country: 'United States', start: 2007, links: 2}],
  ['Flowers', {country: 'Japan', links: 9}],
  ['Flower and Garden', {issn: '0891-9534', links: 6}],
  ['Gold Flower', {}],
  ['Mayflower Quarterly', {links: 1}],
  ['PC Gamer', {country: 'United Kingdom', publisher: 'Future', links: 30}],
  ['PC Gamer', {country: 'United States', links: 20}],
  ['PC Gamer', {country: 'Taiwan', start: 1991, end: '2009-01'}],
  ['Popular Mechanics', {aliases: ['PopMech'], country: 'United States', issn: '0032-4558', links: 40}],
  ['Popular Science', {country: 'United States', links: 41}],
  ['Better Homes and Gardens', {country: 'United States', links: 30}],
  ['Bar Hill Guide', {}],
  ['Harvard Business Review', {country: 'United States', links: 35}],
  ['Science & Vie', {publisher: 'Reworld Media', country: 'France', links: 20}],
  ['Le Point', {country: 'France', links: 25}],
  ['The Point', {country: 'United States', links: 30}],
  ["Reader's Digest", {country: 'United States', links: 45}],
  ["Men's Health", {country: 'United States', links: 35}],
  ['Rolling Stone', {country: 'United States', issn: '0035-791X', links: 50}],
  ['The New Yorker', {country: 'United States', issn: '0028-792X', links: 55}],
  ['International Affairs', {country: 'United Kingdom', links: 10}],
  ['Top Gear', {country: 'United Kingdom', start: 1993, end: '2016-01', links: 20}],
  ['Top Gear Australia', {country: 'Australia', links: 4}],
  ['Bon Appétit', {publisher: 'Condé Nast', links: 20}],
  ['Огонёк', {aliases: ['Ogoniok', 'Ogonek'], country: 'Russia', links: 22}],
  ['週刊ベースボール', {country: 'Japan', links: 6}],
  ["BBC Gardeners' World", {country: 'United Kingdom', links: 15}],
  ['Garden & Gun', {country: 'United States', links: 12}],
  ['The Garden', {country: 'United Kingdom', issn: '0308-5457', links: 14}],
  ['Time', {aliases: ['Time Magazine'], country: 'United States', issn: '0040-781X', links: 60}],
  ['Time Out', {country: 'United Kingdom', links: 30}],
  ['The Times Literary Supplement', {aliases: ['TLS'], country: 'United Kingdom', links: 28}],
];

function database() {
  const ingest = new DatabaseSync(':memory:');
  ingest.exec('CREATE TABLE ingest_titles (id TEXT PRIMARY KEY, title TEXT, aliases_json TEXT, publisher TEXT, issn TEXT, issn_l TEXT, language TEXT, country TEXT, frequency TEXT, start_year INTEGER, cover_end TEXT, identifiers_json TEXT)');
  const insert = ingest.prepare('INSERT INTO ingest_titles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  seed.forEach(([title, extra], index) => insert.run(`wd:Q${index + 1}`, title, extra.aliases ? JSON.stringify(extra.aliases) : null, extra.publisher ?? null, extra.issn ?? null, null, extra.language ?? null, extra.country ?? null, extra.frequency ?? null, extra.start ?? null, extra.end ?? null, JSON.stringify({sitelinks: extra.links || 0})));
  const built = new TitleDatabase(buildTitleDatabase(ingest, ':memory:', {builtAt: '2026-12-01T00:00:00.000Z'}).db);
  ingest.close();
  return built;
}

const label = item => item.title + (item.country ? ` (${item.country})` : '') + (item.lastYear ? ` †${item.lastYear}` : '');

// query -> the first results, in order. A trailing '…' allows more results after those named.
const expected = [
  // The name itself, with or without its article, "Magazine", accents, case or punctuation.
  ['national geographic', ['National Geographic (United States)', 'National Geographic Kids (United States)', 'National Geographic Traveler (United States)', 'National Geographic Traveller (United Kingdom)']],
  ['NATIONAL GEOGRAPHIC MAGAZINE', ['National Geographic (United States)']],
  ['the national geographic', ['National Geographic (United States)']],
  ['economist', ['The Economist (United Kingdom)', 'Weekly Economist (Japan)']],
  ['the economist', ['The Economist (United Kingdom)']],
  ['new yorker', ['The New Yorker (United States)']],
  ['bon appetit', ['Bon Appétit']],
  ['readers digest', ["Reader's Digest (United States)"]],
  ["reader's digest", ["Reader's Digest (United States)"]],
  ['mens health', ["Men's Health (United States)"]],
  ['ogonek', ['Огонёк (Russia)']],
  ['огонек', ['Огонёк (Russia)']],
  ['週刊', ['週刊ベースボール (Japan)']],
  // The name as typed comes before the same name with another article.
  ['le point', ['Le Point (France)', 'The Point (United States)']],
  ['the point', ['The Point (United States)', 'Le Point (France)']],
  // "&", "and", "et" and no conjunction at all are one name.
  ['science et vie', ['Science & Vie (France)']],
  ['science and vie', ['Science & Vie (France)']],
  ['car & driver', ['Car and Driver (United States)']],
  ['car driver', ['Car and Driver (United States)']],
  ['garden and gun', ['Garden & Gun (United States)']],
  // Typed without spaces, and short names.
  ['pcgamer', ['PC Gamer (United Kingdom)', 'PC Gamer (United States)', 'PC Gamer (Taiwan) †2009']],
  ['newyorker', ['The New Yorker (United States)']],
  ['topgear', ['Top Gear (United Kingdom) †2016', 'Top Gear Australia (Australia)']],
  ['natgeo', ['National Geographic (United States)']],
  ['nat geo', ['National Geographic (United States)', '…']],
  ['popmech', ['Popular Mechanics (United States)']],
  ['tls', ['The Times Literary Supplement (United Kingdom)']],
  ['bhg', ['Better Homes and Gardens (United States)', 'Bar Hill Guide']],
  ['hbr', ['Harvard Business Review (United States)']],
  ['vogue uk', ['British Vogue (United Kingdom)', 'Vogue Ukraine (Ukraine)']],
  // An ISSN, with or without the hyphen or the word.
  ['0013-0613', ['The Economist (United Kingdom)']],
  ['00130613', ['The Economist (United Kingdom)']],
  ['ISSN 0013-0613', ['The Economist (United Kingdom)']],
  ['issn: 0027-9358', ['National Geographic (United States)']],
  // The most-read edition first, a title that has ended last.
  ['pc gamer', ['PC Gamer (United Kingdom)', 'PC Gamer (United States)', 'PC Gamer (Taiwan) †2009']],
  ['der spiegel', ['Der Spiegel (Germany)', 'Der Spiegel †1852', 'Spiegel der Historie']],
  ['spiegel', ['Der Spiegel (Germany)', 'Der Spiegel †1852', 'Spiegel der Historie', 'Frau im Spiegel (Germany)', 'Eulenspiegel (Germany)']],
  ['vogue', ['Vogue (United States)', 'Vogue Ukraine (Ukraine)', 'British Vogue (United Kingdom)']],
  // Typed halfway: the well-known title comes before the little-known one whose first word is "Vog".
  ['vog', ['Vogue (United States)', 'Vog Volapuka', 'Vogue Ukraine (Ukraine)', 'British Vogue (United Kingdom)']],
  ['wired', ['Wired (United States)', 'Wired UK (United Kingdom)']],
  ['time', ['Time (United States)', 'Time Out (United Kingdom)', 'The Times Literary Supplement (United Kingdom)']],
  // One word: the title that starts with it, then titles with the word, then words that start with or hold it.
  ['flower', ['Flower Magazine (United States)', 'Flower and Garden', 'Flowers (Japan)', 'Gold Flower', 'Mayflower Quarterly']],
  ['flowers', ['Flowers (Japan)', 'Flower and Garden', 'Flower Magazine (United States)', 'Gold Flower']],
  ['car', ['Car (United Kingdom)', 'Car and Driver (United States)', 'Car Sensor (Japan)', 'Classic Cars (United Kingdom)', 'Cars and Trucks', 'Carn (United Kingdom)', 'CarStage (Japan)']],
  ['cars', ['Cars and Trucks', 'Car and Driver (United States)', 'Car (United Kingdom)', 'Classic Cars (United Kingdom)', 'Car Sensor (Japan)', 'CarStage (Japan)']],
  ['garden', ['The Garden (United Kingdom)', 'Garden & Gun (United States)', 'Better Homes and Gardens (United States)', 'Flower and Garden', "BBC Gardeners' World (United Kingdom)"]],
  // A single letter is a whole word, not the start of any word.
  ["c't", ["c't (Germany)"]],
  ['ct', ["c't (Germany)", 'Čtenář (Czech Republic)']],
  // While typing.
  ['nat', ['National Geographic (United States)', '…']],
  ['national g', ['National Geographic (United States)', 'National Geographic Kids (United States)', '…']],
  ['rolling st', ['Rolling Stone (United States)']],
  // Misspellings: one letter, two letters in a long word, a plural, a short form.
  ['wierd', ['Wired (United States)', 'Wired UK (United Kingdom)']],
  ['ecnomist', ['The Economist (United Kingdom)', 'Weekly Economist (Japan)']],
  ['gardners world', ["BBC Gardeners' World (United Kingdom)"]],
  ['national geografic', ['National Geographic (United States)', '…']],
  ['popular mechanix', ['Popular Mechanics (United States)']],
  ['rolling stones', ['Rolling Stone (United States)']],
  ['natl geographic', ['National Geographic (United States)', '…']],
  ['intl affairs', ['International Affairs (United Kingdom)']],
  // A named edition: that country's title first, the others after it.
  ['pc gamer us', ['PC Gamer (United States)', 'PC Gamer (United Kingdom)', 'PC Gamer (Taiwan) †2009']],
  ['pc gamer uk', ['PC Gamer (United Kingdom)', 'PC Gamer (United States)', 'PC Gamer (Taiwan) †2009']],
  ['wired japan', ['Wired (United States)', 'Wired UK (United Kingdom)']],
  ['national geographic traveller', ['National Geographic Traveller (United Kingdom)']],
  ['national geographic traveler uk', ['National Geographic Traveler (United States)']],
  // Nothing like it.
  ['zzzzqqqq', []],
  ['qq', []],
];

test('each search lists the expected titles first', () => {
  const titles = database();
  const wrong = [];
  for (const [query, wanted] of expected) {
    const found = titles.search(query, {limit: 50}).items.map(label);
    const open = wanted.at(-1) === '…';
    const first = open ? wanted.slice(0, -1) : wanted;
    const got = open ? found.slice(0, first.length) : found;
    try { assert.deepEqual(got, first); } catch { wrong.push(`${query}: ${JSON.stringify(found.slice(0, Math.max(8, first.length)))}`); }
  }
  assert.deepEqual(wrong, []);
  titles.close();
});

test('the kind of match is reported, and a correction is never mixed into real matches', () => {
  const titles = database();
  const kinds = query => titles.search(query).items.map(item => item.match);
  assert.deepEqual(kinds('wired'), ['exact', 'prefix']);
  assert.deepEqual(kinds('natgeo'), ['alias']);
  assert.deepEqual(kinds('bhg'), ['alias-word', 'alias-word']);
  assert.deepEqual(kinds('wierd'), ['fuzzy', 'fuzzy']);
  assert.deepEqual(kinds('pc gamer us'), ['fuzzy', 'fuzzy', 'fuzzy']);
  assert.deepEqual([...new Set(kinds('flower'))], ['exact', 'prefix', 'word']);
  assert.equal(titles.search('car', {limit: 2}).limited, true);
  assert.equal(titles.search('car', {limit: 2}).items.length, 2);
  titles.close();
});

test('two-edit comparison is bounded', () => {
  assert.ok(twoEditsApart('geografic', 'geographic'));
  assert.ok(twoEditsApart('mechanix', 'mechanics'));
  assert.ok(twoEditsApart('wired', 'wierd'));
  assert.ok(!twoEditsApart('wired', 'wired'));
  assert.ok(!twoEditsApart('mechanix', 'mechanical'));
  assert.ok(!twoEditsApart('garden', 'guardians'));
});

// What Add New shows is the server's answer after the app has merged and ranked it.
async function shown(titles, query) {
  const answers = new TitleAnswers({titles: () => titles});
  const app = new AddTitleSearch({titleDatabase: null, titleCovers: null, metadataServer: {available: () => true, searchTitles: async (text, {limit}) => JSON.parse(answers.find(text, limit).json.toString())}});
  return (await app.first({query})).items;
}

test('Add New keeps every title the server matched, in the server\'s order of kinds', async () => {
  const titles = database();
  const names = async query => (await shown(titles, query)).map(label);
  // Found by ISSN, by a name without its spaces, by a short name, by "et" for "&": none of these is in the title text.
  assert.deepEqual(await names('0013-0613'), ['The Economist (United Kingdom)']);
  assert.deepEqual(await names('pcgamer'), ['PC Gamer (United Kingdom)', 'PC Gamer (United States)', 'PC Gamer (Taiwan) †2009']);
  assert.deepEqual(await names('natgeo'), ['National Geographic (United States)']);
  assert.deepEqual(await names('science et vie'), ['Science & Vie (France)']);
  assert.deepEqual(await names('readers digest'), ["Reader's Digest (United States)"]);
  assert.deepEqual(await names('bhg'), ['Better Homes and Gardens (United States)', 'Bar Hill Guide']);
  // The magazine called Der Spiegel comes before a title that merely starts with the word.
  assert.deepEqual((await names('spiegel')).slice(0, 3), ['Der Spiegel (Germany)', 'Der Spiegel †1852', 'Spiegel der Historie']);
  assert.deepEqual(await names('vogue uk'), ['British Vogue (United Kingdom)', 'Vogue Ukraine (Ukraine)']);
  // The order the server gave is kept: the app does not put the title whose first word is "Vog" back on top.
  assert.deepEqual((await names('vog')).slice(0, 2), ['Vogue (United States)', 'Vog Volapuka']);
  assert.deepEqual((await names('ct')).slice(0, 1), ["c't (Germany)"]);
  // A correction is marked as one.
  assert.deepEqual((await shown(titles, 'wierd')).map(item => item.relevance), ['close', 'close']);
  titles.close();
});

test('titles with one name stay apart when their details differ, and a title still published is not shown as ended', async () => {
  const titles = database();
  const spiegel = await shown(titles, 'der spiegel');
  assert.deepEqual(spiegel.slice(0, 2).map(item => [item.title, item.lastYear ?? null, item.stillPublished ?? null]), [['Der Spiegel', null, null], ['Der Spiegel', 1852, false]]);
  const gamer = await shown(titles, 'pc gamer');
  assert.deepEqual(gamer.map(item => item.country), ['United Kingdom', 'United States', 'Taiwan']);
  assert.equal(new Set(gamer.map(item => item.id)).size, 3);
  titles.close();
  // A second record that says nothing new is the same magazine; one that says something else is not.
  const rows = [{id: 'a', title: 'Linux Format', country: 'United Kingdom', language: 'English', issn: '1470-4234', match: 'exact'}, {id: 'b', title: 'Linux Format', language: 'en', match: 'exact'}, {id: 'c', title: 'The Express', publisher: 'Associated Press', match: 'exact'}, {id: 'd', title: 'Express', country: 'New Zealand', match: 'exact'}];
  const app = new AddTitleSearch({titleDatabase: null, titleCovers: null, metadataServer: {available: () => true, searchTitles: async query => ({items: rows.filter(row => row.title.toLowerCase().includes(query.replace('the ', '')))})}});
  assert.deepEqual((await app.first({query: 'linux format'})).items.map(item => [item.title, item.country]), [['Linux Format', 'United Kingdom']]);
  assert.deepEqual((await app.first({query: 'express'})).items.map(item => [item.title, item.country || '', item.publisher]), [['The Express', '', 'Associated Press'], ['Express', 'New Zealand', '']]);
  // Another source describing the same magazine is merged into the best-ranked record.
  const both = new AddTitleSearch({titleDatabase: null, titleCovers: null, fetchCatalogue: async () => ({ok: false}), metadataServer: {available: () => true, searchTitles: async () => ({items: rows.slice(0, 2)})}, publicationDiscovery: {search: async () => ({items: [{id: 'p', title: 'Linux Format', source: 'Pocketmags', coverUrl: 'https://covers.example/lf.jpg', language: 'en'}]})}});
  const merged = (await both.search({query: 'linux format'})).items;
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].sources, ['Magarr server', 'Pocketmags']);
  assert.equal(merged[0].coverUrl, 'https://covers.example/lf.jpg');
});

// The real database is only on the server and on the PC that builds it.
const real = new URL('../data/title-database.sqlite', import.meta.url);
test('well-known names are first on the full database, and a search stays fast', {skip: !existsSync(real)}, () => {
  const titles = TitleDatabase.inMemory(readFileSync(real));
  titles.warm();
  // query -> a title that must be among the first three results.
  const known = [
    ['national geographic', 'National Geographic'], ['natgeo', 'National Geographic'], ['nationalgeographic', 'National Geographic'], ['national geografic', 'National Geographic'],
    ['the economist', 'The Economist'], ['economist', 'The Economist'], ['0013-0613', 'The Economist'], ['issn 0013-0613', 'The Economist'], ['ecnomist', 'The Economist'],
    ['wired', 'Wired'], ['wierd', 'Wired'], ['vogue', 'Vogue'], ['vouge', 'Vogue'], ['vogue uk', 'British Vogue'], ['time', 'Time'], ['time magazine', 'Time'],
    ['der spiegel', 'Der Spiegel'], ['spiegel', 'Der Spiegel'], ['speigel', 'Der Spiegel'], ['new yorker', 'The New Yorker'], ['newyorker', 'The New Yorker'],
    ['pc gamer', 'PC Gamer'], ['pcgamer', 'PC Gamer'], ['pc gamer uk', 'PC Gamer UK'], ['pc gamer us', 'PC Gamer'], ['car and driver', 'Car and Driver'], ['car & driver', 'Car and Driver'],
    ['popular mechanics', 'Popular Mechanics'], ['popular mechanix', 'Popular Mechanics'], ['popsci', 'Popular Science'], ['readers digest', "Reader's Digest"], ['mens health', "Men's Health"],
    ['science et vie', 'Science & Vie'], ['bon appetit', 'Bon Appétit'], ['paris match', 'Paris Match'], ['stern', 'Stern'], ['hola', '¡Hola!'], ['le monde diplomatique', 'Le Monde diplomatique'],
    ["c't", 'c’t'], ['ct', 'c’t'], ['linux format', 'Linux Format'], ['edge', 'Edge'], ['nme', 'NME'], ['new musical express', 'NME'], ['rolling stone', 'Rolling Stone'], ['rolling stones', 'Rolling Stone'],
    ['cosmo', 'Cosmopolitan'], ['gq', 'GQ'], ['esquire', 'Esquire'], ['vanity fair', 'Vanity Fair'], ['atlantic monthly', 'The Atlantic'], ['harpers bazaar', "Harper's Bazaar"],
    ['new scientist', 'New Scientist'], ['scientific american', 'Scientific American'], ['sci am', 'Scientific American'], ['nature', 'Nature'], ['country life', 'Country Life'],
    ['house and garden', 'House & Garden'], ['better homes and gardens', 'Better Homes and Gardens'], ['bhg', 'Better Homes and Gardens'], ['hbr', 'Harvard Business Review'],
    ['sight and sound', 'Sight & Sound'], ['private eye', 'Private Eye'], ['the spectator', 'The Spectator'], ['newsweek', 'Newsweek'], ['forbes', 'Forbes'], ['sports illustrated', 'Sports Illustrated'],
    ['fourfourtwo', 'FourFourTwo'], ['runners world', "Runner's World"], ['autocar', 'Autocar'], ['auto motor und sport', 'Auto motor und sport'], ['macworld', 'Macworld'], ['pcworld', 'PC World'],
    ['zzap!64', 'Zzap!64'], ['2000ad', '2000 AD'], ['ogonek', 'Ogoniok'], ['vokrug sveta', 'Vokrug sveta'], ['burda style', 'Burda Style'], ['muy interesante', 'Muy Interesante'],
    ['jama', 'The Journal of the American Medical Association'], ['the lancet', 'The Lancet'], ['natl geographic', 'National Geographic'], ['gardners world', "Gardeners' World"],
  ];
  const fold = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const missed = [];
  for (const [query, title] of known) {
    const first = titles.search(query, {limit: 25}).items.slice(0, 3).map(item => item.title);
    if (!first.some(name => fold(name) === fold(title))) missed.push(`${query}: ${JSON.stringify(first)}`);
  }
  // The database content belongs to its own build; a few names may leave it without the search being wrong.
  assert.ok(missed.length <= 4, missed.join('\n'));
  // One word about a subject lists what the database holds, not one title.
  for (const [word, least] of [['flower', 5], ['garden', 30], ['cars', 30], ['music', 200]]) assert.ok(titles.search(word, {limit: 500}).items.length >= least, word);
  assert.ok(titles.search("c't", {limit: 500}).items.length < 20);
  const times = [];
  for (let round = 0; round < 3; round += 1) for (const [query] of known) { const start = performance.now(); titles.search(query, {limit: 500}); times.push(performance.now() - start); }
  times.sort((a, b) => a - b);
  assert.ok(times[Math.floor(times.length * 0.5)] < 15, `p50 ${times[Math.floor(times.length * 0.5)]}`);
  assert.ok(times[Math.floor(times.length * 0.95)] < 60, `p95 ${times[Math.floor(times.length * 0.95)]}`);
  titles.close();
});
