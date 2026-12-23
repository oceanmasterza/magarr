import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp, writeFile, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {MagazineCatalogue} from '../src/magazine-catalogue.mjs';
import {CatalogueService} from '../src/catalogue-service.mjs';
import {fileDateForIssue} from '../src/file-date-lookup.mjs';
import {createApi} from '../src/api.mjs';

const NOW = 1_800_000_000_000;
const ISSN = '0028-0836';

function service(extra = {}) {
  const catalogue = new MagazineCatalogue(new DatabaseSync(':memory:'));
  const calls = [];
  const created = new CatalogueService({
    catalogue,
    clock: () => NOW,
    fetcher: async url => { calls.push(String(url)); throw Object.assign(new Error('unexpected_fetch'), {retry: true}); },
    ...extra,
    calls,
  });
  created.calls = calls;
  return created;
}

function pocketPreview() {
  return {
    sourceUrl: 'https://pocketmags.com/golf-monthly',
    publication: {title: 'Golf Monthly', publisher: 'Future'},
    latestIssue: {coverLabel: 'December 2026', onSaleDate: '2026-12-02'},
    nextIssue: {estimatedOnSaleDate: '2027-01-06'},
  };
}

test('a known catalogue title stays off non-mainstream sources', async () => {
  const catalogueService = service();
  catalogueService.catalogue.upsertTitle({id: 'golf', title: 'Golf Monthly', issn: ISSN, tier: 'historic', source: 'library'});
  catalogueService.catalogue.upsertTitle({id: 'hemmings', title: 'Hemmings Motor News', tier: 'historic', source: 'library'});
  let calls = 0;
  const providers = {search: async () => { calls += 1; return {items: []}; }, searchOptional: async () => { calls += 1; }, searchIrc: async () => { calls += 1; }};
  const found = await catalogueService.gateDiscovery('internet-archive', {query: 'golf'}, providers);
  assert.equal(found.route, 'catalogue');
  assert.deepEqual(found.items.map(item => item.title), ['Golf Monthly']);
  assert.equal(found.items[0].issn, ISSN);
  assert.equal(calls, 0);
  assert.equal(catalogueService.calls.length, 0);
  catalogueService.close();
});

test('a mainstream miss stores the retailer issue and does not call a manual source', async () => {
  let manual = 0;
  const catalogueService = service({
    publicationDiscovery: {search: async () => ({items: [{source: 'Pocketmags', title: 'Golf Monthly', sourceUrl: 'https://pocketmags.com/golf-monthly'}]})},
    publicationIssues: {preview: async () => pocketPreview()},
    magazineIdentity: {search: async () => ({items: []})},
  });
  const providers = {search: async () => { manual += 1; return {items: [{title: 'Hemmings Motor News'}]}; }};
  const found = await catalogueService.gateDiscovery('internet-archive', {query: 'golf'}, providers);
  assert.equal(manual, 0);
  assert.equal(found.route, 'catalogue');
  const issue = found.items[0].issues.find(row => row.label === 'December 2026');
  assert.equal(issue.coverPrecision, 'month');
  assert.equal(issue.coverDate, '2026-12');
  assert.equal(issue.releaseDate, '2026-12-02');
  assert.equal(issue.releaseStatus, 'confirmed');
  assert.equal(found.items[0].issues.some(row => row.label === 'Next issue' && row.releaseStatus === 'estimated'), true);
  assert.equal(found.items[0].issues.some(row => row.coverDate === '2026-12-02'), false);
  catalogueService.close();
});

test('an unknown title with no mainstream record is sent to the manual source', async () => {
  let manual = 0;
  const catalogueService = service({
    publicationDiscovery: {search: async () => ({items: []})},
    magazineIdentity: {search: async () => ({items: []})},
  });
  const found = await catalogueService.gateDiscovery('internet-archive', {query: 'obscure quarterly'}, {search: async () => { manual += 1; return {items: [{id: 'ia-1', title: 'Obscure Quarterly'}]}; }});
  assert.equal(manual, 1);
  assert.equal(found.route, 'manual');
  assert.equal(found.reason, 'No mainstream title with this name is in the local catalogue.');
  assert.equal(found.items[0].id, 'ia-1');
  catalogueService.close();
});

