import {createHash} from 'node:crypto';
import {remoteMetadataTtlHours} from './metadata-cache.mjs';
import {groupReleaseTitles, normalizeTitle, titleMatchesQuery} from './release-title-group.mjs';

const fail = (status, code) => Object.assign(Error(code), {status, code});
export const addTitleResultLimit = 500;
const catalogueSearchUrl = 'https://magarr.media/catalogue/v1/search';
const clean = (value, max = 300) => typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';

function stableId(prefix, value) {
  return `${prefix}-${createHash('sha256').update(String(value)).digest('hex').slice(0, 24)}`;
}

function httpsUrl(value) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function candidate(source, id, title, extra = {}) {
  const name = clean(title);
  if (!name || typeof id !== 'string' || !id || id.length > 150) return null;
  const item = {
    id,
    title: name,
    source,
    sourceUrl: httpsUrl(extra.sourceUrl),
    publisher: clean(extra.publisher || ''),
    language: clean(extra.language || '', 20),
    aliases: Array.isArray(extra.aliases) ? extra.aliases.filter(alias => typeof alias === 'string' && alias.trim()).map(alias => clean(alias)).slice(0, 20) : [],
    recordType: extra.recordType || 'publication-title',
    coverage: clean(extra.coverage || '', 500),
  };
  if (Number.isInteger(extra.releaseCount) && extra.releaseCount > 0) item.releaseCount = extra.releaseCount;
  return item;
}

function groupedCandidates(items, query, source, prefix, coverage) {
  return groupReleaseTitles(items, query).map(group => candidate(
    source,
    stableId(prefix, normalizeTitle(group.title)),
    group.title,
    {releaseCount: group.count, recordType: 'grouped-title', coverage},
  )).filter(Boolean);
}

function settleWithin(jobs, ms) {
  if (!jobs.length) return Promise.resolve();
  return new Promise(resolve => {
    let pending = jobs.length;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    timer.unref?.();
    for (const job of jobs) job.promise.then(() => { if (--pending === 0) finish(); });
  });
}

export class AddTitleSearch {
  constructor({catalogue = null, readMainstream = null, fetchCatalogue = null, metadata = null, publicationDiscovery = null, magazineIdentity = null, discoveryProviders = null, search = null, telegram = null, metadataCache = null, clock = Date.now, budgetMs = 11000, catalogueTimeoutMs = 2500} = {}) {
    Object.assign(this, {catalogue, readMainstream, fetchCatalogue, metadata, publicationDiscovery, magazineIdentity, discoveryProviders, telegram, metadataCache, clock, budgetMs, catalogueTimeoutMs});
    this.releaseSearch = search;
  }

  async cached(provider, key, loader) {
    const load = async () => {
      try {
        const value = await loader();
        if (!value || value.partialFailure) return {items: value?.items || [], partialFailure: true, code: value?.code || null};
        return {items: value.items || [], partialFailure: false, skipped: value.skipped === true};
      } catch (error) {
        return {items: [], partialFailure: true, code: error?.code || 'provider_unavailable'};
      }
    };
    if (!this.metadataCache) return load();
    return this.metadataCache.wrap(`add-title:${provider}`, key, load, {ttlHours: remoteMetadataTtlHours});
  }

  localCatalogue(query) {
    if (typeof this.catalogue?.searchTitles !== 'function') return {items: [], source: {name: 'Local catalogue', status: 'skipped', returned: 0}};
    try {
      const items = this.catalogue.searchTitles(query, {limit: addTitleResultLimit, substring: true}).map(row => candidate('Local catalogue', stableId('cat', row.id), row.title, {
        publisher: row.publisher,
        language: row.language,
        sourceUrl: row.sourceUrl,
        recordType: 'catalogue-title',
        coverage: 'Self-hosted magazine catalogue.',
      })).filter(Boolean);
      return {items, source: {name: 'Local catalogue', status: 'responded', returned: items.length}};
    } catch {
      return {items: [], source: {name: 'Local catalogue', status: 'failed', returned: 0}};
    }
  }

  catalogueId(row, title) {
    const id = typeof row?.id === 'string' ? row.id.trim() : '';
    if (id && id.length <= 150 && !/[\u0000-\u001f]/.test(id)) return id;
    return stableId('main', id || title);
  }

