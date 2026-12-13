import {createHash, randomUUID} from 'node:crypto';
import {readBoundedResponse} from './bounded-response.mjs';
import {mapSourcePath} from './path-mapping.mjs';

const failedStates = new Set(['UncompressFailed', 'CheckFailedDataCorrupt', 'BadlyEncoded', 8, 9, 10]);
export class NzbVortexClient {
  constructor(config, fetcher = fetch) {
    this.config = config;
    this.fetcher = fetcher;
    this.category = 'magarr';
    this.sessionId = '';
  }
  async json(url, options = {}) {
    const response = await this.fetcher(url, {...options, redirect: 'error', signal: AbortSignal.timeout(30000)});
    if (!response.ok) throw Error(`NZBVortex HTTP ${response.status}`);
    const body = JSON.parse((await readBoundedResponse(response, 16 * 1024 * 1024)).toString('utf8'));
    if (!body || typeof body !== 'object') throw Error('Invalid NZBVortex response');
    return body;
  }
  async login() {
    const root = new URL('api/', this.config.baseUrl.endsWith('/') ? this.config.baseUrl : this.config.baseUrl + '/');
    const nonceBody = await this.json(new URL('auth/nonce', root));
    const nonce = nonceBody.AuthNonce || nonceBody.authNonce;
    if (typeof nonce !== 'string' || !nonce) throw Error('NZBVortex nonce missing');
    const cnonce = randomUUID();
    const hash = createHash('sha256').update(`${nonce}:${cnonce}:${this.config.apiKey}`).digest('base64');
    const login = new URL('auth/login', root);
    login.search = new URLSearchParams({nonce, cnonce, hash});
    const auth = await this.json(login);
    if (auth.LoginResult === 'Failed' || auth.loginResult === 'Failed' || !(auth.SessionId || auth.sessionId)) throw Error('NZBVortex authentication failed');
    this.sessionId = auth.SessionId || auth.sessionId;
    return root;
  }
  async authed(resource, options, retry = false) {
    const root = this.sessionId ? new URL('api/', this.config.baseUrl.endsWith('/') ? this.config.baseUrl : this.config.baseUrl + '/') : await this.login();
    const url = new URL(resource, root);
    url.searchParams.set('sessionid', this.sessionId);
    const body = await this.json(url, options);
    if (body.Result === 'NotLoggedIn' || body.result === 'NotLoggedIn') {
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
    if (body.Result && body.Result !== 'Ok') throw Error('NZBVortex API unavailable');
    return body;
  }
  async ensurePilotCategory() {
    const body = await this.authed('group');
    const groups = body.Groups || body.groups || [];
    if (!groups.some(group => (group.GroupName || group.groupName) === this.category)) throw Error('NZBVortex group magarr is missing');
  }
  async submit(bytes, name) {
    const root = await this.login();
    const url = new URL('nzb/add', root);
    url.search = new URLSearchParams({sessionid: this.sessionId, priority: '0', groupname: this.category});
    const form = new FormData();
    form.set('name', new Blob([Buffer.from(bytes)], {type: 'application/x-nzb'}), name.endsWith('.nzb') ? name : name + '.nzb');
    const body = await this.json(url, {method: 'POST', body: form});
    const id = body.Id || body.id || body.AddUUID || body.addUuid;
    if (!id) throw Error('NZBVortex rejected the NZB');
    return {nzo_ids: [String(id)]};
  }
  async queue() {
    const body = await this.authed('nzb?groupName=magarr&limitDone=30');
    const items = body.Items || body.items || [];
    return {slots: items.filter(item => (item.GroupName || item.groupName) === this.category && !['Done', 'UncompressFailed', 'CheckFailedDataCorrupt', 'BadlyEncoded'].includes(item.State || item.state)).map(item => {
      const total = Number(item.TotalDownloadSize ?? item.totalDownloadSize), done = Number(item.DownloadedSize ?? item.downloadedSize);
      const state = String(item.State || item.state || '');
      const status = item.IsPaused || item.isPaused ? 'Paused' : state === 'Waiting' ? 'Queued' : 'Downloading';
      return {nzo_id: String(item.AddUUID || item.addUuid || item.Id || item.id), filename: item.NzbFilename || item.nzbFilename || item.UiTitle || '', status, mb: Number.isFinite(total) && total >= 0 ? total / 1048576 : undefined, mbleft: Number.isFinite(total) && total >= 0 && Number.isFinite(done) && done >= 0 ? Math.max(0, total - done) / 1048576 : undefined};
    })};
  }
  async history() {
    const body = await this.authed('nzb?groupName=magarr&limitDone=30');
    const items = body.Items || body.items || [];
    const slots = [];
    for (const item of items) {
      if ((item.GroupName || item.groupName) !== this.category) continue;
      const state = item.State || item.state;
      const failed = failedStates.has(state);
      if (state !== 'Done' && !failed) continue;
      const remote = item.DestinationPath || item.destinationPath || '';
      slots.push({nzo_id: String(item.AddUUID || item.addUuid || item.Id || item.id), name: item.UiTitle || item.uiTitle || '', status: failed ? 'Failed' : 'Completed', storage: remote ? mapSourcePath(remote, this.config.remoteMappings || []) : '', fail_message: failed ? String(item.StatusText || state) : ''});
    }
    return {slots};
  }
}