test('background refresh updates a library title from the retailer and the free ISSN record', async () => {
  const urls = [];
  const catalogueService = service({
    metadata: {
      list: kind => kind === 'edition' ? [{id: 'edition-1', document: {publicationId: 'pub-1', issn: ISSN, issnL: null}}] : [],
      get: (kind, id) => kind === 'publication' && id === 'pub-1' ? {document: {title: 'Nature'}} : null,
    },
    publicationDiscovery: {
      search: async () => ({items: [{source: 'Pocketmags', title: 'Nature', sourceUrl: 'https://pocketmags.com/nature'}]}),
      googleIssues: async () => ({items: [{id: 'vol1', title: 'Nature', publishedDate: '2016-07', sourceUrl: 'https://books.google.com/books?id=vol1'}]}),
    },
    publicationIssues: {preview: async () => ({sourceUrl: 'https://pocketmags.com/nature', publication: {title: 'Nature', publisher: 'Springer'}, latestIssue: {coverLabel: 'December 2026', onSaleDate: '2026-12-04'}, nextIssue: null})},
    fetcher: async url => {
      urls.push(String(url));
      assert.equal(new URL(url).hostname, 'issn.org');
      return {ok: true, status: 200, json: async () => ({}), body: {cancel() {}}, async *[Symbol.asyncIterator]() {}, headers: {get: () => null}};
    },
  });
  catalogueService.fetcher = async url => {
    urls.push(String(url));
    const body = Buffer.from(JSON.stringify({'@graph': [{name: 'Nature', country: 'GB', url: 'https://issn.org/resource/ISSN/0028-0836'}]}));
    return {ok: true, status: 200, headers: {get: () => null}, body: {getReader: () => ({async read() { return {done: true, value: undefined}; }, releaseLock() {}, cancel() {}}), cancel() {}}};
  };
  // readBoundedResponse needs a real reader. Supply one.
  catalogueService.fetcher = async url => {
    urls.push(String(url));
    const bytes = Buffer.from(JSON.stringify({'@graph': [{name: 'Nature', country: 'GB', medium: 'print', url: `https://issn.org/resource/ISSN/${ISSN}`}]}));
    let sent = false;
    return {
      ok: true,
      status: 200,
      headers: {get: () => null},
      body: {
        getReader() {
          return {async read() { if (sent) return {done: true}; sent = true; return {done: false, value: bytes}; }, releaseLock() {}, async cancel() {} };
        },
        async cancel() {},
      },
    };
  };
  const first = await catalogueService.tick();
  assert.equal(first.refreshed, true);
  assert.equal(urls.length, 1);
  assert.match(urls[0], new RegExp(`issn.org/resource/ISSN/${ISSN}`));
  const title = catalogueService.catalogue.searchTitles('nature')[0];
  assert.equal(title.issn, ISSN);
  assert.equal(title.country, 'GB');
  const issues = catalogueService.catalogue.issuesFor(title.id);
  const latest = issues.find(issue => issue.label === 'December 2026');
  assert.equal(latest.coverDate, '2026-12');
  assert.equal(latest.releaseDate, '2026-12-04');
  assert.equal(issues.some(issue => issue.coverDate === '2016-07' && issue.coverPrecision === 'month' && issue.source === 'google-books'), true);
  assert.equal(urls.some(url => /archive\.org|annas|libgen/i.test(url)), false);
  const second = await catalogueService.tick();
  assert.equal(second.refreshed, false);
  assert.equal(urls.length, 1);
  catalogueService.close();
});

test('a library title without an ISSN stays in the local catalogue', async () => {
  const queries = [];
  const catalogueService = service({
    metadata: {
      list: kind => kind === 'publication' ? [{id: 'pub-golf', document: {title: 'Golf Monthly'}}] : kind === 'edition' ? [{id: 'ed-1', document: {publicationId: 'pub-golf'}}] : [],
    },
    publicationDiscovery: {search: async ({query}) => { queries.push(query); return {items: []}; }},
  });
  const found = await catalogueService.tick();
  assert.equal(found.refreshed, true);
  assert.deepEqual(queries, ['Golf Monthly']);
  const decision = catalogueService.decide('golf');
  assert.equal(decision.route, 'catalogue');
  assert.equal(decision.hits[0].title, 'Golf Monthly');
  assert.equal(catalogueService.calls.length, 0);
  catalogueService.close();
});

