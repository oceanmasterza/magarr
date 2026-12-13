import {connectProviders,validateConnectProvider,connectRequest,sendConnectRequest} from './connect-providers.mjs';
import {mkdir,readFile,writeFile,rename,lstat} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
const events=['downloading','imported','attention','failed','awaiting-review'];
const invalid=()=>Object.assign(Error('Invalid Connect settings'),{status:400,code:'invalid_connect_settings'});
function validate(items){
 if(!Array.isArray(items)||items.length>10)throw invalid();const ids=new Set();
 for(const item of items){
  if(!item||Object.keys(item).some(key=>!['id','name','url','enabled','events','startAfter','provider','token','topic','tagIds','allowPrivateNetwork','chatId','topicId','sendSilently','includeAppName','includeInstanceName'].includes(key))||item.startAfter!==undefined&&(!Number.isSafeInteger(item.startAfter)||item.startAfter<0)||typeof item.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(item.id)||ids.has(item.id)||typeof item.name!=='string'||!item.name.trim()||item.name.length>100||typeof item.enabled!=='boolean'||!Array.isArray(item.events)||!item.events.length||item.events.some(event=>!events.includes(event))||typeof item.url!=='string'||item.url.length>2048)throw invalid();
  let url;try{url=new URL(item.url);}catch{throw invalid();}if(url.protocol!=='https:'||url.username||url.password||url.hash)throw invalid();validateConnectProvider(item);ids.add(item.id);
 }
 return items;
}
export class Connect {
 constructor({db,record={revision:0,items:[]},persist=async()=>{},fetcher=null,clock=Date.now,metadata=null,tags=null,instanceName='Magarr'}){
  validate(record.items);if(!Number.isSafeInteger(record.revision)||record.revision<0||typeof instanceName!=='string'||!instanceName.trim()||instanceName.length>60||/[\u0000-\u001f\u007f]/.test(instanceName))throw invalid();Object.assign(this,{db,record,persist,fetcher,clock,metadata,tags,instanceName:instanceName.trim()});
  db.exec(`CREATE TABLE IF NOT EXISTS connect_cursors(id TEXT PRIMARY KEY,cursor INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS connect_deliveries(hook_id TEXT NOT NULL,event_id INTEGER NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL,next_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(hook_id,event_id));`);
 }
 status(){return {revision:this.record.revision,items:this.record.items.map(({url,startAfter,token,...item})=>({...item,provider:item.provider||'webhook',tagIds:item.tagIds||[],hasToken:!!token,endpointHost:new URL(url).host,configured:true})),events,providers:connectProviders,networkPolicy:'Public HTTPS by default. Explicit private-network opt-in permits RFC1918/ULA addresses; loopback, link-local and redirects remain blocked.',deliveries:this.db.prepare('SELECT hook_id,event_id,status,attempts,updated_at FROM connect_deliveries ORDER BY updated_at DESC LIMIT 100').all()};}
 async save({items,expectedRevision}){
  if(this.running||this.saving)throw Object.assign(Error('Connect busy'),{status:409,code:'connect_busy'});
  if(expectedRevision!==this.record.revision)throw Object.assign(Error('Connect changed'),{status:409,code:'revision_conflict'});
  if(!Array.isArray(items)||items.some(item=>!item||typeof item!=='object'||Array.isArray(item)||item.tagIds!==undefined&&!Array.isArray(item.tagIds)))throw invalid();
  const resolved=items.map(({configured,endpointHost,hasToken,clearToken,...item})=>{const old=this.record.items.find(old=>old.id===item.id);if(clearToken!==undefined&&typeof clearToken!=='boolean')throw invalid();const value={...item,url:item.provider==='telegram'?'https://api.telegram.org':(item.url||old?.url),token:clearToken?'':item.token||old?.token||'',chatId:item.chatId||old?.chatId||''};if((value.tagIds||[]).some(id=>!this.tags?.get().items.some(tag=>tag.id===id)&&!old?.tagIds?.includes(id)))throw invalid();return value;});validate(resolved);
  this.saving=true;try{
   const cursor=this.db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM notifications').get().id;
   const record={revision:this.record.revision+1,items:structuredClone(resolved).map(item=>({...item,startAfter:cursor}))};await this.persist(record);this.record=record;
   // A new destination or subscription starts with future events only.
   this.db.exec('BEGIN IMMEDIATE');try{this.db.prepare("UPDATE connect_deliveries SET status='cancelled' WHERE status IN ('pending','retry')").run();for(const item of resolved)this.db.prepare('INSERT INTO connect_cursors VALUES(?,?) ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor').run(item.id,cursor);this.db.exec('COMMIT');}catch(error){this.db.exec('ROLLBACK');throw error;}
   return this.status();
  }finally{this.saving=false;}
 }
 async send(hook,payload){
  const request=connectRequest({...hook,instanceName:this.instanceName},payload);if(!this.fetcher)return sendConnectRequest(request);
  const response=await this.fetcher(request.url,{method:'POST',headers:request.headers,body:request.body,redirect:'error',signal:AbortSignal.timeout(15000)});
  await response.body?.cancel();if(!response.ok)throw Error('Webhook delivery failed');
 }
 async test(id){
  const hook=this.record.items.find(item=>item.id===id);if(!hook)throw invalid();
  if(this.testing||this.clock()-(this.lastTestAt??-Infinity)<5000)throw Object.assign(Error('Webhook test rate limited'),{status:429,code:'webhook_test_rate_limited'});
  this.testing=true;this.lastTestAt=this.clock();
  try{await this.send(hook,{schemaVersion:1,id:randomUUID(),event:'test',application:'Magarr'});return {passed:true};}catch{return {passed:false,error:'webhook_delivery_failed'};}finally{this.testing=false;}
 }
 matchesTags(hook,jobId){if(!hook.tagIds?.length)return true;const row=this.db.prepare('SELECT document FROM jobs WHERE id=?').get(jobId);if(!row||!this.metadata||!this.tags)return false;const job=JSON.parse(row.document),issue=this.metadata.get('issue',job.issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publicationId=edition?.document.publicationId;return !!publicationId&&this.tags.get().items.some(tag=>hook.tagIds.includes(tag.id)&&tag.publicationIds.includes(publicationId));}
 tick(){if(this.saving)return Promise.resolve();if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
 async run(){
  for(const hook of this.record.items.filter(item=>item.enabled)){
   if(this.stopped)return;
   const cursor=this.db.prepare('SELECT cursor FROM connect_cursors WHERE id=?').get(hook.id);
   if(!cursor){this.db.prepare('INSERT INTO connect_cursors VALUES(?,(SELECT COALESCE(MAX(id),0) FROM notifications))').run(hook.id);continue;}
   const pending=this.db.prepare("SELECT COUNT(*) AS count FROM connect_deliveries WHERE hook_id=? AND status IN ('pending','retry')").get(hook.id).count;
   if(pending<1000){const rows=this.db.prepare('SELECT * FROM notifications WHERE id>? ORDER BY id LIMIT ?').all(cursor.cursor,Math.min(100,1000-pending));this.db.exec('BEGIN IMMEDIATE');try{for(const row of rows){if(hook.events.includes(row.state)&&this.matchesTags(hook,row.job_id))this.db.prepare("INSERT OR IGNORE INTO connect_deliveries VALUES(?,?,'pending',0,0,?)").run(hook.id,row.id,this.clock());this.db.prepare('UPDATE connect_cursors SET cursor=? WHERE id=?').run(row.id,hook.id);}this.db.exec('COMMIT');}catch(error){this.db.exec('ROLLBACK');throw error;}}
   const delivery=this.db.prepare("SELECT d.*,n.state,n.title,n.at,n.job_id FROM connect_deliveries d JOIN notifications n ON n.id=d.event_id WHERE hook_id=? AND event_id>? AND status IN ('pending','retry') AND next_at<=? ORDER BY event_id LIMIT 1").get(hook.id,hook.startAfter||0,this.clock());
   if(!delivery)continue;if(!this.matchesTags(hook,delivery.job_id)){this.db.prepare("UPDATE connect_deliveries SET status='cancelled',updated_at=? WHERE hook_id=? AND event_id=?").run(this.clock(),hook.id,delivery.event_id);continue;}const attempts=delivery.attempts+1;let status='sent';
   try{await this.send(hook,{schemaVersion:1,application:'Magarr',id:hook.id+':'+delivery.event_id,event:delivery.state,title:delivery.title,at:delivery.at});}catch{status=attempts>=5?'failed':'retry';}
   this.db.prepare('UPDATE connect_deliveries SET status=?,attempts=?,next_at=?,updated_at=? WHERE hook_id=? AND event_id=?').run(status,attempts,this.clock()+Math.min(3600000,60000*2**(attempts-1)),this.clock(),hook.id,delivery.event_id);
  }
 }
 start(){if(this.timer)return;this.stopped=false;this.timer=setInterval(()=>this.tick().catch(()=>{}),30000);this.timer.unref();}
 async stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
 static async fromRoot(root,db,options={}){
  const directory=path.join(root,'runtime/connection-secrets'),filename=path.join(directory,'connect.json');let record;
  const checkPaths=async()=>{for(const target of [path.join(root,'runtime'),directory,filename])try{if((await lstat(target)).isSymbolicLink())throw Error('Linked Connect credential path');}catch(error){if(error.code!=='ENOENT')throw error;}};
  await checkPaths();
  try{record=JSON.parse(await readFile(filename,'utf8'));}catch(error){if(error.code!=='ENOENT')throw Error('Connect settings unavailable');}
  return new Connect({...options,db,record,persist:async record=>{
   await checkPaths();
   await mkdir(directory,{recursive:true,mode:0o700});
   if(process.platform==='win32')await promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/Protect-ConnectionSecrets.ps1')],{windowsHide:true,timeout:15000});
   const temporary=filename+'.'+randomUUID()+'.tmp';await writeFile(temporary,JSON.stringify(record),{flag:'wx',mode:0o600});await rename(temporary,filename);
  }});
 }
}
