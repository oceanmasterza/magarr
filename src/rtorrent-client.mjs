import {mapSourcePath} from './path-mapping.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
import {decodeXmlRpc,encodeXmlRpc} from './rtorrent-xmlrpc.mjs';
import {decideRtorrentRemoval,describeRtorrent,normalizeRtorrentPolicy} from './rtorrent-policy.mjs';

const hashOk=value=>typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value);
const norm=value=>String(value||'').replace(/[\\/]+$/,'');
const readMethods=['d.hash','d.name','d.directory','d.base_path','d.custom1','d.is_active','d.is_open','d.complete','d.state','d.hashing','d.ratio','d.down.rate','d.size_bytes','d.completed_bytes','d.left_bytes','d.message','d.timestamp.finished','d.up.total','d.down.total'];
const fileMethods=['f.path=','f.size_bytes=','f.completed_chunks=','f.size_chunks='];
const ratioKey='magarr-ratio',minutesKey='magarr-minutes';

function rpcUrl(baseUrl){
  const url=new URL(baseUrl);
  const path=url.pathname.replace(/\/+$/,'');
  if(path.endsWith('/RPC2')||path.endsWith('/action.php'))return url.href;
  url.pathname=(path&&path!=='/'?path:'')+'/RPC2';
  return url.href;
}

function token(value){return value===null?'':String(value);}
function missingTorrent(error){return /info-hash|infohash/i.test(error?.rtorrentMessage||error?.faultString||'');}
function faultOf(value){return value&&typeof value==='object'&&!Array.isArray(value)&&Object.hasOwn(value,'faultCode')?value:null;}
function unwrap(value){
  const fault=faultOf(value);
  if(fault){const error=new Error('rTorrent fault');error.rtorrentMessage=String(fault.faultString||'').slice(0,300);error.faultCode=fault.faultCode;throw error;}
  if(!Array.isArray(value)||value.length!==1)throw new Error('Invalid rTorrent response');
  return value[0];
}
function fileName(directory,filePath){
  const file=String(filePath??'').replace(/\\/g,'/'),dir=norm(directory);
  const relative=dir&&file.startsWith(dir+'/')?file.slice(dir.length+1):file;
  if(!relative||relative.startsWith('/')||relative.split('/').some(part=>!part||part==='.'||part==='..'))throw new Error('Unsafe rTorrent file path');
  return relative;
}
function versionAtLeast(version){
  const parts=String(version??'').trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if(!parts)return false;
  const [major,minor,patch]=[1,2,3].map(index=>Number(parts[index]));
  return major>0||minor>9||minor===9&&patch>=7;
}

