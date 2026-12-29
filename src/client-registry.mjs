import {privateJson} from './private-json.mjs';
import {watchHealth} from './source-health.mjs';
import {blackholeFolders} from './usenet-blackhole.mjs';
import {normalizeSeedPolicy} from './qbittorrent-policy.mjs';
import {normalizeTransmissionPolicy} from './transmission-policy.mjs';
import {normalizeDelugePolicy} from './deluge-policy.mjs';
import {normalizeRtorrentPolicy} from './rtorrent-policy.mjs';
import {normalizeAria2Policy} from './aria2-policy.mjs';
import {normalizeFloodPolicy} from './flood-policy.mjs';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
const kinds=['qbittorrent','transmission','deluge','rtorrent','aria2','flood','sabnzbd','nzbget','usenet-blackhole','download-station','nzbvortex'],legacyId=kind=>'legacy-'+kind,legacyName={qbittorrent:'Existing qBittorrent',transmission:'Existing Transmission',deluge:'Existing Deluge',rtorrent:'Existing rTorrent',aria2:'Existing Aria2',flood:'Existing Flood',sabnzbd:'Existing SABnzbd'},adoptedName={qbittorrent:'qBittorrent',transmission:'Transmission',deluge:'Deluge',rtorrent:'rTorrent',aria2:'Aria2',flood:'Flood',sabnzbd:'SABnzbd'};
// A whole connection test answers within this time, however many requests the client needs.
const testDeadlineMs=20000;
const protocolKinds=protocol=>protocol==='torrent'?['qbittorrent','transmission','deluge','rtorrent','aria2','flood']:protocol==='usenet'?['sabnzbd','nzbget','usenet-blackhole','download-station','nzbvortex']:null;
const usenetFolderKinds=new Set(['nzbget','download-station','nzbvortex']);
// Category and add priority per client, as upstream SabnzbdSettings, NzbgetSettings and NzbVortexSettings.
// Recent and older issues may use different priorities; each client has its own priority values.
export const usenetAddOptions={sabnzbd:{category:'magarr-pilot',priorities:[-100,-2,-1,0,1,2]},nzbget:{category:'magarr',priorities:[-100,-50,0,50,100,900]},nzbvortex:{category:'magarr',priorities:[-1,0,1]}};
const addSettings=entry=>{const options=usenetAddOptions[entry.kind];return options?{category:entry.category||options.category,recentPriority:entry.recentPriority??0,olderPriority:entry.olderPriority??0}:{};};
function addSettingsInput(input){const options=usenetAddOptions[input.kind];if(!options){if(input.recentPriority!=null||input.olderPriority!=null)throw fail(400,'invalid_client_priority');return {};}const category=input.category==null||input.category===''?options.category:input.category;if(typeof category!=='string'||!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(category)||category!==category.trim())throw fail(400,'invalid_client_category');const result={category};for(const key of ['recentPriority','olderPriority']){const value=input[key]??0;if(!options.priorities.includes(value))throw fail(400,'invalid_client_priority');result[key]=value;}return result;}
const policyFields=entry=>({directory:entry.directory||'',seedRatio:entry.seedRatio??null,seedTimeMinutes:entry.seedTimeMinutes??null,removeCompleted:false,remoteMappings:entry.remoteMappings||[]});
const publicEntry=entry=>({id:entry.id,name:entry.name,kind:entry.kind,type:entry.kind,tagIds:[...entry.tags],credentialConfigured:{username:!!entry.username,password:!!entry.password,apiKey:!!entry.apiKey,cookie:!!entry.cookie},enabled:entry.enabled,priority:entry.priority,tags:[...entry.tags],baseUrl:entry.baseUrl,legacy:entry.legacy===true,hasUsername:!!entry.username,hasPassword:!!entry.password,hasApiKey:!!entry.apiKey,hasCookie:!!entry.cookie,...(entry.kind==='qbittorrent'?{category:'magarr',torrentTags:['magarr'],...policyFields(entry)}:{}),...(entry.kind==='transmission'||entry.kind==='deluge'||entry.kind==='rtorrent'?{label:'magarr',...policyFields(entry)}:{}),...(entry.kind==='aria2'?policyFields(entry):{}),...(entry.kind==='flood'?{tag:'magarr',...policyFields(entry)}:{}),...(entry.kind==='sabnzbd'?addSettings(entry):{}),...(usenetFolderKinds.has(entry.kind)?{category:'magarr',...policyFields(entry),...addSettings(entry)}:{}),...(entry.kind==='usenet-blackhole'?{category:'magarr',nzbFolder:entry.nzbFolder,watchFolder:entry.watchFolder}:{})});
function placementPolicy(input){if(input.removeCompleted===true)throw fail(400,'torrent_retention_required');const normalize=input.kind==='qbittorrent'?normalizeSeedPolicy:input.kind==='transmission'?normalizeTransmissionPolicy:input.kind==='deluge'?normalizeDelugePolicy:input.kind==='rtorrent'?normalizeRtorrentPolicy:input.kind==='aria2'?normalizeAria2Policy:input.kind==='flood'?normalizeFloodPolicy:null;if(normalize){try{const policy=normalize(input);return {directory:policy.directory,seedRatio:policy.seedRatio,seedTimeMinutes:policy.seedTimeMinutes,removeCompleted:policy.removeCompleted,remoteMappings:policy.remoteMappings};}catch(error){throw fail(400,error.code||'invalid_seed_policy');}}if(input.kind==='usenet-blackhole'){if(input.seedRatio!=null&&input.seedRatio!==''||input.seedTimeMinutes!=null&&input.seedTimeMinutes!==''||input.removeCompleted===true)throw fail(400,'invalid_client');try{return blackholeFolders(input);}catch{throw fail(400,'invalid_client_folder');}}if(usenetFolderKinds.has(input.kind)){if(input.seedRatio!=null&&input.seedRatio!==''||input.seedTimeMinutes!=null&&input.seedTimeMinutes!==''||input.removeCompleted===true)throw fail(400,'invalid_client');const directory=typeof input.directory==='string'?input.directory.trim():'';if(!directory)throw fail(400,'invalid_client');if(directory.length>1000)throw fail(400,'invalid_client');const remoteMappings=Array.isArray(input.remoteMappings)?input.remoteMappings:[];return {directory,remoteMappings};}if(input.directory||input.seedRatio!=null&&input.seedRatio!==''||input.seedTimeMinutes!=null&&input.seedTimeMinutes!==''||input.removeCompleted===true||Array.isArray(input.remoteMappings)&&input.remoteMappings.length)throw fail(400,'invalid_client');return {};}
function endpoint(value){let url;try{url=new URL(value);}catch{throw fail(400,'invalid_client_endpoint');}if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||value.length>1000)throw fail(400,'invalid_client_endpoint');return url.href.replace(/\/$/,'');}
function selectionFields(value){if(typeof value.enabled!=='boolean'||!Number.isInteger(value.priority)||value.priority<1||value.priority>1000||!Array.isArray(value.tags)||value.tags.length>50||value.tags.some(t=>typeof t!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(t))||new Set(value.tags).size!==value.tags.length)throw fail(400,'invalid_client_selection');return {enabled:value.enabled,priority:value.priority,tags:[...value.tags]};}
// Why a connection test failed, as one safe word plus a short detail. Never the URL, password, key or cookie.
export function testFailureReason(error){
 const chain=[];for(let item=error,depth=0;item&&depth<6;item=item.cause,depth++)chain.push(item);
 const codes=chain.map(item=>String(item.code||'')),text=chain.map(item=>String(item.message||'')).join(' | ');
 const status=chain.map(item=>item.httpStatus).find(Number.isInteger)??Number(text.match(/\bHTTP (\d{3})\b/)?.[1]||0);
 const network=codes.find(code=>/^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_(CONNECT_TIMEOUT|SOCKET|HEADERS_TIMEOUT|BODY_TIMEOUT))$/.test(code));
 const required=text.match(/(?:qBittorrent|Transmission|Deluge|rTorrent|Aria2|Flood) [\d.]+ or newer is required/)?.[0];
 if(codes.some(code=>/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL|ALTNAME/.test(code))||/certificate|self.signed/i.test(text))return {reason:'tls',detail:''};
 if(network)return {reason:'unreachable',detail:network};
 if(chain.some(item=>item.name==='TimeoutError'||item.name==='AbortError'))return {reason:'unreachable',detail:'timeout'};
 if(/redirect/i.test(text))return {reason:'redirect',detail:''};
 if(/fetch failed/i.test(text))return {reason:'unreachable',detail:''};
 if(required)return {reason:'unsupported_version',detail:required};
 if(/Label plugin is required/.test(text))return {reason:'missing_plugin',detail:'Deluge Label plugin is required'};
 if(status===404)return {reason:'not_found',detail:'HTTP 404'};
 // A reverse proxy in front of the client answers these when the client behind it is down.
 if(status===502||status===503||status===504)return {reason:'unreachable',detail:'HTTP '+status};
 // A sign-in that got something other than a yes or a no was not answered by this kind of client.
 if(chain.some(item=>item.loginAnswer==='unexpected'))return {reason:'unexpected_response',detail:status?'HTTP '+status:''};
 if(status===401||status===403||/authentication (failed|unavailable)|Login rejected|login failed|api ?key|unauthori[sz]ed/i.test(text))return {reason:'unauthorized',detail:status===401||status===403?'HTTP '+status:''};
 return {reason:'unexpected_response',detail:status?'HTTP '+status:''};
}
// A failure of the connection to a client (not of one download): the client is down, refuses the sign-in or is not there.
export function connectionFailure(error){const why=testFailureReason(error);return ['unreachable','tls','unauthorized','not_found','redirect'].includes(why.reason)||why.reason==='unexpected_response'&&/^HTTP 5\d\d$/.test(why.detail)?why:null;}
export class ClientRegistry{
 constructor({jobs,legacy={},factories={},record={revision:0,items:[],legacyOverrides:[]},persist=async()=>{},health=null}){Object.assign(this,{jobs,legacy,factories,record:structuredClone(record),persist,health});this.busy=false;this.instances=new Map();this.pendingLegacy=new Set();}
 static async fromRoot(root,options){const file=privateJson(root,'download-clients.json');return new ClientRegistry({...options,record:await file.read(),persist:value=>file.write(value)});}
 entries(){return [...kinds.filter(kind=>this.legacy[kind]).map(kind=>({id:legacyId(kind),name:legacyName[kind],kind,enabled:true,priority:100,tags:[],...this.legacy[kind],...this.record.legacyOverrides.find(v=>v.id===legacyId(kind)),legacy:true})),...this.record.items];}
 status(){return {revision:this.record.revision,items:this.entries().map(entry=>({...publicEntry(entry),restartRequired:this.pendingLegacy.has(entry.kind)&&entry.legacy===true})),selectionPolicy:'Lowest priority number first, then stable client ID. Client tags must match at least one magazine tag. Submission failures never switch clients.',legacyNotice:'Legacy endpoint and credentials remain managed by the existing connection settings.'};}
 referenced(entry){return (this.jobs?.all?.()||[]).some(job=>{const allowed=protocolKinds(job.protocol);return !!allowed?.includes(entry.kind)&&(job.downloadClientId||legacyId(allowed[0]))===entry.id&&(job.protocol==='torrent'||!['imported','cancelled'].includes(job.state)||!!job.clientId&&job.state==='failed');});}
 async save({expectedRevision,items}={}){
  if(this.busy)throw fail(409,'client_registry_busy');if(expectedRevision!==this.record.revision)throw fail(409,'revision_conflict');if(!Array.isArray(items)||items.length>52)throw fail(400,'invalid_clients');this.busy=true;
  try{const current=this.entries(),next=[],overrides=[],seen=new Set();for(const value of items){
   const result=this.normalize(value,current,seen);if(result.override)overrides.push(result.override);else next.push(result.entry);
  }
  for(const old of this.record.items)if(!next.some(e=>e.id===old.id)&&this.referenced(old))throw fail(409,'client_in_use');
  // Omitting legacy entries preserves their previous selection overrides.
  for(const old of this.record.legacyOverrides)if(!overrides.some(e=>e.id===old.id))overrides.push(old);
  const record={revision:this.record.revision+1,items:next,legacyOverrides:overrides,...(this.record.adopted?{adopted:this.record.adopted}:{})};await this.persist(structuredClone(record));this.record=record;this.instances.clear();this.health?.keep('client:',this.entries().map(entry=>entry.id));return this.status();
  }finally{this.busy=false;}
 }
 // One submitted client, checked exactly as a save checks it. A blank credential keeps the saved one.
 normalize(value,current=this.entries(),seen=new Set()){
   const input=value&&{...value,kind:value.type??value.kind,tags:value.tagIds??value.tags};
   if(!input||typeof input.id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,127}$/.test(input.id)||seen.has(input.id))throw fail(400,'invalid_client_id');seen.add(input.id);const before=current.find(e=>e.id===input.id),fields=selectionFields(input);
   const policy={...placementPolicy(input),...addSettingsInput(input)};
   // Queue and history are read by category: changing it would hide a running job from Magarr.
   if(before&&usenetAddOptions[before.kind]&&this.referenced(before)&&policy.category!==addSettings(before).category)throw fail(409,'client_in_use');
   if(before?.legacy){if(input.kind!==before.kind||endpoint(input.baseUrl)!==endpoint(before.baseUrl)||['username','password','apiKey','cookie'].some(key=>input[key]))throw fail(400,'legacy_client_connection_readonly');return {override:{id:input.id,...fields,...policy}};}
   // A legacy- id belongs to a connection taken over from an older build. Jobs without a saved client use it, so it keeps its type.
   if(input.id.startsWith('legacy-')&&(!before||input.kind!==before.kind))throw fail(400,'legacy_client_connection_readonly');
   if(!kinds.includes(input.kind)||typeof input.name!=='string'||!input.name.trim()||input.name.length>100)throw fail(400,'invalid_client');const entry={id:input.id,name:input.name.trim(),kind:input.kind,baseUrl:endpoint(input.baseUrl),...fields,...policy};
   for(const key of ['username','password','apiKey','cookie']){const clear=input['clear'+key[0].toUpperCase()+key.slice(1)];if(clear!==undefined&&typeof clear!=='boolean')throw fail(400,'invalid_client_credentials');if(input[key]!==undefined&&(typeof input[key]!=='string'||input[key].length>4096||/[\r\n\0]/.test(input[key])))throw fail(400,'invalid_client_credentials');entry[key]=clear?'':input[key]||before?.[key]||'';}
   if(entry.kind==='qbittorrent'&&(entry.apiKey||!!entry.username!==!!entry.password||entry.cookie&&entry.username)||entry.kind==='transmission'&&(entry.apiKey||entry.cookie||!!entry.username!==!!entry.password)||entry.kind==='deluge'&&(entry.username||entry.apiKey||entry.cookie)||entry.kind==='rtorrent'&&(entry.apiKey||entry.cookie||!!entry.username!==!!entry.password)||entry.kind==='aria2'&&(entry.username||entry.password||entry.cookie)||entry.kind==='flood'&&(entry.apiKey||entry.cookie||!!entry.username!==!!entry.password)||entry.kind==='sabnzbd'&&(entry.username||entry.password||entry.cookie)||entry.kind==='nzbget'&&(entry.apiKey||entry.cookie||!!entry.username!==!!entry.password)||entry.kind==='download-station'&&(entry.apiKey||entry.cookie||!entry.username||!entry.password)||entry.kind==='nzbvortex'&&(!entry.apiKey||entry.username||entry.password||entry.cookie)||entry.kind==='usenet-blackhole'&&(entry.username||entry.password||entry.apiKey||entry.cookie))throw fail(400,'invalid_client_credentials');
   if(before&&this.referenced(before)&&(before.kind!==entry.kind||endpoint(before.baseUrl)!==entry.baseUrl))throw fail(409,'client_in_use');
   return {entry};
 }
 // A qBittorrent or SABnzbd connection saved by an older build becomes an ordinary client, once. It keeps the
 // legacy- id that jobs without a saved client resolve to. Afterwards that kind is never read from the old
 // connection settings again, so a client the user edits or deletes does not come back.
 async adoptLegacy(){
  const adopted=new Set(this.record.adopted||[]),items=[...this.record.items],taken=[];let changed=false;
  for(const kind of kinds){const config=this.legacy[kind];if(!config)continue;const id=legacyId(kind);
   if(!adopted.has(kind)&&!items.some(entry=>entry.id===id)){const {id:ignored,...override}=this.record.legacyOverrides.find(value=>value.id===id)||{};
    const entry={id,name:adoptedName[kind]||kind,kind,baseUrl:endpoint(config.baseUrl),enabled:true,priority:100,tags:[],...override};
    for(const key of ['username','password','apiKey','cookie'])entry[key]=typeof config[key]==='string'?config[key]:'';
    if(protocolKinds('torrent').includes(kind))Object.assign(entry,policyFields({...config,...override}));
    items.push(entry);}
   taken.push(kind);if(!adopted.has(kind)){adopted.add(kind);changed=true;}}
  // A kind that was adopted before is only dropped from the old settings in memory; nothing new is written.
  if(!changed){const rest={...this.legacy};for(const kind of taken)delete rest[kind];this.legacy=rest;this.adopts=true;return [];}
  const record={revision:this.record.revision+1,items,legacyOverrides:this.record.legacyOverrides.filter(value=>!taken.some(kind=>legacyId(kind)===value.id)),adopted:[...adopted]};
  await this.persist(structuredClone(record));this.record=record;const legacy={...this.legacy};for(const kind of taken)delete legacy[kind];this.legacy=legacy;this.instances.clear();this.adopts=true;return taken;
 }
 select({protocol,tags=[]}={}){if(this.busy)throw fail(409,'client_registry_busy');const allowed=protocolKinds(protocol);if(!allowed||!Array.isArray(tags)||tags.some(t=>typeof t!=='string')||tags.length>200)throw fail(400,'invalid_client_selection');const candidates=this.entries().filter(e=>allowed.includes(e.kind)&&e.enabled&&!(e.legacy&&this.pendingLegacy.has(e.kind))&&(!e.tags.length||e.tags.some(tag=>tags.includes(tag)))).sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id));if(!candidates.length)throw fail(409,'no_matching_download_client');return publicEntry(candidates[0]);}
 // clientId is the download client chosen on the indexer the release came from. It is used while it exists and is
 // enabled; otherwise the usual choice by priority and tags applies.
 pin(job,{tags=[],clientId=null}={}){if(this.busy)throw fail(409,'client_registry_busy');if(!job||!protocolKinds(job.protocol))throw fail(400,'invalid_client_job');if(job.downloadClientId){this.entryForJob(job);return structuredClone(job);}const chosen=typeof clientId==='string'&&clientId?this.entries().find(entry=>entry.id===clientId&&entry.enabled&&protocolKinds(job.protocol).includes(entry.kind)&&!(entry.legacy&&this.pendingLegacy.has(entry.kind))):null;return {...structuredClone(job),downloadClientId:chosen?chosen.id:this.select({protocol:job.protocol,tags}).id};}
 entryForJob(job){const allowed=protocolKinds(job?.protocol),id=job?.downloadClientId||(allowed?legacyId(allowed[0]):''),entry=allowed&&this.entries().find(e=>e.id===id&&allowed.includes(e.kind));if(!entry)throw fail(409,'pinned_download_client_unavailable');return entry;}
 forJob(job){const entry=this.entryForJob(job);if(!this.instances.has(entry.id)){this.instances.set(entry.id,watchHealth(this.create(entry),this.health,'client:'+entry.id,connectionFailure));}return this.instances.get(entry.id);}
 create(entry){const factory=this.factories[entry.kind];if(typeof factory!=='function')throw fail(503,'download_client_factory_unavailable');const config={baseUrl:entry.baseUrl};for(const key of ['username','password','apiKey','cookie'])if(entry[key])config[key]=entry[key];if(entry.kind==='qbittorrent'||entry.kind==='transmission'||entry.kind==='deluge'||entry.kind==='rtorrent'||entry.kind==='aria2'||entry.kind==='flood'||usenetFolderKinds.has(entry.kind))Object.assign(config,policyFields(entry));if(entry.kind==='usenet-blackhole')Object.assign(config,{nzbFolder:entry.nzbFolder,watchFolder:entry.watchFolder});Object.assign(config,addSettings(entry));return factory(config);}
 markLegacyPending(type){if(!kinds.includes(type))throw fail(400,'invalid_client_type');this.pendingLegacy.add(type);}
 // Applies saved qBittorrent and SABnzbd connections without a restart. The save path has
 // already refused an endpoint change while a job is bound to the client (assertLegacyChange),
 // so a bound job keeps its client; only its credentials and policy can be refreshed here.
 applyLegacy(legacy={}){const next={...this.legacy};for(const kind of ['qbittorrent','sabnzbd']){if(this.adopts){delete next[kind];continue;}if(legacy[kind])next[kind]=legacy[kind];else delete next[kind];this.instances.delete(legacyId(kind));this.pendingLegacy.delete(kind);}this.legacy=next;}
 assertLegacyChange(type,before,after){if(!kinds.includes(type))throw fail(400,'invalid_client_type');const entry={id:legacyId(type),kind:type};if(this.referenced(entry)&&(!after||!before||endpoint(before.baseUrl)!==endpoint(after.baseUrl)))throw fail(409,'client_in_use');return true;}
 // The version call each client answers without changing anything.
 async probe(entry,client){if(entry.kind==='sabnzbd'&&typeof client.testConnection==='function'){await client.testConnection();return;}await client.request(entry.kind==='qbittorrent'?'app/version':entry.kind==='transmission'?'session-get':entry.kind==='deluge'?'daemon.get_version':entry.kind==='rtorrent'?'system.client_version':entry.kind==='aria2'?'aria2.getVersion':entry.kind==='flood'?'client/connection-test':entry.kind==='nzbget'?'version':entry.kind==='nzbvortex'?'app/apilevel':entry.kind==='download-station'?'auth':entry.kind==='usenet-blackhole'?'folders':'version');}
 // Tests a saved client by id, or the values of an open form ({item}) before they are saved. Nothing is stored
 // and nothing is submitted to the client.
 async test(target){
  let entry,client;
  if(target&&typeof target==='object'){const result=this.normalize(target.item);entry=result.entry;if(!entry)return this.test(target.item.id);}
  else{entry=this.entries().find(e=>e.id===target);if(!entry)throw fail(400,'unknown_download_client');if(entry.legacy&&this.pendingLegacy.has(entry.kind))throw fail(409,'restart_required');}
  const id=entry.id;let timer;
  try{
   // A form is tested with its own client object, so an unsaved address or password never replaces the one in use.
   client=typeof target==='object'?this.create(entry):this.forJob({protocol:protocolKinds('usenet').includes(entry.kind)?'usenet':'torrent',downloadClientId:id});
   await Promise.race([this.probe(entry,client),new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('Connection test timed out'),{name:'TimeoutError'})),this.testDeadlineMs??testDeadlineMs);})]);
   if(typeof target!=='object')this.health?.succeeded('client:'+id);return {id,ok:true};
  }catch(error){if(error?.status&&error.code!=='download_client_test_failed')throw error;const reason=testFailureReason(error);throw Object.assign(fail(502,'download_client_test_failed'),reason);}
  finally{clearTimeout(timer);}
 }
 // The scheduled check of one saved client: the request Test makes, and the answer is kept for System > Status.
 // It uses its own client object and signs in once, so a slow or refused check never disturbs the one downloads use.
 async check(id,{deadlineMs=this.testDeadlineMs??testDeadlineMs}={}){
  const entry=this.entries().find(e=>e.id===id);if(!entry)throw fail(400,'unknown_download_client');if(entry.legacy&&this.pendingLegacy.has(entry.kind))throw fail(409,'restart_required');
  let timer;
  try{
   await Promise.race([this.probe(entry,this.create(entry)),new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('Connection test timed out'),{name:'TimeoutError'})),deadlineMs);})]);
   this.health?.succeeded('client:'+id);return {id,ok:true};
  }catch(error){if(error?.status)throw error;const why=testFailureReason(error);this.health?.failed('client:'+id,why);return {id,ok:false,...why};}
  finally{clearTimeout(timer);}
 }
 groups(jobs){const groups=new Map();for(const job of jobs){const entry=this.entryForJob(job);if(!groups.has(entry.id))groups.set(entry.id,{downloadClientId:entry.id,kind:entry.kind,jobs:[]});groups.get(entry.id).jobs.push(job);}return [...groups.values()];}
}
