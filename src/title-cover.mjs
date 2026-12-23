import {pinnedRequest} from './direct-download-network.mjs';

// The only hosts a search-result cover is ever fetched from: the image hosts the title providers return.
export const titleCoverHosts = ['files.coverscdn.com', 'pocketmags.imgix.net', 'archive.org', 'upload.wikimedia.org', 'commons.wikimedia.org'];
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export function coverUrlAllowed(value, hosts = titleCoverHosts, protocols = ['https:']) {
  if (typeof value !== 'string' || !value || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) && !url.username && !url.password && hosts.includes(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

// The declared type must agree with the first bytes, so a mislabelled page is never served as an image.
function looksLike(type, body) {
  if (type === 'image/jpeg') return body[0] === 0xff && body[1] === 0xd8;
  if (type === 'image/png') return body.subarray(0, 8).toString('latin1') === '\x89PNG\r\n\x1a\n';
  if (type === 'image/gif') return /^GIF8[79]a$/.test(body.subarray(0, 6).toString('latin1'));
  return body.subarray(0, 4).toString('latin1') === 'RIFF' && body.subarray(8, 12).toString('latin1') === 'WEBP';
}

// Serves the cover of a remembered search result. The browser supplies only a result id; the address
// comes from the server's own remembered result. A redirect is refused, not followed.
export class TitleCovers {
  constructor({lookup, allowedHosts = titleCoverHosts, protocols = ['https:'], request = null, maxBytes = 2 * 1024 * 1024, timeoutMs = 8000, cacheEntries = 200, cacheBytes = 32 * 1024 * 1024} = {}) {
    Object.assign(this, {lookup, allowedHosts, protocols, maxBytes, timeoutMs, cacheEntries, cacheBytes});
    // pinnedRequest resolves the host once, refuses private addresses and pins the connection to that answer.
    // Starting at the redirect limit makes any redirect an error.
    this.request = request || ((url, {signal, timeoutMs: idle}) => pinnedRequest(url, {signal, timeoutMs: idle, redirects: 4, headers: {Accept: 'image/webp,image/png,image/jpeg,image/gif'}}));
    this.cache = new Map();
    this.pending = new Map();
    this.bytes = 0;
  }

  async get(resultId) {
    if (typeof resultId !== 'string' || !resultId || resultId.length > 150 || typeof this.lookup !== 'function') return null;
    let address;
    try { address = this.lookup(resultId); } catch { return null; }
    const url = coverUrlAllowed(address, this.allowedHosts, this.protocols);
    if (!url) return null;
    const key = url.href;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    if (this.pending.has(key)) return this.pending.get(key);
    const job = this.fetch(url).catch(() => null).then(cover => {
      this.pending.delete(key);
      if (cover) this.store(key, cover);
      return cover;
    });
    this.pending.set(key, job);
    return job;
  }

  async fetch(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response;
    try {
      response = await this.request(url.href, {signal: controller.signal, timeoutMs: this.timeoutMs});
      if (!response || response.statusCode !== 200) return null;
      const contentType = String(response.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!imageTypes.has(contentType) || Number(response.headers['content-length']) > this.maxBytes) return null;
      const chunks = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        if (size > this.maxBytes) return null;
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      return body.length >= 12 && looksLike(contentType, body) ? {body, contentType} : null;
    } finally {
      clearTimeout(timer);
      response?.destroy?.();
    }
  }

  store(key, cover) {
    if (cover.body.length > this.cacheBytes) return;
    this.cache.set(key, cover);
    this.bytes += cover.body.length;
    while (this.cache.size > this.cacheEntries || this.bytes > this.cacheBytes) {
      const [oldest, value] = this.cache.entries().next().value;
      this.cache.delete(oldest);
      this.bytes -= value.body.length;
    }
  }
}
