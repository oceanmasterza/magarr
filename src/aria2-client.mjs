import {mapSourcePath} from './path-mapping.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
import {magnetInfo} from './torrent.mjs';
import {aria2SeedOptions,describeAria2,directoryMatches,normalizeAria2Policy} from './aria2-policy.mjs';

const hashOk=value=>typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value);
const gidOk=value=>typeof value==='string'&&/^[a-f0-9]{16}$/i.test(value);
const norm=value=>String(value||'').replace(/[\\/]+$/,'');
const readMethods=new Set(['aria2.getVersion','aria2.tellStatus','aria2.tellActive','aria2.tellWaiting','aria2.tellStopped','aria2.getOption','aria2.getFiles']);

function rpcUrl(baseUrl){
  const url=new URL(baseUrl);
  const route=url.pathname.replace(/\/+$/,'');
  if(route.endsWith('/jsonrpc'))return url.href;
  url.pathname=(route&&route!=='/'?route:'')+'/jsonrpc';
  return url.href;
}
function versionAtLeast(version){
  const parts=String(version??'').trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if(!parts)return false;
  const [major,minor]=[1,2].map(index=>Number(parts[index]));
  return major>1||major===1&&minor>=35;
}
function magnetHash(uri){
  // Hex or base32 infohash; aria2 reports the hex form in its status.
  return magnetInfo(String(uri||''))?.infoHash||'';
}
function httpUrl(uri){
  let url;
  try{url=new URL(String(uri||''));}catch{return '';}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.href.length>4096)return '';
  return url.href;
}
function sameOptions(actual,expected){
  const keys=[...new Set([...Object.keys(actual||{}),...Object.keys(expected||{})])];
  return keys.every(key=>String(actual?.[key]??'')===String(expected?.[key]??''));
}
function fileName(directory,filePath){
  const file=String(filePath??'').replace(/\\/g,'/'),dir=norm(directory).replace(/\\/g,'/');
  if(!dir||!file.startsWith(dir+'/'))throw new Error('Unsafe Aria2 file path');
  const relative=file.slice(dir.length+1);
  if(!relative||relative.split('/').some(part=>!part||part==='.'||part==='..'))throw new Error('Unsafe Aria2 file path');
  return relative;
}
function optionNumber(value){
  if(value===undefined||value===null||value==='')return null;
  const number=Number(value);
  return Number.isFinite(number)?number:null;
}
function missingDownload(error){return /not found/i.test(String(error?.aria2Message||error?.message||''));}

