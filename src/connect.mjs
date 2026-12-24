import {connectProviders,validateConnectProvider,connectRequest,sendConnectRequest} from './connect-providers.mjs';
import {readFile,lstat} from 'node:fs/promises';
import {inPrivateFolder,writeFileAtomic} from './private-json.mjs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';

// What a connection can be told about. The ids are the saved names; the labels are the ones Sonarr uses.
// The first six come from downloads (the notifications table), the last three from Magarr itself (connect_events).
export const connectTriggers=Object.freeze([
 {id:'downloading',label:'On Grab',heading:'Grabbed'},
 {id:'imported',label:'On Import',heading:'Imported'},
 {id:'upgraded',label:'On Upgrade',heading:'Upgraded'},
 {id:'failed',label:'On Download Failure',heading:'Download failed'},
 {id:'attention',label:'On Manual Interaction Required',heading:'Manual interaction required'},
 {id:'awaiting-review',label:'On Import Review Required',heading:'Import waiting for review'},
 {id:'health-issue',label:'On Health Issue',heading:'Health issue'},
 {id:'health-restored',label:'On Health Restored',heading:'Health restored'},
 {id:'application-update',label:'On Application Update',heading:'Application updated'}
]);
const events=connectTriggers.map(trigger=>trigger.id),systemEvents=['health-issue','health-restored','application-update'];
const headings=Object.fromEntries(connectTriggers.map(trigger=>[trigger.id,trigger.heading]));
// A notification that cannot be delivered is tried again after 1, 2, 4, 8, 16, 32 and 60 minutes
// (about two hours in all), then it is given up and shown as failed.
export const maximumAttempts=8;
export const retryDelay=attempts=>Math.min(3600000,60000*2**(attempts-1));
const perTick=25,keptDays=30,testGapMs=2000,healthEveryMs=300000;

const invalid=(code='invalid_connect_settings')=>Object.assign(Error('Invalid Connect settings'),{status:400,code});
const allowedKeys=['id','name','url','enabled','events','startAfter','startAfterSystem','provider','token','topic','tagIds','allowPrivateNetwork','chatId','topicId','sendSilently','includeAppName','includeInstanceName'];
function validate(items){
 if(!Array.isArray(items))throw invalid();if(items.length>10)throw invalid('connect_limit');const ids=new Set();
 for(const item of items){
  if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(key=>!allowedKeys.includes(key)))throw invalid();
  for(const key of ['startAfter','startAfterSystem'])if(item[key]!==undefined&&(!Number.isSafeInteger(item[key])||item[key]<0))throw invalid();
  if(typeof item.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(item.id)||ids.has(item.id)||typeof item.enabled!=='boolean')throw invalid();
  if(typeof item.name!=='string'||!item.name.trim()||item.name.length>100)throw invalid('invalid_connect_name');
  if(!Array.isArray(item.events)||!item.events.length||item.events.some(event=>!events.includes(event)))throw invalid('invalid_connect_events');
  if(typeof item.url!=='string'||!item.url||item.url.length>2048)throw invalid('invalid_connect_url');
  let url;try{url=new URL(item.url);}catch{throw invalid('invalid_connect_url');}if(url.protocol!=='https:'||url.username||url.password||url.hash)throw invalid('invalid_connect_url');
  validateConnectProvider(item);ids.add(item.id);
 }
 return items;
}
// What decides where and when a connection is told something. A change here starts it afresh with future events.
const route=item=>JSON.stringify([item.provider||'webhook',item.url,item.token||'',item.topic||'',item.chatId||'',item.topicId??'',item.allowPrivateNetwork===true,item.enabled,[...item.events].sort(),[...(item.tagIds||[])].sort()]);

