import {mapSourcePath} from './path-mapping.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
import {magnetInfo} from './torrent.mjs';
import {describeDeluge,normalizeDelugePolicy} from './deluge-policy.mjs';

const statusKeys=['hash','name','state','paused','progress','is_seed','is_finished','total_size','total_remaining','total_done','save_path','label','ratio','seeding_time','stop_ratio','stop_at_ratio','remove_at_ratio','eta','download_payload_rate','files','file_progress','message'];
const hashOk=value=>typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value);
const norm=value=>String(value||'').replace(/[\\/]+$/,'');
const sameKeys=(left,right)=>Array.isArray(left)&&left.length===right.length&&left.every((key,index)=>key===right[index]);

function jsonUrl(baseUrl){
  const url=new URL(baseUrl);
  const path=url.pathname.replace(/\/+$/,'');
  if(path.endsWith('/json'))return url.href;
  url.pathname=(path&&path!=='/'?path:'')+'/json';
  return url.href;
}

function hostId(hosts){
  if(!Array.isArray(hosts))return '';
  for(const entry of hosts){
    const id=Array.isArray(entry)?entry[0]:entry?.id;
    if(typeof id==='string'&&/^[a-f0-9]{32}$/i.test(id))return id.toLowerCase();
  }
  return '';
}

