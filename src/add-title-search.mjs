import {createHash} from 'node:crypto';
import {remoteMetadataTtlHours} from './metadata-cache.mjs';
import {groupReleaseTitles, normalizeTitle, publicationTitleFromRelease, titleMatchesQuery} from './release-title-group.mjs';
import {TitleDatabaseSearch} from './local-catalogue-search.mjs';
import {cadenceFromIntervals, cadenceLabel} from './magazine-forecast.mjs';
import {TitleCovers} from './title-cover.mjs';

const fail = (status, code) => Object.assign(Error(code), {status, code});
export const addTitleResultLimit = 500;
const recentResultMs = 30 * 60000;
const catalogueSearchUrl = 'https://magarr.media/catalogue/v1/search';
// Bumped when the shape or filtering of cached provider answers changes, so old answers are not replayed.
const cacheVersion = 'add-title5';
// Clearly not a periodical: a website address, an advertisement or catalogue, or a one-off event.
const notPeriodical = /\.(?:net|com|org)\b|\[[^\]]*(?:advertisement|order form|price list|catalog)[^\]]*\]|\b(?:show|exhibition|festival|conference|congress|convention|symposium)\b(?!.*\b(?:magazine|journal|news|review|bulletin)\b)/i;
// Titles that differ only by a leading "The" or a trailing "Magazine" are one magazine.
// "Garden & Gun" and "Garden and Gun Magazine" are one title too.
const mergeKey = title => { const name = normalizeTitle(title); return name.replace(/^the /, '').replace(/ magazine$/, '').replace(/ and /g, ' ') || name; };
const relatedLimit = 10;
// Two results with one name are one magazine unless something sets them apart. One source listing a name
// twice means two magazines when their country, language, ISSN, publisher or years differ ("Vanity Fair"
// of 1859, of 1868 and of today); sources that disagree only on detail still describe one magazine.
const apart = ['country', 'language', 'publisher', 'issn', 'firstYear', 'lastYear'];
const places = new Intl.DisplayNames(['en'], {type: 'region'}), tongues = new Intl.DisplayNames(['en'], {type: 'language'});
// "GB" and "United Kingdom" are one country, "en" and "English" one language.
function detail(item, key) {
  const value = String(item[key] ?? '').trim();
  try {
    if (key === 'country' && /^[A-Za-z]{2}$/.test(value)) return places.of(value.toUpperCase()).toLowerCase();
    if (key === 'language' && /^[A-Za-z]{2,3}$/.test(value)) return tongues.of(value.toLowerCase()).toLowerCase();
  } catch { /* not a code */ }
  return value.toLowerCase();
}
function sameTitle(kept, item) {
  const differ = key => Boolean(detail(kept, key) && detail(item, key)) && detail(kept, key) !== detail(item, key);
  if (differ('issn')) return false;
  if (!(item.sources || [item.source]).some(name => kept.sources.includes(name))) return true;
  // From one source, a second record is the same magazine only when it says nothing the first does not.
  const adds = (from, to) => apart.some(key => detail(from, key) && !detail(to, key));
  return !apart.some(differ) && !(adds(item, kept) && adds(kept, item));
}
const periodicalWord = /\b(?:magazine|journal|review|weekly|monthly|quarterly|gazette|bulletin|digest|news|newsletter|times|annual)\b/i;
// Lower is better: exact title, title starts with the query, a whole word of the title,
// part of a word, an alias only, a close spelling, then titles the provider only called related.
// How the title database matched, on the same scale. It also finds what the text comparison below cannot:
// an ISSN, a name typed without its spaces ("pcgamer"), a short name ("NatGeo"), "et" for "&".
const matchTier = {exact: 0, alias: 0.5, prefix: 3, word: 3, 'alias-word': 4, fuzzy: 4.5};
export function relevanceTier(item, query) {
  const found = matchTier[item.match];
  return found === undefined ? textTier(item, query) : Math.min(found, textTier(item, query));
}
function textTier(item, query) {
  const wanted = normalizeTitle(query), title = normalizeTitle(item.title);
  if (title === wanted || mergeKey(item.title) === mergeKey(query)) return 0;
  if (title.startsWith(wanted + ' ') || mergeKey(item.title).startsWith(mergeKey(query) + ' ')) return 1;
  const tokens = new Set(title.split(' '));
  if (wanted.split(' ').every(word => tokens.has(word) || tokens.has(word + 's') || tokens.has(word + 'es'))) return 2;
  if (titleMatchesQuery(item.title, query)) return 3;
  if (titleMatchesQuery(item.title, query, item.aliases)) return 4;
  if (item.relevance === 'close') return 4.5;
  return item.relevance === 'related' ? 5 : 6;
}
const cardFields = ['description', 'coverUrl', 'country', 'frequency', 'issn'];
// Local politeness throttles. They clear within seconds, so a search waits instead of losing the source.
const throttleCodes = new Set(['publication_search_rate_limited', 'publication_search_busy', 'identity_search_rate_limited', 'identity_search_busy', 'discovery_rate_limited', 'discovery_busy']);
const checkQuery = query => { if (typeof query !== 'string' || query.trim().length < 2 || query.length > 100 || /[\u0000-\u001f]/.test(query) || normalizeTitle(query).length < 2) throw fail(400, 'invalid_publication_query'); };
const clean = (value, max = 300) => typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';

