import {pooledIndexerSearch} from './indexer-search-pool.mjs';
import { readFile } from 'node:fs/promises';
import {readBoundedResponse} from './bounded-response.mjs';
import {mapSourcePath} from './path-mapping.mjs';
import {normalizeSeedPolicy,shareLimitParams} from './qbittorrent-policy.mjs';
import {magnetInfo} from './torrent.mjs';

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
  // options: {deadlineMs,fallbackCategory}, as IndexerSearchPool.search.
  async search(query, indexerId, category = 7010, options) {
    const ids=Array.isArray(indexerId)?indexerId:[indexerId];
    if(!ids.length||ids.length>20||new Set(ids).size!==ids.length||ids.some(id=>!Number.isSafeInteger(id)||id<1))throw new Error('Select configured torrent indexers');
    return pooledIndexerSearch(this.config,query,ids,category,this.fetcher,options);
  }
  async fetchTorrent(release) {
    // A magnet-only release has a magnet link, or a download link that redirects to one. Redirects are never followed.
    const link = release.downloadUrl || release.magnetUrl, direct = magnetInfo(link);
    if (direct) return direct;
    const url = new URL(link);
    if (url.origin !== new URL(this.config.baseUrl).origin || !url.pathname.endsWith(`/${release.indexerId}/download`)) throw new Error('Untrusted torrent download endpoint');
    // Never log the URL: it can contain an API key and an opaque tracker link.
    const response = await this.fetcher(url, {headers:{'X-Api-Key':this.config.apiKey},redirect:'manual',signal:AbortSignal.timeout(60000)});
    if (response.status >= 300 && response.status < 400) { const magnet = magnetInfo(response.headers.get('location') || ''); await response.body?.cancel(); if (!magnet) throw new Error('Torrent retrieval redirected'); return magnet; }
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
  constructor({baseUrl='http://127.0.0.1:8080',cookie='',username='',password='',...policy}={}, fetcher=fetch) {
    const seed=normalizeSeedPolicy(policy);
    this.baseUrl=baseUrl.replace(/\/$/,''); this.cookie=cookie; this.username=username;this.password=password;this.fetcher=fetcher;this.loginPending=null;this.loginRetryAt=0;
    Object.assign(this,seed);
  }
  shareLimits(){return shareLimitParams(this);}
  completedRoot(){return this.directory?this.mapSavePath(this.directory):'';}
  mapSavePath(savePath,fallback=[]){
    const own=Array.isArray(this.remoteMappings)?this.remoteMappings:[];
    const extra=Array.isArray(fallback)?fallback.filter(item=>!own.some(mapping=>mapping.remote===item.remote)):[];
    return mapSourcePath(savePath,[...own,...extra]);
  }
  async login(){
    if(this.loginPending)return this.loginPending;
    if(!this.username||!this.password||Date.now()<this.loginRetryAt)throw new Error('qBittorrent authentication unavailable');
    this.loginPending=(async()=>{try{
      const response=await this.fetcher(new URL(this.baseUrl+'/api/v2/auth/login'),{method:'POST',headers:{Referer:this.baseUrl},body:new URLSearchParams({username:this.username,password:this.password}),redirect:'error',signal:AbortSignal.timeout(30000)});
      const text=response.body?(await readBoundedResponse(response,8192).catch(error=>{if(error?.message==='Provider response exceeded limit')throw Object.assign(new Error('Login rejected'),{httpStatus:response.status,loginAnswer:'unexpected'});throw error;})).toString('utf8'):'',cookies=response.headers.getSetCookie?.()||[response.headers.get('set-cookie')||''];
      const cookie=cookies.map(c=>c.split(';')[0]).find(c=>/^[A-Za-z0-9_-]+=[A-Za-z0-9._~+/=-]+$/.test(c));
      // qBittorrent answers a wrong password with "Fails." and a banned address with 403. Anything else did not come from qBittorrent.
      if(!response.ok||(response.status!==204&&text.trim()!=='Ok.')||!cookie)throw Object.assign(new Error('Login rejected'),{httpStatus:response.status,loginAnswer:[401,403].includes(response.status)||response.ok&&/^Fails\.?$/i.test(text.trim())?'refused':'unexpected'});
      this.cookie=cookie;this.loginRetryAt=0;
    }catch(error){this.cookie='';this.loginRetryAt=Date.now()+60000;throw Object.assign(new Error('qBittorrent authentication failed'),{cause:error});}})();
    try{await this.loginPending;}finally{this.loginPending=null;}
  }
  async request(route, params = {}, method = 'GET', form = null) {
    if (!['GET','POST'].includes(method)) throw new Error('qBittorrent method forbidden by retention policy');
    const allowed = method === 'GET' ? ['app/version','app/preferences','torrents/info','torrents/files','torrents/trackers','torrents/categories'] : ['torrents/add','torrents/createCategory','torrents/setShareLimits'];
    if (!allowed.includes(route)) throw new Error('qBittorrent operation forbidden by retention policy');
    const limits=this.shareLimits();
    if(route==='torrents/setShareLimits' && (!/^[a-f0-9]{40}$/i.test(params.hashes || '') || ['ratioLimit','seedingTimeLimit','inactiveSeedingTimeLimit'].some(k=>String(params[k])!==limits[k]))) throw new Error('Share limits must match the configured seed policy');
    if(route==='torrents/setShareLimits' && (form || Object.keys(params).some(k=>!['hashes','ratioLimit','seedingTimeLimit','inactiveSeedingTimeLimit'].includes(k)))) throw new Error('Share-limit overrides are forbidden');
    if(route==='torrents/createCategory' && (form||params.category!=='magarr'||typeof params.savePath!=='string'||!params.savePath||params.savePath.length>4096||/[\r\n\0]/.test(params.savePath)||params.savePath.split(/[\\/]/).includes('..')||Object.keys(params).some(k=>!['category','savePath'].includes(k)))) throw new Error('qBittorrent category must stay magarr');
    if(route==='torrents/add') {
      const required={autoTMM:'false',...limits,stopped:'false',paused:'false'};
      const allowedFields=['torrents','urls','savepath','category','tags',...Object.keys(required)];
      if(!(form instanceof FormData) || Object.keys(params).length || form.has('torrents')===form.has('urls') || form.has('urls')&&(form.getAll('urls').length!==1||!magnetInfo(form.get('urls'))) || [...form.keys()].some(k=>!allowedFields.includes(k)) ||
          Object.entries(required).some(([k,v])=>form.getAll(k).length!==1 || form.get(k)!==v) ||
          form.get('category')!=='magarr' || form.get('tags')!=='magarr' || typeof form.get('savepath')!=='string' || !form.get('savepath')) throw new Error('Torrent submission must set the magarr category, tag, save path, and configured seed policy');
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
  limitsMatch(item){
    const limits=this.shareLimits();
    return !!item && [['ratio_limit',limits.ratioLimit],['seeding_time_limit',limits.seedingTimeLimit],['inactive_seeding_time_limit',limits.inactiveSeedingTimeLimit]].every(([key,expected])=>Number(item[key])===Number(expected));
  }
  async ensureCategory(category,savePath) {
    if(category!=='magarr') throw new Error('qBittorrent category must be magarr');
    const categories = await this.request('torrents/categories');
    const existing=categories?.magarr;
    // Never edit an existing category: qBittorrent relocates the files of auto-managed torrents in it.
    // Placement comes from the explicit save path sent with each submission.
    if(!existing) await this.request('torrents/createCategory',{category,savePath},'POST');
  }
  async submit(bytes, {hash, savePath, category='magarr'}={}) {
    if(category!=='magarr') throw new Error('qBittorrent category must be magarr');
    const destination=this.directory||savePath;
    if(typeof destination!=='string'||!destination) throw new Error('qBittorrent save path is required');
    const existing = await this.get(hash); if(existing) return {existing:true};
    await this.ensureCategory('magarr',destination);
    const form = new FormData(); form.set('torrents',new Blob([bytes],{type:'application/x-bittorrent'}),`${hash}.torrent`);
    for(const [key,value] of Object.entries({savepath:destination,category:'magarr',tags:'magarr',autoTMM:'false',...this.shareLimits(),stopped:'false',paused:'false'})) form.set(key,value);
    const response = await this.request('torrents/add',{},'POST',form);
    if(typeof response==='string' && !/^Ok\.?$/i.test(response.trim())) throw new Error('qBittorrent did not acknowledge submission');
    return {existing:false};
  }
  async submitMagnet(magnet, {hash, savePath, category='magarr'}={}) {
    if(category!=='magarr') throw new Error('qBittorrent category must be magarr');
    if(magnetInfo(magnet)?.infoHash!==String(hash).toLowerCase()) throw new Error('Magnet does not match the job infohash');
    const destination=this.directory||savePath;
    if(typeof destination!=='string'||!destination) throw new Error('qBittorrent save path is required');
    const existing = await this.get(hash); if(existing) return {existing:true};
    await this.ensureCategory('magarr',destination);
    const form = new FormData(); form.set('urls',magnet);
    for(const [key,value] of Object.entries({savepath:destination,category:'magarr',tags:'magarr',autoTMM:'false',...this.shareLimits(),stopped:'false',paused:'false'})) form.set(key,value);
    const response = await this.request('torrents/add',{},'POST',form);
    if(typeof response==='string' && !/^Ok\.?$/i.test(response.trim())) throw new Error('qBittorrent did not acknowledge submission');
    return {existing:false};
  }
  async enforceSeedPolicy(hash) {
    if(!/^[a-f0-9]{40}$/i.test(hash)) throw new Error('Invalid infohash');
    const limits=this.shareLimits();
    await this.request('torrents/setShareLimits',{hashes:hash,...limits},'POST');
    let item = await this.get(hash);
    // qBittorrent lists an accepted torrent asynchronously, so a new one may not be visible yet.
    for(let attempt=0;!item&&attempt<8;attempt++){await new Promise(resolve=>setTimeout(resolve,250));item=await this.get(hash);if(item){await this.request('torrents/setShareLimits',{hashes:hash,...limits},'POST');item=await this.get(hash);}}
    if(!this.limitsMatch(item)) throw new Error('Seed policy verification failed');
    return item;
  }
  async preserveForever(hash) {
    if(this.seedRatio!==null||this.seedTimeMinutes!==null) throw new Error('Client seed policy is not unlimited');
    return this.enforceSeedPolicy(hash);
  }
}
