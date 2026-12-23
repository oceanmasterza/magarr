import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {MagazineCatalogue} from '../src/magazine-catalogue.mjs';
import {MetadataCache} from '../src/metadata-cache.mjs';
import {AddTitleSearch} from '../src/add-title-search.mjs';
import {MagazineAdd} from '../src/magazine-add.mjs';
import {searchMagazines} from '../web/magazine-search.mjs';

const emptyMainstream = async () => ({ok: true, json: async () => ({query: 'flower', total: 0, items: []})});
const adder = (discovery, options = {}) => new MagazineAdd({
  discovery,
  publicationIssues: {preview: async () => { throw Error('offline'); }},
  metadata: {list: () => []},
  profiles: {list: () => [{document: {id: 'magazine-pdf', name: 'PDF'}}]},
  libraryRoot: 'D:/Magazines',
  ...options,
});

test('the first search lists local and remote titles when the mainstream catalogue has none, and one hung or failed source does not blank it', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = new MagazineCatalogue(db);
    store.upsertTitle({id: 'arranger', title: 'The Flower Arranger', tier: 'current', source: 'test', updatedAt: '2024-01-01T00:00:00.000Z'});
    const search = new AddTitleSearch({
      catalogue: store,
      titleDatabase: null,
      fetchCatalogue: emptyMainstream,
      budgetMs: 60,
      publicationDiscovery: {search: async () => ({items: [{id: 'pocket', title: 'Pocket Flower Journal', source: 'Pocketmags'}]})},
      magazineIdentity: {search: async () => { throw Object.assign(Error('down'), {code: 'identity_provider_unavailable'}); }},
      search: {discoverReleases: () => new Promise(() => {})},
    });
    const found = await search.search({query: 'flower'});
    assert.deepEqual(found.items.map(item => item.title), ['The Flower Arranger', 'Pocket Flower Journal']);
    assert.equal(found.partialFailure, true);
    const status = Object.fromEntries(found.sources.map(row => [row.name, row.status]));
    assert.equal(status.Wikidata, 'failed');
    assert.equal(status.Indexers, 'timed-out');
    // The header search filters again in the browser; it must keep what the server returned.
    const shown = searchMagazines(found.items.map(item => ({...item, discovery: true, candidate: item, document: {title: item.title, aliases: item.aliases}})), 'flower');
    assert.equal(shown.length, found.items.length);
  } finally { db.close(); }
});

test('a listed title can still be added when its source stops answering after the search', async () => {
  let calls = 0;
  const cache = new MetadataCache();
  try {
    const search = new AddTitleSearch({
      titleDatabase: null,
      fetchCatalogue: emptyMainstream,
      metadataCache: cache,
      // A partial answer is never cached, so asking again depends on the provider still being up.
      search: {discoverReleases: async () => {
        if (++calls > 1) throw Object.assign(Error('down'), {code: 'indexer_unavailable'});
        return {releases: [{title: 'Rare Flowers Quarterly Issue 9 pdf'}], errors: [{source: 'Newznab', code: 'offline'}], skipped: []};
      }},
    });
    const found = await search.search({query: 'flower'});
    const listed = found.items.find(item => item.title === 'Rare Flowers Quarterly');
    const draft = await adder(search).prepare({query: 'Flower', candidateId: listed.id});
    assert.equal(draft.title, 'Rare Flowers Quarterly');
    assert.equal(draft.source.retrievedAt, found.checkedAt);
    assert.equal(calls, 1);
  } finally { cache.close(); }
});

test('indexers added after a search are used by the next search for the same words', async () => {
  let configured = false;
  const cache = new MetadataCache();
  try {
    const search = new AddTitleSearch({
      titleDatabase: null,
      fetchCatalogue: emptyMainstream,
      metadataCache: cache,
      search: {discoverReleases: async () => configured
        ? {releases: [{title: 'Rare Flowers Quarterly Issue 9 pdf'}], errors: [], skipped: []}
        : {releases: [], errors: [], skipped: ['Prowlarr', 'Newznab']}},
    });
    const before = await search.search({query: 'flower'});
    assert.equal(before.sources.find(row => row.name === 'Indexers').status, 'skipped');
    assert.equal(before.partialFailure, false);
    configured = true;
    const after = await search.search({query: 'flower'});
    assert.equal(after.sources.find(row => row.name === 'Indexers').status, 'responded');
    assert.deepEqual(after.items.map(item => item.title), ['Rare Flowers Quarterly']);
  } finally { cache.close(); }
});

test('remembered results expire, stay bound to their search and never accept an unlisted title', async () => {
  let now = 1_000_000, calls = 0;
  const search = new AddTitleSearch({
    titleDatabase: null,
    fetchCatalogue: emptyMainstream,
    clock: () => now,
    search: {discoverReleases: async () => { calls++; return {releases: [{title: 'Rare Flowers Quarterly Issue 9 pdf'}], errors: [], skipped: []}; }},
  });
  const listed = (await search.search({query: 'flower'})).items[0];
  assert.equal(search.recall({query: 'flower', candidateId: 'forged'}), null);
  assert.equal(search.recall({query: 'garden', candidateId: listed.id}), null);
  await assert.rejects(() => adder(search).prepare({query: 'flower', candidateId: 'forged'}), {code: 'add_candidate_expired_search_again'});
  const before = calls;
  now += 31 * 60000;
  assert.equal(search.recall({query: 'flower', candidateId: listed.id}), null);
  assert.equal((await adder(search).prepare({query: 'flower', candidateId: listed.id})).title, 'Rare Flowers Quarterly');
  assert.ok(calls > before);
});
