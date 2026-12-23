import {readBoundedResponse} from './bounded-response.mjs';

const decode = value => value.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
export function xdccResults(html) {
  const items = [], seen = new Set();
  for (const match of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row = match[1], host = row.match(/data-s="([^"]+)"/)?.[1], channel = row.match(/data-c="([^"]+)"/)?.[1], command = decode(row.match(/data-p="([^"]+)"/)?.[1] || '');
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
    const title = decode(cells.at(-1)?.[1] || '');
    const request = /^([A-Za-z0-9_\[\]\\`^{}|.-]+)\s+xdcc\s+send\s+#?(\d+)$/i.exec(command);
    if (!host || !channel || !request || !/\.(pdf|epub|cbz|cbr|tar|zip|rar)$/i.test(title)) continue;
    if (/\.(tar|zip|rar)$/i.test(title) && !/magazine|ebook|\.(pdf|epub|cbz|cbr)\./i.test(title)) continue;
    const key = [host, request[1], request[2]].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({title, host, channel, bot: request[1], pack: Number(request[2]), kind: 'xdcc', source: 'XDCC.eu'});
    if (items.length >= 100) break;
  }
  return items;
}

export class SourceSearch {
  constructor({discoveryProviders, telegram, search, fetcher = fetch, clock = Date.now}) {
    Object.assign(this, {discoveryProviders, telegram, search, fetcher, clock});
    this.cache = new Map();
    this.busy = false;
    this.pending = new Map();
  }
  async run({query} = {}) {
    if(typeof query!=='string'||query.length>100)return this.execute({query});
    const key=query.trim().toLowerCase();if(this.pending.has(key))return structuredClone(await this.pending.get(key));
    const promise=this.execute({query});this.pending.set(key,promise);try{return await promise;}finally{this.pending.delete(key);}
  }
  async execute({query} = {}) {
    if (typeof query !== 'string' || query.trim().length < 2 || query.length > 100 || /[\x00-\x1f]/.test(query)) throw Object.assign(Error('invalid_search_query'), {status: 400, code: 'invalid_search_query'});
    query = query.trim();
    const cached = this.cache.get(query.toLowerCase());
    if (cached && cached.until > this.clock()) return {...structuredClone(cached.result), cached: true};
    if (this.busy) throw Object.assign(Error('source_search_busy'), {status: 409, code: 'source_search_busy'});
    this.busy = true;
    const sources = [];
    const collect = async (name, enabled, load, kind) => {
      if (!enabled) { sources.push({name, status: 'not-configured', items: []}); return; }
      try {
        const result = await load();
        sources.push({name, status: result.blocked ? 'blocked' : 'responded', code: result.blocked || null, partialFailure: !!result.partialFailure, details: result.sources || [], items: (result.items || []).map(item => ({...item, kind: item.kind || kind})), total: result.total ?? null, limited: !!result.limited || !!result.cursor || result.total > (result.items || []).length, cursor: result.cursor || null});
      } catch (error) { sources.push(error?.code === 'connection_not_configured' ? {name, status: 'not-configured', items: []} : {name, status: 'error', code: error.code || 'source_unavailable', items: []}); }
    };
    try {
      const settings = this.discoveryProviders?.status().settings || {};
      await collect('Internet Archive', settings.archiveEnabled, () => this.discoveryProviders.search({query, page: 1}), 'archive');
      for (const [id, name] of [['annas', "Anna’s Archive"], ['libgen', 'LibGen']]) {
        // Optional mirrors share a provider cooldown; respect it between requests.
        if (settings[id + 'Enabled'] && this.discoveryProviders.lastOptionalRequest !== undefined) {
          const wait = Math.max(0, 10000 - (this.clock() - this.discoveryProviders.lastOptionalRequest));
          if (wait) await new Promise(resolve => setTimeout(resolve, wait));
        }
        await collect(name, settings[id + 'Enabled'], () => this.discoveryProviders.searchOptional({provider: id, query}), 'catalogue');
      }
      await collect('Openbooks', settings.openbooksEnabled, () => this.discoveryProviders.searchIrc({query}), 'irc');
      await collect('XDCC.eu', true, async () => {
        const response = await this.fetcher('https://www.xdcc.eu/search.php?searchkey=' + encodeURIComponent(query), {signal: AbortSignal.timeout(20000), redirect: 'error'});
        if (!response.ok) throw Object.assign(Error('xdcc_index_unavailable'), {code: 'xdcc_index_unavailable'});
        const html = (await readBoundedResponse(response, 4 * 1024 * 1024)).toString('utf8');
        const items = xdccResults(html);
        return {items, limited: items.length >= 100};
      }, 'xdcc');
      // A Telegram bridge that cannot answer is one failed source, not a failed search.
      let telegramStatus = null, telegramFailure = null;
      try { telegramStatus = await this.telegram?.status(); } catch (error) { telegramFailure = error; }
      await collect('Telegram indexed channels', !!telegramFailure || !!telegramStatus?.configured, async () => { if (telegramFailure) throw Object.assign(Error('source_unavailable'), {code: typeof telegramFailure.code === 'string' ? telegramFailure.code : 'source_unavailable'}); return this.telegram.store.listMedia({query, limit: 100}); }, 'telegram');

      await collect('Torrent / Usenet indexers', !!this.search, () => this.search.search({query, protocol: 'auto', indexerId: 'all'}), 'release');
      const result = {query, sources, total: sources.reduce((sum, source) => sum + source.items.length, 0), cached: false, checkedAt: new Date(this.clock()).toISOString()};
      this.cache.set(query.toLowerCase(), {until: this.clock() + 60000, result});
      if (this.cache.size > 50) this.cache.delete(this.cache.keys().next().value);
      return structuredClone(result);
    } finally { this.busy = false; }
  }
}