function stableId(prefix, value) {
  return `${prefix}-${createHash('sha256').update(String(value)).digest('hex').slice(0, 24)}`;
}

// How the title server's row reads when it gave no titles. A busy server says when to ask again.
function serverFailure(error) {
  const busy = error?.code === 'metadata_server_busy' && Number.isFinite(error.retryAfter);
  return {name: 'Magarr server', status: 'failed', returned: 0, ...(busy ? {reason: 'busy', retryAfter: Math.min(300, Math.max(1, Math.ceil(error.retryAfter)))} : {})};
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
  // The provider matched the query on something other than the title text (topic or issue name).
  if (extra.relevance === 'related') item.relevance = 'related';
  // The title database matched a word one letter away from the query ("gardners world").
  if (extra.match === 'fuzzy') item.relevance = 'close';
  if (matchTier[extra.match] !== undefined) item.match = extra.match;
  // Card details, present only where the source supplies them.
  for (const key of cardFields) { const value = key === 'coverUrl' ? httpsUrl(extra[key]) : clean(extra[key] || '', key === 'description' ? 400 : 100); if (value) item[key] = value; }
  for (const key of ['firstYear', 'lastYear']) if (Number.isSafeInteger(extra[key]) && extra[key] > 1500 && extra[key] < 2200) item[key] = extra[key];
  if (typeof extra.stillPublished === 'boolean') item.stillPublished = extra.stillPublished;
  if (extra.inLibrary === true) item.inLibrary = true;
  // The library's own id, so a result that is already there opens that magazine.
  if (typeof extra.publicationId === 'string' && extra.publicationId && extra.publicationId.length <= 200) item.publicationId = extra.publicationId;
  // Kept because it may be a periodical, but the source does not confirm it; ranked after confirmed ones.
  if (extra.unsure === true) item.unsure = true;
  item.sources = [source];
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
  constructor({catalogue = null, metadataServer = null, titleDatabase, titleCovers, readMainstream = null, fetchCatalogue = null, metadata = null, publicationDiscovery = null, magazineIdentity = null, discoveryProviders = null, search = null, telegram = null, metadataCache = null, clock = Date.now, budgetMs = 8000, catalogueTimeoutMs = 2500, retryDelayMs = 2100, sleep = ms => new Promise(resolve => { setTimeout(resolve, ms).unref?.(); })} = {}) {
    this.firstServerMs = 1500;
    Object.assign(this, {catalogue, metadataServer, readMainstream, fetchCatalogue, metadata, publicationDiscovery, magazineIdentity, discoveryProviders, telegram, metadataCache, clock, budgetMs, catalogueTimeoutMs, retryDelayMs, sleep});
    this.releaseSearch = search;
    // The ingested title database sits beside the catalogue store unless one is supplied.
    this.titleDatabase = titleDatabase === undefined ? TitleDatabaseSearch.beside(catalogue?.db) : titleDatabase;
    this.recent = new Map();
    this.covers = titleCovers === undefined ? new TitleCovers({lookup: id => this.coverUrlFor(id)}) : titleCovers;
  }

  // The cover address of a result listed by a recent search. Only the server's own remembered results are read.
  coverUrlFor(resultId) {
    for (const entry of this.recent.values()) {
      if (this.clock() - entry.at > recentResultMs) continue;
      const item = entry.items.find(row => row.id === resultId);
      if (item?.coverUrl) return item.coverUrl;
    }
    return '';
  }

  // GET /api/v1/magazine-search/cover/{resultId}: {body, contentType}, or null for anything not servable.
  async cover(segment) {
    let resultId;
    try { resultId = decodeURIComponent(String(segment || '')); } catch { return null; }
    if (!this.covers || !resultId || resultId.includes('/')) return null;
    try { return await this.covers.get(resultId); } catch { return null; }
  }

  // Return a title listed by a recent search, so adding it does not depend on its source answering twice.
  recall({query, candidateId} = {}) {
    const entry = this.recent.get(normalizeTitle(query));
    if (!entry || this.clock() - entry.at > recentResultMs) return null;
    const item = entry.items.find(row => row.id === candidateId);
    return item ? {items: [structuredClone(item)], checkedAt: entry.checkedAt} : null;
  }

  async patient(loader) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await loader();
      } catch (error) {
        if (attempt >= 2 || !throttleCodes.has(error?.code) || error?.quota === true) throw error;
        await this.sleep(this.retryDelayMs);
      }
    }
  }

  async cached(provider, key, loader) {
    const load = async () => {
      try {
        const value = await this.patient(loader);
        const detail = {};
        if (Array.isArray(value?.sources)) detail.sources = value.sources;
        if (Array.isArray(value?.errors)) detail.errors = value.errors;
        if (!value || value.partialFailure) return {items: value?.items || [], partialFailure: true, code: value?.code || value?.errors?.[0]?.code || null, ...detail};
        // An unconfigured source is marked partial so it is not cached: it must be asked again once it is set up.
        return {items: value.items || [], partialFailure: value.skipped === true, skipped: value.skipped === true, ...detail};
      } catch (error) {
        return {items: [], partialFailure: true, code: error?.code || 'provider_unavailable'};
      }
    };
    if (!this.metadataCache) return load();
    return this.metadataCache.wrap(`${cacheVersion}:${provider}`, key, load, {ttlHours: remoteMetadataTtlHours});
  }

  localCatalogue(query) {
    if (typeof this.catalogue?.searchTitles !== 'function') return {items: [], source: {name: 'Local catalogue', status: 'skipped', returned: 0}};
    try {
      const items = this.catalogue.searchTitles(query, {limit: addTitleResultLimit, substring: true}).map(row => candidate('Local catalogue', stableId('cat', row.id), row.title, {
        country: row.country,
        issn: row.issn,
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

  titleDatabaseSearch(query) {
    const name = 'Title database';
    if (typeof this.titleDatabase?.search !== 'function') return {items: [], source: {name, status: 'skipped', returned: 0, reason: 'not-installed'}};
    try {
      const found = this.titleDatabase.search(query, {limit: addTitleResultLimit});
      if (found?.available === false) return {items: [], source: {name, status: 'skipped', returned: 0, reason: 'not-installed'}};
      const items = (found?.items || []).map(row => candidate(name, stableId('db', row.id), row.title, {
        match: row.match,
        aliases: row.aliases,
        publisher: row.publisher,
        language: row.language,
        country: row.country,
        frequency: row.frequency,
        issn: row.issn,
        firstYear: row.firstYear,
        lastYear: row.lastYear,
        stillPublished: Number.isSafeInteger(row.lastYear) ? false : undefined,
        sourceUrl: row.sourceUrl,
        recordType: 'catalogue-title',
        coverage: 'Ingested magazine title metadata. Review the edition before adding.',
      })).filter(Boolean);
      return {items, source: {name, status: 'responded', returned: items.length}};
    } catch {
      return {items: [], source: {name, status: 'failed', returned: 0}};
    }
  }

  // Titles from the Magarr metadata server this build was made for. The title database is only there:
  // an installed app holds no copy, so without the server the other sources answer alone.
  async serverTitles(query) {
    return {items: this.serverItems((await this.metadataServer.searchTitles(query, {limit: addTitleResultLimit})).items)};
  }

  serverItems(rows) {
    return (rows || []).map(row => typeof row?.id === 'string' ? candidate('Magarr server', stableId('srv', row.id), row.title, {
      ...row,
      stillPublished: Number.isSafeInteger(row.lastYear) ? false : undefined,
      inLibrary: undefined,
      recordType: 'catalogue-title',
      coverage: 'Magarr metadata server. Review the edition before adding.',
    }) : null).filter(Boolean);
  }

  // Bulk import asks for every magazine name in a folder at once, in one request to the server.
  // `available` is false when the server did not answer, so an empty list is not read as "no such magazine".
  async knownMany(queries) {
    if (!Array.isArray(queries) || !queries.length || queries.length > 200) throw fail(400, 'invalid_publication_query');
    const texts = queries.map(query => clean(query, 100)), wanted = [...new Set(texts.filter(text => text.length > 1))];
    const found = new Map();
    let available = false;
    if (wanted.length && this.metadataServer?.available()) try {
      const answers = await this.metadataServer.searchMany(wanted, {limit: 25});
      wanted.forEach((text, index) => found.set(text, this.serverItems(answers[index].items)));
      available = true;
    } catch { /* reported as unavailable */ }
    return {available, results: texts.map((text, index) => {
      let items = found.get(text) || [], source = 'Magarr server';
      if (!items.length && text.length > 1) ({items, source: {name: source}} = this.titleDatabaseSearch(text));
      return {query: queries[index], source, items: items.map(item => ({item, tier: relevanceTier(item, text)})).sort((a, b) => a.tier - b.tier).slice(0, 25).map(({item}) => item)};
    })};
  }

  async known(query) {
    if (clean(query, 100).length < 2) throw fail(400, 'invalid_publication_query');
    const {available, results: [{items, source}]} = await this.knownMany([query]);
    return {available, items, source};
  }

  // What the page shows at once: the server's titles and the ones already here. The full search follows.
  async first({query} = {}) {
    checkQuery(query);
    const local = [this.localCatalogue(query), this.library(query)];
    let server = null;
    if (this.metadataServer?.available()) {
      // The server is given a moment. After that the list is shown without it, and the full search,
      // which asks the same question, adds its titles when they come.
      const asked = this.serverTitles(query).then(({items}) => ({items, source: {name: 'Magarr server', status: 'responded', returned: items.length}}), error => ({items: [], source: serverFailure(error)}));
      let timer;
      const late = new Promise(resolve => { timer = setTimeout(() => resolve({items: [], source: {name: 'Magarr server', status: 'pending', returned: 0}}), this.firstServerMs); timer.unref?.(); });
      server = await Promise.race([asked, late]);
      clearTimeout(timer);
    }
    const answers = server ? [server, ...local] : local;
    return {...this.remember(query, answers.map(answer => answer.items)), pass: 'first', more: false, sources: answers.map(answer => answer.source)};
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
        const aliases = Array.isArray(row.aliases) ? row.aliases.filter(alias => typeof alias === 'string') : [];
        if (!titleMatchesQuery(title, query, aliases)) continue;
        const item = candidate('Mainstream catalogue', this.catalogueId(row, title), title, {
          aliases,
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
          description: row.document.summary,
          inLibrary: true,
          publicationId: row.id,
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
      // Drop only what is clearly not a periodical. Anything else stays; a title with no magazine class,
      // ISSN, frequency or start year is kept as unsure and ranked after the confirmed ones.
      const cadence = cadenceFromIntervals(row.intervals);
      const magazine = Array.isArray(row.types) && row.types.includes('Q41298'), issn = row.issns?.length > 0;
      if (!magazine && !issn && (notPeriodical.test(row.title || '') || row.types?.includes('Q35127'))) continue;
      const unsure = Array.isArray(row.types) && !magazine && !row.types.includes('Q1002697') && !issn && !cadence && !Number.isSafeInteger(row.inceptionYear);
      const item = candidate('Wikidata', row.id, row.title, {sourceUrl: row.sourceUrl, aliases: row.aliases, description: row.description, issn: row.issns?.[0]?.value, frequency: cadence ? cadenceLabel(cadence) : '', firstYear: row.inceptionYear, lastYear: row.endYear, stillPublished: Number.isSafeInteger(row.endYear) ? false : undefined, unsure, coverage: 'Wikidata identity candidate. Review the edition before adding.'});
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
        relevance: row.relevance,
        coverUrl: row.coverUrl,
        description: row.description,
      });
      if (item) items.push(item);
    }
    const sources = [];
    for (const row of Array.isArray(found?.sources) ? found.sources : []) {
      if (typeof row?.name !== 'string' || !row.name) continue;
      const source = {name: clean(row.name, 60), status: clean(row.status || 'responded', 30), returned: Number.isInteger(row.returned) ? row.returned : 0};
      if (typeof row.reason === 'string' && row.reason) source.reason = clean(row.reason, 60);
      sources.push(source);
    }
    for (const row of found?.errors || []) {
      if (typeof row?.source === 'string' && row.source && !sources.some(source => source.name === row.source)) sources.push({name: clean(row.source, 60), status: 'failed', returned: 0});
    }
    return {items, partialFailure: found?.partialFailure === true, errors: found?.errors || [], sources};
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
        let items = groupedCandidates(found?.items || [], query, name, id, 'Search only. No file was downloaded.');
        // The archive's magazine collections also hold single books, patterns and pamphlets. A periodical
        // shows as a run of items under one title, or names itself as one.
        if (id === 'archive') items = items.filter(item => item.releaseCount > 1 || periodicalWord.test(item.title));
        // Archive items are individual scans: keep each title's items so an added title starts with real issues.
        if (id === 'archive') for (const item of items) {
          const rows = (found?.items || []).filter(row => typeof row?.id === 'string' && typeof row.title === 'string' && normalizeTitle(publicationTitleFromRelease(row.title)) === normalizeTitle(item.title));
          if (rows.length) item.sourceIssues = rows.slice(0, 50).map(row => ({id: row.id.slice(0, 200), title: clean(row.title), date: clean(row.date || row.year || '', 40), url: httpsUrl(row.url)}));
        }
        return {items};
      });
      progressive.push({name, status: value.partialFailure ? 'failed' : 'responded', items: value.items || [], code: value.code || null});
    }
  }

  // One pass over every enabled source. Sources run side by side; a slow or failed source is
  // reported in `sources` and `failedSources` and never empties the others. `more` is accepted
  // for older clients and no longer changes what is searched.
  async search({query} = {}) {
    checkQuery(query);
    const key = normalizeTitle(query);
    const buckets = [];
    const sources = [];
    const errors = [];
    const jobs = [];
    const slot = (name, fn) => {
      const job = {name, done: false, value: null};
      job.promise = Promise.resolve().then(fn).then(value => { job.done = true; job.value = value; }).catch(error => { job.done = true; job.value = {items: [], partialFailure: true, code: error?.code || 'provider_unavailable', ...(name === 'server' ? {failure: serverFailure(error)} : {})}; });
      jobs.push(job);
      return job;
    };
    const serverJob = this.metadataServer?.available() ? slot('server', () => this.serverTitles(query)) : null;
    const mainstreamJob = slot('mainstream', () => this.mainstream(query));
    const indexerJob = typeof this.releaseSearch?.discoverReleases === 'function' ? slot('indexers', () => this.cached('indexers', key, () => this.loadIndexers(query))) : null;
    const wikidataJob = typeof this.magazineIdentity?.search === 'function' ? slot('wikidata', () => this.cached('wikidata', key, () => this.loadWikidata(query))) : null;
    const retailJob = typeof this.publicationDiscovery?.search === 'function' ? slot('retail', () => this.cached('publication-discovery', key, () => this.loadRetail(query))) : null;
    const progressive = [];
    const discoveryJob = this.discoveryProviders ? slot('discovery', () => this.discoveryChain(query, key, progressive)) : null;
    const settled = settleWithin(jobs, this.budgetMs);
    // Local sources answer while the remote ones are in flight.
    const local = this.localCatalogue(query);
    const database = this.titleDatabaseSearch(query);
    const library = this.library(query);
    const telegramIndex = this.telegramIndex(query);
    await settled;

    const fromLocal = found => {
      buckets.push(found.items);
      sources.push(found.source);
      if (found.source.status === 'failed') errors.push({source: found.source.name, code: 'source_unavailable'});
    };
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
      buckets.push(value.items || []);
      if (Array.isArray(value.sources) && value.sources.length) {
        // A provider that fronts several sources reports each one separately.
        for (const row of value.sources) {
          sources.push(row);
          if (row.status === 'failed') errors.push({source: row.name, code: (value.errors || []).find(error => error?.source === row.name)?.code || value.code || 'provider_unavailable'});
        }
        return;
      }
      if (value.partialFailure) errors.push({source: name, code: value.code || 'provider_unavailable'});
      sources.push(value.failure || {name, status: value.partialFailure ? 'failed' : 'responded', returned: (value.items || []).length});
    };

    if (serverJob) take('Magarr server', serverJob);
    if (mainstreamJob.done && mainstreamJob.value?.source) {
      fromLocal(mainstreamJob.value);
      if (mainstreamJob.value.source.status === 'failed') errors[errors.length - 1].code = 'catalogue_unavailable';
    } else {
      sources.push({name: 'Mainstream catalogue', status: 'timed-out', returned: 0});
      errors.push({source: 'Mainstream catalogue', code: 'search_budget'});
    }
    fromLocal(local);
    fromLocal(database);
    fromLocal(library);
    fromLocal(telegramIndex);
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
    sources.push({name: 'Telegram', status: 'skipped', returned: 0, reason: 'index-only'});
    take('Pocketmags and Google Books', retailJob);
    sources.push({name: 'ISSN Portal', status: 'skipped', returned: 0, reason: 'no-title-search'});

    const failedSources = sources.filter(source => source.status === 'failed' || source.status === 'timed-out').map(source => source.name);
    const {items, limited, checkedAt} = this.remember(query, buckets);
    return {
      query: query.trim(),
      pass: 'all',
      more: false,
      items,
      sources,
      failedSources,
      errors,
      partialFailure: errors.length > 0 || failedSources.length > 0,
      limited,
      cached: false,
      checkedAt,
      coverage: 'Every enabled source is searched in one pass: the Magarr server, the mainstream and local catalogues, your library, and configured discovery sources. Successful remote answers are cached for about 30 days. This search does not download magazine files.',
    };
  }

  // Merge and rank the sources' titles, and remember the list so one of them can be added.
  remember(query, buckets) {
    const key = normalizeTitle(query);
    // One list ranked by relevance across sources. The same title from several sources is one result
    // that lists every source; the first source seen stays the one that is added.
    const groups = new Map();
    const all = [];
    let order = 0;
    for (const bucket of buckets) {
      // The title server lists its titles best first, by how the name matches and how widely the title is read.
      // A title it lists before another is never ranked below it here ("vog": Vogue before Vog Volapuka).
      const tiers = (bucket || []).map(item => item?.title ? relevanceTier(item, query) : 6);
      for (let index = tiers.length - 2; index >= 0; index--) if (bucket[index]?.match && bucket[index + 1]?.match) tiers[index] = Math.min(tiers[index], tiers[index + 1]);
      for (const [index, item] of (bucket || []).entries()) {
        if (!item?.title) continue;
        const tier = tiers[index];
        if (tier > 5) continue;
        const identity = mergeKey(item.title);
        if (!identity) continue;
        const named = groups.get(identity) || [];
        const group = named.find(entry => sameTitle(entry.item, item));
        if (!group) {
          if (!named.length) groups.set(identity, named);
          named.push({item: {...item, sources: [...(item.sources || [item.source])]}, tier, order: order++});
          all.push(named.at(-1));
          continue;
        }
        const kept = group.item;
        group.tier = Math.min(group.tier, tier);
        if (tier < 5) delete kept.relevance;
        for (const name of item.sources || [item.source]) if (!kept.sources.includes(name)) kept.sources.push(name);
        for (const key of ['publisher', 'language', 'sourceUrl', ...cardFields, 'firstYear', 'lastYear']) if (!kept[key] && item[key]) kept[key] = item[key];
        if (kept.stillPublished === undefined && typeof item.stillPublished === 'boolean') kept.stillPublished = item.stillPublished;
        if (item.inLibrary) kept.inLibrary = true;
        if (item.publicationId) kept.publicationId = item.publicationId;
        if (!item.unsure) delete kept.unsure;
      }
    }
    // Within a tier: titles still published before ended ones, then titles with an ISSN or publisher.
    // An unconfirmed periodical follows every confirmed direct match, unless its title is exactly the query.
    const doubt = group => Number(group.item.unsure === true && group.tier > 0 && group.tier < 5);
    const ranked = all.sort((a, b) => (a.tier === 5) - (b.tier === 5) || doubt(a) - doubt(b) || a.tier - b.tier
      || Number(a.item.stillPublished === false) - Number(b.item.stillPublished === false)
      || Number(!(a.item.match || a.item.issn || a.item.publisher)) - Number(!(b.item.match || b.item.issn || b.item.publisher))
      || a.order - b.order);
    const direct = ranked.filter(group => group.tier < 5);
    const merged = [...direct, ...ranked.filter(group => group.tier === 5).slice(0, direct.length ? relatedLimit : relatedLimit * 2)].map(group => group.item);
    const at = this.clock(), checkedAt = new Date(at).toISOString(), items = merged.slice(0, addTitleResultLimit);
    this.recent.delete(key);
    this.recent.set(key, {at, checkedAt, items: structuredClone(items)});
    if (this.recent.size > 20) this.recent.delete(this.recent.keys().next().value);
    return {query: query.trim(), items, limited: merged.length > addTitleResultLimit, checkedAt};
  }
}