const systemCodes={ENOTFOUND:'dns',EAI_AGAIN:'dns',ECONNREFUSED:'refused',ECONNRESET:'connection_lost',EPIPE:'connection_lost',ETIMEDOUT:'timeout',EHOSTUNREACH:'unreachable',ENETUNREACH:'unreachable',UND_ERR_CONNECT_TIMEOUT:'timeout',UND_ERR_HEADERS_TIMEOUT:'timeout',UND_ERR_SOCKET:'connection_lost'};
const messageReasons={notification_timeout:'timeout',download_timeout:'timeout',download_dns_timeout:'dns',notification_address_blocked:'address_blocked',download_address_blocked:'address_blocked',notification_redirect_blocked:'redirect',download_redirect_invalid:'redirect',download_redirect_limit:'redirect',notification_payload_too_large:'payload_too_large',invalid_notification_endpoint:'invalid_address',notification_cancelled:'timeout',download_cancelled:'timeout'};
// Why a delivery failed, as one of a fixed set of words. Never free text: an address or a token cannot leak through it.
export function deliveryFailure(error){
 for(const item of [error,error?.cause]){
  if(!item)continue;
  const status=Number(item.statusCode);if(item.message==='notification_delivery_failed'&&Number.isInteger(status)&&status>=100&&status<=599)return {reason:'http_status',status};
  if(Object.hasOwn(messageReasons,item.message))return {reason:messageReasons[item.message]};
  const code=typeof item.code==='string'?item.code:'';
  if(Object.hasOwn(messageReasons,code))return {reason:messageReasons[code]};
  if(Object.hasOwn(systemCodes,code))return {reason:systemCodes[code]};
  if(/^(CERT_|ERR_TLS_|ERR_SSL_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_)/.test(code))return {reason:'tls'};
  if(item.name==='TimeoutError'||item.name==='AbortError')return {reason:'timeout'};
 }
 return {reason:'failed'};
}

