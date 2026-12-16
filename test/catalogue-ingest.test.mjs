import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {
  coverSpan,
  ingestStatus,
  loadMysqlPage,
  mysqlRowsFromTitle,
  normalizeTitle,
  openCatalogueIngest,
  parseArchivePage,
  parseIssnLinkedData,
  parseLocResults,
  parseOpenLibraryPage,
  parseWikidataBindings,
  periodicalStem,
  readCheckpoint,
  recordsFromMainstream,
  runCatalogueIngest,
  saveCheckpoint,
  titlesCompatible,
  upsertCatalogueTitle,
  validIssn,
  wikidataPageTruncated,
  wikidataSliceQuery,
  writeCheckpointSnapshot,
} from '../scripts/catalogue-ingest.mjs';

const now = '2026-12-16T14:00:00.000Z';

function title(overrides = {}) {
  return {title: 'Nature', source: 'wikidata', externalId: 'Q180445', sourceUrl: 'https://www.wikidata.org/wiki/Q180445', ...overrides};
}

test('matcher accepts a title, skips a duplicate, and merges a compatible issn', () => {
  const db = openCatalogueIngest();
  try {
    assert.equal(validIssn('0028-0836'), true);
    const first = upsertCatalogueTitle(db, title({issn: '0028-0836', language: 'en'}), now);
    assert.equal(first.action, 'accepted');
    assert.equal(upsertCatalogueTitle(db, title({issn: '0028-0836', language: 'en'}), now).action, 'skipped');
    const merged = upsertCatalogueTitle(db, title({source: 'issn-portal', externalId: '0028-0836', issn: '0028-0836', publisher: 'Springer Nature', country: 'GB'}), now);
    assert.equal(merged.action, 'accepted');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ingest_titles').get().n, 1);
    const row = db.prepare('SELECT * FROM ingest_titles WHERE id=?').get(first.id);
    assert.equal(row.publisher, 'Springer Nature');
    assert.equal(row.country, 'GB');
    assert.equal(row.issn, '0028-0836');
    assert.equal(row.language, 'en');
  } finally { db.close(); }
});

test('issn conflict keeps the first issn and stores the other title without it', () => {
  const db = openCatalogueIngest();
  try {
    upsertCatalogueTitle(db, title({issn: '0036-8075'}), now);
    const other = upsertCatalogueTitle(db, {title: 'Unrelated Weekly', source: 'openlibrary', externalId: 'OL1W', issn: '0036-8075', sourceUrl: 'https://openlibrary.org/works/OL1W'}, now);
    assert.equal(other.action, 'accepted');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ingest_titles').get().n, 2);
    assert.equal(db.prepare('SELECT issn FROM ingest_titles WHERE title=?').get('Nature').issn, '0036-8075');
    assert.equal(db.prepare('SELECT issn FROM ingest_titles WHERE title=?').get('Unrelated Weekly').issn, null);
  } finally { db.close(); }
});

