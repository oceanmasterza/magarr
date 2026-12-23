import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
  HISTORY_EXTRA_ALIAS,
  MYSQL_KEYS,
  MYSQL_SCHEMA,
  SEARCH_LIMIT,
  SUPPLEMENTS,
  applySupplements,
  archiveIssueRows,
  mergeIssues,
  missingMysqlKeys,
  openDatabase,
  recordsPhp,
  replaceAll,
  rowsFromCatalogue,
  searchDatabase,
  searchPublications,
} from '../src/mainstream-database.mjs';

const read = file => readFile(new URL(file, import.meta.url), 'utf8');

function publication(id, title, publisher = null, aliases = []) {
  return {
    id,
    title,
    publisher,
    title_search: [title, ...aliases].join('\n').toLowerCase(),
    aliases_json: aliases.length ? JSON.stringify(aliases) : null,
    source: 'mainstream',
  };
}

test('title search is a case-insensitive substring, capped at 200, ranked, with the public item shape', () => {
  const rows = [];
  for (let index = 1; index <= SEARCH_LIMIT + 10; index += 1) {
    rows.push(publication(`flower-${String(index).padStart(2, '0')}`, `Flower ${String(index).padStart(2, '0')}`, index === 1 ? null : 'Example Press'));
  }
  rows.push(publication('percent', '100% Monthly'));
  rows.push(publication('gamer', 'PC Gamer', 'Future', ['Personal Computer Gamer']));
  const found = searchPublications(rows, '  FLOWER ');
  assert.equal(found.query, 'FLOWER');
  // The hosted endpoint and this module share one cap; the app asks for up to 500 titles per search.
  assert.equal(SEARCH_LIMIT, 200);
  assert.equal(found.total, SEARCH_LIMIT + 10);
  assert.equal(found.items.length, SEARCH_LIMIT);
  assert.deepEqual(found.items[0], {id: 'flower-01', title: 'Flower 01', publisher: null, source: 'mainstream', aliases: []});
  assert.deepEqual(Object.keys(found.items[0]), ['id', 'title', 'publisher', 'source', 'aliases']);
  // An exact title outranks titles that start with the words; alias and inner matches follow and fall past the cap here.
  rows.push(publication('exact', 'Flower'), publication('alias', 'Bloom', null, ['Flower']), publication('inner', 'A Flower Review'));
  const ranked = searchPublications(rows, 'flower');
  assert.deepEqual(ranked.items.slice(0, 3).map(item => item.id), ['exact', 'flower-01', 'flower-02']);
  assert.equal(ranked.items.some(item => item.id === 'inner' || item.id === 'alias'), false);
  assert.deepEqual(searchPublications(rows, 'bloom').items, [{id: 'alias', title: 'Bloom', publisher: null, source: 'mainstream', aliases: ['Flower']}]);
  assert.equal(ranked.total, SEARCH_LIMIT + 13);
  assert.equal(searchPublications(rows, 'gamer').items[0].title, 'PC Gamer');
  assert.deepEqual(searchPublications(rows, '%').items.map(item => item.id), ['percent']);
  assert.deepEqual(searchPublications(rows, '   '), {query: '', total: 0, items: []});
  assert.equal(searchPublications(rows, 'q'.repeat(250)).query.length, 200);
});