export class Connect {
 constructor({db,record={revision:0,items:[]},persist=async()=>{},fetcher=null,clock=Date.now,metadata=null,tags=null,instanceName='Magarr',health=null,version=null,transportOptions}){
  validate(record.items);if(!Number.isSafeInteger(record.revision)||record.revision<0||typeof instanceName!=='string'||!instanceName.trim()||instanceName.length>60||/[\u0000-\u001f\u007f]/.test(instanceName))throw invalid();
  // Connections saved before upgrades had their own trigger were told about them under On Import; they still are.
  if(!record.triggers)record={...record,items:record.items.map(item=>item.events.includes('imported')&&!item.events.includes('upgraded')?{...item,events:[...item.events,'upgraded']}:item)};
  Object.assign(this,{db,record,persist,fetcher,clock,metadata,tags,health,version,transportOptions,instanceName:instanceName.trim()});
  db.exec(`CREATE TABLE IF NOT EXISTS connect_cursors(id TEXT PRIMARY KEY,cursor INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS connect_deliveries(hook_id TEXT NOT NULL,event_id INTEGER NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL,next_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(hook_id,event_id));
   CREATE TABLE IF NOT EXISTS connect_events(id INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT NOT NULL,state TEXT NOT NULL,title TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS connect_state(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  const columns=new Set(db.prepare('PRAGMA table_info(connect_deliveries)').all().map(column=>column.name));
  if(!columns.has('reason'))db.exec('ALTER TABLE connect_deliveries ADD COLUMN reason TEXT');
  if(!columns.has('http_status'))db.exec('ALTER TABLE connect_deliveries ADD COLUMN http_status INTEGER');
  this.nextHealthAt=0;
 }
 // Deliveries of downloads carry the id of their row in notifications; those of Magarr's own events the negative id of their row in connect_events.
 deliveries(limit=100){
  const names=new Map(this.record.items.map(item=>[item.id,item.name]));
  return this.db.prepare(`SELECT d.hook_id,d.event_id,d.status,d.attempts,d.updated_at,d.next_at,d.reason,d.http_status,COALESCE(n.state,e.state) AS state,COALESCE(n.title,e.title) AS title,n.job_id
   FROM connect_deliveries d LEFT JOIN notifications n ON d.event_id>0 AND n.id=d.event_id LEFT JOIN connect_events e ON d.event_id<0 AND e.id=-d.event_id ORDER BY d.updated_at DESC,d.rowid DESC LIMIT ?`).all(limit)
   .map(({state,job_id,title,...row})=>({...row,name:names.get(row.hook_id)||null,event:state?this.eventOf({state,job_id}):null,title:title||null,next_at:['pending','retry'].includes(row.status)?row.next_at:null}));
 }
 status(){return {revision:this.record.revision,items:this.record.items.map(({url,startAfter,startAfterSystem,token,...item})=>({...item,provider:item.provider||'webhook',tagIds:item.tagIds||[],hasToken:!!token,endpointHost:new URL(url).host,configured:true})),events,triggers:connectTriggers.map(({id,label})=>({id,label})),providers:connectProviders,maximumAttempts,networkPolicy:'Public HTTPS by default. Explicit private-network opt-in permits RFC1918/ULA addresses; loopback, link-local and redirects remain blocked.',deliveries:this.deliveries()};}
 // Connections that gave up on a notification in the last day, for System → Status.
 failing(){
  const rows=this.db.prepare("SELECT hook_id,COUNT(*) AS failed FROM connect_deliveries WHERE status='failed' AND updated_at>? GROUP BY hook_id").all(this.clock()-86400000);
  return rows.map(row=>({id:row.hook_id,name:this.record.items.find(item=>item.id===row.hook_id)?.name,failed:row.failed})).filter(row=>row.name);
 }
 resolve(item){
  if(!item||typeof item!=='object'||Array.isArray(item)||item.tagIds!==undefined&&!Array.isArray(item.tagIds))throw invalid();
  const {configured,endpointHost,hasToken,clearToken,...rest}=item,old=this.record.items.find(saved=>saved.id===rest.id);
  if(clearToken!==undefined&&typeof clearToken!=='boolean')throw invalid();
  const value={...rest,url:rest.provider==='telegram'?'https://api.telegram.org':(rest.url||old?.url),token:clearToken?'':rest.token||old?.token||'',chatId:rest.chatId||old?.chatId||''};
  if((value.tagIds||[]).some(id=>typeof id!=='string'||!this.tags?.get().items.some(tag=>tag.id===id)&&!old?.tagIds?.includes(id)))throw invalid('invalid_connect_tags');
  return value;
 }
 async save(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw invalid();const {items,expectedRevision}=input;
  if(this.running||this.saving)throw Object.assign(Error('Connect busy'),{status:409,code:'connect_busy'});
  if(expectedRevision!==this.record.revision)throw Object.assign(Error('Connect changed'),{status:409,code:'revision_conflict'});
  if(!Array.isArray(items))throw invalid();
  const resolved=items.map(item=>this.resolve(item));validate(resolved);
  this.saving=true;try{
   const cursor=this.db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM notifications').get().id,systemCursor=this.db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM connect_events').get().id;
   // A new destination or subscription starts with future events only. One that did not change keeps what is waiting for it.
   const before=new Map(this.record.items.map(item=>[item.id,item])),fresh=item=>!before.has(item.id)||route(before.get(item.id))!==route(item);
   const record={revision:this.record.revision+1,triggers:1,items:structuredClone(resolved).map(item=>fresh(item)?{...item,startAfter:cursor,startAfterSystem:systemCursor}:{...item,startAfter:before.get(item.id).startAfter??0,startAfterSystem:before.get(item.id).startAfterSystem??0})};
   await this.persist(record);this.record=record;
   this.db.exec('BEGIN IMMEDIATE');try{
    const cancel=this.db.prepare("UPDATE connect_deliveries SET status='cancelled',updated_at=? WHERE hook_id=? AND status IN ('pending','retry')"),place=this.db.prepare('INSERT INTO connect_cursors VALUES(?,?) ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor'),forget=this.db.prepare('DELETE FROM connect_cursors WHERE id IN (?,?)');
    for(const item of resolved)if(fresh(item)){cancel.run(this.clock(),item.id);place.run(item.id,cursor);place.run(item.id+'#system',systemCursor);}
    for(const id of before.keys())if(!resolved.some(item=>item.id===id)){cancel.run(this.clock(),id);forget.run(id,id+'#system');}
    this.db.exec('COMMIT');
   }catch(error){this.db.exec('ROLLBACK');throw error;}
   return this.status();
  }finally{this.saving=false;}
 }
 async send(hook,payload){
  const request=connectRequest({...hook,instanceName:this.instanceName},{...payload,instanceName:this.instanceName});if(!this.fetcher)return sendConnectRequest(request,this.transportOptions);
  const response=await this.fetcher(request.url,{method:'POST',headers:request.headers,body:request.body,redirect:'error',signal:AbortSignal.timeout(15000)});
  await response.body?.cancel();if(!response.ok)throw Object.assign(Error('notification_delivery_failed'),{statusCode:response.status});
 }
 // Tests a saved connection by its id, or the one being edited before it is saved (blank secrets use the saved ones).
 async test(input){
  const draft=input&&typeof input==='object'?input.item:undefined,id=typeof input==='string'?input:input?.id;let hook;
  if(draft!==undefined){hook=this.resolve(draft);validate([hook]);}else hook=this.record.items.find(item=>item.id===id);
  if(!hook)throw invalid();
  if(this.testing||this.clock()-(this.lastTestAt??-Infinity)<testGapMs)throw Object.assign(Error('Webhook test rate limited'),{status:429,code:'webhook_test_rate_limited'});
  this.testing=true;this.lastTestAt=this.clock();
  try{await this.send(hook,{schemaVersion:1,id:randomUUID(),event:'test',heading:'Test',application:'Magarr'});return {passed:true};}catch(error){return {passed:false,error:'webhook_delivery_failed',...deliveryFailure(error)};}finally{this.testing=false;}
 }
 job(jobId){if(!jobId)return null;const row=this.db.prepare('SELECT document FROM jobs WHERE id=?').get(jobId);if(!row)return null;try{return JSON.parse(row.document);}catch{/* A damaged job matches no tag; it must not hold up the notifications after it. */return null;}}
 // An import that replaces a copy Magarr already had is an upgrade.
 eventOf(row){return row.state==='imported'&&this.job(row.job_id)?.upgrade?'upgraded':row.state;}
 matchesTags(hook,jobId){if(!hook.tagIds?.length)return true;const job=this.job(jobId);if(!job||!this.metadata||!this.tags)return false;const issue=this.metadata.get('issue',job.issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publicationId=edition?.document.publicationId;return !!publicationId&&this.tags.get().items.some(tag=>hook.tagIds.includes(tag.id)&&tag.publicationIds.includes(publicationId));}
 state(key){const row=this.db.prepare('SELECT value FROM connect_state WHERE key=?').get(key);if(!row)return null;try{return JSON.parse(row.value);}catch{return null;}}
 setState(key,value){this.db.prepare('INSERT INTO connect_state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value));}
 note(state,title){if(!systemEvents.includes(state))throw invalid();this.db.prepare('INSERT INTO connect_events(at,state,title) VALUES(?,?,?)').run(new Date(this.clock()).toISOString(),state,String(title).slice(0,300));}
 // Health is compared with what was seen last time: a problem that is new is an issue, one that is gone is restored.
 // The first look only records what is there, so an installation is not greeted with every standing warning.
 async observeHealth(){
  if(typeof this.health!=='function'||this.clock()<this.nextHealthAt)return;this.nextHealthAt=this.clock()+healthEveryMs;
  let report;try{report=await this.health();}catch{return;}if(!Array.isArray(report?.items))return;
  const current=Object.fromEntries(report.items.filter(item=>['error','warning'].includes(item.severity)&&typeof item.id==='string').map(item=>[item.id,String(item.message||'').slice(0,300)])),seen=this.state('health');
  if(seen){for(const [id,message] of Object.entries(current))if(!Object.hasOwn(seen,id))this.note('health-issue',message);for(const [id,message] of Object.entries(seen))if(!Object.hasOwn(current,id))this.note('health-restored',message);}
  if(JSON.stringify(seen)!==JSON.stringify(current))this.setState('health',current);
 }
 observeVersion(){
  if(typeof this.version!=='string'||!this.version)return;const seen=this.state('version');
  if(seen&&seen!==this.version)this.note('application-update','Magarr was updated from '+seen+' to '+this.version+'.');
  if(seen!==this.version)this.setState('version',this.version);
 }
 tick(){if(this.saving)return Promise.resolve();if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
 async run(){
  await this.observeHealth();
  // Each connection has its own queue, so one that hangs or is down holds up no other.
  const results=await Promise.allSettled(this.record.items.filter(item=>item.enabled).map(hook=>this.deliver(hook)));
  this.prune();
  const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
 }
 enqueue(hook,{cursorId,table,sign,system}){
  const cursor=this.db.prepare('SELECT cursor FROM connect_cursors WHERE id=?').get(cursorId);
  if(!cursor){this.db.prepare(`INSERT INTO connect_cursors VALUES(?,(SELECT COALESCE(MAX(id),0) FROM ${table}))`).run(cursorId);return;}
  const pending=this.db.prepare("SELECT COUNT(*) AS count FROM connect_deliveries WHERE hook_id=? AND status IN ('pending','retry')").get(hook.id).count;if(pending>=1000)return;
  const rows=this.db.prepare(`SELECT * FROM ${table} WHERE id>? ORDER BY id LIMIT ?`).all(cursor.cursor,Math.min(100,1000-pending));if(!rows.length)return;
  this.db.exec('BEGIN IMMEDIATE');try{
   for(const row of rows){if(hook.events.includes(system?row.state:this.eventOf(row))&&(system||this.matchesTags(hook,row.job_id)))this.db.prepare("INSERT OR IGNORE INTO connect_deliveries(hook_id,event_id,status,attempts,next_at,updated_at) VALUES(?,?,'pending',0,0,?)").run(hook.id,sign*row.id,this.clock());this.db.prepare('UPDATE connect_cursors SET cursor=? WHERE id=?').run(row.id,cursorId);}
   this.db.exec('COMMIT');
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 async deliver(hook){
  this.enqueue(hook,{cursorId:hook.id,table:'notifications',sign:1,system:false});
  this.enqueue(hook,{cursorId:hook.id+'#system',table:'connect_events',sign:-1,system:true});
  const next=this.db.prepare(`SELECT d.*,COALESCE(n.state,e.state) AS state,COALESCE(n.title,e.title) AS title,COALESCE(n.at,e.at) AS at,n.job_id
   FROM connect_deliveries d LEFT JOIN notifications n ON d.event_id>0 AND n.id=d.event_id LEFT JOIN connect_events e ON d.event_id<0 AND e.id=-d.event_id
   WHERE d.hook_id=? AND d.status IN ('pending','retry') AND d.next_at<=? AND (d.event_id>? OR d.event_id<?) ORDER BY d.rowid LIMIT 1`),
   update=this.db.prepare('UPDATE connect_deliveries SET status=?,attempts=?,next_at=?,updated_at=?,reason=?,http_status=? WHERE hook_id=? AND event_id=?');
  for(let sent=0;sent<perTick&&!this.stopped;sent++){
   const delivery=next.get(hook.id,this.clock(),hook.startAfter||0,-(hook.startAfterSystem||0));if(!delivery)return;
   if(!delivery.state||delivery.event_id>0&&!this.matchesTags(hook,delivery.job_id)){update.run('cancelled',delivery.attempts,delivery.next_at,this.clock(),null,null,hook.id,delivery.event_id);continue;}
   const attempts=delivery.attempts+1,event=delivery.event_id>0?this.eventOf(delivery):delivery.state;let status='sent',failure={};
   try{await this.send(hook,{schemaVersion:1,application:'Magarr',id:hook.id+':'+delivery.event_id,event,heading:headings[event],title:delivery.title,at:delivery.at});}catch(error){failure=deliveryFailure(error);status=attempts>=maximumAttempts?'failed':'retry';}
   update.run(status,attempts,this.clock()+retryDelay(attempts),this.clock(),failure.reason||null,failure.status||null,hook.id,delivery.event_id);
   // The address did not answer: the rest waits for the next round instead of running into the same wall.
   if(status!=='sent')return;
  }
 }
 prune(){
  const cutoff=this.clock()-keptDays*86400000;
  this.db.prepare("DELETE FROM connect_deliveries WHERE status IN ('sent','failed','cancelled') AND updated_at<?").run(cutoff);
  this.db.prepare('DELETE FROM connect_events WHERE at<? AND id<=(SELECT COALESCE(MIN(cursor),9223372036854775807) FROM connect_cursors WHERE id LIKE ?)').run(new Date(cutoff).toISOString(),'%#system');
 }
 start(){if(this.timer)return;this.stopped=false;try{this.observeVersion();}catch{/* The next start compares again. */}this.nextHealthAt=this.clock()+60000;this.timer=setInterval(()=>this.tick().catch(()=>{}),10000);this.timer.unref();}
 async stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
 static async fromRoot(root,db,options={}){
  const directory=path.join(root,'runtime/connection-secrets'),filename=path.join(directory,'connect.json');let record;
  const checkPaths=async()=>{for(const target of [path.join(root,'runtime'),directory,filename])try{if((await lstat(target)).isSymbolicLink())throw Error('Linked Connect credential path');}catch(error){if(error.code!=='ENOENT')throw error;}};
  await checkPaths();
  try{record=JSON.parse(await readFile(filename,'utf8'));}catch(error){if(error.code!=='ENOENT')throw Error('Connect settings unavailable');}
  return new Connect({...options,db,record,persist:async record=>{
   await checkPaths();
   await inPrivateFolder(root,()=>writeFileAtomic(filename,JSON.stringify(record)));
  }});
 }
}
