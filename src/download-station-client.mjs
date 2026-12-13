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
    if (!body?.success) throw Error('Download Station rejected the request');
    return body;
  }
  async login() {
    const url = new URL('webapi/auth.cgi', this.root());
    url.search = new URLSearchParams({api: 'SYNO.API.Auth', version: '3', method: 'login', account: this.config.username, passwd: this.config.password, session: 'DownloadStation', format: 'sid'});
    const body = await this.json(url);
    if (typeof body.data?.sid !== 'string' || !body.data.sid) throw Error('Download Station login failed');
    this.sid = body.data.sid;
  }
  async request(mode) {
    if (mode !== 'auth') throw Error('Download Station operation not permitted');
    await this.login();
    return {ok: true};
  }
  destination() {
    const directory = String(this.config.directory || '').trim().replace(/[\\/]+$/, '');
    if (!directory || directory.includes('..')) throw Error('Download Station destination is missing');
    return /[/\\]magarr$/i.test(directory) ? directory : directory + '/magarr';
  }
  async ensurePilotCategory() { if (!this.sid) await this.login(); return this.destination(); }
  async submit(bytes, name) {
    if (!this.sid) await this.login();
    const url = new URL('webapi/DownloadStation/task.cgi', this.root());
    const form = new FormData();
    form.set('api', 'SYNO.DownloadStation.Task');
    form.set('version', '2');
    form.set('method', 'create');
    form.set('_sid', this.sid);
    form.set('destination', this.destination());
    form.set('file', new Blob([Buffer.from(bytes)], {type: 'application/x-nzb'}), name.endsWith('.nzb') ? name : name + '.nzb');
    await this.json(url, {method: 'POST', body: form});
    const tasks = await this.tasks();
    const filename = name.endsWith('.nzb') ? name : name + '.nzb';
    const task = tasks.find(item => item.additional?.detail?.uri === filename || item.title === filename || item.title === name);
    if (!task?.id) throw Error('Download Station did not acknowledge the NZB');
    return {nzo_ids: [String(task.id)]};
  }
  async tasks() {
    if (!this.sid) await this.login();
    const url = new URL('webapi/DownloadStation/task.cgi', this.root());
    url.search = new URLSearchParams({api: 'SYNO.DownloadStation.Task', version: '1', method: 'list', additional: 'detail,transfer', _sid: this.sid});
    const body = await this.json(url);
    const tasks = body.data?.tasks;
    if (!Array.isArray(tasks)) throw Error('Invalid Download Station task list');
    const destination = this.destination().replace(/\\/g, '/');
    return tasks.filter(task => {
      if (String(task.type || '').toLowerCase() !== 'nzb') return false;
      const reported = String(task.additional?.detail?.destination || '').replace(/\\/g, '/').replace(/\/+$/, '');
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
      slots.push({nzo_id: String(task.id), name: task.title || '', status: status === 'error' ? 'Failed' : 'Completed', storage: remote ? mapSourcePath(remote, this.config.remoteMappings || []) : '', fail_message: status === 'error' ? String(task.status_extra?.error_detail || task.additional?.transfer?.error_detail || 'Download Station error') : ''});
    }
    return {slots};
  }
}