  async remoteCatalogue(query) {
    const fetchCatalogue = this.fetchCatalogue || globalThis.fetch;
    if (typeof fetchCatalogue !== 'function') return null;
    try {
      const endpoint = new URL(catalogueSearchUrl);
      endpoint.searchParams.set('q', query.trim());
      const response = await fetchCatalogue(endpoint, {redirect: 'error', signal: AbortSignal.timeout(this.catalogueTimeoutMs)});
      if (!response || response.ok !== true || typeof response.json !== 'function') return null;
      const document = await response.json();
      if (!document || !Array.isArray(document.items)) return null;
      const items = [];
      for (const row of document.items) {
        if (!row || typeof row !== 'object') continue;
        if (row.source && row.source !== 'mainstream') continue;
        const title = row.title;
        if (!titleMatchesQuery(title, query)) continue;
        const item = candidate('Mainstream catalogue', this.catalogueId(row, title), title, {
          publisher: row.publisher,
          recordType: 'catalogue-title',
          coverage: 'Magarr mainstream catalogue.',
        });
        if (item) items.push(item);
      }
      return {items, source: {name: 'Mainstream catalogue', status: 'responded', returned: items.length, origin: 'catalogue-api'}};
    } catch {
      return null;
    }
  }

  async mainstreamFile(query) {
    if (typeof this.readMainstream !== 'function') return {items: [], source: {name: 'Mainstream catalogue', status: 'skipped', returned: 0, origin: 'local-file'}};
    try {
      const loaded = await this.readMainstream();
      const document = typeof loaded === 'string' ? JSON.parse(loaded) : loaded;
      const rows = Array.isArray(document?.publications) ? document.publications : [];
      const items = [];
      for (const row of rows) {
        const title = row?.document?.title || row?.title;
        const aliases = row?.document?.aliases || row?.aliases || [];
        if (!titleMatchesQuery(title, query, aliases)) continue;
        const item = candidate('Mainstream catalogue', stableId('main', row.id || title), title, {
          aliases,
          publisher: row?.document?.publisher || row?.publisher,
          recordType: 'catalogue-title',
          coverage: 'Magarr mainstream catalogue seed.',
        });
        if (item) items.push(item);
      }
      return {items, source: {name: 'Mainstream catalogue', status: 'responded', returned: items.length, origin: 'local-file'}};
    } catch {
      return {items: [], source: {name: 'Mainstream catalogue', status: 'failed', returned: 0, origin: 'local-file'}};
    }
  }

  async mainstream(query) {
    const remote = await this.remoteCatalogue(query);
    if (remote) return remote;
    return this.mainstreamFile(query);
  }

  mainstreamResponse(query, mainstream) {
    return {
      query: query.trim(),
      pass: 'mainstream',
      more: true,
      items: mainstream.items.slice(0, addTitleResultLimit),
      sources: [mainstream.source],
      errors: mainstream.source.status === 'failed' ? [{source: 'Mainstream catalogue', code: 'catalogue_unavailable'}] : [],
      partialFailure: mainstream.source.status === 'failed',
      limited: mainstream.items.length > addTitleResultLimit,
      cached: false,
      checkedAt: new Date(this.clock()).toISOString(),
      coverage: 'Mainstream catalogue. Choose More to search the local catalogue, library, and configured sources. This search does not download magazine files.',
    };
  }

  library(query) {
    if (typeof this.metadata?.list !== 'function') return {items: [], source: {name: 'Library', status: 'skipped', returned: 0}};
    try {
      const items = [];
      for (const row of this.metadata.list('publication')) {
        const title = row?.document?.title;
        const aliases = row?.document?.aliases || [];
        if (!titleMatchesQuery(title, query, aliases)) continue;
        const item = candidate('Library', stableId('lib', row.id), title, {
          aliases,
          publisher: row.document.publisher,
          language: row.document.language,
          coverage: 'Already in your library.',
        });
        if (item) items.push(item);
      }
      return {items, source: {name: 'Library', status: 'responded', returned: items.length}};
    } catch {
      return {items: [], source: {name: 'Library', status: 'failed', returned: 0}};
    }
  }