test('invalid, file, and blocked-host records do not invent rows', () => {
  const db = openCatalogueIngest();
  try {
    assert.equal(upsertCatalogueTitle(db, {title: '  ', source: 'wikidata', externalId: 'Q1'}, now).reason, 'invalid');
    assert.equal(upsertCatalogueTitle(db, {title: 'Stolen', source: 'wikidata', externalId: 'Q2', sourceUrl: 'https://annas-archive.org/md5/abc'}, now).reason, 'blocked-host');
    const kept = upsertCatalogueTitle(db, {title: 'Archive Magazine', source: 'internet-archive', externalId: 'archive-mag', sourceUrl: 'https://archive.org/download/archive-mag/issue.pdf'}, now);
    assert.equal(kept.action, 'accepted');
    assert.equal(db.prepare('SELECT source_url FROM ingest_titles WHERE id=?').get(kept.id).source_url, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ingest_titles').get().n, 1);
  } finally { db.close(); }
});

test('checkpoint roundtrip keeps the cursor and counts', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'magarr-catalogue-ingest-'));
  const db = openCatalogueIngest(path.join(dir, 'ingest.sqlite'));
  try {
    saveCheckpoint(db, 'wikidata', {status: 'running', cursor: {classIndex: 2, stack: [{low: 10, high: 20}]}, accepted: 4, skipped: 1, errors: 0, note: null}, now);
    const checkpoint = readCheckpoint(db, 'wikidata');
    assert.equal(checkpoint.status, 'running');
    assert.equal(checkpoint.cursor.classIndex, 2);
    assert.equal(checkpoint.accepted, 4);
    db.close();
    const reopened = openCatalogueIngest(path.join(dir, 'ingest.sqlite'));
    try {
      assert.equal(readCheckpoint(reopened, 'wikidata').cursor.stack[0].low, 10);
      await writeCheckpointSnapshot(reopened, path.join(dir, 'checkpoint.json'), {mysql: 'missing-user'});
      await writeCheckpointSnapshot(reopened, path.join(dir, 'checkpoint.json'), {mysql: 'missing-user'});
    } finally { reopened.close(); }
    const snapshot = JSON.parse(readFileSync(path.join(dir, 'checkpoint.json'), 'utf8'));
    assert.equal(snapshot.mysql, 'missing-user');
    assert.equal(snapshot.sources[0].cursor.classIndex, 2);
    assert.equal(snapshot.mysqlSchema, 'site/catalogue/v1/schema.sql');
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('parsers keep bibliographic fields and drop file or non-serial rows', () => {
  const wikidata = parseWikidataBindings({results: {bindings: [
    {item: {value: 'http://www.wikidata.org/entity/Q3089'}, itemLabel: {value: 'Journal amusant'}, issn: {value: '0028-0836'}, countryLabel: {value: 'France'}, languageLabel: {value: 'French'}, inception: {value: '1856-01-01T00:00:00Z'}, ended: {value: '1933-00-00T00:00:00Z'}},
    {item: {value: 'http://www.wikidata.org/entity/Q3089'}, itemLabel: {value: 'Journal amusant'}, issn: {value: '1234-5678'}},
    {item: {value: 'http://www.wikidata.org/entity/Q9'}, itemLabel: {value: 'Q9'}},
  ]}}, {classId: 'Q41298'});
  assert.equal(wikidata.length, 1);
  assert.equal(wikidata[0].title, 'Journal amusant');
  assert.equal(wikidata[0].issn, '0028-0836');
  assert.equal(wikidata[0].startYear, 1856);
  assert.equal(wikidata[0].coverStart, '1856-01');
  assert.equal(wikidata[0].coverEnd, '1933');
  assert.equal(wikidata[0].sourceUrl, 'https://www.wikidata.org/wiki/Q3089');

  const library = parseOpenLibraryPage({numFound: 2, docs: [
    {key: '/works/OL17597290W', title: 'American Film', publisher: ['Example Press'], language: ['eng'], first_publish_year: 1975},
    {key: '/books/OL1M', title: 'Not a work'},
  ]});
  assert.equal(library.records.length, 1);
  assert.equal(library.records[0].externalId, 'OL17597290W');
  assert.equal(library.records[0].publisher, 'Example Press');
  assert.equal(library.records[0].startYear, 1975);
  assert.equal(library.records[0].sourceUrl, 'https://openlibrary.org/works/OL17597290W');

  const archive = parseArchivePage({response: {numFound: 2, docs: [
    {identifier: 'quanta-1984', title: 'Quanta Magazine - August 1984', date: '1984-08-01', publisher: 'Simons Foundation'},
    {identifier: 'bad file', title: 'Skip'},
  ]}}, {phase: 'texts'});
  assert.equal(archive.records.length, 1);
  assert.equal(archive.records[0].title, 'Quanta Magazine');
  assert.equal(archive.records[0].coverStart, '1984-08');
  assert.match(archive.records[0].externalId, /^stem:/);
  assert.equal(archive.records[0].sourceUrl, 'https://archive.org/details/quanta-1984');
  assert.equal(archive.records[0].sourceUrl.includes('/download/'), false);

  const loc = parseLocResults({pagination: {of: 2, next: null}, results: [
    {title: 'The Strand Magazine', id: 'https://www.loc.gov/item/sn123/', date: '1891-1950', language: ['english'], contributor: ['Newnes, George'], original_format: ['periodical']},
    {title: 'A Book', id: 'https://www.loc.gov/item/book/', original_format: ['book']},
    {title: 'Scanned', id: 'https://www.loc.gov/download/item.pdf', original_format: ['periodical']},
  ]});
  assert.equal(loc.records.length, 1);
  assert.equal(loc.records[0].title, 'The Strand Magazine');
  assert.equal(loc.records[0].coverStart, '1891');
  assert.equal(loc.records[0].coverEnd, '1950');
  assert.equal(loc.records[0].publisher, 'Newnes, George');

  const issn = parseIssnLinkedData({
    identifier: '0028-0836',
    mainTitle: 'Nature.',
    identifiedBy: {'#ISSN-L': {value: '0028-0836'}, '#KeyTitle': {value: 'Nature (London)'}},
    spatial: ['https://www.iso.org/obp/ui/#iso:code:3166:GB'],
    format: 'medium:Print',
  });
  assert.equal(issn.title, 'Nature (London)');
  assert.equal(issn.country, 'GB');
  assert.equal(issn.issnL, '0028-0836');
  assert.equal(issn.medium, 'Print');
  assert.equal(periodicalStem('Quanta Magazine').issueLike, false);
  assert.deepEqual(coverSpan('1891-1950'), {start: '1891', end: '1950'});
  assert.equal(titlesCompatible('Nature', 'Nature London'), true);
  assert.equal(titlesCompatible('Nature', 'Unrelated Weekly'), false);
  assert.equal(normalizeTitle('Côte'), 'cote');
  assert.throws(() => wikidataSliceQuery({classId: 'Q1; DROP', low: 1, high: 2, limit: 10}), /invalid_wikidata_class/);
  const slice = wikidataSliceQuery({classId: 'Q41298', low: 1, high: 1000, limit: 120});
  assert.match(slice, /FILTER\(\?qid >= 1 && \?qid < 1000\)/);
  assert.match(slice, /GROUP BY \?item/);
  assert.ok(wikidataSliceQuery({classId: 'Q41298', low: 1, high: 250000000, limit: 120}).length < 2000);
  assert.equal(wikidataPageTruncated({results: {bindings: Array.from({length: 120}, () => ({itemLabel: {value: 'Q1'}}))}}), true);
  assert.equal(wikidataPageTruncated({results: {bindings: [{itemLabel: {value: 'Nature'}}]}}), false);
});

test('mainstream seed and mysql rows match the hosted publication and edition tables', async () => {
  const seeded = recordsFromMainstream({
    publications: [{id: 'pilot-nature', document: {title: 'Nature', aliases: ['Nature Magazine'], publisher: 'Springer Nature'}}],
    editions: [{id: 'nature-en', document: {publicationId: 'pilot-nature', language: 'en', market: 'GB'}}],
    issues: [{id: 'nature-1', document: {editionId: 'nature-en', coverDate: '2026-12'}}],
  });
  assert.equal(seeded[0].language, 'en');
  assert.equal(seeded[0].coverStart, '2026-12');
  const db = openCatalogueIngest();
  try {
    upsertCatalogueTitle(db, {...seeded[0], country: null, language: null}, now);
    const [loaded] = loadMysqlPage(db, {limit: 10});
    assert.equal(loaded.publication.title, 'Nature');
    assert.equal(loaded.publication.status, 'metadata-only');
    assert.equal(loaded.publication.source, 'mainstream-seed');
    assert.ok(loaded.publication.id.length <= 128);
    assert.equal(loaded.edition.publication_id, loaded.publication.id);
    assert.equal(loaded.edition.language, 'und');
    assert.equal(loaded.edition.issn, null);
    assert.match(loaded.publication.summary, /Covers: 2026-12/);
    assert.equal(loaded.extra.coverStart, '2026-12');
    const mapped = mysqlRowsFromTitle(db.prepare('SELECT * FROM ingest_titles').get());
    assert.equal(mapped.edition.id.endsWith(':ed'), true);
  } finally { db.close(); }
  const live = JSON.parse(await readFile(new URL('../site/catalogue/mainstream-v1.json', import.meta.url), 'utf8'));
  assert.equal(recordsFromMainstream(live).length, 6);
});

test('fixture ingest checkpoints every source and does not fetch files', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'magarr-catalogue-run-'));
  const db = openCatalogueIngest();
  const calls = [];
  let publishers = 0;
  const html = `<script id="__NUXT_DATA__">${JSON.stringify([{titles: 1, specialIssues: 2, regularIssues: 2}, [3], [], {kind: 4, titleName: 5, href: 6}, 'title', 'Bird Weekly', '/bird-weekly'])}</script>`;
  const fetchImpl = async (url) => {
    const href = String(url);
    calls.push(href);
    assert.equal(/annas-archive|libgen|\.pdf|\/download\//i.test(href), false);
    if (href.includes('wikidata.org')) return Response.json({results: {bindings: [{item: {value: 'http://www.wikidata.org/entity/Q3089'}, itemLabel: {value: 'Journal amusant'}, countryLabel: {value: 'France'}}]}});
    if (href.includes('loc.gov')) return new Response('blocked', {status: 403, headers: {'content-type': 'text/html'}});
    if (href.includes('openlibrary.org')) return Response.json({numFound: 1, docs: [{key: '/works/OL17597290W', title: 'American Film', publisher: ['Example Press'], language: ['eng'], first_publish_year: 1975}]});
    if (href.includes('archive.org')) return Response.json({response: {numFound: 1, docs: [{identifier: 'example-collection', title: 'Example Collection', publisher: 'Example Press', date: '1990', language: 'eng'}]}});
    if (href.includes('pocketmags.com')) return new Response(html, {status: 200, headers: {'content-type': 'text/html'}});
    if (href.includes('issn.org')) return Response.json({identifier: '0028-0836', mainTitle: 'Nature.', identifiedBy: {'#ISSN-L': {value: '0028-0836'}, '#KeyTitle': {value: 'Nature (London)'}}, spatial: ['https://www.iso.org/obp/ui/#iso:code:3166:GB'], format: 'medium:Print'});
    throw new Error(`unexpected ${href}`);
  };
  try {
    const first = await runCatalogueIngest({
      db,
      now: () => now,
      sleep: async () => {},
      fetchImpl,
      checkpointPath: path.join(dir, 'catalogue-ingest.checkpoint.json'),
      mainstreamRecords: [{title: 'Nature', source: 'mainstream-seed', externalId: 'pilot-nature', issn: '0028-0836', sourceUrl: 'https://magarr.media/catalogue/mainstream-v1.json#pilot-nature'}],
      loadPublisherTitles: async () => { publishers += 1; return [{title: 'The Economist', source: 'publisher-adapter', externalId: 'economist-newsstand', publisher: 'The Economist', sourceUrl: 'https://www.economist.com/'}]; },
      hasGoogleBooksApiKey: false,
      hasIssnSearchCredential: false,
      mysql: {configured: false, missingUser: true},
      wikidataClasses: [{id: 'Q41298', name: 'magazine'}],
      openLibrarySubjects: [{name: 'periodicals', q: 'subject:periodicals'}],
      archivePhases: [{name: 'collections', query: 'mediatype:collection AND subject:periodical'}],
      pocketmagsTerms: ['bird'],
    });
    assert.equal(first.stored, 6);
    assert.equal(db.prepare('SELECT country FROM ingest_titles WHERE title=?').get('Nature').country, 'GB');
    assert.equal(first.sources.find((source) => source.source === 'library-of-congress').status, 'blocked');
    assert.match(first.sources.find((source) => source.source === 'library-of-congress').note, /403/);
    assert.match(first.sources.find((source) => source.source === 'google-books').note, /googleBooksApiKey/);
    assert.match(first.sources.find((source) => source.source === 'issn-portal').note, /not configured/);
    assert.match(first.sources.find((source) => source.source === 'magzter').note, /not configured/);
    assert.match(first.sources.find((source) => source.source === 'zinio').note, /not configured/);
    assert.equal(first.meta.mysql, 'missing-user');
    const seen = calls.length;
    assert.ok(seen >= 5);
    const second = await runCatalogueIngest({
      db,
      now: () => now,
      sleep: async () => {},
      fetchImpl,
      checkpointPath: path.join(dir, 'catalogue-ingest.checkpoint.json'),
      mainstreamRecords: [],
      loadPublisherTitles: async () => { publishers += 1; return []; },
      hasGoogleBooksApiKey: false,
      hasIssnSearchCredential: false,
      mysql: {configured: false, missingUser: true},
      wikidataClasses: [{id: 'Q41298', name: 'magazine'}],
      openLibrarySubjects: [{name: 'periodicals', q: 'subject:periodicals'}],
      archivePhases: [{name: 'collections', query: 'mediatype:collection AND subject:periodical'}],
      pocketmagsTerms: ['bird'],
    });
    assert.equal(calls.length, seen);
    assert.equal(publishers, 1);
    assert.equal(second.stored, 6);
    const snapshot = JSON.parse(readFileSync(path.join(dir, 'catalogue-ingest.checkpoint.json'), 'utf8'));
    assert.equal(snapshot.stored, 6);
    assert.equal(ingestStatus(db).stored, 6);
  } finally {
    db.close();
    rmSync(dir, {recursive: true, force: true});
  }
});

test('a passed deadline does not fetch', async () => {
  const db = openCatalogueIngest();
  let calls = 0;
  try {
    const status = await runCatalogueIngest({
      db,
      now: () => '2026-12-16T14:00:00.000Z',
      deadlineAt: '2020-01-01T00:00:00.000Z',
      fetchImpl: async () => { calls += 1; throw new Error('fetched'); },
      mainstreamRecords: [{title: 'Nature', source: 'mainstream-seed', externalId: 'pilot-nature'}],
    });
    assert.equal(calls, 0);
    assert.equal(status.stored, 0);
  } finally { db.close(); }
});
