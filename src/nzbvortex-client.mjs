import {createHash, randomUUID} from 'node:crypto';
import {readBoundedResponse} from './bounded-response.mjs';
import {mapSourcePath} from './path-mapping.mjs';

// NZBVortex reports State as a number (NzbVortexStateType upstream); names are
// accepted too. 5 is PasswordRequest: the download cannot finish without a password.
const stateNames = {0: 'Waiting', 5: 'PasswordRequest', 20: 'Done', 21: 'UncompressFailed', 22: 'CheckFailedDataCorrupt', 23: 'MoveFailed', 24: 'BadlyEncoded'};
const failedStates = new Set(['UncompressFailed', 'CheckFailedDataCorrupt', 'BadlyEncoded', 'PasswordRequest']);
const closedStates = new Set(['Done', ...failedStates]);
// Upstream reads every field name case-insensitively (sessionID, addUUID, nzbs); do the same.
function field(body, ...names) {
  if (!body || typeof body !== 'object') return undefined;
  const wanted = names.map(name => name.toLowerCase());
  for (const name of wanted) for (const key of Object.keys(body)) if (key.toLowerCase() === name && body[key] != null) return body[key];
  return undefined;
}
const resultOf = (body, name = 'Result') => String(field(body, name) ?? '').replace(/_/g, '').toLowerCase();
function stateOf(item) {
  const raw = field(item, 'State');
  if (typeof raw === 'number' || /^\d+$/.test(String(raw ?? ''))) return stateNames[Number(raw)] || 'Active';
  return String(raw || '');
}
const idOf = item => String(field(item, 'AddUUID') ?? field(item, 'Id') ?? '');
function itemsOf(body) {
  const items = field(body, 'nzbs', 'Items');
  if (items === undefined) return [];
  if (!Array.isArray(items)) throw Error('Invalid NZBVortex queue');
  return items;
}
export class NzbVortexClient {
  constructor(config, fetcher = fetch) {
    this.config = config;
    this.fetcher = fetcher;
    // Group and add priorities are settings of this client (upstream NzbVortexSettings).
    this.category = config.category || 'magarr';
    this.sessionId = '';
  }
  async json(url, options = {}) {
    const response = await this.fetcher(url, {...options, redirect: 'error', signal: AbortSignal.timeout(30000)});
    if (!response.ok) throw Error(`NZBVortex HTTP ${response.status}`);
    const text = (await readBoundedResponse(response, 16 * 1024 * 1024)).toString('utf8');
    let body;
    try { body = JSON.parse(text); } catch { throw Error('Invalid NZBVortex response'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('Invalid NZBVortex response');
    return body;
  }
  async login() {
    const root = new URL('api/', this.config.baseUrl.endsWith('/') ? this.config.baseUrl : this.config.baseUrl + '/');
    const nonceBody = await this.json(new URL('auth/nonce', root));
    const nonce = field(nonceBody, 'AuthNonce');
    if (typeof nonce !== 'string' || !nonce) throw Error('NZBVortex nonce missing');
    const cnonce = randomUUID();
    const hash = createHash('sha256').update(`${nonce}:${cnonce}:${this.config.apiKey}`).digest('base64');
    const login = new URL('auth/login', root);
    login.search = new URLSearchParams({nonce, cnonce, hash});
    const auth = await this.json(login);
    const sessionId = field(auth, 'SessionId');
    if (resultOf(auth, 'LoginResult') === 'failed' || typeof sessionId !== 'string' || !sessionId) throw Error('NZBVortex authentication failed');
    this.sessionId = sessionId;
    return root;
  }
  async authed(resource, options, retry = false) {
    const root = this.sessionId ? new URL('api/', this.config.baseUrl.endsWith('/') ? this.config.baseUrl : this.config.baseUrl + '/') : await this.login();
    const url = new URL(resource, root);
    url.searchParams.set('sessionid', this.sessionId);
    const body = await this.json(url, options);
    if (resultOf(body) === 'notloggedin') {
      if (retry) throw Error('NZBVortex authentication failed');
      this.sessionId = '';
      return this.authed(resource, options, true);
    }
    return body;
  }
  async request(mode) {
    if (mode !== 'app/apilevel') throw Error('NZBVortex operation not permitted');
    const root = new URL('api/', this.config.baseUrl.endsWith('/') ? this.config.baseUrl : this.config.baseUrl + '/');
    const body = await this.json(new URL('app/apilevel', root));
    if (resultOf(body) && resultOf(body) !== 'ok') throw Error('NZBVortex API unavailable');
    // apilevel needs no session, so a wrong API key would still pass. Read the queue as upstream does.
    itemsOf(await this.authed('nzb?limitDone=1'));
    return body;
  }
  mine(item) { return String(field(item, 'GroupName') ?? '').toLowerCase() === this.category.toLowerCase(); }
  priorityFor(recent) { const value = recent ? this.config.recentPriority : this.config.olderPriority; return String(Number.isInteger(value) ? value : 0); }
  list() { return this.authed('nzb?groupName=' + encodeURIComponent(this.category) + '&limitDone=30'); }
  // Folder completed downloads must stay inside, when one is configured.
  completedRoot() { const directory = String(this.config.directory || '').trim(); return directory ? mapSourcePath(directory, this.config.remoteMappings || []) : ''; }
  async ensurePilotCategory() {
    const body = await this.authed('group');
    const groups = field(body, 'Groups') || [];
    if (!Array.isArray(groups) || !groups.some(group => String(field(group, 'GroupName') ?? '').toLowerCase() === this.category.toLowerCase())) throw Error('NZBVortex group is missing');
  }
  // The NZB content is uploaded, never passed as a URL, as upstream does.
  async submit(bytes, name, {recent = false} = {}) {
    if (typeof name !== 'string' || !name.startsWith('Magarr-')) throw Error('Invalid NZB name');
    const root = await this.login();
    const url = new URL('nzb/add', root);
    url.search = new URLSearchParams({sessionid: this.sessionId, priority: this.priorityFor(recent), groupname: this.category});
    const form = new FormData();
    form.set('name', new Blob([Buffer.from(bytes)], {type: 'application/x-nzb'}), name.endsWith('.nzb') ? name : name + '.nzb');
    const body = await this.json(url, {method: 'POST', body: form});
    if (resultOf(body) && resultOf(body) !== 'ok') throw Error('NZBVortex rejected the NZB');
    // The add answer names the job add_uuid; the queue lists the same value as addUUID.
    const id = field(body, 'add_uuid', 'AddUUID', 'Id');
    if (!id) throw Error('NZBVortex rejected the NZB');
    return {nzo_ids: [String(id)]};
  }
  async queue() {
    const body = await this.list();
    return {slots: itemsOf(body).filter(item => this.mine(item) && !closedStates.has(stateOf(item))).map(item => {
      const total = Number(field(item, 'TotalDownloadSize')), done = Number(field(item, 'DownloadedSize'));
      const state = stateOf(item);
      const status = field(item, 'IsPaused') === true ? 'Paused' : state === 'Waiting' ? 'Queued' : 'Downloading';
      return {nzo_id: idOf(item), filename: String(field(item, 'UiTitle') ?? field(item, 'NzbFilename') ?? '').replace(/\.nzb$/i, ''), status, mb: Number.isFinite(total) && total >= 0 ? total / 1048576 : undefined, mbleft: Number.isFinite(total) && total >= 0 && Number.isFinite(done) && done >= 0 ? Math.max(0, total - done) / 1048576 : undefined};
    })};
  }
  async history() {
    const body = await this.list();
    const slots = [];
    for (const item of itemsOf(body)) {
      if (!this.mine(item)) continue;
      const state = stateOf(item);
      const failed = failedStates.has(state);
      if (state !== 'Done' && !failed) continue;
      const remote = String(field(item, 'DestinationPath') ?? '');
      const reason = state === 'PasswordRequest' ? 'Password required: the download is encrypted' : String(field(item, 'StatusText') || state);
      slots.push({nzo_id: idOf(item), name: String(field(item, 'UiTitle') ?? '').replace(/\.nzb$/i, ''), status: failed ? 'Failed' : 'Completed', storage: remote ? mapSourcePath(remote, this.config.remoteMappings || []) : '', fail_message: failed ? reason : ''});
    }
    return {slots};
  }
}
