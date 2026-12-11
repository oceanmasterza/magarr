import { readFile } from 'node:fs/promises';
import {readBoundedResponse} from './bounded-response.mjs';

export async function localProwlarrConfig(filename = 'C:/ProgramData/Prowlarr/config.xml') {
  const xml = await readFile(filename, 'utf8');
  const get = key => xml.match(new RegExp(`<${key}>(.*?)</${key}>`, 's'))?.[1] || '';
  const key = get('ApiKey'); if (!key) throw new Error('Prowlarr credential missing');
  return { baseUrl: `http://127.0.0.1:${get('Port')}${get('UrlBase')}`, apiKey: key };
}

export class ProwlarrClient {
  constructor(config, fetcher = fetch) { this.config = config; this.fetcher = fetcher; }
  async indexers(protocol='torrent') {
    if(!['torrent','usenet'].includes(protocol))throw Error('Invalid indexer protocol');
    const response=await this.fetcher(this.config.baseUrl+'/api/v1/indexer',{headers:{'X-Api-Key':this.config.apiKey},redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw new Error('Indexer inventory unavailable');
    const rows=JSON.parse((await readBoundedResponse(response,4194304)).toString('utf8'));
    if(!Array.isArray(rows)||rows.length>1000)throw new Error('Invalid indexer inventory');
    const has=(rows,id,depth=0)=>Array.isArray(rows)&&depth<8&&rows.some(row=>row.id===id||has(row.subCategories,id,depth+1));
    return rows.filter(row=>row.enable===true&&row.protocol===protocol&&Number.isSafeInteger(row.id)&&row.id>0&&(has(row.capabilities?.categories,7010)||has(row.capabilities?.categories,7000))).map(row=>({id:row.id,name:typeof row.name==='string'?row.name.slice(0,120):'Torrent tracker',category:has(row.capabilities?.categories,7010)?7010:7000}));
  }
  async search(query, indexerId, category = 7010) {
    const ids=Array.isArray(indexerId)?indexerId:[indexerId];
    if(!ids.length||ids.length>20||new Set(ids).size!==ids.length||ids.some(id=>!Number.isSafeInteger(id)||id<1))throw new Error('Select configured torrent indexers');
    const url = new URL(this.config.baseUrl + '/api/v1/search');
    url.search = new URLSearchParams({ query, categories: String(category), type: 'search', limit: '100' });
    for(const id of ids)url.searchParams.append('indexerIds',String(id));
    const response = await this.fetcher(url, { redirect:'error', headers: {'X-Api-Key':this.config.apiKey}, signal:AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`Indexer search HTTP ${response.status}`);
    return JSON.parse((await readBoundedResponse(response,8*1024*1024)).toString('utf8'));
  }
  async fetchTorrent(release) {
    const url = new URL(release.downloadUrl);
    if (url.origin !== new URL(this.config.baseUrl).origin || !url.pathname.endsWith(`/${release.indexerId}/download`)) throw new Error('Untrusted torrent download endpoint');
    // Never log the URL: it can contain an API key and an opaque tracker link.
    const response = await this.fetcher(url, {headers:{'X-Api-Key':this.config.apiKey},redirect:'error',signal:AbortSignal.timeout(60000)});
    if (!response.ok) throw new Error(`Torrent retrieval HTTP ${response.status}`);
    if (Number(response.headers.get('content-length') || 0) > 4*1024*1024) throw new Error('Torrent metadata too large');
    const reader = response.body.getReader(); const chunks = []; let size = 0;
    try { while (true) { const {value,done} = await reader.read(); if(done) break; size+=value.length; if(size>4*1024*1024) throw new Error('Torrent metadata too large'); chunks.push(Buffer.from(value)); } }
    finally { await reader.cancel(); }
    return Buffer.concat(chunks);
  }
  async getNzb(release){
    const url=new URL(release.downloadUrl);if(!Number.isSafeInteger(release.indexerId)||release.indexerId<1||url.origin!==new URL(this.config.baseUrl).origin||!url.pathname.endsWith('/'+release.indexerId+'/download')||url.username||url.password)throw Error('Untrusted NZB download endpoint');
    const response=await this.fetcher(url,{headers:{'X-Api-Key':this.config.apiKey},redirect:'error',signal:AbortSignal.timeout(60000)});if(!response.ok){await response.body?.cancel();throw Error('NZB retrieval failed');}
    const bytes=await readBoundedResponse(response,16*1024*1024),text=bytes.toString('utf8');if(!/<nzb\b/i.test(text)||/<error\b/i.test(text))throw Error('Invalid NZB payload');return bytes;
  }
}

export class QbitClient {
  constructor({baseUrl='http://127.0.0.1:8080',cookie='',username='',password=''}={}, fetcher=fetch) { this.baseUrl=baseUrl.replace(/\/$/,''); this.cookie=cookie; this.username=username;this.password=password;this.fetcher=fetcher;this.loginPending=null;this.loginRetryAt=0; }
  async login(){
    if(this.loginPending)return this.loginPending;
    if(!this.username||!this.password||Date.now()<this.loginRetryAt)throw new Error('qBittorrent authentication unavailable');
    this.loginPending=(async()=>{try{
      const response=await this.fetcher(new URL(this.baseUrl+'/api/v2/auth/login'),{method:'POST',headers:{Referer:this.baseUrl},body:new URLSearchParams({username:this.username,password:this.password}),redirect:'error',signal:AbortSignal.timeout(30000)});
      const text=response.body?(await readBoundedResponse(response,8192)).toString('utf8'):'',cookies=response.headers.getSetCookie?.()||[response.headers.get('set-cookie')||''];
      const cookie=cookies.map(c=>c.split(';')[0]).find(c=>/^[A-Za-z0-9_-]+=[A-Za-z0-9._~-]+$/.test(c));
      if(!response.ok||(response.status!==204&&text.trim()!=='Ok.')||!cookie)throw new Error('Login rejected');
      this.cookie=cookie;this.loginRetryAt=0;
    }catch{this.cookie='';this.loginRetryAt=Date.now()+60000;throw new Error('qBittorrent authentication failed');}})();
    try{await this.loginPending;}finally{this.loginPending=null;}
  }
  async request(route, params = {}, method = 'GET', form = null) {
    if (!['GET','POST'].includes(method)) throw new Error('qBittorrent method forbidden by retention policy');
    const allowed = method === 'GET' ? ['app/version','app/preferences','torrents/info','torrents/files','torrents/trackers','torrents/categories'] : ['torrents/add','torrents/createCategory','torrents/setShareLimits'];
    if (!allowed.includes(route)) throw new Error('qBittorrent operation forbidden by retention policy');
    if(route==='torrents/setShareLimits' && (!/^[a-f0-9]{40}$/i.test(params.hashes || '') || ['ratioLimit','seedingTimeLimit','inactiveSeedingTimeLimit'].some(k=>String(params[k])!=='-1'))) throw new Error('Only explicit unlimited seeding is allowed');
    if(route==='torrents/setShareLimits' && (form || Object.keys(params).some(k=>!['hashes','ratioLimit','seedingTimeLimit','inactiveSeedingTimeLimit'].includes(k)))) throw new Error('Share-limit overrides are forbidden');
    if(route==='torrents/add') {
      const required={autoTMM:'false',ratioLimit:'-1',seedingTimeLimit:'-1',inactiveSeedingTimeLimit:'-1',stopped:'false'};
      const allowedFields=['torrents','savepath','category','tags',...Object.keys(required)];
      if(!(form instanceof FormData) || Object.keys(params).length || [...form.keys()].some(k=>!allowedFields.includes(k)) ||
          Object.entries(required).some(([k,v])=>form.getAll(k).length!==1 || form.get(k)!==v)) throw new Error('Torrent submission must preserve unlimited sharing');
    }
    if(this.username&&!this.cookie)await this.login();
    const url = new URL(`${this.baseUrl}/api/v2/${route}`);
    const headers = {Referer:this.baseUrl}; if(this.cookie) headers.Cookie=this.cookie;
    if(method==='GET') url.search = new URLSearchParams(params);
    let response = await this.fetcher(url, {method,headers,redirect:'error',body:method==='POST' ? (form || new URLSearchParams(params)) : undefined,signal:AbortSignal.timeout(30000)});
    if([401,403].includes(response.status)&&this.username){
      if(this.cookie===headers.Cookie)this.cookie='';
      // Mutating requests are never replayed: reconcile submission outcome first.
      if(method==='GET'){await response.body?.cancel();if(!this.cookie)await this.login();headers.Cookie=this.cookie;response=await this.fetcher(url,{method,headers,redirect:'error',signal:AbortSignal.timeout(30000)});}
    }
    if (!response.ok) throw new Error(`qBittorrent ${route} HTTP ${response.status}`);
    const text = response.body?(await readBoundedResponse(response,16*1024*1024)).toString('utf8'):''; if(!text) return null;
    try { return JSON.parse(text); } catch { return text; }
  }
  async get(hash) { if(!/^[a-f0-9]{40}$/i.test(hash)) throw new Error('Invalid infohash'); return (await this.request('torrents/info',{hashes:hash}))[0] || null; }
  async files(hash) { if(!/^[a-f0-9]{40}$/i.test(hash)) throw new Error('Invalid infohash'); return this.request('torrents/files',{hash}); }
  async ensureCategory(category,savePath) {
    const categories = await this.request('torrents/categories');
    if(!categories[category]) await this.request('torrents/createCategory',{category,savePath},'POST');
  }
  async submit(bytes, {hash, savePath, category='magarr-pilot'}) {
    const existing = await this.get(hash); if(existing) return {existing:true};
    await this.ensureCategory(category,savePath);
    const form = new FormData(); form.set('torrents',new Blob([bytes],{type:'application/x-bittorrent'}),`${hash}.torrent`);
    for(const [key,value] of Object.entries({savepath:savePath,category,tags:'magarr,prowlarr',autoTMM:'false',ratioLimit:'-1',seedingTimeLimit:'-1',inactiveSeedingTimeLimit:'-1',stopped:'false'})) form.set(key,value);
    const response = await this.request('torrents/add',{},'POST',form);
    if(typeof response==='string' && !/^Ok\.?$/i.test(response.trim())) throw new Error('qBittorrent did not acknowledge submission');
    return {existing:false};
  }
  async preserveForever(hash) {
    if(!/^[a-f0-9]{40}$/i.test(hash)) throw new Error('Invalid infohash');
    await this.request('torrents/setShareLimits',{hashes:hash,ratioLimit:'-1',seedingTimeLimit:'-1',inactiveSeedingTimeLimit:'-1'},'POST');
    const item = await this.get(hash);
    if(!item || [item.ratio_limit,item.seeding_time_limit,item.inactive_seeding_time_limit].some(x=>x!==-1)) throw new Error('Unlimited seeding verification failed');
    return item;
  }
}