test('sqlite search matches the same titles and keeps literal percent signs', () => {
  const bundle = rowsFromCatalogue({
    schemaVersion: 1,
    format: 'magarr-catalogue',
    publications: [
      {id: 'percent', document: {title: '100% Monthly', publisher: null}},
      {id: 'gamer', document: {title: 'PC Gamer', publisher: 'Future', aliases: ['Personal Computer Gamer']}},
      {id: 'plain', document: {title: 'Plain Journal'}},
    ],
    editions: [
      {id: 'percent-en', document: {publicationId: 'percent', label: 'English', language: 'en'}},
      {id: 'gamer-en', document: {publicationId: 'gamer', label: 'UK', language: 'en', market: 'GB'}},
      {id: 'plain-en', document: {publicationId: 'plain', label: 'English', language: 'en'}},
    ],
    issues: [
      {id: 'percent-1', document: {editionId: 'percent-en', coverLabel: 'January 2024', coverDate: '2024-01', datePrecision: 'month', kind: 'regular', status: 'publisher-metadata'}},
      {id: 'gamer-1', document: {editionId: 'gamer-en', coverLabel: 'March 2025', coverDate: '2025-03', datePrecision: 'month', kind: 'regular', status: 'mainstream-seed'}},
    ],
  });
  const db = openDatabase(':memory:');
  try {
    replaceAll(db, bundle);
    replaceAll(db, bundle);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM publications').get().total, 3);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM issues').get().total, 2);
    const memory = searchPublications(bundle.publications, 'Gamer');
    assert.deepEqual(searchDatabase(db, 'Gamer'), memory);
    assert.deepEqual(searchDatabase(db, '%').items.map(item => item.title), ['100% Monthly']);
    assert.equal(searchDatabase(db, '').total, 0);
    assert.equal(db.prepare("SELECT publisher FROM publications WHERE id = 'plain'").get().publisher, null);
  } finally {
    db.close();
  }
});

test('mainstream seed searches real titles and publisher supplements stay tied to source text', async () => {
  const catalogue = JSON.parse(await read('../site/catalogue/mainstream-v1.json'));
  const bundle = rowsFromCatalogue(catalogue);
  assert.equal(bundle.publications.length, 6);
  assert.ok(bundle.editions.length >= 6);
  assert.ok(bundle.issues.length >= 219);
  assert.equal(searchPublications(bundle.publications, 'flower').total, 0);
  const [gamer, ...others] = searchPublications(bundle.publications, 'gamer').items;
  assert.deepEqual(others, []);
  assert.deepEqual({...gamer, aliases: null}, {id: 'pilot-pc-gamer', title: 'PC Gamer', publisher: 'Future', source: 'mainstream', aliases: null});
  assert.ok(Array.isArray(gamer.aliases) && gamer.aliases.every(alias => typeof alias === 'string'));
  assert.equal(searchPublications(bundle.publications, 'magpi').items[0].title, 'Raspberry Pi Official Magazine');
  assert.equal(searchPublications(bundle.publications, 'linux').items[0].publisher, null);
  const files = {};
  for (const name of new Set([HISTORY_EXTRA_ALIAS.source, ...SUPPLEMENTS.map(item => item.source), ...SUPPLEMENTS.flatMap(item => item.aliases.map(alias => alias.source))])) {
    files[name] = await read(`../${name}`);
  }
  const added = applySupplements(bundle, files);
  assert.deepEqual(added, ['national-geographic-magazine', 'the-economist']);
  assert.equal(searchPublications(bundle.publications, 'geographic').items[0].title, 'National Geographic Magazine');
  assert.equal(searchPublications(bundle.publications, 'economist').items[0].publisher, null);
  assert.equal(searchPublications(bundle.publications, 'historyextra').items[0].title, 'BBC History Magazine');
  assert.equal(bundle.publications.some(row => row.title === 'Pocketmags'), false);
  const duplicate = archiveIssueRows([
    {sourceIssueId: '1', coverLabel: 'September 2098', coverDate: '2098-09', datePrecision: 'month', kind: 'regular', number: '9001'},
    {sourceIssueId: '2', coverLabel: 'September 2098', coverDate: '2098-09', datePrecision: 'month', kind: 'regular', number: '9002'},
  ], {
    publicationId: 'pilot-pc-gamer',
    editionId: 'pc-gamer-uk',
    status: 'publisher-sourced',
    idFor: issue => `extra-${issue.sourceIssueId}`,
  });
  assert.equal(mergeIssues(bundle, duplicate), 1);
  assert.equal(mergeIssues(bundle, duplicate), 0);
  const db = openDatabase(':memory:');
  try {
    replaceAll(db, bundle);
    assert.deepEqual(searchDatabase(db, 'flower'), {query: 'flower', total: 0, items: []});
    assert.equal(searchDatabase(db, 'science focus').items[0].title, 'BBC Science Focus');
  } finally {
    db.close();
  }
});