  telegramIndex(query) {
    if (typeof this.telegram?.store?.listMedia !== 'function') return {items: [], source: {name: 'Telegram index', status: 'skipped', returned: 0}};
    try {
      const found = this.telegram.store.listMedia({query, type: 'document', limit: 100});
      const items = groupedCandidates(found.items || [], query, 'Telegram', 'tg', 'Indexed Telegram filenames. No file was downloaded.');
      return {items, source: {name: 'Telegram index', status: 'responded', returned: items.length}};
    } catch {
      return {items: [], source: {name: 'Telegram index', status: 'failed', returned: 0}};
    }
  }

  async loadIndexers(query) {
    const found = await this.releaseSearch.discoverReleases(query);
    const items = groupedCandidates(found.releases || [], query, 'Indexers', 'idx', 'Grouped from torrent and Usenet release names. No file was downloaded.');
    const names = new Set(found.skipped || []);
    const unconfigured = !found.releases?.length && !(found.errors || []).length && names.has('Prowlarr') && names.has('Newznab');
    return {items, partialFailure: (found.errors || []).length > 0, skipped: unconfigured, code: found.errors?.[0]?.code || null};
  }

  async loadWikidata(query) {
    const found = await this.magazineIdentity.search({query});
    const items = [];
    for (const row of found?.items || []) {
      const item = candidate('Wikidata', row.id, row.title, {sourceUrl: row.sourceUrl, aliases: row.aliases, coverage: 'Wikidata identity candidate. Review the edition before adding.'});
      if (item) items.push(item);
    }
    return {items};
  }

  async loadRetail(query) {
    const found = await this.publicationDiscovery.search({query});
    const items = [];
    for (const row of found?.items || []) {
      const item = candidate(row.source || 'Publication discovery', row.id, row.title, {
        sourceUrl: row.sourceUrl,
        publisher: row.publisher,
        language: row.language,
        aliases: row.aliases,
        coverage: row.coverage,
      });
      if (item) items.push(item);
    }
    return {items, partialFailure: found?.partialFailure === true, errors: found?.errors || []};
  }

  async fetchTelegramPosts(query) {
    const found = await this.telegram.publicSearch.search({query});
    if (found?.blocked) return {items: [], partialFailure: true, code: found.blocked};
    const posts = [];
    for (const post of found?.items || []) if (post?.media?.name) posts.push({title: post.media.name});
    return {items: groupedCandidates(posts, query, 'Telegram', 'tg', 'Public Telegram filenames. No file was downloaded.')};
  }

  discoverySteps(query) {
    const settings = this.discoveryProviders?.record?.settings || {};
    return [
      ['Internet Archive', 'archive', settings.archiveEnabled === true, () => this.discoveryProviders.search({query, page: 1})],
      ["Anna's Archive", 'annas', settings.annasEnabled === true, () => this.discoveryProviders.searchOptional({provider: 'annas', query})],
      ['LibGen', 'libgen', settings.libgenEnabled === true, () => this.discoveryProviders.searchOptional({provider: 'libgen', query})],
      ['Openbooks', 'openbooks', settings.openbooksEnabled === true, () => this.discoveryProviders.searchIrc({query})],
    ];
  }

  async discoveryChain(query, key, progressive) {
    for (const [name, id, enabled, load] of this.discoverySteps(query)) {
      if (!enabled) {
        progressive.push({name, status: 'skipped', items: []});
        continue;
      }
      const value = await this.cached(id, key, async () => {
        const found = await load();
        return {items: groupedCandidates(found?.items || [], query, name, id, 'Search only. No file was downloaded.')};
      });
      progressive.push({name, status: value.partialFailure ? 'failed' : 'responded', items: value.items || [], code: value.code || null});
    }
  }

