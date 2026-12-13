import {readBoundedResponse} from './bounded-response.mjs';
import {mapSourcePath} from './path-mapping.mjs';

const success = new Set(['SUCCESS', 'NONE']);
function nzbgetBytes(lo, hi) {
  const low = Number(lo), high = Number(hi);
  if (!Number.isFinite(low) || !Number.isFinite(high) || low < 0 || high < 0) return null;
  const value = Math.trunc(high) * 4294967296 + Math.trunc(low);
  return Number.isSafeInteger(value) ? value : null;
}
export class NzbgetClient {
  constructor(config, fetcher = fetch) {
    this.config = config;
    this.fetcher = fetcher;
    this.category = 'magarr';
  }
  async rpc(method, params = []) {
    const root = this.config.baseUrl.endsWith('/') ? this.config.baseUrl : this.config.baseUrl + '/';
    const headers = {'content-type': 'application/json', accept: 'application/json'};
    if (this.config.username || this.config.password) headers.authorization = 'Basic ' + Buffer.from(`${this.config.username || ''}:${this.config.password || ''}`).toString('base64');
    const response = await this.fetcher(new URL('jsonrpc', root), {method: 'POST', headers, body: JSON.stringify({jsonrpc: '2.0', id: 'magarr', method, params}), redirect: 'error', signal: AbortSignal.timeout(30000)});
    if (!response.ok) throw Error(`NZBGet HTTP ${response.status}`);
    const result = JSON.parse((await readBoundedResponse(response, 16 * 1024 * 1024)).toString('utf8'));
    if (!result || result.error) throw Error('NZBGet rejected ' + method);
    return result.result;
  }
  async request(mode) {
    if (mode !== 'version') throw Error('NZBGet operation not permitted');
    const version = await this.rpc('version');
    if (typeof version !== 'string' || !version) throw Error('NZBGet version missing');
    return version;
  }
  async ensurePilotCategory() { await this.request('version'); }
  async submit(bytes, name) {
    if (typeof name !== 'string' || !name.startsWith('Magarr-')) throw Error('Invalid NZB name');
    const nzbId = await this.rpc('append', [name, Buffer.from(bytes).toString('base64'), this.category, 0, false, false, '', 0, 'all', ['drone', name]]);
    if (!Number.isInteger(nzbId) || nzbId <= 0) throw Error('NZBGet rejected the NZB');
    return {nzo_ids: [name]};
  }
  idOf(item, fallback) {
    const drone = (item.Parameters || []).find(parameter => parameter.Name === 'drone')?.Value;
    return String(drone || fallback || '');
  }
  async queue() {
    const groups = await this.rpc('listgroups');
    if (!Array.isArray(groups)) throw Error('Invalid NZBGet queue');
    return {slots: groups.filter(group => group.Category === this.category).map(group => {
      const total = nzbgetBytes(group.FileSizeLo, group.FileSizeHi), left = nzbgetBytes(group.RemainingSizeLo, group.RemainingSizeHi);
      const raw = String(group.Status || '');
      return {nzo_id: this.idOf(group, group.NZBID || group.NzbId), filename: group.NZBName || group.NzbName || '', status: /pause/i.test(raw) ? 'Paused' : /queue/i.test(raw) ? 'Queued' : 'Downloading', mb: total == null ? undefined : total / 1048576, mbleft: left == null ? undefined : left / 1048576};
    })};
  }
  async history() {
    const rows = await this.rpc('history');
    if (!Array.isArray(rows)) throw Error('Invalid NZBGet history');
    const slots = [];
    for (const item of rows) {
      if (item.Category !== this.category) continue;
      const failed = item.MarkStatus === 'BAD' || (item.ParStatus && !success.has(item.ParStatus)) || (item.UnpackStatus && !success.has(item.UnpackStatus));
      const storage = mapSourcePath(item.FinalDir || item.DestDir || '', this.config.remoteMappings || []);
      slots.push({nzo_id: this.idOf(item, item.ID || item.Id), name: item.Name || '', status: failed ? 'Failed' : 'Completed', storage, fail_message: failed ? `par ${item.ParStatus || 'unknown'}; unpack ${item.UnpackStatus || 'unknown'}` : ''});
    }
    return {slots};
  }
}
