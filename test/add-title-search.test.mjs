import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {MagazineCatalogue} from '../src/magazine-catalogue.mjs';
import {AddTitleSearch, addTitleResultLimit} from '../src/add-title-search.mjs';
import {groupReleaseTitles} from '../src/release-title-group.mjs';
import {MetadataCache} from '../src/metadata-cache.mjs';
import {SearchService} from '../src/search.mjs';
import {MagazineAdd} from '../src/magazine-add.mjs';

function catalogue() {
  const db = new DatabaseSync(':memory:');
  const store = new MagazineCatalogue(db);
  return {db, store};
}

function title(id, name, updatedAt = '2024-01-01T00:00:00.000Z') {
  return {id, title: name, tier: 'current', source: 'test', updatedAt};
}

function searchWith(options = {}) {
  return new AddTitleSearch({fetchCatalogue: async () => { throw new Error('catalogue_offline'); }, ...options});
}

const disabledProviders = () => {
  const calls = {archive: 0, optional: 0, irc: 0, telegram: 0};
  return {calls, providers: {
    record: {settings: {archiveEnabled: false, annasEnabled: false, libgenEnabled: false, openbooksEnabled: false}},
    search: async () => { calls.archive++; return {items: []}; },
    searchOptional: async () => { calls.optional++; return {items: []}; },
    searchIrc: async () => { calls.irc++; return {items: []}; },
  }, telegram: {
    status: async () => ({configured: false, authorized: false}),
    publicSearch: {search: async () => { calls.telegram++; return {items: []}; }},
  }};
};

test('release names group into magazine titles and video releases are left out', () => {
  const groups = groupReleaseTitles([
    {title: 'Flower Magazine January 2024 pdf', downloadUrl: 'https://indexer.example/secret'},
    {title: 'Flower.Magazine.2024-02.ePub'},
    {title: 'Wedding Flowers Magazine Issue 4'},
    {title: 'Flower Show 2024 1080p HDTV x264'},
    {title: 'Bird Watching March 2024'},
  ], 'flower');
  assert.deepEqual(groups.map(group => [group.title, group.count]), [['Flower Magazine', 2], ['Wedding Flowers Magazine', 1]]);
  assert.equal(JSON.stringify(groups).includes('secret'), false);
});