  async search({query, more = false} = {}) {
    if (typeof query !== 'string' || query.trim().length < 2 || query.length > 100 || /[\u0000-\u001f]/.test(query) || normalizeTitle(query).length < 2) throw fail(400, 'invalid_publication_query');
    const key = normalizeTitle(query);
    if (more !== true) return this.mainstreamResponse(query, await this.mainstream(query));
    const buckets = [];
    const sources = [];
    const errors = [];
    const mainstreamPromise = this.mainstream(query);
    const local = this.localCatalogue(query);
    const library = this.library(query);
    const telegramIndex = this.telegramIndex(query);
    const jobs = [];
    const slot = (name, fn) => {
      const job = {name, done: false, value: null};
      job.promise = Promise.resolve().then(fn).then(value => { job.done = true; job.value = value; }).catch(error => { job.done = true; job.value = {items: [], partialFailure: true, code: error?.code || 'provider_unavailable'}; });
      jobs.push(job);
      return job;
    };
    const indexerJob = typeof this.releaseSearch?.discoverReleases === 'function' ? slot('indexers', () => this.cached('indexers', key, () => this.loadIndexers(query))) : null;
    const wikidataJob = typeof this.magazineIdentity?.search === 'function' ? slot('wikidata', () => this.cached('wikidata', key, () => this.loadWikidata(query))) : null;
    const retailJob = typeof this.publicationDiscovery?.search === 'function' ? slot('retail', () => this.cached('publication-discovery', key, () => this.loadRetail(query))) : null;
    const telegramJob = typeof this.telegram?.publicSearch?.search === 'function' && typeof this.telegram?.status === 'function'
      ? slot('telegram-public', async () => {
        let status;
        try { status = await this.telegram.status(); } catch { return {items: [], partialFailure: true, code: 'telegram_unavailable'}; }
        if (status?.configured !== true || status?.authorized !== true) return {items: [], skipped: true};
        return this.cached('telegram-public', key, () => this.fetchTelegramPosts(query));
      })
      : null;
    const progressive = [];
    const discoveryJob = this.discoveryProviders ? slot('discovery', () => this.discoveryChain(query, key, progressive)) : null;
    const settled = settleWithin(jobs, this.budgetMs);
    const mainstream = await mainstreamPromise;
    buckets.push(mainstream.items, local.items, library.items, telegramIndex.items);
    await settled;

    const take = (name, job) => {
      if (!job) {
        sources.push({name, status: 'skipped', returned: 0});
        return;
      }
      if (!job.done) {
        sources.push({name, status: 'timed-out', returned: 0});
        errors.push({source: name, code: 'search_budget'});
        return;
      }
      const value = job.value || {items: []};
      if (value.skipped) {
        sources.push({name, status: 'skipped', returned: 0});
        return;
      }
      if (value.partialFailure) errors.push({source: name, code: value.code || 'provider_unavailable'});
      buckets.push(value.items || []);
      sources.push({name, status: value.partialFailure ? 'failed' : 'responded', returned: (value.items || []).length});
    };

    sources.push(mainstream.source, local.source, library.source, telegramIndex.source);
    take('Indexers', indexerJob);
    take('Wikidata', wikidataJob);
    if (!discoveryJob) {
      for (const name of ['Internet Archive', "Anna's Archive", 'LibGen', 'Openbooks']) sources.push({name, status: 'skipped', returned: 0});
    } else {
      const steps = this.discoverySteps(query);
      for (const [name, , enabled] of steps) {
        const row = progressive.find(item => item.name === name);
        if (row) {
          if (row.status === 'failed') errors.push({source: name, code: row.code || 'provider_unavailable'});
          buckets.push(row.items || []);
          sources.push({name, status: row.status, returned: (row.items || []).length});
        } else if (!enabled) sources.push({name, status: 'skipped', returned: 0});
        else {
          sources.push({name, status: 'timed-out', returned: 0});
          errors.push({source: name, code: 'search_budget'});
        }
      }
    }
    take('Telegram', telegramJob);
    take('Pocketmags and Google Books', retailJob);
    sources.push({name: 'ISSN Portal', status: 'skipped', returned: 0, reason: 'no-title-search'});

    const seen = new Set();
    const merged = [];
    for (const bucket of buckets) {
      for (const item of bucket || []) {
        if (!item?.title || !titleMatchesQuery(item.title, query, item.aliases)) continue;
        const identity = normalizeTitle(item.title);
        if (!identity || seen.has(identity)) continue;
        seen.add(identity);
        merged.push(item);
      }
    }
    return {
      query: query.trim(),
      pass: 'more',
      more: false,
      items: merged.slice(0, addTitleResultLimit),
      sources,
      errors,
      partialFailure: errors.length > 0 || sources.some(source => source.status === 'failed' || source.status === 'timed-out'),
      limited: merged.length > addTitleResultLimit,
      cached: false,
      checkedAt: new Date(this.clock()).toISOString(),
      coverage: 'Mainstream catalogue first, then the local catalogue, library, and configured discovery sources. Successful remote answers are cached for about 30 days. This search does not download magazine files.',
    };
  }
}