test('an unchanged library writes nothing on later ticks and one bad title does not lose the others', async () => {
  let publications = [['pub-1', 'Golf Monthly'], ['pub-2', 'x'.repeat(1001)], ['pub-3', 'Bird Weekly']];
  const catalogueService = service({
    clock: () => 1_000_000,
    metadata: {
      list: kind => kind === 'publication' ? publications.map(([id, title]) => ({id, document: {title}})) : kind === 'edition' ? publications.map(([id], n) => ({id: 'ed-' + n, document: {publicationId: id, issn: n === 2 ? ISSN : null}})) : [],
    },
  });
  try {
    const writes = () => Number(catalogueService.db.prepare('SELECT total_changes() AS n').get().n);
    catalogueService.seedLibrary();
    assert.deepEqual(catalogueService.db.prepare('SELECT id, issn FROM catalogue_titles ORDER BY id').all().map(row => ({...row})), [{id: 'library:pub-1', issn: null}, {id: 'library:pub-3', issn: ISSN}]);
    assert.deepEqual(catalogueService.refreshRows().map(row => [row.id, row.trackCurrent, row.currentCheckedAt]), [['library:pub-1', true, null], ['library:pub-3', true, null]]);
    catalogueService.touch('library:pub-1', {currentCheckedAt: 5});
    const before = writes();
    catalogueService.seedLibrary();
    assert.equal(writes(), before);
    assert.equal(catalogueService.refreshRows()[0].currentCheckedAt, 5);
    publications = [...publications, ['pub-4', 'New Title']];
    catalogueService.seedLibrary();
    assert.ok(writes() > before);
    assert.equal(catalogueService.catalogue.searchTitles('new title')[0].id, 'library:pub-4');
    assert.equal(catalogueService.db.isTransaction, false);
  } finally {
    catalogueService.close();
  }
});

test('a rate-limited retailer check is left due', async () => {
  const catalogueService = service({
    publicationIssues: {preview: async () => { throw Object.assign(new Error('limited'), {status: 429}); }},
  });
  catalogueService.catalogue.upsertTitle({id: 'nature', title: 'Nature', issn: ISSN, tier: 'current', source: 'pocketmags', sourceUrl: 'https://pocketmags.com/nature'});
  catalogueService.touch('nature', {trackCurrent: true});
  const result = await catalogueService.tick();
  assert.equal(result.current.retry, true);
  assert.equal(result.refreshed, false);
  const row = catalogueService.db.prepare('SELECT current_checked_at FROM catalogue_refresh WHERE title_id=?').get('nature');
  assert.equal(row.current_checked_at, null);
  catalogueService.close();
});

test('explicit discovery HTTP search queries the provider even for a known title', async () => {
  const catalogueService = service();
  catalogueService.catalogue.upsertTitle({id: 'golf', title: 'Golf Monthly', issn: ISSN, tier: 'historic', source: 'test'});
  let calls = 0;
  const token = 'catalogue-gate-token-value-0123456789';
  const server = createApi({token, catalogueService, discoveryProviders: {search: async () => { calls += 1; return {items: []}; }}});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/discovery/search`, {method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}, body: JSON.stringify({query: 'golf'})});
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.route, 'manual');
    assert.deepEqual(body.items, []);
    assert.equal(calls, 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
    catalogueService.close();
  }
});

test('file date lookup reports a difference and leaves the file bytes unchanged', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'magarr-file-date-'));
  const filename = path.join(directory, 'issue.pdf');
  await writeFile(filename, 'unchanged-bytes');
  const before = await stat(filename);
  const metadata = {get: (kind, id) => kind === 'issue' && id === 'issue-1' ? {document: {coverDate: '2020-01', datePrecision: 'month'}} : null};
  const jobs = {all: () => [{issueId: 'issue-1', import: {destination: filename}}]};
  const report = await fileDateForIssue({metadata, jobs, issueId: 'issue-1'});
  const after = await stat(filename);
  assert.equal(report.status, 'differs');
  assert.match(report.note, /The file was not changed/);
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeMs, before.mtimeMs);
});