test('mysql credentials are named and absent values stay blocked', async () => {
  assert.deepEqual(missingMysqlKeys({}), [...MYSQL_KEYS]);
  assert.deepEqual(missingMysqlKeys({mysqlHost: 'localhost', mysqlDatabase: '', mysqlUser: 'reader', mysqlPassword: 'secret'}), ['mysqlDatabase']);
  assert.deepEqual(missingMysqlKeys({mysqlHost: 'db.example', mysqlDatabase: 'catalogue', mysqlUser: 'reader', mysqlPassword: 'secret', mysqlPort: 3306}), []);
  const schema = (await read('../site/catalogue/v1/schema.sql')).replace(/\r\n/g, '\n').trim();
  assert.equal(schema, MYSQL_SCHEMA.trim());
  for (const table of ['publications', 'editions', 'issues', 'title_search']) assert.match(schema, new RegExp(table));
  const php = await read('../site/catalogue/v1/search.php');
  const htaccess = await read('../site/catalogue/v1/.htaccess');
  const loader = await read('../scripts/load-mainstream-catalogue.mjs');
  assert.match(php, /INSTR\(title_search, :q\) > 0/);
  // The PHP endpoint applies the same cap, ranking and item shape as searchPublications and searchDatabase.
  assert.ok(php.includes(`LIMIT ${SEARCH_LIMIT}'`));
  assert.ok(php.includes(`array_slice($hits, 0, ${SEARCH_LIMIT})`));
  assert.doesNotMatch(php, /LIMIT 50\b/);
  assert.match(php, /SELECT id, title, publisher, aliases_json FROM publications/);
  assert.match(php, /'aliases' => magarr_aliases\(/);
  assert.match(php, /'mainstream'/);
  assert.match(php, /Access-Control-Allow-Origin: \*/);
  assert.doesNotMatch(php, /deploy\.local/);
  assert.match(htaccess, /RewriteRule \^search/);
  assert.match(htaccess, /mainstream\\\.sqlite/);
  assert.match(loader, /missingMysqlKeys/);
  assert.doesNotMatch(loader, /console\.log\(config\)/);
  const encoded = recordsPhp([{id: 'one', title: 'One', publisher: null, title_search: 'one'}]);
  const payload = Buffer.from(encoded.match(/base64_decode\('([^']+)'\)/)[1], 'base64').toString('utf8');
  // The generated record list carries aliases so the PHP fallback returns the same item shape.
  assert.deepEqual(JSON.parse(payload), [{id: 'one', title: 'One', publisher: null, title_search: 'one', aliases_json: null}]);
  const aliased = recordsPhp([{id: 'two', title: 'Two', publisher: 'P', title_search: 'two\nii', aliases_json: '["II"]'}]);
  assert.deepEqual(JSON.parse(Buffer.from(aliased.match(/base64_decode\('([^']+)'\)/)[1], 'base64').toString('utf8'))[0].aliases_json, '["II"]');
});

test('catalogue rows reject a broken edition link', () => {
  assert.throws(() => rowsFromCatalogue({
    schemaVersion: 1,
    format: 'magarr-catalogue',
    publications: [{id: 'one', document: {title: 'One'}}],
    editions: [],
    issues: [{id: 'issue-1', document: {editionId: 'missing', coverLabel: 'January 2024', coverDate: '2024-01', datePrecision: 'month', kind: 'regular', status: 'seed'}}],
  }), /Issue without edition/);
});
