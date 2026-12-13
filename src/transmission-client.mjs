import {mapSourcePath} from './path-mapping.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
import {decideTransmissionRemoval,describeTransmission,normalizeTransmissionPolicy} from './transmission-policy.mjs';

const fields=['hashString','name','status','error','errorString','percentDone','leftUntilDone','sizeWhenDone','totalSize','downloadDir','labels','files','uploadRatio','secondsSeeding','seedRatioLimit','seedRatioMode','seedIdleMode','rateDownload','eta'];
const hashOk=value=>typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value);

function rpcUrl(baseUrl){
  const url=new URL(baseUrl);
  const path=url.pathname.replace(/\/+$/,'');
  if(path.endsWith('/rpc'))return url.href;
  url.pathname=path.endsWith('/transmission')?path+'/rpc':(path&&path!=='/'?path:'')+'/transmission/rpc';
  return url.href;
}

export class TransmissionClient {
  constructor({baseUrl='http://127.0.0.1:9091/transmission/rpc',username='',password='',...policy}={},fetcher=fetch){
    const seed=normalizeTransmissionPolicy(policy);
    this.baseUrl=baseUrl.replace(/\/$/,'');this.rpcUrl=rpcUrl(this.baseUrl);this.username=username;this.password=password;this.fetcher=fetcher;this.sessionId='';this.versionOk=false;this._removal=null;
    Object.assign(this,seed);
  }
  mapSavePath(savePath,fallback=[]){
    const own=Array.isArray(this.remoteMappings)?this.remoteMappings:[];
    const extra=Array.isArray(fallback)?fallback.filter(item=>!own.some(mapping=>mapping.remote===item.remote)):[];
    return mapSourcePath(savePath,[...own,...extra]);
  }
  removalDecision(first,second){const torrent=second&&typeof second==='object'?second:first;if(typeof first==='string'&&torrent?.hash&&torrent.hash.toLowerCase()!==first.toLowerCase())return 'refuse';return decideTransmissionRemoval(this,torrent);}
  seedArguments(){
    return {seedRatioMode:this.seedRatio===null?2:1,seedRatioLimit:this.seedRatio===null?0:this.seedRatio,seedIdleMode:2,labels:['magarr']};
  }
  assertCall(method,args){
    if(method==='session-get'){if(args&&Object.keys(args).length)throw new Error('Transmission session probe is read-only');return;}
    if(method==='torrent-get'){
      if(!Array.isArray(args.ids)||!args.ids.length||args.ids.length>200||args.ids.some(id=>!hashOk(id))||new Set(args.ids.map(id=>id.toLowerCase())).size!==args.ids.length||!Array.isArray(args.fields)||args.fields.some(field=>!fields.includes(field))||Object.keys(args).some(key=>!['ids','fields'].includes(key)))throw new Error('Transmission torrent query must name explicit hashes');
      return;
    }
    if(method==='torrent-add'){
      if(args.paused!==false||!Array.isArray(args.labels)||args.labels.length!==1||args.labels[0]!=='magarr'||typeof args['download-dir']!=='string'||!args['download-dir']||args['download-dir'].split(/[\\/]/).includes('..')||typeof args.metainfo!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(args.metainfo)||Object.keys(args).some(key=>!['metainfo','download-dir','labels','paused'].includes(key)))throw new Error('Transmission submission must set the magarr label, download directory, and start seeding');
      return;
    }
    if(method==='torrent-set'){
      const expected=this.seedArguments();
      if(!Array.isArray(args.ids)||args.ids.length!==1||!hashOk(args.ids[0])||args.seedIdleMode!==2||![1,2].includes(args.seedRatioMode)||args.seedRatioMode!==expected.seedRatioMode||Number(args.seedRatioLimit)!==expected.seedRatioLimit||!Array.isArray(args.labels)||args.labels.length!==1||args.labels[0]!=='magarr'||Object.keys(args).some(key=>!['ids','seedRatioLimit','seedRatioMode','seedIdleMode','labels'].includes(key)))throw new Error('Transmission seed policy must match this client');
      return;
    }
    if(method==='torrent-remove'){
      if(!Array.isArray(args.ids)||args.ids.length!==1||String(args.ids[0]).toLowerCase()!==this._removal?.hash||args['delete-local-data']!==true||Object.keys(args).some(key=>!['ids','delete-local-data'].includes(key)))throw new Error('Transmission removal forbidden until one imported magazine torrent meets its seed goal');
      return;
    }
    throw new Error('Transmission operation forbidden by retention policy');
  }
  assertVersion(session){
    const version=String(session?.version||''),major=Number(version.match(/^(\d+)/)?.[1]),rpc=Number(session?.['rpc-version']);
    if(!Number.isInteger(major)||major<4||Number.isFinite(rpc)&&rpc<17)throw new Error('Transmission 4.0 or newer is required');
    this.version=version;this.versionOk=true;return version;
  }
  async rpc(method,args){
    const headers={'Content-Type':'application/json'};
    if(this.username)headers.Authorization='Basic '+Buffer.from(`${this.username}:${this.password}`).toString('base64');
    const body=JSON.stringify({method,arguments:args});
    const send=()=>this.fetcher(this.rpcUrl,{method:'POST',headers:{...headers,...(this.sessionId?{'X-Transmission-Session-Id':this.sessionId}:{})},body,redirect:'error',signal:AbortSignal.timeout(30000)});
    let response=await send();
    if(response.status===409){
      const id=response.headers.get('x-transmission-session-id');
      await response.body?.cancel();
      if(!id)throw new Error('Transmission session missing');
      this.sessionId=id;response=await send();
    }
    if(!response.ok)throw new Error(`Transmission ${method} HTTP ${response.status}`);
    const text=response.body?(await readBoundedResponse(response,16*1024*1024)).toString('utf8'):'';
    let payload;try{payload=JSON.parse(text);}catch{throw new Error('Invalid Transmission response');}
    if(payload?.result!=='success'||!payload.arguments||typeof payload.arguments!=='object')throw new Error(`Transmission ${method} rejected`);
    return payload.arguments;
  }
  async request(method,args={}){
    this.assertCall(method,args);
    if(method!=='session-get'&&!this.versionOk)this.assertVersion(await this.rpc('session-get',{}));
    const result=await this.rpc(method,args);
    if(method==='session-get')this.assertVersion(result);
    return result;
  }
  normalize(torrent){
    const described=describeTransmission(torrent),left=Number(torrent.leftUntilDone),percent=Number(torrent.percentDone),complete=left===0&&percent>=1;
    const labels=Array.isArray(torrent.labels)?torrent.labels.filter(label=>typeof label==='string'):[];
    return {clientKind:'transmission',hash:String(torrent.hashString||'').toLowerCase(),name:torrent.name,progress:complete?1:percent,amount_left:left,save_path:typeof torrent.downloadDir==='string'?torrent.downloadDir:'',state:described.activity==='warning'?'error':described.clientState,labels,...described,size:Number(torrent.totalSize),completed:Number.isFinite(Number(torrent.sizeWhenDone))&&Number.isFinite(left)?Number(torrent.sizeWhenDone)-left:null,dlspeed:Number(torrent.rateDownload),eta:Number(torrent.eta),uploadRatio:Number(torrent.uploadRatio),secondsSeeding:Number(torrent.secondsSeeding),seedRatioLimit:Number(torrent.seedRatioLimit),seedRatioMode:Number(torrent.seedRatioMode),seedIdleMode:Number(torrent.seedIdleMode),seedTimeMinutes:this.seedTimeMinutes,files:Array.isArray(torrent.files)?torrent.files.map(file=>({name:file.name,size:file.length,progress:file.length?file.bytesCompleted/file.length:1})):[]};
  }
  async listTorrents(hashes){
    if(!Array.isArray(hashes)||!hashes.length)return [];
    const result=await this.request('torrent-get',{ids:hashes,fields});
    const rows=Array.isArray(result.torrents)?result.torrents:[];
    if(rows.length>1000)throw new Error('Invalid Transmission torrent list');
    return rows.map(torrent=>this.normalize(torrent)).filter(torrent=>hashOk(torrent.hash)&&hashes.some(hash=>hash.toLowerCase()===torrent.hash));
  }
  async get(hash){if(!hashOk(hash))throw new Error('Invalid infohash');return (await this.listTorrents([hash]))[0]||null;}
  async files(hash){const torrent=await this.get(hash);if(!torrent)throw new Error('Transmission torrent is missing');return torrent.files;}
  async submit(bytes,{hash,savePath}={}){
    if(!hashOk(hash))throw new Error('Invalid infohash');
    const destination=this.directory||savePath;
    if(typeof destination!=='string'||!destination)throw new Error('Transmission download directory is required');
    if(await this.get(hash))return {existing:true};
    const added=await this.request('torrent-add',{metainfo:Buffer.from(bytes).toString('base64'),'download-dir':destination,labels:['magarr'],paused:false});
    const row=added['torrent-added']||added['torrent-duplicate'];
    if(!row||String(row.hashString||'').toLowerCase()!==hash.toLowerCase())throw new Error('Transmission did not acknowledge submission');
    if(added['torrent-duplicate'])return {existing:true};
    await this.applySeedPolicy(hash);
    return {existing:false};
  }
  limitsMatch(item){
    const expected=this.seedArguments();
    return !!item&&item.labels.includes('magarr')&&item.seedIdleMode===2&&item.seedRatioMode===expected.seedRatioMode&&(expected.seedRatioMode===2||Math.abs(item.seedRatioLimit-expected.seedRatioLimit)<1e-4)&&( !this.directory||item.save_path.replace(/[\\/]+$/,'')===this.directory.replace(/[\\/]+$/,''));
  }
  async applySeedPolicy(hash){
    await this.request('torrent-set',{ids:[hash],...this.seedArguments()});
    let item=null;
    for(let attempt=0;attempt<5;attempt++){item=await this.get(hash);if(this.limitsMatch(item))return item;await new Promise(resolve=>setTimeout(resolve,200));}
    throw new Error('Transmission seed policy verification failed');
  }
  async enforceSeedPolicy(hash){
    if(!hashOk(hash))throw new Error('Invalid infohash');
    const current=await this.get(hash);
    if(!current?.labels.includes('magarr'))throw new Error('Transmission label verification failed');
    return this.applySeedPolicy(hash);
  }
  async preserveForever(hash){
    if(this.seedRatio!==null||this.seedTimeMinutes!==null)throw new Error('Client seed policy is not unlimited');
    return this.enforceSeedPolicy(hash);
  }
  async removeAfterImport(hash,torrent){
    const id=String(hash||'').toLowerCase();
    if(!hashOk(id)||String(torrent?.hash||'').toLowerCase()!==id||decideTransmissionRemoval(this,torrent)!=='remove')throw new Error('Torrent removal is not allowed');
    const previous=this._removal;this._removal={hash:id};
    try{await this.request('torrent-remove',{ids:[id],'delete-local-data':true});}
    finally{this._removal=previous;}
  }
}