export class RtorrentClient {
  constructor({baseUrl='http://127.0.0.1:8080/RPC2',username='',password='',...policy}={},fetcher=fetch){
    const seed=normalizeRtorrentPolicy(policy);
    this.baseUrl=baseUrl.replace(/\/$/,'');this.rpcUrl=rpcUrl(this.baseUrl);this.username=username;this.password=password;this.fetcher=fetcher;this.versionOk=false;this._adding=null;this._policy=null;this._removal=null;
    Object.assign(this,seed);
  }
  mapSavePath(savePath,fallback=[]){
    const own=Array.isArray(this.remoteMappings)?this.remoteMappings:[];
    const extra=Array.isArray(fallback)?fallback.filter(item=>!own.some(mapping=>mapping.remote===item.remote)):[];
    return mapSourcePath(savePath,[...own,...extra]);
  }
  removalDecision(first,second){const torrent=second&&typeof second==='object'?second:first;if(typeof first==='string'&&torrent?.hash&&torrent.hash.toLowerCase()!==first.toLowerCase())return 'refuse';return decideRtorrentRemoval(this,torrent);}
  assertCall(method,params){
    if(!Array.isArray(params))throw new Error('rTorrent operation forbidden by retention policy');
    if(method==='system.client_version'||method==='system.api_version'){if(params.length)throw new Error('rTorrent version probe is read-only');return;}
    if(method==='system.multicall'){
      const calls=params[0];
      if(params.length!==1||!Array.isArray(calls)||!calls.length||calls.length>4400)throw new Error('rTorrent torrent query must name explicit hashes');
      for(const call of calls){
        const args=call?.params,name=call?.methodName;
        if(!call||typeof call!=='object'||Array.isArray(call)||Object.keys(call).some(key=>key!=='methodName'&&key!=='params'))throw new Error('rTorrent torrent query must name explicit hashes');
        if(readMethods.includes(name)){if(!Array.isArray(args)||args.length!==1||!hashOk(args[0]))throw new Error('rTorrent torrent query must name explicit hashes');continue;}
        if(name==='d.custom'){if(!Array.isArray(args)||args.length!==2||!hashOk(args[0])||![ratioKey,minutesKey].includes(args[1]))throw new Error('rTorrent torrent query must name explicit hashes');continue;}
        if(name==='f.multicall'){if(!Array.isArray(args)||args.length!==6||!hashOk(args[0])||args[1]!==''||fileMethods.some((field,index)=>args[index+2]!==field))throw new Error('rTorrent torrent query must name explicit hashes');continue;}
        throw new Error('rTorrent operation forbidden by retention policy');
      }
      return;
    }
    if(method==='load.raw_start'){
      const directory=this._adding?.directory;
      if(!directory||params.length!==4||params[0]!==''||!Buffer.isBuffer(params[1])||!params[1].length||params[1].length>8*1024*1024||params[2]!==`d.directory.set=${directory}`||params[3]!=='d.custom1.set=magarr')throw new Error('rTorrent submission must set the magarr label and download directory');
      return;
    }
    if(method==='d.custom.set'){
      const ratio=token(this.seedRatio),minutes=token(this.seedTimeMinutes);
      if(params.length!==3||String(params[0]).toLowerCase()!==this._policy?.hash||params[1]===ratioKey&&params[2]!==ratio||params[1]===minutesKey&&params[2]!==minutes||![ratioKey,minutesKey].includes(params[1]))throw new Error('rTorrent seed policy must match this client');
      return;
    }
    if(method==='d.stop'||method==='d.close'||method==='d.erase'){
      if(params.length!==1||String(params[0]).toLowerCase()!==this._removal?.hash)throw new Error('rTorrent removal forbidden until one imported magazine torrent meets its seed goal');
      return;
    }
    if(method==='execute.nothrow'){
      const file=params[4];
      if(params.length!==5||params[0]!==''||params[1]!=='/bin/rm'||params[2]!=='-f'||params[3]!=='--'||typeof file!=='string'||!this._removal?.files.includes(file))throw new Error('rTorrent removal forbidden until one imported magazine torrent meets its seed goal');
      return;
    }
    throw new Error('rTorrent operation forbidden by retention policy');
  }
  assertVersion(version){
    const text=String(version??'').trim();
    if(!versionAtLeast(text))throw new Error('rTorrent 0.9.7 or newer is required');
    this.version=text;this.versionOk=true;return text;
  }
  async rpc(method,params){
    this.assertCall(method,params);
    const headers={'Content-Type':'text/xml'};
    if(this.username)headers.Authorization='Basic '+Buffer.from(`${this.username}:${this.password}`).toString('base64');
    const response=await this.fetcher(this.rpcUrl,{method:'POST',headers,body:encodeXmlRpc(method,params),redirect:'error',signal:AbortSignal.timeout(30000)});
    if(response.status===401)throw new Error('rTorrent authentication failed');
    if(!response.ok)throw new Error(`rTorrent ${method} HTTP ${response.status}`);
    const text=response.body?(await readBoundedResponse(response,16*1024*1024)).toString('utf8'):'';
    try{return decodeXmlRpc(text);}catch(error){
      if(error.faultString===undefined)throw new Error('Invalid rTorrent response');
      const wrapped=new Error(`rTorrent ${method} rejected`);
      wrapped.rtorrentMessage=String(error.faultString||'').slice(0,300);wrapped.faultCode=error.faultCode;throw wrapped;
    }
  }
  async request(method,params=[]){
    this.assertCall(method,params);
    if(method!=='system.client_version'&&!this.versionOk)this.assertVersion(await this.rpc('system.client_version',[]));
    const result=await this.rpc(method,params);
    if(method==='system.client_version')this.assertVersion(result);
    return result;
  }
  queries(hash){
    return [...readMethods.map(method=>({methodName:method,params:[hash]})),{methodName:'d.custom',params:[hash,ratioKey]},{methodName:'d.custom',params:[hash,minutesKey]},{methodName:'f.multicall',params:[hash,'',...fileMethods]}];
  }
  normalize(values,ratioCustom,minutesCustom,fileRows){
    const fields=Object.fromEntries(readMethods.map((method,index)=>[method,values[index]]));
    const described=describeRtorrent({state:fields['d.state'],is_active:fields['d.is_active'],is_open:fields['d.is_open'],complete:fields['d.complete'],hashing:fields['d.hashing'],left_bytes:fields['d.left_bytes'],message:fields['d.message']});
    const complete=Number(fields['d.complete'])===1&&Number(fields['d.left_bytes'])===0;
    const size=Number(fields['d.size_bytes']),done=Number(fields['d.completed_bytes']),left=Number(fields['d.left_bytes']);
    const directory=typeof fields['d.directory']==='string'?fields['d.directory']:'';
    const files=Array.isArray(fileRows)?fileRows.map(row=>{
      const chunks=Number(row?.[3]),completed=Number(row?.[2]);
      return {name:fileName(directory,row?.[0]),size:Number(row?.[1]),progress:chunks>0&&completed===chunks||chunks===0?1:completed/chunks};
    }):[];
    const finished=Number(fields['d.timestamp.finished']);
    const secondsSeeding=complete&&Number.isFinite(finished)&&finished>0?Math.max(0,Math.floor(Date.now()/1000)-finished):0;
    const ratio=Number(fields['d.ratio']);
    return {clientKind:'rtorrent',hash:String(fields['d.hash']||'').toLowerCase(),name:fields['d.name'],progress:complete?1:size>0&&Number.isFinite(done)?done/size:0,amount_left:complete?0:left,save_path:directory,state:described.activity==='warning'?'error':described.activity==='unknown'?'unknown':described.clientState,label:typeof fields['d.custom1']==='string'?fields['d.custom1']:'',...described,size,completed:Number.isFinite(done)?done:null,dlspeed:Number(fields['d.down.rate']),eta:-1,ratio:Number.isFinite(ratio)?ratio/1000:null,secondsSeeding,magarrRatio:ratioCustom,magarrMinutes:minutesCustom,seedTimeMinutes:this.seedTimeMinutes,basePath:typeof fields['d.base_path']==='string'?fields['d.base_path']:'',files};
  }
  async listTorrents(hashes){
    if(!Array.isArray(hashes)||!hashes.length)return [];
    const ids=[...new Set(hashes.map(hash=>hash.toLowerCase()))];
    if(ids.length>200||ids.some(hash=>!hashOk(hash)))throw new Error('Invalid infohash');
    const calls=ids.flatMap(hash=>this.queries(hash));
    const result=await this.request('system.multicall',[calls]);
    if(!Array.isArray(result)||result.length!==calls.length)throw new Error('Invalid rTorrent torrent list');
    const width=this.queries(ids[0]).length,rows=[];
    for(let index=0;index<ids.length;index++){
      const slice=result.slice(index*width,(index+1)*width),fault=faultOf(slice[0]);
      if(fault&&missingTorrent(fault))continue;
      let values;try{values=slice.map(unwrap);}catch(error){if(missingTorrent(error))continue;throw error;}
      const torrent=this.normalize(values.slice(0,readMethods.length),values[readMethods.length],values[readMethods.length+1],values[readMethods.length+2]);
      if(hashOk(torrent.hash)&&ids.includes(torrent.hash))rows.push(torrent);
    }
    if(rows.length>1000)throw new Error('Invalid rTorrent torrent list');
    return rows;
  }
  async get(hash){if(!hashOk(hash))throw new Error('Invalid infohash');return (await this.listTorrents([hash]))[0]||null;}
  async files(hash){const torrent=await this.get(hash);if(!torrent)throw new Error('rTorrent torrent is missing');return torrent.files;}
  limitsMatch(item){
    const ratio=token(this.seedRatio),minutes=token(this.seedTimeMinutes);
    const ratioValue=ratio===''?null:Number(ratio),minutesValue=minutes===''?null:Number(minutes);
    const itemRatio=item?.magarrRatio===''||item?.magarrRatio===null||item?.magarrRatio===undefined?null:Number(item.magarrRatio);
    const itemMinutes=item?.magarrMinutes===''||item?.magarrMinutes===null||item?.magarrMinutes===undefined?null:Number(item.magarrMinutes);
    return !!item&&item.label==='magarr'&&itemRatio===ratioValue&&itemMinutes===minutesValue&&(!this.directory||norm(item.save_path)===norm(this.directory));
  }
  async applySeedPolicy(hash){
    const id=hash.toLowerCase(),previous=this._policy;this._policy={hash:id};
    try{
      let item=null;
      for(let attempt=0;attempt<8;attempt++){
        try{await this.request('d.custom.set',[id,ratioKey,token(this.seedRatio)]);await this.request('d.custom.set',[id,minutesKey,token(this.seedTimeMinutes)]);}
        catch(error){if(!missingTorrent(error)||attempt===7)throw error;}
        item=await this.get(id);if(this.limitsMatch(item))return item;await new Promise(resolve=>setTimeout(resolve,200));
      }
      throw new Error('rTorrent seed policy verification failed');
    }finally{this._policy=previous;}
  }
  async submit(bytes,{hash,savePath}={}){
    if(!hashOk(hash))throw new Error('Invalid infohash');
    const destination=this.directory||savePath;
    if(typeof destination!=='string'||!destination||/[\r\n\0,=]/.test(destination)||destination.split(/[\\/]/).includes('..'))throw new Error('rTorrent download directory is required');
    const id=hash.toLowerCase(),existing=await this.get(id);
    if(existing){if(existing.label!=='magarr')throw new Error('rTorrent torrent belongs to another label');return {existing:true};}
    const payload=Buffer.from(bytes),previous=this._adding;this._adding={hash:id,directory:destination};
    try{const added=await this.request('load.raw_start',['',payload,`d.directory.set=${destination}`,'d.custom1.set=magarr']);if(added!==0)throw new Error('rTorrent did not acknowledge submission');}
    finally{this._adding=previous;}
    let created=null;
    for(let attempt=0;attempt<8;attempt++){created=await this.get(id);if(created)break;await new Promise(resolve=>setTimeout(resolve,200));}
    if(created?.label!=='magarr')throw new Error('rTorrent did not acknowledge submission');
    created=await this.applySeedPolicy(id);
    if(created?.hash!==id)throw new Error('rTorrent did not acknowledge submission');
    return {existing:false};
  }
  async enforceSeedPolicy(hash){
    if(!hashOk(hash))throw new Error('Invalid infohash');
    const id=hash.toLowerCase(),current=await this.get(id);
    if(current?.label!=='magarr')throw new Error('rTorrent label verification failed');
    return this.applySeedPolicy(id);
  }
  async preserveForever(hash){
    if(this.seedRatio!==null||this.seedTimeMinutes!==null)throw new Error('Client seed policy is not unlimited');
    return this.enforceSeedPolicy(hash);
  }
  async removeAfterImport(hash,torrent){
    const id=String(hash||'').toLowerCase();
    if(!hashOk(id)||String(torrent?.hash||'').toLowerCase()!==id||decideRtorrentRemoval(this,torrent)!=='remove')throw new Error('Torrent removal is not allowed');
    const directory=norm(torrent.save_path);
    if(!directory.startsWith('/')||directory==='/'||directory.split('/').includes('..')||this.directory&&norm(this.directory)!==directory)throw new Error('Torrent removal is not allowed');
    const files=[...new Set((Array.isArray(torrent.files)?torrent.files:[]).map(file=>`${directory}/${fileName(directory,file?.name)}`))];
    if(!files.length||files.some(file=>!file.startsWith(directory+'/')))throw new Error('Torrent removal is not allowed');
    const previous=this._removal;this._removal={hash:id,files};
    try{
      await this.request('d.stop',[id]);
      await this.request('d.close',[id]);
      for(const file of files){const code=await this.request('execute.nothrow',['','/bin/rm','-f','--',file]);if(code!==0)throw new Error('rTorrent did not remove the download data');}
      const erased=await this.request('d.erase',[id]);
      if(erased!==0)throw new Error('rTorrent did not remove the torrent');
    }finally{this._removal=previous;}
  }
}
