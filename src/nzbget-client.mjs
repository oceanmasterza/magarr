import {readBoundedResponse} from './bounded-response.mjs';
import {mapSourcePath} from './path-mapping.mjs';

const success = new Set(['SUCCESS', 'NONE']);
// Same reading as upstream Nzbget.GetHistory: these delete reasons mean the download itself failed.
const deleteFailed = new Set(['HEALTH', 'DUPE', 'SCAN', 'COPY', 'BAD']);
const ok = value => value == null || value === '' || success.has(value);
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
    // Category and add priorities are settings of this client (upstream NzbgetSettings).
    this.category = config.category || 'magarr';
  }
  async rpc(method, params = []) {
    const root = this.config.baseUrl.endsWith('/') ? this.config.baseUrl : this.config.baseUrl + '/';
    const headers = {'content-type': 'application/json', accept: 'application/json'};
    if (this.config.username || this.config.password) headers.authorization = 'Basic ' + Buffer.from(`${this.config.username || ''}:${this.config.password || ''}`).toString('base64');
    const response = await this.fetcher(new URL('jsonrpc', root), {method: 'POST', headers, body: JSON.stringify({jsonrpc: '2.0', id: 'magarr', method, params}), redirect: 'error', signal: AbortSignal.timeout(30000)});
    if (response.status === 401) throw Error('NZBGet authentication failed');
    if (!response.ok) throw Error(`NZBGet HTTP ${response.status}`);
    const text = (await readBoundedResponse(response, 16 * 1024 * 1024)).toString('utf8');
    let result;
    try { result = JSON.parse(text); } catch { throw Error('Invalid NZBGet response'); }
    if (!result || typeof result !== 'object' || Array.isArray(result) || result.error || !Object.hasOwn(result, 'result')) throw Error('NZBGet rejected ' + method);
    return result.result;
  }
  async request(mode) {
    if (mode !== 'version') throw Error('NZBGet operation not permitted');
    const version = await this.rpc('version');
    if (typeof version !== 'string' || !version) throw Error('NZBGet version missing');
    return version;
  }
  async ensurePilotCategory() { await this.request('version'); }
  // Folder completed downloads must stay inside: the category folder, as this host sees it.
  completedRoot() { const directory = String(this.config.directory || '').trim(); return directory ? mapSourcePath(directory, this.config.remoteMappings || []) : ''; }
  priorityFor(recent) { const value = recent ? this.config.recentPriority : this.config.olderPriority; return Number.isInteger(value) ? value : 0; }
  // The NZB content is uploaded, never passed as a URL, as upstream does.
  async submit(bytes, name, {recent = false} = {}) {
    if (typeof name !== 'string' || !name.startsWith('Magarr-')) throw Error('Invalid NZB name');
    const nzbId = await this.rpc('append', [name + '.nzb', Buffer.from(bytes).toString('base64'), this.category, this.priorityFor(recent), false, false, '', 0, 'all', ['drone', name]]);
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
      if (!item || item.Category !== this.category) continue;
      const bad = item.MarkStatus === 'BAD';
      // Removed by hand in NZBGet and not marked bad: upstream does not report it at all.
      if (item.DeleteStatus === 'MANUAL' && !bad) continue;
      let status = 'Completed';
      if (!ok(item.ParStatus)) status = 'Failed';
      // A full disk or a failed move is not the release's fault: wait, do not blocklist.
      if (item.UnpackStatus === 'SPACE') status = 'Warning';
      else if (!ok(item.UnpackStatus)) status = 'Failed';
      if (!ok(item.MoveStatus)) status = 'Warning';
      if (!ok(item.ScriptStatus)) status = 'Failed';
      if (!ok(item.DeleteStatus)) status = deleteFailed.has(item.DeleteStatus) ? 'Failed' : 'Warning';
      if (bad) status = 'Failed';
      const storage = mapSourcePath(item.FinalDir || item.DestDir || '', this.config.remoteMappings || []);
      const reason = item.UnpackStatus === 'PASSWORD' ? 'Password required: the download is encrypted' : item.DeleteStatus === 'HEALTH' ? 'Incomplete download: missing articles (health check)' : bad ? 'Marked bad in NZBGet' : 'Download failed';
      const detail = `par ${item.ParStatus || 'unknown'}; unpack ${item.UnpackStatus || 'unknown'}; move ${item.MoveStatus || 'unknown'}; script ${item.ScriptStatus || 'unknown'}; delete ${item.DeleteStatus || 'none'}`;
      slots.push({nzo_id: this.idOf(item, item.ID || item.Id || item.NZBID), name: item.Name || '', status, storage, fail_message: status === 'Completed' ? '' : `${status === 'Failed' ? reason : 'NZBGet could not finish post-processing'} (${detail})`});
    }
    return {slots};
  }
}
