// Owns the local magazine catalogue: mainstream refresh in the background,
// and a search gate that leaves non-mainstream sources for titles the catalogue does not know.
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdir, lstat} from 'node:fs/promises';
import path from 'node:path';
import {MagazineCatalogue} from './magazine-catalogue.mjs';
import {openReplaceable} from './store-recovery.mjs';
import {parseTitleCatalogue} from './catalogue-import.mjs';
import {planCatalogueRefresh} from './catalogue-refresh.mjs';
import {planCurrentRelease} from './current-release-sources.mjs';
import {issnResourceUrl, planGoogleVolumes, planIssnRecord, planWikidataIdentity} from './historic-catalogue-sources.mjs';
import {planManualSearch} from './manual-source-gate.mjs';
import {readBoundedResponse} from './bounded-response.mjs';

const MANUAL = {
  'internet-archive': 'search',
  'annas-archive': 'searchOptional',
  libgen: 'searchOptional',
  openbooks: 'searchIrc',
};

function words(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function titleHasWords(title, query) {
  const terms = words(query).filter(term => term.length >= 2);
  const found = new Set(words(title));
  return terms.length > 0 && terms.every(term => found.has(term));
}

function textValue(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return null;
}

export function issnPortalRecord(payload, issn) {
  const graph = Array.isArray(payload?.['@graph']) ? payload['@graph'] : [payload];
  const row = graph.find(item => item && typeof item === 'object' && !Array.isArray(item)) || {};
  return {
    issn,
    issnL: textValue(row.issnL) || textValue(row['issn-l']),
    keyTitle: textValue(row.keyTitle) || textValue(row.mainTitle) || textValue(row.name) || textValue(row.title),
    country: textValue(row.country) || textValue(row.spatial),
    medium: textValue(row.medium),
    url: textValue(row.url) || textValue(row['@id']),
  };
}

function pocketUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'pocketmags.com') return null;
    return url.href;
  } catch {
    return null;
  }
}

function retryable(error) {
  return error?.retry === true || error?.status === 429 || error?.status === 409;
}

