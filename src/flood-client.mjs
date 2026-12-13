import {mapSourcePath} from './path-mapping.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
import {decideFloodRemoval,describeFlood,directoryMatches,floodGoalTags,floodTagLimits,normalizeFloodPolicy} from './flood-policy.mjs';

const hashOk=value=>typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value);
const backends=new Set(['Deluge','Neptune','qBittorrent','rTorrent','Transmission']);
const jwtOk=/^jwt=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const owned=tag=>tag==='magarr'||tag.startsWith('magarr:ratio=')||tag.startsWith('magarr:minutes=');

function endpoint(baseUrl,route){
  const url=new URL(baseUrl);
  let path=url.pathname.replace(/\/+$/,'');
  if(path.endsWith('/api'))path=path.slice(0,-4);
  url.pathname=(path&&path!=='/'?path:'')+'/api/'+String(route||'').replace(/^\/+/,'');
  url.search='';url.hash='';
  return url.href;
}
function relativeName(filePath){
  const file=String(filePath??'').replace(/\\/g,'/');
  if(!file||file.startsWith('/')||file.split('/').some(part=>!part||part==='.'||part==='..'))throw new Error('Unsafe Flood file path');
  return file;
}
function same(actual,expected){return JSON.stringify(actual)===JSON.stringify(expected);}

