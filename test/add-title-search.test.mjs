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
    // Ranked by relevance: titles that start with the word, then a title that only contains it.
    assert.deepEqual(found.items.map(item => item.title), ['Flower Seed Monthly', 'The Flower Arranger', 'Wedding Flowers Magazine']);
    assert.equal(found.items[0].source, 'Mainstream catalogue');
    assert.equal(found.items[1].source, 'Local catalogue');
    assert.equal(found.items[2].source, 'Local catalogue');
    // The same title in the local catalogue and the library is one result naming both.
    assert.deepEqual(found.items[2].sources, ['Local catalogue', 'Library']);
    assert.equal(found.items[2].inLibrary, true);
    assert.equal(found.items[1].inLibrary, undefined);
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

test('one add-new pass searches the mainstream catalogue and every other source together', async () => {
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
  assert.equal(retailCalls, 1);
  assert.equal(indexerCalls, 1);
  assert.equal(wikidataCalls, 1);
  assert.equal(remote.pass, 'all');
  assert.equal(remote.more, false);
  assert.equal(remote.sources[0].origin, 'catalogue-api');
  assert.deepEqual(remote.items.map(item => ({id: item.id, title: item.title, source: item.source, publisher: item.publisher})), [{id: 'pc-gamer', title: 'PC Gamer', source: 'Mainstream catalogue', publisher: 'Future'}]);
  const ten = await new AddTitleSearch({
    fetchCatalogue: async () => ({ok: true, json: async () => ({query: 'gamer', total: 10, items: Array.from({length: 10}, (_, index) => ({id: 'g' + index, title: 'Gamer Title ' + index, publisher: 'Future', source: 'mainstream'}))})}),
    publicationDiscovery: {search: async () => { retailCalls++; return {items: []}; }},
  }).search({query: 'gamer'});
  assert.equal(ten.items.length, 10);
  assert.equal(ten.more, false);
  assert.equal(retailCalls, 2);
  const emptyApi = await new AddTitleSearch({
    fetchCatalogue: async () => ({ok: true, json: async () => ({query: 'gamer', total: 0, items: []})}),
    readMainstream: async () => { fileReads++; return readFile(mainstreamFile, 'utf8'); },
  }).search({query: 'gamer'});
  assert.equal(fileReads, 0);
  assert.deepEqual(emptyApi.items, []);
  assert.equal(emptyApi.more, false);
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
  assert.equal(retailCalls, 5);
  assert.equal(indexerCalls, 4);
  assert.equal(wikidataCalls, 4);
  assert.equal(off.calls.archive, 0);
  assert.equal(off.calls.optional, 0);
  assert.equal(off.calls.irc, 0);
  assert.equal(off.calls.telegram, 0);
  assert.equal(gamer.pass, 'all');
  assert.equal(gamer.more, false);
  assert.equal(gamer.sources[0].origin, 'local-file');
  assert.deepEqual(gamer.items.map(item => ({title: item.title, source: item.source, publisher: item.publisher})), [{title: 'PC Gamer', source: 'Mainstream catalogue', publisher: 'Future'}]);
  assert.deepEqual(scientist.items.map(item => ({title: item.title, source: item.source})), [{title: 'New Scientist', source: 'Mainstream catalogue'}]);
  assert.deepEqual(flower.items, []);
  assert.equal(flower.more, false);
  assert.equal(flower.sources[0].name, 'Mainstream catalogue');
  assert.equal(flower.sources[0].returned, 0);
  assert.deepEqual(flower.failedSources, []);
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
    retailCalls = indexerCalls = wikidataCalls = 0;
    const opened = await widened.search({query: 'flower'});
    assert.equal(retailCalls, 1);
    assert.equal(indexerCalls, 1);
    assert.equal(wikidataCalls, 1);
    assert.equal(opened.pass, 'all');
    assert.equal(opened.sources.find(source => source.name === 'Local catalogue').returned, 1);
    assert.equal(opened.sources.find(source => source.name === 'Indexers').returned, 1);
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
    // No source has issues or a frequency for a release-name title, so it starts with none: nothing is invented.
    assert.equal(draft.issueSource.kind, 'none');
    assert.equal(draft.issueCount, 0);
    assert.equal(draft.defaults.frequency, 'unknown');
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

test('a throttled, failed or slow source is reported and never empties the other sources', async () => {
  let retailAttempts = 0;
  const waits = [];
  const {db, store} = catalogue();
  try {
    store.upsertTitle(title('arranger', 'The Flower Arranger'));
    const search = searchWith({
      catalogue: store,
      budgetMs: 150,
      sleep: async ms => { waits.push(ms); },
      titleDatabase: {search: () => ({available: true, items: [{id: 'wd:Q1', title: 'Flower magazine', aliases: [], publisher: '', language: 'English', sourceUrl: 'https://www.wikidata.org/wiki/Q1'}, {id: 'wd:Q2', title: 'The Flower Arranger'}]})},
      // The retailer's own throttle clears on the second attempt; the search waits instead of dropping it.
      publicationDiscovery: {search: async () => {
        if (++retailAttempts === 1) throw Object.assign(new Error('publication_search_rate_limited'), {status: 429, code: 'publication_search_rate_limited', quota: false});
        return {
          items: [
            {id: 'p1', title: 'Flora International', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/flora-international-magazine', relevance: 'related'},
            {id: 'p2', title: 'The Flower Arranger', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/the-flower-arranger-magazine'},
            {id: 'p3', title: 'Bird Weekly', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/bird'},
          ],
          sources: [{name: 'Pocketmags', status: 'responded', returned: 3}, {name: 'Google Books', status: 'not-configured', returned: 0, reason: 'api-key-required'}],
          errors: [],
        };
      }},
      magazineIdentity: {search: async () => { throw Object.assign(new Error('identity_provider_unavailable'), {code: 'identity_provider_unavailable'}); }},
      search: {discoverReleases: () => new Promise(() => {})},
    });
    const found = await search.search({query: 'flower'});
    assert.equal(retailAttempts, 2);
    assert.deepEqual(waits, [2100]);
    // Title matches first, one row per title, the provider-related title last, the unrelated one dropped.
    assert.deepEqual(found.items.map(item => [item.title, item.source]), [['Flower magazine', 'Title database'], ['The Flower Arranger', 'Local catalogue'], ['Flora International', 'Pocketmags']]);
    assert.deepEqual(found.items[1].sources, ['Local catalogue', 'Title database', 'Pocketmags']);
    assert.equal(found.items[2].relevance, 'related');
    const row = name => found.sources.find(source => source.name === name);
    assert.deepEqual([row('Local catalogue').returned, row('Title database').returned, row('Pocketmags').returned], [1, 2, 3]);
    assert.equal(row('Google Books').status, 'not-configured');
    assert.equal(row('Wikidata').status, 'failed');
    assert.equal(row('Indexers').status, 'timed-out');
    assert.deepEqual(found.failedSources, ['Indexers', 'Wikidata']);
    assert.deepEqual(found.errors, [{source: 'Indexers', code: 'search_budget'}, {source: 'Wikidata', code: 'identity_provider_unavailable'}]);
    assert.equal(found.partialFailure, true);
    assert.equal(found.more, false);
  } finally { db.close(); }
});

test('a missing or unreadable title database is skipped or reported without failing the search', async () => {
  const absent = await searchWith({titleDatabase: {search: () => ({available: false, items: []})}}).search({query: 'flower'});
  assert.equal(absent.sources.find(source => source.name === 'Title database').status, 'skipped');
  assert.equal(absent.partialFailure, false);
  const broken = await searchWith({titleDatabase: {search: () => { throw new Error('database disk image is malformed'); }}}).search({query: 'flower'});
  assert.equal(broken.sources.find(source => source.name === 'Title database').status, 'failed');
  assert.deepEqual(broken.failedSources, ['Title database']);
  assert.deepEqual(broken.items, []);
});

test('a hosted catalogue title matched by one of its aliases is kept', async () => {
  const found = await new AddTitleSearch({titleDatabase: null, fetchCatalogue: async () => ({ok: true, json: async () => ({query: 'magpi', total: 2, items: [{id: 'pi', title: 'Raspberry Pi Official Magazine', publisher: null, source: 'mainstream', aliases: ['The MagPi', 7]}, {id: 'other', title: 'Bird Weekly', publisher: null, source: 'mainstream', aliases: []}]})})}).search({query: 'magpi'});
  assert.deepEqual(found.items.map(item => [item.id, item.title, item.aliases]), [['pi', 'Raspberry Pi Official Magazine', ['The MagPi']]]);
  assert.equal(found.sources[0].returned, 1);
  found.items[0].title = 'changed';
  assert.equal(new AddTitleSearch({titleDatabase: null}).recall({query: 'magpi', candidateId: 'pi'}), null);
});

test('an archive title keeps the archive items that make it up', async () => {
  const found = await searchWith({titleDatabase: null, discoveryProviders: {
    record: {settings: {archiveEnabled: true, annasEnabled: false, libgenEnabled: false, openbooksEnabled: false}},
    search: async () => ({items: [{id: 'fg-1', title: 'Flower Grower 1950-05', date: '1950-05-01T00:00:00Z', url: 'https://archive.org/details/fg-1'}, {id: 'fg-2', title: 'Flower Grower 1950-06', year: '1950', url: 'https://archive.org/details/fg-2'}, {id: 'other', title: 'Flower Show Annual 1951', date: '1951', url: 'https://archive.org/details/other'}]}),
  }}).search({query: 'flower'});
  const grower = found.items.find(item => item.title === 'Flower Grower');
  assert.equal(grower.releaseCount, 2);
  assert.deepEqual(grower.sourceIssues, [{id: 'fg-1', title: 'Flower Grower 1950-05', date: '1950-05-01T00:00:00Z', url: 'https://archive.org/details/fg-1'}, {id: 'fg-2', title: 'Flower Grower 1950-06', date: '1950', url: 'https://archive.org/details/fg-2'}]);
  assert.deepEqual(found.items.find(item => item.title === 'Flower Show Annual').sourceIssues.map(row => row.id), ['other']);
});

test('results are one relevance-ranked list with merged sources, card details and few related titles', async () => {
  const wikidata = [
    {id: 'Q1', title: 'Flower City', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q1', aliases: [], types: ['Q41298'], issns: [{value: '1000-789X'}], description: 'Chinese literary magazine', inceptionYear: 1979, intervals: [{value: {amount: '+2', unit: 'http://www.wikidata.org/entity/Q5151'}}]},
    {id: 'Q2', title: 'The Flower Grower', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q2', aliases: [], types: ['Q41298'], issns: [], inceptionYear: 1914, endYear: 1967},
    {id: 'Q3', title: 'Fourth National Flower Show of the Society', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q3', aliases: [], types: ['Q2217301'], issns: []},
    {id: 'Q4', title: 'Flower', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q4', aliases: [], types: ['Q41298'], issns: [], description: 'American lifestyle magazine'},
    {id: 'Q5', title: 'Sunflower Journal', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q5', aliases: [], types: ['Q1002697'], issns: [{value: '1469-8552'}]},
    // A library "serial" with nothing else known is kept, after the confirmed periodicals of the same rank.
    {id: 'Q6', title: "Ladies' Flower-Garden", source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q6', aliases: [], types: ['Q2217301'], issns: []},
    {id: 'Q7', title: 'The flower grower : published monthly for both amateur and professional flower growers', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q7', aliases: [], types: ['Q2217301'], issns: [], inceptionYear: 1914},
    // Clearly not periodicals: a website, an advertisement, a one-off event.
    {id: 'Q8', title: 'FlowersofIndia.net', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q8', aliases: [], types: ['Q2217301'], issns: []},
    {id: 'Q9', title: 'Better flowers [advertisement and order form]', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q9', aliases: [], types: ['Q2217301'], issns: []},
    // A show's own news bulletin reads as a periodical, so it stays, unconfirmed.
    {id: 'Q10', title: 'Flower Show News', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q10', aliases: [], types: ['Q2217301'], issns: []},
  ];
  const related = ['Aquila', 'Natureza', 'Mollie', 'Garden Answers', 'Gardens Illustrated', 'Amateur Gardening', 'Flora International', 'Kew', 'Garden News', 'The English Garden', 'Homes and Gardens', 'Country Living'].map((name, index) => ({id: 'r' + index, title: name, source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/r' + index, relevance: 'related'}));
  const found = await searchWith({
    titleDatabase: null,
    metadata: {list: kind => kind === 'publication' ? [{id: 'lib', document: {title: 'The Flower Arranger', publisher: 'NAFAS', aliases: []}}] : []},
    magazineIdentity: {search: async () => ({items: wikidata})},
    publicationDiscovery: {search: async () => ({items: [{id: 'p1', title: 'The Flower Arranger', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/the-flower-arranger-magazine', coverUrl: 'https://pocketmags.imgix.net/cover.jpg'}, ...related]})},
    discoveryProviders: {
      record: {settings: {archiveEnabled: true, annasEnabled: false, libgenEnabled: false, openbooksEnabled: false}},
      search: async () => ({items: [{id: 'a1', title: 'Patons 5148 Flower and Butterfly Cardigan'}, {id: 'a2', title: 'Flower Grower 1950-05'}, {id: 'a3', title: 'Flower Grower 1950-06'}, {id: 'a4', title: "Curtis's Botanical Magazine, Or, Flower-garden Displayed, 1813"}]}),
    },
  }).search({query: 'flower'});
  assert.deepEqual(found.items.map(item => item.title), ['Flower', 'The Flower Arranger', 'Flower City', 'The flower grower : published monthly for both amateur and professional flower growers', 'The Flower Grower', 'Curtis s Botanical Magazine Or Flower garden Displayed 1813', 'Sunflower Journal', 'Flower Show News', "Ladies' Flower-Garden", 'Aquila', 'Natureza', 'Mollie', 'Garden Answers', 'Gardens Illustrated', 'Amateur Gardening', 'Flora International', 'Kew', 'Garden News', 'The English Garden']);
  assert.deepEqual(found.items.filter(item => item.unsure).map(item => item.title), ['Flower Show News', "Ladies' Flower-Garden"]);
  assert.equal(found.items.filter(item => item.relevance === 'related').length, 10);
  const card = name => found.items.find(item => item.title === name);
  assert.deepEqual(card('The Flower Arranger').sources, ['Library', 'Pocketmags']);
  assert.deepEqual([card('The Flower Arranger').inLibrary, card('The Flower Arranger').coverUrl, card('The Flower Arranger').publisher], [true, 'https://pocketmags.imgix.net/cover.jpg', 'NAFAS']);
  assert.deepEqual({description: card('Flower City').description, issn: card('Flower City').issn, frequency: card('Flower City').frequency, firstYear: card('Flower City').firstYear}, {description: 'Chinese literary magazine', issn: '1000-789X', frequency: 'every 2 months', firstYear: 1979});
  // The ended title merges its Wikidata record with the archive run and ranks after the current one.
  assert.deepEqual(card('The Flower Grower').sources, ['Wikidata', 'Internet Archive']);
  assert.deepEqual([card('The Flower Grower').stillPublished, card('The Flower Grower').lastYear], [false, 1967]);
  assert.equal(found.items.some(item => /Patons|National Flower Show|FlowersofIndia|Better flowers/.test(item.title)), false);
});

test('a cover address is looked up only from remembered results, by result id', async () => {
  const asked = [];
  const search = searchWith({
    titleDatabase: null,
    titleCovers: {get: async id => { asked.push(id); return search.coverUrlFor(id) ? {body: Buffer.from('image'), contentType: 'image/png'} : null; }},
    publicationDiscovery: {search: async () => ({items: [{id: 'Pocketmags-abc', title: 'Flower Arranger', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/a', coverUrl: 'https://files.coverscdn.com/a.jpg'}, {id: 'Pocketmags-def', title: 'Flower Garden', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/b'}]})},
  });
  assert.equal(search.coverUrlFor('Pocketmags-abc'), '');
  const found = await search.search({query: 'flower'});
  const [withCover, without] = ['Flower Arranger', 'Flower Garden'].map(name => found.items.find(item => item.title === name));
  assert.equal(search.coverUrlFor(withCover.id), 'https://files.coverscdn.com/a.jpg');
  assert.equal(search.coverUrlFor(without.id), '');
  assert.equal(search.coverUrlFor('https://files.coverscdn.com/a.jpg'), '');
  assert.deepEqual(await search.cover(encodeURIComponent(withCover.id)), {body: Buffer.from('image'), contentType: 'image/png'});
  assert.equal(await search.cover(without.id), null);
  for (const bad of ['', '%E0%A4%A', 'a/b', '%2Fetc', undefined]) assert.equal(await search.cover(bad), null);
  assert.deepEqual(asked, [withCover.id, without.id]);
  assert.equal(await searchWith({titleCovers: null}).cover(withCover.id), null);
});

test('an ampersand, a leading The and a trailing Magazine do not split one title into two results', async () => {
  const found = await searchWith({titleDatabase: null, magazineIdentity: {search: async () => ({items: [{id: 'Q7', title: 'Garden & Gun', source: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q7', aliases: [], types: ['Q41298'], issns: []}]})}, publicationDiscovery: {search: async () => ({items: [{id: 'p7', title: 'Garden and Gun Magazine', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/garden-and-gun-magazine'}, {id: 'p8', title: 'The Garden', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/the-garden'}]})}}).search({query: 'garden'});
  assert.deepEqual(found.items.map(item => [item.title, item.sources]), [['The Garden', ['Pocketmags']], ['Garden & Gun', ['Wikidata', 'Pocketmags']]]);
});