test('local catalogue titles are returned even when Pocketmags has one unrelated row', async () => {
  const {db, store} = catalogue();
  try {
    store.upsertTitle(title('arranger', 'The Flower Arranger', '2024-02-01T00:00:00.000Z'));
    store.upsertTitle(title('wedding', 'Wedding Flowers Magazine', '2024-03-01T00:00:00.000Z'));
    store.upsertTitle(title('bird', 'Bird Watching', '2024-04-01T00:00:00.000Z'));
    assert.deepEqual(store.searchTitles('flower').map(row => row.title), ['The Flower Arranger']);
    let retailCalls = 0;
    const search = searchWith({
      catalogue: store,
      readMainstream: async () => ({publications: [{id: 'seed-flower', document: {title: 'Flower Seed Monthly'}}, {id: 'seed-bird', document: {title: 'Bird Watching'}}]}),
      metadata: {list: kind => kind === 'publication' ? [{id: 'lib-flower', document: {title: 'Wedding Flowers Magazine', aliases: []}}, {id: 'lib-other', document: {title: 'Garden Weekly'}}] : []},
      publicationDiscovery: {search: async () => { retailCalls++; return {items: [{id: 'pocket-bird', title: 'Bird Weekly', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/bird'}]}; }},
      search: {discoverReleases: async () => ({releases: [], errors: [], skipped: ['Prowlarr', 'Newznab']})},
    });
    const found = await search.search({query: 'flower', more: true});
    assert.equal(retailCalls, 1);
    assert.deepEqual(found.items.map(item => item.title), ['Flower Seed Monthly', 'Wedding Flowers Magazine', 'The Flower Arranger']);
    assert.equal(found.items[0].source, 'Mainstream catalogue');
    assert.equal(found.items[1].source, 'Local catalogue');
    assert.equal(found.items[2].source, 'Local catalogue');
    assert.equal(found.items.some(item => item.title === 'Bird Weekly' || item.title === 'Bird Watching'), false);
    assert.equal(found.sources.find(source => source.name === 'ISSN Portal').status, 'skipped');
    assert.equal(found.sources.find(source => source.name === 'Indexers').status, 'skipped');
  } finally { db.close(); }
});

test('one Pocketmags row does not replace the rest of the local flower matches', async () => {
  const {db, store} = catalogue();
  try {
    store.upsertTitle(title('arranger', 'The Flower Arranger'));
    store.upsertTitle(title('wedding', 'Wedding Flowers Magazine', '2024-05-01T00:00:00.000Z'));
    const search = searchWith({
      catalogue: store,
      publicationDiscovery: {search: async () => ({items: [{id: 'pocket-one', title: 'Pocket Flower Journal', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/pocket-flower'}]})},
      search: {discoverReleases: async () => ({
        releases: [
          {title: 'Aaa Flower Magazine January 2024 pdf', downloadUrl: 'https://indexer.example/1/download?apikey=supersecret'},
          {title: 'Aaa Flower Magazine 2024-02 pdf'},
          {title: 'Rare Flowers Quarterly Issue 9', downloadUrl: 'https://indexer.example/secret'},
          {title: 'Aaa Flower Magazine 1080p HDTV'},
        ],
        errors: [],
        skipped: [],
      })},
    });
    const found = await search.search({query: 'flower', more: true});
    const titles = found.items.map(item => item.title);
    assert.ok(titles.indexOf('The Flower Arranger') < titles.indexOf('Aaa Flower Magazine'));
    assert.ok(titles.includes('Wedding Flowers Magazine'));
    assert.ok(titles.includes('Pocket Flower Journal'));
    assert.ok(titles.includes('Rare Flowers Quarterly'));
    const grouped = found.items.find(item => item.title === 'Aaa Flower Magazine');
    assert.equal(grouped.source, 'Indexers');
    assert.equal(grouped.releaseCount, 2);
    assert.equal(JSON.stringify(found).includes('apikey'), false);
    assert.equal(JSON.stringify(found).includes('downloadUrl'), false);
  } finally { db.close(); }
});

test('a broad local query is not stopped at 50 titles', async () => {
  const {db, store} = catalogue();
  try {
    for (let index = 0; index < 60; index++) store.upsertTitle(title('flower-' + index, 'Flower Title ' + index, '2024-01-01T00:00:00.000Z'));
    const search = searchWith({
      catalogue: store,
      publicationDiscovery: {search: async () => ({items: [{id: 'pocket-bird', title: 'Bird Weekly', source: 'Pocketmags'}]})},
    });
    const found = await search.search({query: 'flower', more: true});
    assert.equal(found.items.length, 60);
    assert.equal(found.limited, false);
    assert.ok(found.items.length < addTitleResultLimit);
  } finally { db.close(); }
});

test('disabled providers are not called and a cached remote hit is not fetched again within 30 days', async () => {
  const {db, store} = catalogue();
  const off = disabledProviders();
  let now = 1_000;
  const cache = new MetadataCache({clock: () => now});
  const calls = {retail: 0, indexers: 0, archive: 0};
  try {
    store.upsertTitle(title('arranger', 'The Flower Arranger'));
    const search = searchWith({
      catalogue: store,
      metadataCache: cache,
      clock: () => now,
      discoveryProviders: {
        record: {settings: {archiveEnabled: true, annasEnabled: false, libgenEnabled: false, openbooksEnabled: false}},
        search: async () => { calls.archive++; return {items: [{id: 'ia1', title: 'Flower Grower Weekly', source: 'Internet Archive'}]}; },
        searchOptional: off.providers.searchOptional,
        searchIrc: off.providers.searchIrc,
      },
      publicationDiscovery: {search: async () => { calls.retail++; return {items: [{id: 'pocket-one', title: 'Pocket Flower Journal', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/pocket-flower'}]}; }},
      search: {discoverReleases: async () => { calls.indexers++; return {releases: [{title: 'Indexer Flower Annual 2024 pdf'}], errors: [], skipped: []}; }},
      telegram: off.telegram,
    });
    const first = await search.search({query: 'flower', more: true});
    assert.equal(calls.retail, 1);
    assert.equal(calls.indexers, 1);
    assert.equal(calls.archive, 1);
    assert.equal(off.calls.optional, 0);
    assert.equal(off.calls.irc, 0);
    assert.equal(off.calls.telegram, 0);
    assert.equal(first.sources.find(source => source.name === "Anna's Archive").status, 'skipped');
    assert.equal(first.sources.find(source => source.name === 'LibGen').status, 'skipped');
    assert.equal(first.sources.find(source => source.name === 'Openbooks').status, 'skipped');
    assert.equal(first.sources.find(source => source.name === 'Telegram').status, 'skipped');
    assert.ok(first.items.some(item => item.title === 'Flower Grower Weekly' && item.source === 'Internet Archive'));
    store.upsertTitle(title('late', 'Late Flower Review', '2025-01-01T00:00:00.000Z'));
    now += 20 * 24 * 3600 * 1000;
    const second = await search.search({query: 'flower', more: true});
    assert.equal(calls.retail, 1);
    assert.equal(calls.indexers, 1);
    assert.equal(calls.archive, 1);
    assert.ok(second.items.some(item => item.title === 'Late Flower Review'));
    assert.ok(second.items.some(item => item.source === 'Indexers'));
  } finally {
    cache.close();
    db.close();
  }
});

const mainstreamFile = fileURLToPath(new URL('../site/catalogue/mainstream-v1.json', import.meta.url));

test('the first add-new pass is only the mainstream catalogue and More merges the other sources', async () => {
  const document = JSON.parse(await readFile(mainstreamFile, 'utf8'));
  assert.equal(document.publications.length, 6);
  assert.equal(document.issues.length, 219);
  let fileReads = 0;
  let retailCalls = 0;
  let indexerCalls = 0;
  let wikidataCalls = 0;
  const remote = await new AddTitleSearch({
    fetchCatalogue: async url => {
      assert.equal(String(url), 'https://magarr.media/catalogue/v1/search?q=gamer');
      return {ok: true, json: async () => ({query: 'gamer', total: 2, items: [{id: 'bird', title: 'Bird Weekly', publisher: 'Elsewhere', source: 'mainstream'}, {id: 'pc-gamer', title: 'PC Gamer', publisher: 'Future', source: 'mainstream'}]})};
    },
    readMainstream: async () => { fileReads++; return {publications: []}; },
    publicationDiscovery: {search: async () => { retailCalls++; return {items: []}; }},
    search: {discoverReleases: async () => { indexerCalls++; return {releases: [], errors: [], skipped: []}; }},
    magazineIdentity: {search: async () => { wikidataCalls++; return {items: []}; }},
  }).search({query: 'gamer'});
  assert.equal(fileReads, 0);
  assert.equal(retailCalls, 0);
  assert.equal(indexerCalls, 0);
  assert.equal(wikidataCalls, 0);
  assert.equal(remote.pass, 'mainstream');
  assert.equal(remote.more, true);
  assert.equal(remote.sources[0].origin, 'catalogue-api');
  assert.deepEqual(remote.items.map(item => ({id: item.id, title: item.title, source: item.source, publisher: item.publisher})), [{id: 'pc-gamer', title: 'PC Gamer', source: 'Mainstream catalogue', publisher: 'Future'}]);
  const ten = await new AddTitleSearch({
    fetchCatalogue: async () => ({ok: true, json: async () => ({query: 'gamer', total: 10, items: Array.from({length: 10}, (_, index) => ({id: 'g' + index, title: 'Gamer Title ' + index, publisher: 'Future', source: 'mainstream'}))})}),
    publicationDiscovery: {search: async () => { retailCalls++; return {items: []}; }},
  }).search({query: 'gamer'});
  assert.equal(ten.items.length, 10);
  assert.equal(ten.more, true);
  assert.equal(retailCalls, 0);
  const emptyApi = await new AddTitleSearch({
    fetchCatalogue: async () => ({ok: true, json: async () => ({query: 'gamer', total: 0, items: []})}),
    readMainstream: async () => { fileReads++; return readFile(mainstreamFile, 'utf8'); },
  }).search({query: 'gamer'});
  assert.equal(fileReads, 0);
  assert.deepEqual(emptyApi.items, []);
  assert.equal(emptyApi.more, true);
  const off = disabledProviders();
  const fallback = new AddTitleSearch({
    fetchCatalogue: async url => { assert.match(String(url), /^https:\/\/magarr\.media\/catalogue\/v1\/search\?q=/); const error = new Error('catalogue_offline'); error.code = 'catalogue_offline'; throw error; },
    readMainstream: () => { fileReads++; return readFile(mainstreamFile, 'utf8'); },
    publicationDiscovery: {search: async () => { retailCalls++; return {items: []}; }},
    search: {discoverReleases: async () => { indexerCalls++; return {releases: [], errors: [], skipped: []}; }},
    magazineIdentity: {search: async () => { wikidataCalls++; return {items: []}; }},
    discoveryProviders: off.providers,
    telegram: off.telegram,
  });
  const gamer = await fallback.search({query: 'gamer'});
  const scientist = await fallback.search({query: 'scientist'});
  const flower = await fallback.search({query: 'flower'});
  assert.equal(retailCalls, 0);
  assert.equal(indexerCalls, 0);
  assert.equal(wikidataCalls, 0);
  assert.equal(off.calls.archive, 0);
  assert.equal(off.calls.optional, 0);
  assert.equal(off.calls.irc, 0);
  assert.equal(off.calls.telegram, 0);
  assert.equal(gamer.pass, 'mainstream');
  assert.equal(gamer.more, true);
  assert.equal(gamer.sources[0].origin, 'local-file');
  assert.deepEqual(gamer.items.map(item => ({title: item.title, source: item.source, publisher: item.publisher})), [{title: 'PC Gamer', source: 'Mainstream catalogue', publisher: 'Future'}]);
  assert.deepEqual(scientist.items.map(item => ({title: item.title, source: item.source})), [{title: 'New Scientist', source: 'Mainstream catalogue'}]);
  assert.deepEqual(flower.items, []);
  assert.equal(flower.more, true);
  assert.equal(flower.sources.length, 1);
  assert.equal(flower.sources[0].returned, 0);
  assert.ok(gamer.items.every(item => document.publications.some(row => row.document.title === item.title)));
  const {db, store} = catalogue();
  try {
    store.upsertTitle(title('local-gamer', 'PC Gamer', '2026-01-01T00:00:00.000Z'));
    store.upsertTitle(title('retro-gamer', 'Retro Gamer Magazine', '2026-02-01T00:00:00.000Z'));
    store.upsertTitle(title('pressed', 'Pressed Flower Review'));
    const widened = new AddTitleSearch({
      catalogue: store,
      fetchCatalogue: async () => { throw new Error('catalogue_offline'); },
      readMainstream: () => readFile(mainstreamFile, 'utf8'),
      metadata: {list: kind => kind === 'publication' ? [{id: 'lib-flower', document: {title: 'Pressed Flower Review', aliases: []}}] : []},
      publicationDiscovery: {search: async () => { retailCalls++; return {items: [{id: 'pocket-flower', title: 'Pocket Flower Journal', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/pocket-flower'}, {id: 'pocket-bird', title: 'Bird Weekly', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/bird'}]}; }},
      search: {discoverReleases: async () => { indexerCalls++; return {releases: [{title: 'Rare Flowers Quarterly Issue 9 pdf'}], errors: [], skipped: []}; }},
      magazineIdentity: {search: async () => { wikidataCalls++; return {items: []}; }},
      discoveryProviders: off.providers,
      telegram: off.telegram,
    });
    const quiet = await widened.search({query: 'flower'});
    assert.equal(retailCalls, 0);
    assert.deepEqual(quiet.items, []);
    const opened = await widened.search({query: 'flower', more: true});
    assert.equal(retailCalls, 1);
    assert.equal(indexerCalls, 1);
    assert.equal(wikidataCalls, 1);
    assert.equal(opened.pass, 'more');
    assert.equal(opened.more, false);
    assert.equal(opened.items.some(item => item.source === 'Mainstream catalogue'), false);
    assert.ok(opened.items.some(item => item.title === 'Pocket Flower Journal' && item.source === 'Pocketmags'));
    assert.ok(opened.items.some(item => item.title === 'Rare Flowers Quarterly' && item.source === 'Indexers'));
    assert.ok(opened.items.some(item => item.title === 'Pressed Flower Review'));
    assert.equal(opened.items.some(item => item.title === 'Bird Weekly'), false);
    const gamerMore = await widened.search({query: 'gamer', more: true});
    assert.equal(gamerMore.items[0].title, 'PC Gamer');
    assert.equal(gamerMore.items[0].source, 'Mainstream catalogue');
    assert.equal(gamerMore.items.filter(item => item.title === 'PC Gamer').length, 1);
    assert.ok(gamerMore.items.some(item => item.title === 'Retro Gamer Magazine' && item.source === 'Local catalogue'));
    assert.equal(gamerMore.items.some(item => item.title === 'Bird Weekly'), false);
    assert.equal(gamerMore.sources.find(source => source.name === 'ISSN Portal').status, 'skipped');
    assert.equal(gamerMore.sources.find(source => source.name === 'Internet Archive').status, 'skipped');
  } finally { db.close(); }
});

test('unconfigured discovery providers are skipped entirely', async () => {
  const off = disabledProviders();
  const search = searchWith({discoveryProviders: off.providers, telegram: off.telegram});
  const found = await search.search({query: 'flower', more: true});
  assert.equal(off.calls.archive, 0);
  assert.equal(off.calls.optional, 0);
  assert.equal(off.calls.irc, 0);
  assert.equal(off.calls.telegram, 0);
  assert.equal(found.items.length, 0);
  assert.equal(found.sources.find(source => source.name === 'Internet Archive').status, 'skipped');
  assert.equal(found.partialFailure, false);
});

test('a grouped indexer title can be prepared without downloading the release', async () => {
  const {db, store} = catalogue();
  try {
    store.upsertTitle(title('arranger', 'The Flower Arranger'));
    const search = searchWith({
      catalogue: store,
      publicationDiscovery: {search: async () => ({items: []})},
      search: {discoverReleases: async () => ({releases: [{title: 'The Flower Arranger January 2020 pdf'}], errors: [], skipped: []})},
    });
    const found = await search.search({query: 'flower', more: true});
    const local = found.items.find(item => item.source === 'Local catalogue');
    const add = new MagazineAdd({
      discovery: search,
      publicationIssues: {preview: async () => { throw Error('no download'); }},
      metadata: {list: () => []},
      profiles: {list: () => [{document: {id: 'magazine-pdf', name: 'PDF'}}]},
      libraryRoot: 'D:/Magazines',
    });
    const draft = await add.prepare({query: 'flower', candidateId: local.id});
    assert.equal(draft.title, 'The Flower Arranger');
    assert.equal(draft.issueCount, 0);
  } finally { db.close(); }
});

test('indexer title discovery reads configured tracker results and does not fetch files', async () => {
  let downloaded = false;
  const calls = [];
  const client = {
    indexers: async protocol => protocol === 'torrent' ? [{id: 7, category: 7010, name: 'Example'}] : [],
    search: async (query, ids, category) => { calls.push({query, ids, category}); return [{title: 'Flower Magazine 2024-04 pdf', indexerId: 7, size: 40, downloadUrl: 'https://indexer.example/7/download?apikey=hidden'}]; },
    fetchTorrent: async () => { downloaded = true; },
  };
  const service = new SearchService({
    metadata: {list: () => []},
    profiles: {list: () => []},
    client,
    usenetClient: {search: async () => { throw Object.assign(Error('Newznab connection is not configured'), {code: 'connection_not_configured'}); }},
  });
  const found = await service.discoverReleases('flower');
  assert.equal(downloaded, false);
  assert.deepEqual(calls, [{query: 'flower', ids: [7], category: 7010}]);
  assert.deepEqual(found.releases, [{title: 'Flower Magazine 2024-04 pdf'}]);
  assert.equal(JSON.stringify(found).includes('hidden'), false);
  assert.ok(found.skipped.includes('Newznab'));
});