export class FloodClient {
  constructor({baseUrl='http://127.0.0.1:3000',username='',password='',...policy}={},fetcher=fetch){
    const seed=normalizeFloodPolicy(policy);
    this.baseUrl=baseUrl.replace(/\/$/,'');this.username=username;this.password=password;this.fetcher=fetcher;this.cookie='';this.versionOk=false;this.backend='';this.tagsSupported=false;this.loginPending=null;this._adding=null;this._policy=null;this._removal=null;
    Object.assign(this,seed);
  }
  mapSavePath(savePath,fallback=[]){
    const own=Array.isArray(this.remoteMappings)?this.remoteMappings:[];
    const extra=Array.isArray(fallback)?fallback.filter(item=>!own.some(mapping=>mapping.remote===item.remote)):[];
    return mapSourcePath(savePath,[...own,...extra]);
  }
  removalDecision(first,second){const torrent=second&&typeof second==='object'?second:first;if(typeof first==='string'&&torrent?.hash&&torrent.hash.toLowerCase()!==first.toLowerCase())return 'refuse';return decideFloodRemoval(this,torrent);}
  goalTags(existing=[]){
    const kept=[...new Set(existing.filter(tag=>typeof tag==='string'&&tag&&tag.length<=200&&!tag.includes(',')&&!owned(tag)))].sort();
    return [...floodGoalTags(this),...kept];
  }
  addBody(){
    const body={files:[this._adding.payload],destination:this._adding.directory,isBasePath:false,isCompleted:false,isSequential:false,isInitialSeeding:false,start:true};
    if(this.tagsSupported)body.tags=floodGoalTags(this);
    return body;
  }
  assertCall(route,method,body){
    if(typeof route!=='string'||!route||route.includes('..')||route.startsWith('/'))throw new Error('Flood operation forbidden by retention policy');
    const contents=/^torrents\/([a-f0-9]{40})\/contents$/i.exec(route);
    if(method==='GET'&&body==null&&(route==='client/connection-test'||route==='client/capabilities'||route==='torrents'||contents))return;
    if(method==='POST'&&route==='torrents/add-files'){
      if(!this._adding||!same(body,this.addBody()))throw new Error('Flood submission must set the magazine tag, download directory, and seed policy');
      return;
    }
    if(method==='PATCH'&&route==='torrents/tags'){
      const expected={hashes:[this._policy?.hash],tags:this._policy?.tags};
      if(!this.tagsSupported||!this._policy||!same(body,expected))throw new Error('Flood seed policy must match this client');
      return;
    }
    if(method==='POST'&&route==='torrents/delete'){
      if(!this._removal||!same(body,{hashes:[this._removal.hash],deleteData:true}))throw new Error('Flood removal forbidden until one imported magazine torrent meets its seed goal');
      return;
    }
    throw new Error('Flood operation forbidden by retention policy');
  }
  assertCapabilities(result){
    if(!result||!backends.has(result.client)||typeof result.tags!=='boolean')throw new Error('Flood did not report a supported backend');
    this.backend=result.client;this.tagsSupported=result.tags;this.versionOk=true;return result;
  }
  async ensureAuth(){
    if(this.cookie)return;
    if(this.loginPending)return this.loginPending;
    this.loginPending=(async()=>{
      const payload=this.username?{username:this.username,password:this.password}:{};
      const response=await this.fetcher(endpoint(this.baseUrl,'auth/authenticate'),{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(30000)});
      const text=response.body?(await readBoundedResponse(response,8192)).toString('utf8'):'';
      if(response.status===400||response.status===401)throw new Error('Flood authentication failed');
      if(!response.ok)throw new Error(`Flood auth/authenticate HTTP ${response.status}`);
      let parsed;try{parsed=JSON.parse(text);}catch{throw new Error('Invalid Flood response');}
      if(parsed?.success!==true)throw new Error('Flood authentication failed');
      const cookies=response.headers.getSetCookie?.()||[response.headers.get('set-cookie')||''];
      const cookie=cookies.map(item=>String(item).split(';')[0].trim()).find(item=>jwtOk.test(item));
      if(!cookie)throw new Error('Flood authentication failed');
      this.cookie=cookie;
    })();
    try{await this.loginPending;}finally{this.loginPending=null;}
  }
  async http(route,{method='GET',body}={}){
    await this.ensureAuth();
    const send=async()=>{
      const headers={Accept:'application/json'};
      if(this.cookie)headers.Cookie=this.cookie;
      if(body!==undefined)headers['Content-Type']='application/json';
      return this.fetcher(endpoint(this.baseUrl,route),{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
    };
    let response=await send();
    if(response.status===401&&method==='GET'){await response.body?.cancel();this.cookie='';await this.ensureAuth();response=await send();}
    if(response.status===401)throw new Error('Flood authentication failed');
    if(!response.ok)throw new Error(`Flood ${route} HTTP ${response.status}`);
    const text=response.body?(await readBoundedResponse(response,16*1024*1024)).toString('utf8'):'';
    if(!text)return null;
    try{return JSON.parse(text);}catch{throw new Error('Invalid Flood response');}
  }
  async probe(){
    const connection=await this.http('client/connection-test');
    if(connection?.isConnected!==true)throw new Error('Flood is not connected to its download backend');
    this.assertCapabilities(await this.http('client/capabilities'));
    return connection;
  }
  async request(route,options={}){
    if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(key=>key!=='method'&&key!=='body'))throw new Error('Flood operation forbidden by retention policy');
    const method=options.method||'GET',body=Object.hasOwn(options,'body')?options.body:null;
    this.assertCall(route,method,method==='GET'?null:body);
    if(route==='client/connection-test')return this.probe();
    if(!this.versionOk)await this.probe();
    if(route==='client/capabilities')return {client:this.backend,tags:this.tagsSupported};
    return this.http(route,{method,body:method==='GET'?undefined:body});
  }
  normalize(torrent,contents=[]){
    const described=describeFlood(torrent);
    const size=Number(torrent?.sizeBytes),done=Number(torrent?.bytesDone),percent=Number(torrent?.percentComplete);
    const complete=percent>=100||size>0&&Number.isFinite(done)&&done>=size;
    const tags=Array.isArray(torrent?.tags)?torrent.tags.filter(tag=>typeof tag==='string'):[];
    const limits=floodTagLimits(tags);
    const finished=Number(torrent?.dateFinished);
    const ratio=Number(torrent?.ratio);
    const files=contents.map(file=>{
      const filePercent=Number(file?.percentComplete);
      return {name:relativeName(file?.path),size:Number(file?.sizeBytes),progress:Number.isFinite(filePercent)?filePercent/100:0};
    });
    return {clientKind:'flood',backend:this.backend,tagsSupported:this.tagsSupported,hash:String(torrent?.hash||'').toLowerCase(),name:torrent?.name,progress:complete?1:size>0&&Number.isFinite(done)?done/size:Number.isFinite(percent)?percent/100:0,amount_left:complete?0:Number.isFinite(size)&&Number.isFinite(done)?Math.max(0,size-done):null,save_path:typeof torrent?.directory==='string'?torrent.directory:'',state:described.activity==='warning'?'error':described.clientState,label:tags.includes('magarr')?'magarr':'',tags,...described,size:Number.isFinite(size)?size:null,completed:Number.isFinite(done)?done:null,dlspeed:Number(torrent?.downRate),eta:Number(torrent?.eta),ratio:Number.isFinite(ratio)&&ratio>=0?ratio:null,secondsSeeding:complete&&Number.isFinite(finished)&&finished>0?Math.max(0,Math.floor(Date.now()/1000)-finished):0,...limits,seedRatio:this.seedRatio,seedTimeMinutes:this.seedTimeMinutes,files};
  }
  async torrentTable(){
    const result=await this.request('torrents');
    const table=result?.torrents;
    if(!table||typeof table!=='object'||Array.isArray(table))throw new Error('Invalid Flood torrent list');
    const entries=Object.entries(table);
    if(entries.length>1000)throw new Error('Invalid Flood torrent list');
    const map=new Map();
    for(const [key,value] of entries){
      const hash=String(value?.hash||key).toLowerCase();
      if(hashOk(hash)&&value&&typeof value==='object'&&!Array.isArray(value))map.set(hash,value);
    }
    return map;
  }
  async contents(hash){
    const result=await this.request(`torrents/${hash.toUpperCase()}/contents`);
    if(!Array.isArray(result)||result.length>10000)throw new Error('Invalid Flood torrent contents');
    return result;
  }
  async listTorrents(hashes){
    if(!Array.isArray(hashes)||!hashes.length)return [];
    const ids=[...new Set(hashes.map(hash=>String(hash).toLowerCase()))];
    if(ids.length>200||ids.some(hash=>!hashOk(hash)))throw new Error('Invalid infohash');
    const table=await this.torrentTable(),rows=[];
    for(const id of ids){
      const torrent=table.get(id);
      if(!torrent)continue;
      rows.push(this.normalize(torrent,await this.contents(id)));
    }
    return rows.filter(torrent=>ids.includes(torrent.hash));
  }
  async get(hash){if(!hashOk(hash))throw new Error('Invalid infohash');return (await this.listTorrents([hash]))[0]||null;}
  async files(hash){const torrent=await this.get(hash);if(!torrent)throw new Error('Flood torrent is missing');return torrent.files;}
  limitsMatch(item){
    if(!item||!directoryMatches(this,item))return false;
    if(!this.tagsSupported)return true;
    return item.label==='magarr'&&item.magarrRatio===this.seedRatio&&item.magarrMinutes===this.seedTimeMinutes;
  }
  async applySeedPolicy(hash){
    const id=hash.toLowerCase();
    let item=await this.get(id);
    if(!item)throw new Error('Flood torrent is missing');
    if(this.tagsSupported&&item.label!=='magarr')throw new Error('Flood tag verification failed');
    if(!directoryMatches(this,item))throw new Error('Flood directory verification failed');
    if(!this.tagsSupported){if(!this.limitsMatch(item))throw new Error('Flood seed policy verification failed');return item;}
    const tags=this.goalTags(item.tags);
    if(this.limitsMatch(item))return item;
    const previous=this._policy;this._policy={hash:id.toUpperCase(),tags};
    try{
      for(let attempt=0;attempt<8;attempt++){
        await this.request('torrents/tags',{method:'PATCH',body:{hashes:[id.toUpperCase()],tags}});
        item=await this.get(id);
        if(this.limitsMatch(item))return item;
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      throw new Error('Flood seed policy verification failed');
    }finally{this._policy=previous;}
  }
  async submit(bytes,{hash,savePath}={}){
    if(!hashOk(hash))throw new Error('Invalid infohash');
    if(!this.versionOk)await this.probe();
    const destination=this.directory||savePath;
    if(typeof destination!=='string'||!destination||/[\r\n\0]/.test(destination)||destination.split(/[\\/]/).includes('..'))throw new Error('Flood download directory is required');
    const id=hash.toLowerCase(),existing=await this.get(id);
    if(existing){
      if(this.tagsSupported&&existing.label!=='magarr')throw new Error('Flood torrent belongs to another tag');
      if(!directoryMatches({directory:destination},existing))throw new Error('Flood torrent belongs to another directory');
      return {existing:true};
    }
    const payload=Buffer.from(bytes).toString('base64');
    if(!payload||payload.length>12*1024*1024)throw new Error('Torrent metadata too large');
    const previous=this._adding;this._adding={directory:destination,payload};
    let added;
    try{added=await this.request('torrents/add-files',{method:'POST',body:this.addBody()});}
    finally{this._adding=previous;}
    if(!Array.isArray(added)||!added.some(item=>String(item).toLowerCase()===id))throw new Error('Flood did not acknowledge submission');
    let created=null;
    for(let attempt=0;attempt<8;attempt++){
      created=await this.get(id);
      if(created&&directoryMatches({directory:destination},created)&&(!this.tagsSupported||created.label==='magarr'))break;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    if(!created||!directoryMatches({directory:destination},created)||this.tagsSupported&&created.label!=='magarr')throw new Error('Flood did not acknowledge submission');
    await this.applySeedPolicy(id);
    return {existing:false};
  }
  async enforceSeedPolicy(hash){
    if(!hashOk(hash))throw new Error('Invalid infohash');
    return this.applySeedPolicy(hash.toLowerCase());
  }
  async preserveForever(hash){
    if(this.seedRatio!==null||this.seedTimeMinutes!==null)throw new Error('Client seed policy is not unlimited');
    return this.enforceSeedPolicy(hash);
  }
  async removeAfterImport(hash,torrent){
    const id=String(hash||'').toLowerCase();
    if(!hashOk(id)||String(torrent?.hash||'').toLowerCase()!==id||decideFloodRemoval(this,torrent)!=='remove')throw new Error('Torrent removal is not allowed');
    const current=await this.get(id);
    if(!current||!this.limitsMatch(current)||decideFloodRemoval(this,current)!=='remove')throw new Error('Torrent removal is not allowed');
    const previous=this._removal;this._removal={hash:id.toUpperCase()};
    try{await this.request('torrents/delete',{method:'POST',body:{hashes:[id.toUpperCase()],deleteData:true}});}
    finally{this._removal=previous;}
    if(await this.get(id))throw new Error('Flood did not remove the torrent');
  }
}