export class DelugeClient {
  constructor({baseUrl='http://127.0.0.1:8112',password='',...policy}={},fetcher=fetch){
    const seed=normalizeDelugePolicy(policy);
    this.baseUrl=baseUrl.replace(/\/$/,'');this.jsonUrl=jsonUrl(this.baseUrl);this.password=password;this.fetcher=fetcher;this.cookie='';this.loginPending=null;this.rpcId=0;this.daemonReady=false;this.versionOk=false;this.labelReady=false;
    Object.assign(this,seed);
  }
  completedRoot(){return this.directory?this.mapSavePath(this.directory):'';}
  mapSavePath(savePath,fallback=[]){
    const own=Array.isArray(this.remoteMappings)?this.remoteMappings:[];
    const extra=Array.isArray(fallback)?fallback.filter(item=>!own.some(mapping=>mapping.remote===item.remote)):[];
    return mapSourcePath(savePath,[...own,...extra]);
  }
  seedOptions(){return {stop_at_ratio:this.seedRatio!==null,stop_ratio:this.seedRatio===null?0:this.seedRatio,remove_at_ratio:false};}
  assertCall(method,params){
    if(!Array.isArray(params))throw new Error('Deluge operation forbidden by retention policy');
    if(method==='auth.login'){if(params.length!==1||typeof params[0]!=='string'||params[0].length>4096||/[\r\n\0]/.test(params[0]))throw new Error('Deluge authentication failed');return;}
    if(method==='web.connected'||method==='web.get_hosts'||method==='core.get_enabled_plugins'){if(params.length)throw new Error('Deluge session probe is read-only');return;}
    if(method==='web.connect'){if(params.length!==1||typeof params[0]!=='string'||!/^[a-f0-9]{32}$/i.test(params[0]))throw new Error('Deluge daemon is not available');return;}
    if(method==='daemon.get_version'||method==='daemon.info'){if(params.length)throw new Error('Deluge version probe is read-only');return;}
    if(method==='core.get_torrent_status'){
      if(params.length!==2||!hashOk(params[0])||!sameKeys(params[1],statusKeys))throw new Error('Deluge torrent query must name one hash and the status fields');
      return;
    }
    if(method==='core.get_torrents_status'){
      const filter=params[0];
      if(params.length!==2||!filter||typeof filter!=='object'||Array.isArray(filter)||Object.keys(filter).some(key=>key!=='id')||!Array.isArray(filter.id)||!filter.id.length||filter.id.length>200||filter.id.some(id=>!hashOk(id))||new Set(filter.id.map(id=>id.toLowerCase())).size!==filter.id.length||!sameKeys(params[1],statusKeys))throw new Error('Deluge torrent query must name explicit hashes');
      return;
    }
    if(method==='label.get_labels'){if(params.length)throw new Error('Deluge label list is read-only');return;}
    if(method==='label.add'){if(params.length!==1||params[0]!=='magarr')throw new Error('Deluge label must stay magarr');return;}
    if(method==='label.set_torrent'){if(params.length!==2||!hashOk(params[0])||params[1]!=='magarr')throw new Error('Deluge label must stay magarr');return;}
    if(method==='core.add_torrent_file'||method==='core.add_torrent_magnet'){
      const byMagnet=method==='core.add_torrent_magnet',options=params[byMagnet?1:2],seed=this.seedOptions(),destination=this.directory||'';
      if(byMagnet?params.length!==2||!magnetInfo(params[0])||!options||typeof options!=='object'||Array.isArray(options):params.length!==3||typeof params[0]!=='string'||params[0].includes('/')||params[0].includes('\\')||typeof params[1]!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(params[1])||!options||typeof options!=='object'||Array.isArray(options))throw new Error('Deluge submission must set the magarr download directory and seed policy');
      if(options.add_paused!==false||options.auto_managed!==false||options.move_completed!==false||options.remove_at_ratio!==false||options.stop_at_ratio!==seed.stop_at_ratio||Number(options.stop_ratio)!==seed.stop_ratio||typeof options.download_location!=='string'||!options.download_location||options.download_location.split(/[\\/]/).includes('..')||(destination&&options.download_location!==destination)||Object.keys(options).some(key=>!['download_location','add_paused','auto_managed','move_completed','stop_at_ratio','stop_ratio','remove_at_ratio'].includes(key)))throw new Error('Deluge submission must set the magarr download directory and seed policy');
      return;
    }
    if(method==='core.set_torrent_options'){
      const seed=this.seedOptions(),options=params[1];
      if(params.length!==2||!Array.isArray(params[0])||params[0].length!==1||!hashOk(params[0][0])||!options||options.remove_at_ratio!==false||options.stop_at_ratio!==seed.stop_at_ratio||Number(options.stop_ratio)!==seed.stop_ratio||Object.keys(options).some(key=>!['stop_at_ratio','stop_ratio','remove_at_ratio'].includes(key)))throw new Error('Deluge seed policy must match this client');
      return;
    }
    throw new Error('Deluge operation forbidden by retention policy');
  }
  assertVersion(version){
    const text=String(version??''),major=Number(text.match(/^(\d+)/)?.[1]);
    if(!Number.isInteger(major)||major<2)throw new Error('Deluge 2.0 or newer is required');
    this.version=text;this.versionOk=true;return text;
  }
  sessionCookie(headers){
    const cookies=headers.getSetCookie?.()||String(headers.get('set-cookie')||'').split(/,(?=[^;]+?=)/);
    const cookie=cookies.map(item=>item.split(';')[0].trim()).find(item=>item.startsWith('_session_id='));
    if(!cookie||/[\r\n\0]/.test(cookie)||cookie.length>512)throw new Error('Deluge session missing');
    return cookie;
  }
  async login(){
    if(this.loginPending)return this.loginPending;
    this.loginPending=(async()=>{
      const result=await this.rpc('auth.login',[this.password],false);
      if(result!==true||!this.cookie)throw new Error('Deluge authentication failed');
    })();
    try{await this.loginPending;}finally{this.loginPending=null;}
  }
  async rpc(method,params,retry=true){
    this.assertCall(method,params);
    const headers={'Content-Type':'application/json',...(this.cookie?{Cookie:this.cookie}:{})};
    const response=await this.fetcher(this.jsonUrl,{method:'POST',headers,body:JSON.stringify({id:++this.rpcId,method,params}),redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error(`Deluge ${method} HTTP ${response.status}`);
    const text=response.body?(await readBoundedResponse(response,16*1024*1024)).toString('utf8'):'';
    let payload;try{payload=JSON.parse(text);}catch{throw new Error('Invalid Deluge response');}
    if(!payload||typeof payload!=='object'||Array.isArray(payload)||payload.error){
      const message=String(payload?.error?.message||'');
      if(retry&&payload?.error?.code===1&&method!=='auth.login'){if((headers.Cookie||'')===this.cookie){this.cookie='';await this.login();}else if(!this.cookie)await this.login();return this.rpc(method,params,false);}
      const error=new Error(method==='auth.login'?'Deluge authentication failed':`Deluge ${method} rejected`);
      error.delugeMessage=message.slice(0,300);
      throw error;
    }
    if(method==='auth.login'){
      if(payload.result!==true)throw new Error('Deluge authentication failed');
      this.cookie=this.sessionCookie(response.headers);
    }
    return payload.result;
  }
  async ensureSession(){
    if(!this.cookie)await this.login();
    if(!this.daemonReady){
      let connected=await this.rpc('web.connected',[]);
      if(connected!==true){
        const id=hostId(await this.rpc('web.get_hosts',[]));
        if(!id)throw new Error('Deluge daemon is not available');
        await this.rpc('web.connect',[id]);
        connected=await this.rpc('web.connected',[]);
        if(connected!==true)throw new Error('Deluge daemon is not connected');
      }
      this.daemonReady=true;
    }
    if(!this.versionOk){
      let version;
      try{version=await this.rpc('daemon.get_version',[]);}
      catch(error){if(!/Unknown method/i.test(error.delugeMessage||''))throw error;version=await this.rpc('daemon.info',[]);}
      this.assertVersion(version);
    }
    if(!this.labelReady){
      const plugins=await this.rpc('core.get_enabled_plugins',[]);
      if(!Array.isArray(plugins)||plugins.length>100||!plugins.includes('Label'))throw new Error('Deluge Label plugin is required');
      this.labelReady=true;
    }
  }
  async request(method,params=[]){
    if(method==='auth.login'||method.startsWith('web.')||method==='core.get_enabled_plugins')throw new Error('Deluge operation forbidden by retention policy');
    this.assertCall(method,params);
    await this.ensureSession();
    let result;
    // A restarted Web UI forgets its daemon connection and answers "Unknown method" without running the call.
    try{result=await this.rpc(method,params);}catch(error){if(!/Unknown method/i.test(error.delugeMessage||''))throw error;this.daemonReady=false;this.labelReady=false;await this.ensureSession();result=await this.rpc(method,params);}
    if(method==='daemon.get_version'||method==='daemon.info')this.assertVersion(result);
    return result;
  }
  normalize(status){
    const described=describeDeluge(status);
    const remaining=Number(status.total_remaining),percent=Number(status.progress);
    const done=remaining===0&&(percent>=100||status.is_seed===true||status.is_finished===true);
    const files=Array.isArray(status.files)?status.files:[];
    const fileProgress=Array.isArray(status.file_progress)?status.file_progress:[];
    return {clientKind:'deluge',hash:String(status.hash||'').toLowerCase(),name:status.name,progress:done?1:percent/100,amount_left:done?0:remaining,save_path:typeof status.save_path==='string'?status.save_path:'',state:described.activity==='warning'?'error':described.activity==='unknown'?'unknown':described.clientState,label:typeof status.label==='string'?status.label:'',...described,size:Number(status.total_size),completed:Number.isFinite(Number(status.total_done))?Number(status.total_done):null,dlspeed:Number(status.download_payload_rate),eta:Number(status.eta),ratio:Number(status.ratio),seeding_time:Number(status.seeding_time),stop_ratio:Number(status.stop_ratio),stop_at_ratio:status.stop_at_ratio===true,remove_at_ratio:status.remove_at_ratio===true,seedTimeMinutes:this.seedTimeMinutes,files:files.map((file,index)=>({name:String(file?.path||'').replace(/\\/g,'/'),size:Number(file?.size),progress:Number.isFinite(Number(fileProgress[index]))?Number(fileProgress[index]):0}))};
  }
  async get(hash){
    if(!hashOk(hash))throw new Error('Invalid infohash');
    try{
      const status=await this.request('core.get_torrent_status',[hash.toLowerCase(),statusKeys]);
      if(!status||typeof status!=='object'||Array.isArray(status))return null;
      const torrent=this.normalize(status);
      return hashOk(torrent.hash)?torrent:null;
    }catch(error){
      if(/not in session|InvalidTorrentError|KeyError/i.test(error.delugeMessage||''))return null;
      throw error;
    }
  }
  async listTorrents(hashes){
    if(!Array.isArray(hashes)||!hashes.length)return [];
    const result=await this.request('core.get_torrents_status',[{id:hashes.map(hash=>hash.toLowerCase())},statusKeys]);
    if(!result||typeof result!=='object'||Array.isArray(result))throw new Error('Invalid Deluge torrent list');
    const rows=Object.values(result);
    if(rows.length>1000)throw new Error('Invalid Deluge torrent list');
    return rows.map(status=>this.normalize(status)).filter(torrent=>hashOk(torrent.hash)&&hashes.some(hash=>hash.toLowerCase()===torrent.hash));
  }
  async files(hash){const torrent=await this.get(hash);if(!torrent)throw new Error('Deluge torrent is missing');return torrent.files;}
  async ensureLabel(){
    const labels=await this.request('label.get_labels',[]);
    if(!Array.isArray(labels)||labels.length>1000||labels.some(label=>typeof label!=='string'))throw new Error('Invalid Deluge label list');
    if(!labels.some(label=>label.toLowerCase()==='magarr'))await this.request('label.add',['magarr']);
  }
  limitsMatch(item){
    const seed=this.seedOptions();
    return !!item&&item.label==='magarr'&&item.remove_at_ratio===false&&item.stop_at_ratio===seed.stop_at_ratio&&Math.abs(item.stop_ratio-seed.stop_ratio)<1e-4&&(!this.directory||norm(item.save_path)===norm(this.directory));
  }
  async applySeedPolicy(hash){
    await this.request('core.set_torrent_options',[[hash.toLowerCase()],this.seedOptions()]);
    let item=null;
    for(let attempt=0;attempt<5;attempt++){item=await this.get(hash);if(this.limitsMatch(item))return item;await new Promise(resolve=>setTimeout(resolve,200));}
    throw new Error('Deluge seed policy verification failed');
  }
  async submitMagnet(magnet,options={}){if(!magnetInfo(magnet))throw new Error('Invalid magnet link');return this.submit(null,{...options,magnet});}
  async submit(bytes,{hash,savePath,magnet}={}){
    if(magnet!==undefined&&magnetInfo(magnet)?.infoHash!==String(hash).toLowerCase())throw new Error('Magnet does not match the job infohash');
    if(!hashOk(hash))throw new Error('Invalid infohash');
    const destination=this.directory||savePath;
    if(typeof destination!=='string'||!destination)throw new Error('Deluge download directory is required');
    const id=hash.toLowerCase();
    const existing=await this.get(id);
    if(existing){
      if(existing.label&&existing.label!=='magarr')throw new Error('Deluge torrent belongs to another label');
      return {existing:true};
    }
    await this.ensureLabel();
    const addOptions={download_location:destination,add_paused:false,auto_managed:false,move_completed:false,...this.seedOptions()};
    const added=magnet?await this.request('core.add_torrent_magnet',[magnet,addOptions]):await this.request('core.add_torrent_file',[`${id}.torrent`,Buffer.from(bytes).toString('base64'),addOptions]);
    if(String(added||'').toLowerCase()!==id)throw new Error('Deluge did not acknowledge submission');
    await this.request('label.set_torrent',[id,'magarr']);
    await this.applySeedPolicy(id);
    return {existing:false};
  }
  async enforceSeedPolicy(hash){
    if(!hashOk(hash))throw new Error('Invalid infohash');
    const id=hash.toLowerCase(),current=await this.get(id);
    if(current?.label!=='magarr')throw new Error('Deluge label verification failed');
    return this.applySeedPolicy(id);
  }
  async preserveForever(hash){
    if(this.seedRatio!==null||this.seedTimeMinutes!==null)throw new Error('Client seed policy is not unlimited');
    return this.enforceSeedPolicy(hash);
  }
}