export class CatalogueService {
  constructor({catalogue, metadata = null, publicationIssues = null, publicationDiscovery = null, magazineIdentity = null, fetcher = fetch, clock = Date.now, currentIntervalMs, historicIntervalMs} = {}) {
    if (!(catalogue instanceof MagazineCatalogue)) throw new Error('Catalogue required');
    Object.assign(this, {catalogue, metadata, publicationIssues, publicationDiscovery, magazineIdentity, fetcher, clock, currentIntervalMs, historicIntervalMs});
    this.db = catalogue.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS catalogue_refresh (
      title_id TEXT PRIMARY KEY,
      track_current INTEGER NOT NULL,
      current_checked_at INTEGER,
      historic_checked_at INTEGER
    );
    -- The minute timer reads only the titles this install follows, not the 150,000 of a title feed.
    CREATE INDEX IF NOT EXISTS catalogue_titles_followed ON catalogue_titles(id, issn) WHERE source<>'mainstream';`);
    this.timer = null;
    this.ingestFlight = null;
  }

  static async fromRoot(root, options = {}) {
    const directory = path.join(root, 'runtime');
    const filename = path.join(directory, 'magazine-catalogue.sqlite');
    for (const target of [directory, filename]) {
      try {
        if ((await lstat(target)).isSymbolicLink()) throw new Error('Linked catalogue store');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    await mkdir(directory, {recursive: true});
    // A power cut can undo the last few commits but not damage the file, and every title here is fetched or derived again.
    // A file that is damaged anyway is set aside and the catalogue starts again.
    const catalogue = openReplaceable(filename, target => {
      const db = new DatabaseSync(target);
      try {
        if (target !== ':memory:') db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL');
        return new MagazineCatalogue(db);
      } catch (error) {
        try { db.close(); } catch { /* already closed */ }
        throw error;
      }
    }, {label: 'The magazine catalogue'});
    return new CatalogueService({...options, catalogue});
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { this.tick().catch(() => {}); }, 60000);
    this.timer.unref();
    void this.tick();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  close() {
    this.stop();
    this.db.close();
  }

  libraryIssns() {
    if (!this.metadata?.list) return [];
    const values = [];
    try {
      for (const edition of this.metadata.list('edition')) {
        if (edition?.document?.issn) values.push(edition.document.issn);
        if (edition?.document?.issnL) values.push(edition.document.issnL);
      }
    } catch { /* library metadata is optional for a catalogue-only search */ }
    return values;
  }

  decide(query) {
    return planManualSearch({query, catalogueHits: this.catalogue.searchTitles(query), libraryIssns: this.libraryIssns()});
  }

  catalogueBody(decision) {
    return {
      route: 'catalogue',
      items: decision.hits.map(hit => ({
        id: hit.id,
        title: hit.title,
        issn: hit.issn,
        issnL: hit.issnL,
        inLibrary: hit.inLibrary === true || hit.source === 'library',
        source: hit.source,
        issues: this.catalogue.issuesFor(hit.id).map(issue => ({
          label: issue.label,
          coverDate: issue.coverDate,
          coverPrecision: issue.coverPrecision,
          releaseDate: issue.releaseDate,
          releaseStatus: issue.releaseStatus,
        })),
      })),
      total: decision.hits.length,
      notice: 'This title is in the local catalogue. Non-mainstream sources were not queried.',
    };
  }

  async gateDiscovery(kind, input, providers) {
    const query = typeof input?.query === 'string' ? input.query : '';
    let decision = this.decide(query);
    if (decision.route === 'manual') {
      await this.ingestMainstream(query);
      decision = this.decide(query);
    }
    if (decision.route === 'catalogue') return this.catalogueBody(decision);
    if (decision.route === 'ignore') return {route: 'ignore', items: [], total: null, notice: 'Enter at least two letters of a magazine title.'};
    const method = MANUAL[kind];
    if (!method || !decision.providers.includes(kind) || typeof providers?.[method] !== 'function') {
      return {route: 'manual', items: [], total: null, notice: 'This source is not used for this search.', reason: decision.reason};
    }
    const found = await providers[method](input);
    return {...found, route: 'manual', reason: decision.reason};
  }

  // An explicit provider search asks for releases, even when a title is known.
  // Catalogue membership cannot establish that every issue or source is present.
  async searchSource(kind, input, providers) {
    const method = MANUAL[kind];
    if (!method || typeof providers?.[method] !== 'function') {
      throw Object.assign(new Error('discovery_provider_unavailable'), {status: 503, code: 'discovery_provider_unavailable'});
    }
    const found = await providers[method](input);
    return {...found, route: 'manual'};
  }

  async ingestMainstream(query) {
    if (!titleHasWords(query, query)) return;
    if (this.ingestFlight) return this.ingestFlight;
    this.ingestFlight = this.ingestUncached(query).finally(() => { this.ingestFlight = null; });
    return this.ingestFlight;
  }

  async ingestUncached(query) {
    if (this.publicationDiscovery?.search) {
      try {
        const found = await this.publicationDiscovery.search({query});
        const match = (found.items || []).find(item => item?.source === 'Pocketmags' && titleHasWords(item.title, query) && pocketUrl(item.sourceUrl));
        if (match) await this.capturePocketmags(match);
      } catch { /* a live retailer miss still allows the manual gate */ }
    }
    if (this.magazineIdentity?.search) {
      try {
        const found = await this.magazineIdentity.search({query});
        for (const candidate of (found.items || []).slice(0, 3)) {
          if (!candidate?.id || !titleHasWords(candidate.title, query)) continue;
          const planned = planWikidataIdentity(candidate);
          this.storeHistoricTitle(`wikidata:${candidate.id}`, planned);
        }
      } catch { /* identity rate limits do not block the rest of the search */ }
    }
  }

  pocketId(sourceUrl) {
    return `pocketmags:${createHash('sha256').update(String(sourceUrl)).digest('hex').slice(0, 32)}`;
  }

  async capturePocketmags(item) {
    const sourceUrl = pocketUrl(item.sourceUrl);
    if (!sourceUrl || !titleHasWords(item.title, item.title)) return;
    let preview = null;
    if (this.publicationIssues?.preview) {
      try { preview = await this.publicationIssues.preview({sourceUrl}); } catch (error) { if (retryable(error)) throw error; }
    }
    if (preview?.latestIssue && preview.publication?.title) {
      const planned = planCurrentRelease({
        title: preview.publication.title,
        publisher: preview.publication.publisher,
        sourceUrl: preview.sourceUrl || sourceUrl,
        source: 'pocketmags',
        latestIssue: preview.latestIssue,
        nextIssue: preview.nextIssue,
      });
      this.storeCurrent(planned);
      return;
    }
    const id = this.pocketId(sourceUrl);
    this.catalogue.upsertTitle({id, title: item.title, tier: 'current', source: 'pocketmags', sourceUrl, issn: null, issnL: null});
    this.touch(id, {trackCurrent: true});
  }

  storeCurrent(planned, id = this.pocketId(planned.title.sourceUrl || planned.title.title)) {
    const existing = this.db.prepare('SELECT * FROM catalogue_titles WHERE id=?').get(id);
    this.catalogue.upsertTitle({
      id,
      title: planned.title.title,
      issn: planned.title.issn || existing?.issn || null,
      issnL: planned.title.issnL || existing?.issn_l || null,
      publisher: planned.title.publisher || existing?.publisher || null,
      country: existing?.country || null,
      language: existing?.language || null,
      tier: 'current',
      source: existing?.source === 'library' ? 'library' : 'pocketmags',
      sourceUrl: planned.title.sourceUrl || existing?.source_url || null,
    });
    for (const issue of planned.issues) {
      this.catalogue.upsertIssue({
        id: this.issueId(id, issue.label, issue.release_date),
        titleId: id,
        label: issue.label,
        coverPrecision: issue.cover_precision,
        coverDate: issue.cover_date,
        releaseStatus: issue.release_status,
        releaseDate: issue.release_date,
        source: 'pocketmags',
      });
    }
    this.touch(id, {trackCurrent: true, currentCheckedAt: this.clock()});
    return id;
  }

  storeHistoricTitle(id, planned) {
    if (!planned?.title || id.length > 200) return null;
    const existing = this.db.prepare('SELECT * FROM catalogue_titles WHERE id=?').get(id);
    this.catalogue.upsertTitle({
      id,
      title: planned.title,
      issn: planned.issn || existing?.issn || null,
      issnL: planned.issnL || existing?.issn_l || null,
      publisher: existing?.publisher || null,
      country: planned.country || existing?.country || null,
      language: existing?.language || null,
      tier: existing?.tier === 'current' ? 'current' : 'historic',
      source: existing?.source || planned.source,
      sourceUrl: planned.sourceUrl || existing?.source_url || null,
    });
    if (!existing) this.touch(id, {trackCurrent: false});
    return id;
  }

  issueId(titleId, label, releaseDate) {
    const readable = `${titleId}:${label}:${releaseDate || 'none'}`;
    if (readable.length <= 200 && readable.trim() === readable && !/[\u0000-\u001f\u007f]/.test(readable)) return readable;
    return `${titleId}:${createHash('sha256').update(readable).digest('hex').slice(0, 32)}`.slice(0, 200);
  }

  touch(id, {trackCurrent, currentCheckedAt, historicCheckedAt} = {}) {
    const existing = this.db.prepare('SELECT * FROM catalogue_refresh WHERE title_id=?').get(id) || {};
    const track = trackCurrent === undefined ? (existing.track_current === 1 ? 1 : 0) : (trackCurrent ? 1 : 0);
    const current = currentCheckedAt === undefined ? (existing.current_checked_at ?? null) : currentCheckedAt;
    const historic = historicCheckedAt === undefined ? (existing.historic_checked_at ?? null) : historicCheckedAt;
    // Every library title passes here once a minute. An unchanged row is left alone: each write waits for the disk.
    if (existing.title_id && existing.track_current === track && existing.current_checked_at === current && existing.historic_checked_at === historic) return;
    this.db.prepare(`INSERT INTO catalogue_refresh(title_id, track_current, current_checked_at, historic_checked_at) VALUES(?,?,?,?)
      ON CONFLICT(title_id) DO UPDATE SET track_current=excluded.track_current, current_checked_at=excluded.current_checked_at, historic_checked_at=excluded.historic_checked_at`)
      .run(id, track, current, historic);
  }

  seedLibrary() {
    if (!this.metadata?.list) return;
    let editions = [];
    let publications = [];
    try { editions = this.metadata.list('edition') || []; } catch { editions = []; }
    try { publications = this.metadata.list('publication') || []; } catch { publications = []; }
    const titles = new Map();
    for (const publication of publications) {
      if (publication?.id && publication.document?.title) titles.set(publication.id, publication.document.title);
    }
    for (const edition of editions) {
      const publicationId = edition?.document?.publicationId;
      if (!publicationId || titles.has(publicationId)) continue;
      const publication = this.metadata.get?.('publication', publicationId);
      if (publication?.document?.title) titles.set(publicationId, publication.document.title);
    }
    const byPublication = Map.groupBy(editions, edition => edition?.document?.publicationId);
    // One commit for all of them: a first start would otherwise wait for the disk twice per library title.
    this.db.exec('BEGIN');
    try {
      for (const [publicationId, title] of titles) {
        const related = byPublication.get(publicationId) || [];
        const issn = related.map(edition => edition.document?.issn).find(value => typeof value === 'string' && value) || null;
        const issnL = related.map(edition => edition.document?.issnL).find(value => typeof value === 'string' && value) || null;
        this.rememberLibraryTitle(publicationId, title, issn, issnL);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* keep the original failure */ }
      throw error;
    }
  }

  rememberLibraryTitle(publicationId, title, issn, issnL) {
    const id = `library:${publicationId}`;
    if (id.length > 200) return;
    const existing = this.db.prepare('SELECT * FROM catalogue_titles WHERE id=?').get(id);
    if (!existing) {
      try {
        this.catalogue.upsertTitle({id, title, issn, issnL, tier: issn ? 'historic' : 'current', source: 'library', sourceUrl: null});
      } catch { return; }
    } else if (issn && !existing.issn) {
      try {
        this.catalogue.upsertTitle({id, title: existing.title, issn, issnL: issnL || existing.issn_l, publisher: existing.publisher, country: existing.country, language: existing.language, tier: existing.tier, source: existing.source, sourceUrl: existing.source_url});
      } catch { /* keep the stored row when the new ISSN cannot be saved */ }
    }
    this.touch(id, {trackCurrent: true});
  }

  // Loads a published title feed into the local search catalogue. Each batch commits on its own
  // and yields, so a 50,000-title feed never blocks the server and a rerun finishes a stopped load.
  async loadTitles(document, {batchSize = 1000, shouldContinue = () => true} = {}) {
    const {rows, skipped} = parseTitleCatalogue(document);
    const count = () => Number(this.db.prepare("SELECT COUNT(*) AS total FROM catalogue_titles WHERE source='mainstream'").get().total);
    const before = count();
    const statement = this.db.prepare(`INSERT INTO catalogue_titles(id,title,issn,issn_l,publisher,country,language,tier,source,source_url,updated_at)
      VALUES(?,?,?,?,?,?,?,'historic','mainstream',?,?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,issn=excluded.issn,issn_l=excluded.issn_l,publisher=excluded.publisher,country=excluded.country,language=excluded.language,source_url=excluded.source_url,updated_at=excluded.updated_at
      WHERE title IS NOT excluded.title OR issn IS NOT excluded.issn OR issn_l IS NOT excluded.issn_l OR publisher IS NOT excluded.publisher OR country IS NOT excluded.country OR language IS NOT excluded.language OR source_url IS NOT excluded.source_url`);
    let changed = 0;
    let processed = 0;
    while (processed < rows.length && shouldContinue()) {
      const batch = rows.slice(processed, processed + batchSize);
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const row of batch) changed += Number(statement.run(...row).changes);
        this.db.exec('COMMIT');
      } catch (error) {
        try { this.db.exec('ROLLBACK'); } catch { /* keep the original failure */ }
        throw error;
      }
      processed += batch.length;
      await new Promise(resolve => setImmediate(resolve));
    }
    const added = count() - before;
    return {total: rows.length, processed, added, updated: changed - added, unchanged: processed - changed, skipped, complete: processed === rows.length};
  }

  // Feed titles are search data. Only titles this install follows are refreshed one by one.
  refreshRows() {
    const states = new Map(this.db.prepare('SELECT * FROM catalogue_refresh').all().map(row => [row.title_id, row]));
    return this.db.prepare("SELECT id, issn FROM catalogue_titles WHERE source<>'mainstream' ORDER BY id").all().map(row => {
      const state = states.get(row.id) || {};
      return {
        id: row.id,
        issn: row.issn || '',
        trackCurrent: state.track_current === 1,
        currentCheckedAt: state.current_checked_at ?? null,
        historicCheckedAt: state.historic_checked_at ?? null,
      };
    });
  }

  async tick() {
    try {
      this.seedLibrary();
      const now = this.clock();
      const plan = planCatalogueRefresh({now, titles: this.refreshRows(), currentIntervalMs: this.currentIntervalMs, historicIntervalMs: this.historicIntervalMs});
      const result = {refreshed: false, current: null, historic: null};
      if (plan.current[0]) result.current = await this.refreshCurrent(plan.current[0]);
      if (plan.historic[0]) result.historic = await this.refreshHistoric(plan.historic[0]);
      result.refreshed = result.current?.updated === true || result.historic?.updated === true;
      return result;
    } catch {
      return {refreshed: false, current: null, historic: null};
    }
  }

  async refreshCurrent(id) {
    const row = this.db.prepare('SELECT * FROM catalogue_titles WHERE id=?').get(id);
    if (!row) return {updated: false};
    let sourceUrl = pocketUrl(row.source_url);
    if (!sourceUrl && this.publicationDiscovery?.search) {
      try {
        const found = await this.publicationDiscovery.search({query: row.title});
        const match = (found.items || []).find(item => item?.source === 'Pocketmags' && titleHasWords(item.title, row.title) && pocketUrl(item.sourceUrl));
        sourceUrl = match ? pocketUrl(match.sourceUrl) : null;
      } catch (error) {
        if (retryable(error)) return {updated: false, retry: true};
        sourceUrl = null;
      }
    }
    if (!sourceUrl || !this.publicationIssues?.preview) {
      this.touch(id, {currentCheckedAt: this.clock()});
      return {updated: true, skipped: 'no-retailer-url'};
    }
    let preview;
    try {
      preview = await this.publicationIssues.preview({sourceUrl});
    } catch (error) {
      if (retryable(error)) return {updated: false, retry: true};
      this.touch(id, {currentCheckedAt: this.clock()});
      return {updated: true, skipped: error.code || 'preview-failed'};
    }
    try {
      const planned = planCurrentRelease({
        title: preview.publication?.title || row.title,
        issn: row.issn,
        issnL: row.issn_l,
        publisher: preview.publication?.publisher || row.publisher,
        sourceUrl: preview.sourceUrl || sourceUrl,
        source: 'pocketmags',
        latestIssue: preview.latestIssue,
        nextIssue: preview.nextIssue,
      });
      this.storeCurrent(planned, id);
      return {updated: true};
    } catch {
      this.touch(id, {currentCheckedAt: this.clock()});
      return {updated: true, skipped: 'invalid-current-release'};
    }
  }

  async readIssn(issn) {
    const url = issnResourceUrl(issn);
    let response;
    try {
      response = await this.fetcher(url, {redirect: 'error', signal: AbortSignal.timeout(12000), headers: {Accept: 'application/json'}});
    } catch {
      throw Object.assign(new Error('issn_unavailable'), {retry: true});
    }
    if (response.status === 429) {
      await response.body?.cancel?.();
      throw Object.assign(new Error('issn_unavailable'), {retry: true});
    }
    if (!response.ok) {
      await response.body?.cancel?.();
      throw Object.assign(new Error('issn_unavailable'), {retry: false});
    }
    const json = JSON.parse((await readBoundedResponse(response, 1024 * 1024)).toString('utf8'));
    return issnPortalRecord(json, issn);
  }

  async refreshHistoric(id) {
    const row = this.db.prepare('SELECT * FROM catalogue_titles WHERE id=?').get(id);
    if (!row?.issn) return {updated: false};
    try {
      const planned = planIssnRecord(await this.readIssn(row.issn));
      if (planned.issues.length) throw new Error('issn_issues_unexpected');
      this.catalogue.upsertTitle({
        id,
        title: planned.title || row.title,
        issn: planned.issn,
        issnL: planned.issnL || row.issn_l,
        publisher: row.publisher,
        country: planned.country || row.country,
        language: row.language,
        tier: row.tier,
        source: row.source,
        sourceUrl: row.source_url || planned.sourceUrl,
      });
    } catch (error) {
      if (error.retry) return {updated: false, retry: true};
    }
    await this.attachGoogleVolumes(row);
    this.touch(id, {historicCheckedAt: this.clock()});
    return {updated: true};
  }

  async attachGoogleVolumes(row) {
    if (!this.publicationDiscovery?.googleIssues) return;
    let result;
    try { result = await this.publicationDiscovery.googleIssues({query: row.title}); } catch { return; }
    const planned = planGoogleVolumes((result.items || []).map(item => ({
      id: item.id,
      title: item.title,
      publishedDate: item.publishedDate || item.rawDate,
      sourceUrl: item.sourceUrl,
    })));
    const terms = words(row.title);
    for (const issue of planned.issues) {
      if (!issue.id || !issue.title || !terms.every(term => words(issue.title).includes(term))) continue;
      if (!['year', 'month', 'day', 'unknown'].includes(issue.cover_precision)) continue;
      this.catalogue.upsertIssue({
        id: this.issueId(row.id, `google:${issue.id}`, null),
        titleId: row.id,
        label: issue.title,
        coverPrecision: issue.cover_precision,
        coverDate: issue.coverDate,
        releaseStatus: 'unknown',
        source: 'google-books',
      });
    }
  }
}
