import {createReadStream} from 'node:fs';
import os from 'node:os';
import {Store} from './relay/store.mjs';
import {Engine} from './relay/engine.mjs';
import {networkInput} from './relay/validation.mjs';

const fail = code => Object.assign(Error(code), {code,status:400});

export class EmbeddedRelay {
  constructor(directory) {
    this.store = new Store(directory);
    try { this.engine = new Engine(this.store); }
    catch (error) { this.store.close(); throw error; }
  }

  status() {
    return {app:'relay-xdcc', version:'0.1.5 (integrated)', networks:this.engine.networkStatus()};
  }

  saveNetwork(input) {
    const old = input.id ? this.store.network(input.id) : null;
    if (input.id && !old) throw fail('relay_unknown_network');
    if (old && this.store.jobs().some(j=>j.networkId===old.id && !['completed','failed','cancelled'].includes(j.state)))
      throw fail('relay_network_in_use');
    let network;
    try {
      network = networkInput({...input, autoConnect:false, tls:true,
        password:input.password || (old?.host===input.host && old.port===input.port ? old.password : '')});
    } catch { throw fail('relay_invalid_network'); }
    if (old) {
      network.id = old.id;
      this.engine.disconnectNetwork(old.id);
    }
    this.store.saveNetwork(network);
    return this.status();
  }

  // Passive (reverse) and secure DCC. Passive stays off until the user turns it on and names the interface to listen on.
  dccSettings() {
    const interfaces = Object.values(os.networkInterfaces()).flat().filter(a=>a && a.family==='IPv4' && !a.internal).map(a=>a.address);
    return {...this.engine.dcc.status(), interfaces};
  }

  saveDccSettings(input) {
    try { this.engine.dcc.configure(input); }
    catch (error) { throw Object.assign(fail('relay_invalid_dcc_settings'), {detail:String(error.message).replace(/[^\w .-]/g,' ').slice(0,80)}); }
    return this.dccSettings();
  }

  async connect(id) {
    const network = this.store.network(id);
    if (!network) throw fail('relay_unknown_network');
    this.engine.networkBlocks.delete(id);
    try { await this.engine.session(network).promise; }
    catch { throw fail('relay_connection_failed'); }
    return this.status();
  }

  // Engine errors carry only a message and status; the API and UI need a code.
  async request(route, method, input, key) {
    try { return await this.dispatch(route,method,input,key); }
    catch (error) {
      if (!error.code && error.status>=400 && error.status<500) Object.assign(error,{rejected:true,
        code:error.message==='Unknown network'?'relay_unknown_network':error.status===409?'relay_action_unavailable':'relay_invalid_request'});
      throw error;
    }
  }

  dispatch(route, method, input, key) {
    if (route==='/status') return this.status();
    if (route==='/jobs' && method==='POST') return this.engine.enqueue(input,key);
    const match=route.match(/^\/jobs\/([a-f0-9-]{36})(?:\/(pause|resume|cancel|retry))?$/);
    const job=match && this.store.job(match[1]);
    if (!job) throw fail('relay_unknown_job');
    return match[2] ? this.engine.action(job.id,match[2]) : job;
  }

  file(id) {
    const job=this.store.job(id);
    if (job?.state!=='completed') throw fail('relay_file_unavailable');
    return {ok:true,body:createReadStream(job.path)};
  }

  async close() {
    try { await this.engine.close(); } finally { this.store.close(); }
  }
}