export class Aria2Client {
  constructor({baseUrl='http://127.0.0.1:6800/jsonrpc',apiKey='',...policy}={},fetcher=fetch){
    const seed=normalizeAria2Policy(policy);
    this.baseUrl=baseUrl.replace(/\/$/,'');this.rpcUrl=rpcUrl(this.baseUrl);this.apiKey=apiKey;this.fetcher=fetcher;this.versionOk=false;this.rpcId=0;this._adding=null;this._policy=null;this.gids=new Map();
    Object.assign(this,seed);
  }
  completedRoot(){return this.directory?this.mapSavePath(this.directory):'';}
  mapSavePath(savePath,fallback=[]){
    const own=Array.isArray(this.remoteMappings)?this.remoteMappings:[];
    const extra=Array.isArray(fallback)?fallback.filter(item=>!own.some(mapping=>mapping.remote===item.remote)):[];
    return mapSourcePath(savePath,[...own,...extra]);
  }
  seedOptions(){return aria2SeedOptions(this);}
  assertCall(method,params){
    if(!Array.isArray(params))throw new Error('Aria2 operation forbidden by retention policy');
    if(method==='aria2.getVersion'){if(params.length)throw new Error('Aria2 version probe is read-only');return;}
    if(method==='aria2.tellStatus'||method==='aria2.getOption'||method==='aria2.getFiles'){if(params.length!==1||!gidOk(params[0]))throw new Error('Aria2 download query must name one GID');return;}
    if(method==='aria2.tellActive'){if(params.length)throw new Error('Aria2 download query is read-only');return;}
    if(method==='aria2.tellWaiting'||method==='aria2.tellStopped'){if(params.length!==2||!Number.isInteger(params[0])||params[0]<0||params[0]>900||params[1]!==100)throw new Error('Aria2 download query is read-only');return;}
    if(method==='aria2.addTorrent'||method==='aria2.addUri'){
      const directory=this._adding?.directory,expected={dir:directory,...this.seedOptions()},payload=params[0],uris=method==='aria2.addTorrent'?params[1]:params[0],options=method==='aria2.addTorrent'?params[2]:params[1];
      if(!directory||!sameOptions(options,expected))throw new Error('Aria2 submission must set the magazine download directory and seed policy');
      if(method==='aria2.addTorrent'){
        if(params.length!==3||typeof payload!=='string'||!payload||payload.length>12*1024*1024||!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)||!Array.isArray(uris)||uris.length)throw new Error('Aria2 submission must set the magazine download directory and seed policy');
        return;
      }
      if(params.length!==2||!Array.isArray(uris)||uris.length!==1)throw new Error('Aria2 submission must set the magazine download directory and seed policy');
      const uri=uris[0],link=this._adding?.uri;
      if(uri!==link||!(httpUrl(uri)||magnetHash(uri)))throw new Error('Aria2 submission must set the magazine download directory and seed policy');
      return;
    }
    if(method==='aria2.changeOption'){
      const expected=this.seedOptions();
      if(params.length!==2||!gidOk(params[0])||params[0].toLowerCase()!==this._policy?.gid||!sameOptions(params[1],expected)||Object.keys(params[1]||{}).some(key=>!['seed-ratio','seed-time'].includes(key)))throw new Error('Aria2 seed policy must match this client');
      return;
    }
    if(!readMethods.has(method))throw new Error('Aria2 operation forbidden by retention policy');
  }
  assertVersion(result){
    const text=String(result?.version||'').trim();
    if(!versionAtLeast(text))throw new Error('Aria2 1.35.0 or newer is required');
    this.version=text;this.versionOk=true;return text;
  }
  async rpc(method,params){
    const secret=this.apiKey?[`token:${this.apiKey}`]:[];
    const response=await this.fetcher(this.rpcUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:`magarr-${++this.rpcId}`,method,params:[...secret,...params]}),redirect:'error',signal:AbortSignal.timeout(30000)});
    if(response.status===401)throw new Error('Aria2 authentication failed');
    // aria2 answers a JSON-RPC error (wrong secret, unknown GID) with HTTP 400 or 404 and the error in the body.
    const failed=!response.ok;if(failed&&!response.body)throw new Error(`Aria2 ${method} HTTP ${response.status}`);
    const text=response.body?(await readBoundedResponse(response,16*1024*1024)).toString('utf8'):'';
    let payload;try{payload=JSON.parse(text);}catch{throw new Error(failed?`Aria2 ${method} HTTP ${response.status}`:'Invalid Aria2 response');}
    if(payload?.error){
      const raw=String(payload.error.message||'');
      const message=(this.apiKey?raw.replaceAll(this.apiKey,''):raw).slice(0,300);
      if(/unauthorized/i.test(message))throw new Error('Aria2 authentication failed');
      const error=new Error(`Aria2 ${method} rejected`);
      error.aria2Message=message;throw error;
    }
    if(failed)throw new Error(`Aria2 ${method} HTTP ${response.status}`);
    if(!payload||!Object.hasOwn(payload,'result'))throw new Error('Invalid Aria2 response');
    return payload.result;
  }
  async request(method,params=[]){
    this.assertCall(method,params);
    if(method!=='aria2.getVersion'&&!this.versionOk)this.assertVersion(await this.rpc('aria2.getVersion',[]));
    const result=await this.rpc(method,params);
    if(method==='aria2.getVersion')this.assertVersion(result);
    return result;
  }
  async optionFor(gid){
    try{return await this.request('aria2.getOption',[gid]);}catch(error){if(missingDownload(error))return null;throw error;}
  }
  normalize(status,option={}){
    const described=describeAria2(status);
    const total=Number(status?.totalLength),done=Number(status?.completedLength);
    const complete=status?.status==='complete'||Number.isFinite(total)&&total>0&&done===total;
    const directory=typeof status?.dir==='string'?status.dir:'';
    const hash=typeof status?.infoHash==='string'&&hashOk(status.infoHash)?status.infoHash.toLowerCase():'';
    const files=Array.isArray(status?.files)?status.files.flatMap(file=>{
      if(!file?.path)return [];
      let name;try{name=fileName(directory,file.path);}catch{return [];}
      const length=Number(file.length),completed=Number(file.completedLength);
      return [{name,size:length,progress:length>0?completed/length:complete?1:0}];
    }):[];
    const ratio=total>0&&Number.isFinite(Number(status?.uploadLength))?Number(status.uploadLength)/total:0;
    const gid=typeof status?.gid==='string'?status.gid.toLowerCase():'';
    if(hash&&gid)this.gids.set(hash,gid);
    return {clientKind:'aria2',hash,gid,name:status?.bittorrent?.info?.name||files[0]?.name||'',progress:complete?1:total>0&&Number.isFinite(done)?done/total:0,amount_left:complete?0:Number.isFinite(total)&&Number.isFinite(done)?Math.max(0,total-done):null,save_path:directory,state:described.activity==='warning'?'error':described.clientState,status:status?.status||'',...described,size:Number.isFinite(total)?total:null,completed:Number.isFinite(done)?done:null,dlspeed:Number(status?.downloadSpeed),eta:-1,ratio,seedRatioOption:optionNumber(option['seed-ratio']),seedTimeOption:optionNumber(option['seed-time']),seedRatio:this.seedRatio,seedTimeMinutes:this.seedTimeMinutes,files};
  }
  async pages(method){
    const rows=[];
    for(let offset=0;offset<1000;offset+=100){
      const page=await this.request(method,[offset,100]);
      if(!Array.isArray(page)||page.length>100)throw new Error('Invalid Aria2 download list');
      rows.push(...page);
      if(page.length<100)break;
    }
    if(rows.length>1000)throw new Error('Invalid Aria2 download list');
    return rows;
  }
  async scan(){
    const active=await this.request('aria2.tellActive',[]);
    if(!Array.isArray(active)||active.length>1000)throw new Error('Invalid Aria2 download list');
    return [...active,...await this.pages('aria2.tellWaiting'),...await this.pages('aria2.tellStopped')];
  }
  async statusByGid(gid){
    try{return await this.request('aria2.tellStatus',[gid]);}catch(error){if(missingDownload(error))return null;throw error;}
  }
  async listTorrents(hashes){
    if(!Array.isArray(hashes)||!hashes.length)return [];
    const ids=[...new Set(hashes.map(hash=>hash.toLowerCase()))];
    if(ids.length>200||ids.some(hash=>!hashOk(hash)))throw new Error('Invalid infohash');
    const wanted=new Set(ids),rows=[];
    for(const hash of ids){
      const cached=this.gids.get(hash);
      if(!cached)continue;
      const status=await this.statusByGid(cached);
      if(status&&hashOk(status.infoHash)&&status.infoHash.toLowerCase()===hash)rows.push(status);
      else this.gids.delete(hash);
    }
    if(rows.length<ids.length){
      const seen=new Set(rows.map(status=>status.infoHash.toLowerCase()));
      for(const status of await this.scan())if(hashOk(status?.infoHash)&&wanted.has(status.infoHash.toLowerCase())&&!seen.has(status.infoHash.toLowerCase()))rows.push(status);
    }
    const selected=rows.filter(status=>wanted.has(String(status.infoHash).toLowerCase()));
    if(selected.length>1000)throw new Error('Invalid Aria2 download list');
    const normalized=[];
    for(const status of selected){
      const option=await this.optionFor(status.gid)||{};
      normalized.push(this.normalize(status,option));
    }
    return normalized.filter(download=>wanted.has(download.hash));
  }
  async get(hash){if(!hashOk(hash))throw new Error('Invalid infohash');return (await this.listTorrents([hash]))[0]||null;}
  async getByGid(gid){
    if(!gidOk(gid))throw new Error('Invalid Aria2 GID');
    const status=await this.statusByGid(gid.toLowerCase());
    if(!status)return null;
    return this.normalize(status,await this.optionFor(status.gid)||{});
  }
  async files(hash){const download=hashOk(hash)?await this.get(hash):await this.getByGid(hash);if(!download)throw new Error('Aria2 download is missing');return download.files;}
  limitsMatch(download,option){
    const expected=this.seedOptions();
    const ratio=optionNumber(option?.['seed-ratio']);
    const time=optionNumber(option?.['seed-time']);
    const expectedTime=Object.hasOwn(expected,'seed-time')?Number(expected['seed-time']):null;
    return !!download&&(!this.directory||directoryMatches(this,download))&&ratio===Number(expected['seed-ratio'])&&time===expectedTime;
  }
  async applySeedPolicy(download){
    const previous=this._policy;this._policy={gid:download.gid};
    try{
      for(let attempt=0;attempt<8;attempt++){
        let rejected=null;
        try{await this.request('aria2.changeOption',[download.gid,this.seedOptions()]);}
        catch(error){rejected=error;if(missingDownload(error)&&attempt===7)throw error;}
        const option=await this.optionFor(download.gid);
        const current=option&&await this.statusByGid(download.gid);
        if(current&&this.limitsMatch(this.normalize(current,option),option))return this.normalize(current,option);
        if(rejected&&attempt===7)throw rejected;
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      throw new Error('Aria2 seed policy verification failed');
    }finally{this._policy=previous;}
  }
  async remember(gid,hash,directory){
    let created=null;
    for(let attempt=0;attempt<8;attempt++){
      created=hash?await this.get(hash):await this.getByGid(gid);
      if(created?.gid===gid.toLowerCase()&&directoryMatches({directory},created))break;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    if(!created||created.gid!==gid.toLowerCase()||!directoryMatches({directory},created))throw new Error('Aria2 did not acknowledge submission');
    if(hash&&created.hash!==hash.toLowerCase())throw new Error('Aria2 did not acknowledge submission');
    return created;
  }
  async submit(bytes,{hash,savePath}={}){
    if(!hashOk(hash))throw new Error('Invalid infohash');
    const destination=this.directory||savePath;
    if(typeof destination!=='string'||!destination)throw new Error('Aria2 download directory is required');
    const id=hash.toLowerCase(),existing=await this.get(id);
    if(existing){if(!directoryMatches({directory:destination},existing))throw new Error('Aria2 download belongs to another directory');return {existing:true};}
    const payload=Buffer.from(bytes).toString('base64'),previous=this._adding;this._adding={directory:destination};
    let gid;
    try{gid=await this.request('aria2.addTorrent',[payload,[],{dir:destination,...this.seedOptions()}]);}
    catch(error){if(!/already registered/i.test(error.aria2Message||''))throw error;const raced=await this.get(id);if(raced&&directoryMatches({directory:destination},raced))return {existing:true};throw error;}
    finally{this._adding=previous;}
    if(!gidOk(gid))throw new Error('Aria2 did not acknowledge submission');
    const created=await this.remember(gid,id,destination);
    await this.applySeedPolicy(created);
    return {existing:false,gid:gid.toLowerCase()};
  }
  submitMagnet(magnet,options={}){if(!magnetHash(magnet))throw new Error('Invalid magnet link');return this.addUri(magnet,options);}
  async addUri(uri,{hash,savePath}={}){
    const link=httpUrl(uri)|| (magnetHash(uri)?String(uri):'');
    if(!link)throw new Error('Aria2 URI must be an HTTP(S) URL or a magnet link');
    const btih=magnetHash(link);
    if(btih&&String(hash||'').toLowerCase()!==btih)throw new Error('Invalid infohash');
    if(!btih&&hash)throw new Error('Invalid infohash');
    const destination=this.directory||savePath;
    if(typeof destination!=='string'||!destination)throw new Error('Aria2 download directory is required');
    if(btih){const existing=await this.get(btih);if(existing){if(!directoryMatches({directory:destination},existing))throw new Error('Aria2 download belongs to another directory');return {existing:true,gid:existing.gid};}}
    const previous=this._adding;this._adding={directory:destination,uri:link};
    let gid;
    try{gid=await this.request('aria2.addUri',[[link],{dir:destination,...this.seedOptions()}]);}
    finally{this._adding=previous;}
    if(!gidOk(gid))throw new Error('Aria2 did not acknowledge submission');
    const created=await this.remember(gid,btih,destination);
    await this.applySeedPolicy(created);
    return {existing:false,gid:gid.toLowerCase()};
  }
  async enforceSeedPolicy(hash){
    const download=hashOk(hash)?await this.get(hash):await this.getByGid(hash);
    if(!download)throw new Error('Aria2 download is missing');
    if(this.directory&&!directoryMatches(this,download))throw new Error('Aria2 directory verification failed');
    return this.applySeedPolicy(download);
  }
  async preserveForever(hash){
    if(this.seedRatio!==null||this.seedTimeMinutes!==null)throw new Error('Client seed policy is not unlimited');
    return this.enforceSeedPolicy(hash);
  }
}
