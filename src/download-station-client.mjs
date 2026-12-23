import {readBoundedResponse} from './bounded-response.mjs';
import {mapSourcePath} from './path-mapping.mjs';

export class DownloadStationClient {
  constructor(config, fetcher = fetch) {
    this.config = config;
    this.fetcher = fetcher;
    this.sid = '';
  }
  root() {
    return new URL(this.config.baseUrl.endsWith('/') ? this.config.baseUrl : this.config.baseUrl + '/');
  }
  async json(url, options = {}) {
    const response = await this.fetcher(url, {...options, redirect: 'error', signal: AbortSignal.timeout(30000)});
    if (!response.ok) throw Error(`Download Station HTTP ${response.status}`);
    const body = JSON.parse((await readBoundedResponse(response, 16 * 1024 * 1024)).toString('utf8'));
    if (!body?.success) throw Object.assign(Error('Download Station rejected the request'), {dsmCode: body?.error?.code});
    return body;
  }
  // DSM publishes each API's path and version range through SYNO.API.Info; older and newer DSM differ (auth.cgi against entry.cgi).
  async discover() {
    if (this.apis) return;
    const url = new URL('webapi/query.cgi', this.root());
    url.search = new URLSearchParams({api: 'SYNO.API.Info', version: '1', method: 'query', query: 'SYNO.API.Auth,SYNO.DownloadStation.Task,SYNO.FileStation.List'});
    try { const body = await this.json(url); if (body.data && typeof body.data === 'object' && !Array.isArray(body.data)) this.apis = body.data; } catch { /* keep the documented defaults */ }
  }
  api(name, fallbackPath, wanted) {
    const info = this.apis?.[name];
    const path = typeof info?.path === 'string' && /^[A-Za-z0-9_/.-]+$/.test(info.path) && !info.path.includes('..') && !info.path.startsWith('/') ? info.path : fallbackPath;
    const max = Number.isInteger(info?.maxVersion) ? info.maxVersion : wanted, min = Number.isInteger(info?.minVersion) ? info.minVersion : 1;
    return {url: new URL('webapi/' + path, this.root()), version: String(Math.max(min, Math.min(max, wanted)))};
  }
  // DSM ends the older of two sessions with this name, so parallel calls share one sign-in instead of ending each other's.
  login() { return this.loginPending ??= this.signIn().finally(() => { this.loginPending = null; }); }
  async signIn() {
    await this.discover();
    const {url, version} = this.api('SYNO.API.Auth', 'auth.cgi', Number(this.apis?.['SYNO.API.Auth']?.maxVersion) >= 7 ? 6 : 3);
    url.search = new URLSearchParams({api: 'SYNO.API.Auth', version, method: 'login', account: this.config.username, passwd: this.config.password, session: 'DownloadStation', format: 'sid'});
    const body = await this.json(url);
    if (typeof body.data?.sid !== 'string' || !body.data.sid) throw Error('Download Station login failed');
    this.sid = body.data.sid;
  }
  // DSM expires sessions; a session error means the call did not run, so sign in again and repeat it once.
  async withSession(call) {
    if (!this.sid) await this.login();
    const used = this.sid;
    try { return await call(); }
    catch (error) { if (![105, 106, 107, 119].includes(error.dsmCode)) throw error; if (this.sid === used) await this.login(); return call(); }
  }
  async request(mode) {
    if (mode !== 'auth') throw Error('Download Station operation not permitted');
    await this.login();
    this.share = undefined;
    await this.resolveShare();
    return {ok: true};
  }
  destination() {
    const directory = String(this.config.directory || '').trim().replace(/[\\/]+$/, '');
    if (!directory || directory.includes('..')) throw Error('Download Station destination is missing');
    return /[/\\]magarr$/i.test(directory) ? directory : directory + '/magarr';
  }
  // Download Station names a destination by shared folder (downloads/magarr). The files are at the share's real path (/volume1/downloads/magarr).
  async resolveShare() {
    if (this.share !== undefined) return;
    this.share = null;
    try {
      const {url, version} = this.api('SYNO.FileStation.List', 'entry.cgi', 2);
      const body = await this.withSession(() => { url.search = new URLSearchParams({api: 'SYNO.FileStation.List', version, method: 'list_share', additional: 'real_path', _sid: this.sid}); return this.json(url); });
      const wanted = '/' + this.destination().replace(/\\/g, '/').replace(/^\/+/, '');
      for (const share of Array.isArray(body.data?.shares) ? body.data.shares.slice(0, 1000) : []) {
        const sharePath = typeof share?.path === 'string' ? share.path.replace(/\/+$/, '') : '', real = typeof share?.additional?.real_path === 'string' ? share.additional.real_path.replace(/\/+$/, '') : '';
        if (!sharePath.startsWith('/') || !real.startsWith('/') || sharePath.includes('..') || real.includes('..')) continue;
        if (wanted === sharePath || wanted.startsWith(sharePath + '/')) { this.share = {relative: wanted.slice(1), real: real + wanted.slice(sharePath.length)}; break; }
        if (wanted === real || wanted.startsWith(real + '/')) { this.share = {relative: (sharePath + wanted.slice(real.length)).slice(1), real: wanted}; break; }
      }
    } catch { /* File Station may be off or not permitted: keep the configured destination */ }
  }
  async ready() { if (!this.sid) await this.login(); await this.resolveShare(); }
  remoteDestination() { return this.share?.relative || this.destination(); }
  realPath(remote) {
    if (!this.share) return remote;
    const relative = String(remote).replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
    return relative === this.share.relative || relative.startsWith(this.share.relative + '/') ? this.share.real + relative.slice(this.share.relative.length) : remote;
  }
  completedRoot() { return mapSourcePath(this.share?.real || this.destination(), this.config.remoteMappings || []); }
  async ensurePilotCategory() { await this.ready(); return this.remoteDestination(); }
  async submit(bytes, name) {
    await this.ready();
    const {url, version} = this.api('SYNO.DownloadStation.Task', 'DownloadStation/task.cgi', 2);
    const form = new FormData();
    form.set('api', 'SYNO.DownloadStation.Task');
    form.set('version', version);
    form.set('method', 'create');
    form.set('_sid', this.sid);
    form.set('destination', this.remoteDestination());
    form.set('file', new Blob([Buffer.from(bytes)], {type: 'application/x-nzb'}), name.endsWith('.nzb') ? name : name + '.nzb');
    await this.withSession(() => { form.set('_sid', this.sid); return this.json(url, {method: 'POST', body: form}); });
    const tasks = await this.tasks();
    const filename = name.endsWith('.nzb') ? name : name + '.nzb';
    const task = tasks.find(item => item.additional?.detail?.uri === filename || item.title === filename || item.title === name);
    if (!task?.id) throw Error('Download Station did not acknowledge the NZB');
    return {nzo_ids: [String(task.id)]};
  }
  async tasks() {
    await this.ready();
    const {url, version} = this.api('SYNO.DownloadStation.Task', 'DownloadStation/task.cgi', 1);
    const body = await this.withSession(() => { url.search = new URLSearchParams({api: 'SYNO.DownloadStation.Task', version, method: 'list', additional: 'detail,transfer', _sid: this.sid}); return this.json(url); });
    const tasks = body.data?.tasks;
    if (!Array.isArray(tasks)) throw Error('Invalid Download Station task list');
    const destination = this.remoteDestination().replace(/\\/g, '/').replace(/^\/+/, '');
    return tasks.filter(task => {
      if (String(task.type || '').toLowerCase() !== 'nzb') return false;
      const reported = String(task.additional?.detail?.destination || '').replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/+/, '');
      return reported === destination || reported.startsWith(destination + '/') || reported.endsWith('/' + destination);
    });
  }
  async queue() {
    const slots = [];
    for (const task of await this.tasks()) {
      const statusName = String(task.status || '').toLowerCase();
      if (['finished', 'error'].includes(statusName)) continue;
      const total = Number(task.size), downloaded = Number(task.additional?.transfer?.size_downloaded);
      const status = statusName === 'paused' ? 'Paused' : ['waiting', 'filehosting_waiting'].includes(statusName) ? 'Queued' : 'Downloading';
      slots.push({nzo_id: String(task.id), filename: task.title || '', status, mb: Number.isFinite(total) && total >= 0 ? total / 1048576 : undefined, mbleft: Number.isFinite(total) && total >= 0 && Number.isFinite(downloaded) && downloaded >= 0 ? Math.max(0, total - downloaded) / 1048576 : undefined});
    }
    return {slots};
  }
  async history() {
    const slots = [];
    for (const task of await this.tasks()) {
      const status = String(task.status || '').toLowerCase();
      if (!['finished', 'error'].includes(status)) continue;
      const remote = String(task.additional?.detail?.destination || '');
      slots.push({nzo_id: String(task.id), name: task.title || '', status: status === 'error' ? 'Failed' : 'Completed', storage: remote ? mapSourcePath(this.realPath(remote), this.config.remoteMappings || []) : '', fail_message: status === 'error' ? String(task.status_extra?.error_detail || task.additional?.transfer?.error_detail || 'Download Station error') : ''});
    }
    return {slots};
  }
}
