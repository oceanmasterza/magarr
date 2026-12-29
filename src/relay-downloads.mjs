import {EmbeddedRelay} from './embedded-relay.mjs';
import path from 'node:path';
import {mkdir,rename,stat,realpath,statfs} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {privateJson} from './private-json.mjs';
import {sha256} from './importer.mjs';
import {unpackRelayDocument} from './relay-archives.mjs';
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
// A definite answer that Relay does not hold the job, as opposed to Relay being unreachable. Polling it again cannot succeed.
const relayJobGone=error=>error?.code==='relay_unknown_job'||error?.code==='relay_http_404';
// The document path comes partly from the stored job record, so it is resolved and kept inside the job's folder.
async function ownDocument(folder,file){const base=await realpath(folder),resolved=await realpath(file),relative=path.relative(base,resolved);if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw fail('relay_document_outside_job');return resolved;}
export class RelayDownloads {
 constructor({directory,jobs,metadata,importer,inspect,downloadRoot,record={},persist=async()=>{},fetchImpl=fetch,freeSpace=async folder=>{const space=await statfs(folder);return space.bavail*space.bsize;},reserveBytes=128*1048576}){Object.assign(this,{directory,jobs,metadata,importer,inspect,downloadRoot,persist,fetchImpl,freeSpace,reserveBytes});this.record={enabled:true,url:'http://127.0.0.1:8788',apiKey:'',mode:record?.apiKey?'external':'integrated',...record};}
 static async fromRoot({root,...options}){const file=privateJson(root,'relay-downloads.json');return new RelayDownloads({...options,directory:path.join(root,"runtime","relay-plugin"),downloadRoot:path.join(root,'relay-downloads'),record:await file.read(),persist:r=>file.write(r)});}
 locks=new Map();
 // Copies run one at a time behind the poll loop, so a large file does not stop other jobs from reporting progress.
 copies=new Map();copyChain=Promise.resolve();polling=false;
 get running(){return this.polling||this.copies.size>0;}
 async exclusive(id,work){const previous=this.locks.get(id)||Promise.resolve();const pending=previous.catch(()=>{}).then(work);this.locks.set(id,pending);try{return await pending;}finally{if(this.locks.get(id)===pending)this.locks.delete(id);}}
 owns(job){return job?.protocol==='relay' && job.relayUrl===this.identity;}
 status(){const {apiKey,...settings}=this.record;return {settings:{...settings,hasApiKey:!!apiKey},items:this.jobs.all().filter(j=>this.owns(j)&&!j.removedFromList)};}
 get identity(){return this.record.mode==='integrated'?'integrated':this.record.url;}
 integrated(){
  if(!this.embedded)throw fail('relay_integrated_unavailable',409);
  return this.embedded;
 }
 async save(input){
  if(this.changing||this.running)throw fail('relay_busy',409);
  this.changing=true;
  try{
   const mode=input.mode??'external';
   if(!['integrated','external'].includes(mode))throw fail('invalid_relay_settings');
   if((mode!==this.record.mode || (mode==='external' && input.url && new URL(input.url).origin!==this.record.url))
    && this.jobs.all().some(j=>this.owns(j)&&['submitting','downloading','importing'].includes(j.state)))throw fail('relay_jobs_active',409);
   if(mode==='integrated'){
    const next={...this.record,mode,enabled:true};
    const created=this.timer&&!this.embedded?new EmbeddedRelay(this.directory):null;
    try{await this.persist(next);}catch(error){await created?.close();throw error;}
    this.record=next;
    if(created)this.embedded=created;
   }else{
    await this.saveExternal(input);
    if(this.embedded){await this.embedded.close();this.embedded=null;}
   }
   return this.status();
  }finally{this.changing=false;}
 }
 async saveExternal(input){if(this.running)throw fail('relay_busy',409);const url=new URL(input.url||this.record.url);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.protocol!=='http:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw fail('relay_local_url_required');if(typeof input.enabled!=='boolean')throw fail('invalid_relay_settings');const apiKey=input.apiKey||this.record.apiKey;if(typeof apiKey!=='string'||!apiKey||/[\r\n]/.test(apiKey))throw fail('relay_api_key_required');const record={mode:"external",enabled:input.enabled,url:url.origin,apiKey};await this.persist(record);this.record=record;return this.status();}
 async request(route,method='GET',value,key){if(this.record.mode==="integrated")return this.integrated().request(route,method,value,key);let response;try{response=await this.fetchImpl(this.record.url+'/api/v1'+route,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+this.record.apiKey,'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},...(value?{body:JSON.stringify(value)}:{})});}catch{throw fail('relay_unavailable',502);}if(!response.ok)throw Object.assign(fail('relay_http_'+response.status,502),{rejected:[400,404,409,422].includes(response.status)});return response.json();}
 async test(){const s=await this.request('/status');if(s.app!=='relay-xdcc')throw fail('invalid_relay_server');return {connected:true,version:s.version,networks:s.networks};}
 async queue(input){if(this.changing)throw fail("relay_busy",409);if(!this.record.enabled)throw fail('relay_disabled');
  // Every field is checked before the catalogue or the job store is touched, each with its own code.
  if(!input||typeof input!=='object'||Array.isArray(input))throw fail('invalid_relay_request');
  if(typeof input.issueId!=='string'||!input.issueId||input.issueId.length>200)throw fail('relay_issue_required');
  if(typeof input.networkId!=='string'||!input.networkId||input.networkId.length>200)throw fail('relay_network_required');
  // A search result is a channel request ("!bot filename") instead of an XDCC pack. Only the integrated engine can say it.
  let trigger=null,bot=input.bot;
  if(input.trigger!==undefined){
   const match=input.trigger&&typeof input.trigger==='object'&&typeof input.trigger.channel==='string'&&/^[#&+!][^ ,:\x00-\x1f]{1,99}$/.test(input.trigger.channel)&&typeof input.trigger.text==='string'&&input.trigger.text.length<=380&&!/[\x00-\x1f\x7f]/.test(input.trigger.text)?/^!([\w\[\]{}^`|\\-]{1,64}) .+$/.exec(input.trigger.text):null;
   if(!match||input.pack!==undefined&&input.pack!==null&&input.pack!=='')throw fail('relay_trigger_invalid');
   if(this.record.mode!=='integrated')throw fail('relay_trigger_requires_integrated');
   trigger={channel:input.trigger.channel,text:input.trigger.text};bot??=match[1];
  }
  if(typeof bot!=='string'||bot.length>64||!/^[\w\[\]{}^`|\\-]+$/.test(bot))throw fail('relay_bot_required');
  if(!trigger&&(!Number.isSafeInteger(input.pack)||input.pack<1))throw fail('relay_pack_required');
  if(typeof input.filename!=='string'||! /^[^\\/:*?"<>|\x00-\x1f]+\.(pdf|epub|cbz|cbr|tar|zip|rar)$/i.test(input.filename)||input.filename.length>180)throw fail('invalid_relay_filename');
  if(!this.metadata.get('issue',input.issueId))throw fail('relay_issue_required');
  const maxBytes=input.maxBytes??512*1048576,priority=input.priority??0;if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>2*1024**3||!Number.isInteger(priority)||priority<0||priority>100)throw fail('invalid_relay_limits');
  const spec=trigger?{networkId:input.networkId,bot,filename:input.filename,maxBytes,priority,category:'magarr',trigger}:{networkId:input.networkId,bot,pack:input.pack,filename:input.filename,maxBytes,priority,category:'magarr'};
  const fingerprint=createHash('sha256').update(JSON.stringify([this.identity,input.issueId,spec])).digest('hex');const existing=this.jobs.all().find(j=>j.protocol==='relay'&&j.fingerprint===fingerprint&&!j.removedFromList);if(existing)return existing;
  const job={id:'relay-'+randomUUID(),protocol:'relay',title:input.filename,filename:input.filename,issueId:input.issueId,spec,fingerprint,relayUrl:this.identity,state:'submitting',receivedBytes:0,createdAt:new Date().toISOString()};this.jobs.save(job,'Queued for Relay; automatic verified copy import to the selected issue');return job;
 }
 async action(id,action){return this.exclusive(id,()=>this.performAction(id,action));}
 // Takes a download that is not running off the list, also one of a Relay server that is no longer the saved one.
 // Nothing is asked of Relay and no file is touched: the job record, its history, Relay's original and any copy stay.
 // An import that needed attention is dismissed, so its issue is searched for again.
 async remove(id){return this.exclusive(id,()=>{
  const job=this.jobs.get(id);if(job?.protocol!=='relay'||job.removedFromList||!['completed','failed','cancelled','attention'].includes(job.state)||this.copies.has(id))throw fail('relay_job_not_removable',409);
  if(job.state==='attention'){job.state='cancelled';delete job.workerError;delete job.workerMessage;}
  job.removedFromList=true;this.jobs.save(job,'Removed from the Relay download list by user; Relay original and downloaded files retained');return {id,removed:true};
 });}
 async performAction(id,action){const job=this.jobs.get(id);if(!this.owns(job)||job.removedFromList||!['pause','resume','cancel','retry'].includes(action))throw fail('invalid_relay_action');if(['completed','importing'].includes(job.state))throw fail('invalid_relay_state',409);if(!job.relayId)return this.actUnsent(job,action);if(job.relayUrl!==this.identity)throw fail('relay_server_changed',409);
  // Relay has finished its part and refuses to cancel a completed file, so dismissing a failed import is local.
  if(job.state==='attention'&&action==='cancel'){job.state='cancelled';delete job.workerError;delete job.workerMessage;this.jobs.save(job,'Import dismissed in Magarr; Relay original retained');return job;}
  try{
   if(['retry','resume'].includes(action)){const remote=await this.request('/jobs/'+job.relayId);if(remote.state==='completed'){job.state='downloading';delete job.workerError;delete job.workerMessage;this.jobs.save(job,'Relay already completed; retrying verified import');return job;}}if(job.state==='attention'&&action==='retry'){job.state='downloading';delete job.workerError;this.jobs.save(job);return job;}await this.request('/jobs/'+job.relayId+'/'+action,'POST',{});
  }catch(error){
   // Relay no longer has the job (its data was reset or the job was removed there): cancel is local, retry submits it again.
   if(!relayJobGone(error)||action==='pause')throw error;
   delete job.relayId;job.state=action==='cancel'?'cancelled':'submitting';delete job.workerError;delete job.workerMessage;this.jobs.save(job,action==='cancel'?'Relay no longer has this job; cancelled in Magarr':'Relay no longer has this job; submitting it again');return job;
  }
  job.state=action==='pause'?'paused':action==='cancel'?'cancelled':'downloading';delete job.workerError;this.jobs.save(job);return job;}
 // Relay never confirmed this request, so cancel and retry are local. Retry reuses the same idempotency key.
 actUnsent(job,action){
  if(action==='cancel'&&['submitting','failed'].includes(job.state))job.state='cancelled';
  else if(action==='retry'&&['failed','cancelled'].includes(job.state))job.state='submitting';
  else throw fail('relay_submission_pending',409);
  delete job.workerError;delete job.workerMessage;this.jobs.save(job,action==='cancel'?'Unconfirmed Relay request cancelled in Magarr':'Relay request will be submitted again');return job;
 }
 async reconcile(job){if(job.relayUrl!==this.identity)throw fail('relay_server_changed');if(!job.relayId){const r=await this.request('/jobs','POST',job.spec,job.id);job.relayId=r.id;job.state='downloading';this.jobs.save(job);}
  const r=await this.request('/jobs/'+job.relayId);if(r.expectedFilename!==job.filename||r.category!=='magarr')throw fail('relay_job_mismatch');Object.assign(job,{relayState:r.state,receivedBytes:r.bytes,totalBytes:r.size,speed:r.speed,eta:r.eta,remoteStatus:r.remoteStatus||null});delete job.workerError;delete job.workerMessage;
  if(r.state!=='completed'){job.state=['failed','cancelled','paused'].includes(r.state)?r.state:'downloading';if(r.error)job.workerError=r.error;this.jobs.save(job);return;}
  if(r.filename!==job.filename||r.size>job.spec.maxBytes||! /^[a-f0-9]{64}$/.test(r.sha256))throw fail('relay_completion_invalid');
  job.state='importing';this.jobs.save(job);return r;
 }
 async copyAndImport(job,r){const folder=path.join(this.downloadRoot,'.magarr-relay',job.id);await mkdir(folder,{recursive:true});const file=path.join(folder,job.filename);
  let valid=false;try{valid=(await stat(file)).size===r.size&&await sha256(file)===r.sha256;}catch(e){if(e.code!=='ENOENT')throw e;}
  if(!valid){if(await this.freeSpace(folder)<r.size+this.reserveBytes)throw fail('relay_insufficient_space',507);const response=this.embedded?this.embedded.file(job.relayId):await this.fetchImpl(this.record.url+'/api/v1/jobs/'+job.relayId+'/file',{redirect:'error',signal:AbortSignal.timeout(300000),headers:{Authorization:'Bearer '+this.record.apiKey}});if(!response.ok||!response.body)throw fail('relay_file_unavailable');let size=0;const hash=createHash('sha256');const check=new Transform({transform(chunk,_,done){size+=chunk.length;if(size>r.size)return done(fail('relay_file_size_mismatch'));hash.update(chunk);done(null,chunk);}});await pipeline(response.body,check,createWriteStream(file+'.partial',{flags:'w'}));if(size!==r.size||hash.digest('hex')!==r.sha256)throw fail('relay_file_hash_mismatch');await rename(file+'.partial',file);}
  let document=file;if(/\.(tar|zip|rar)$/i.test(file)){if(job.documentPath){document=path.join(this.downloadRoot,job.documentPath);if(await sha256(document)!==job.documentSha256)throw fail('relay_document_changed');}else{const unpacked=await unpackRelayDocument(file);document=unpacked.file;job.documentPath=path.relative(this.downloadRoot,document);job.documentSha256=await sha256(document);job.archiveEntries=unpacked.entries;this.jobs.save(job);}}
  // Only this job's own folder is handed over, and the importer accepts it only inside a download folder
  // registered at start-up (ManualImporter.resolveRegisteredSource). Test importers may lack the second check.
  document=await ownDocument(folder,document);
  if(typeof this.importer.resolveRegisteredSource==='function')document=await this.importer.resolveRegisteredSource(document);
  await this.inspect(document);const result=await this.importer.import({issueId:job.issueId,relativePath:document,confirmed:true});job.state='completed';job.sha256=r.sha256;job.documentSha256=result.sha256;job.importedJobId=result.id;job.completedAt=new Date().toISOString();job.speed=0;job.eta=0;this.jobs.save(job,'Imported verified magazine copy; Relay original retained');
 }
 fault(job,e){job.workerError=e.code||'relay_import_failed';job.workerMessage=String(e.message||job.workerError).slice(0,400);if(job.state==='importing'||['relay_job_mismatch','relay_completion_invalid'].includes(e.code))job.state='attention';else if((e.rejected&&!job.relayId)||relayJobGone(e))job.state='failed';this.jobs.save(job);}
 beginCopy(id,r){
  const work=this.copyChain.then(()=>this.exclusive(id,async()=>{const job=this.jobs.get(id);if(job?.state!=='importing')return;try{await this.copyAndImport(job,r);}catch(e){this.fault(job,e);}})).finally(()=>this.copies.delete(id));
  this.copies.set(id,work);this.copyChain=work.catch(()=>{});
 }
 // Polls every active job, hands finished ones to the copy queue, then waits for the copies. A tick that arrives
 // while a copy is running still polls, so progress and errors of the other jobs stay current.
 async tick(){
  if(this.changing||!this.record.enabled)return;
  if(!this.polling){this.polling=true;try{
   for(const candidate of this.jobs.all().filter(j=>this.owns(j)&&['submitting','downloading','importing'].includes(j.state))){
    if(this.copies.has(candidate.id))continue;
    await this.exclusive(candidate.id,async()=>{const job=this.jobs.get(candidate.id);if(!['submitting','downloading','importing'].includes(job.state)||this.copies.has(job.id))return;try{const finished=await this.reconcile(job);if(finished)this.beginCopy(job.id,finished);}catch(e){this.fault(job,e);}});
   }
  }finally{this.polling=false;}}
  await Promise.all([...this.copies.values()]);
 }
 start(){if(this.timer)return;if(this.record.mode==='integrated')this.embedded=new EmbeddedRelay(this.directory);this.timer=setInterval(()=>{this.pending=this.tick();},1000);this.timer.unref();}
 async stop(){clearInterval(this.timer);this.timer=null;while(this.running||this.changing)await new Promise(r=>setTimeout(r,50));if(this.embedded){await this.embedded.close();this.embedded=null;}}
}
