import {openMegaDownload} from './mega-download.mjs';
import {pruneSources} from './source-records.mjs';
import path from 'node:path';
import {mkdir,lstat,realpath,open,link,unlink,rename} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {privateJson} from './private-json.mjs';
import {reserveCopySpace,sha256,isWithin} from './importer.mjs';
import {classifyDownload,resolveDownload} from './download-hosts.mjs';
import {pinnedRequest,transferReason} from './direct-download-network.mjs';
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const statusReasons={401:'host_access_denied',403:'host_access_denied',404:'host_file_not_found',410:'host_file_not_found',416:'host_range_rejected',429:'host_rate_limited',509:'host_quota_exceeded'};
export const hostStatusReason=status=>statusReasons[status]||(status>=500?'host_server_error':'host_download_failed');
// A login, quota or error page saved as issue.pdf is the usual way a direct link fails.
export function looksLikeWebPage(bytes){let start=bytes.length>=3&&bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf?3:0;while(start<bytes.length&&[9,10,13,32].includes(bytes[start]))start++;return start<bytes.length&&bytes[start]===0x3c;}
// Fixed internal messages only: anything carrying a path, host or system code stays generic.
export function inspectionReason(error){
 const code=typeof error?.code==='string'?error.code:'',message=typeof error?.message==='string'?error.message:'';
 if(/^[a-z_]+$/.test(code))return code;
 if(!code&&!error?.syscall&&/^[A-Za-z][A-Za-z' -]{2,79}$/.test(message))return message.toLowerCase().replace(/[^a-z]+/g,'_').replace(/^_+|_+$/g,'');
 return 'document_validation_failed';
}
export function transferValidator(headers){
 const tag=headers.etag;if(typeof tag==='string'&&tag.length<=512&&/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(tag))return {type:'etag',value:tag};
 const modified=headers['last-modified'],date=headers.date;
 if(typeof modified==='string'&&modified.length<=100&&typeof date==='string'&&Number.isFinite(Date.parse(modified))&&Date.parse(date)-Date.parse(modified)>=60000&&!/[\r\n]/.test(modified))return {type:'last-modified',value:modified};
 return null;
}
function sameValidator(a,b){return !!a&&!!b&&a.type===b.type&&a.value===b.value;}
async function prefixHash(filename,bytes){const file=await open(filename,'r'),hash=createHash('sha256'),buffer=Buffer.allocUnsafe(1048576);try{let position=0;while(position<bytes){const part=await file.read(buffer,0,Math.min(buffer.length,bytes-position),position);if(!part.bytesRead)throw fail('direct_partial_changed');hash.update(buffer.subarray(0,part.bytesRead));position+=part.bytesRead;}return hash;}finally{await file.close();}}
async function copyPrefix(source,destination,bytes){const input=await open(source,'r');let output;try{output=await open(destination,'wx',0o600);const buffer=Buffer.allocUnsafe(1048576);let position=0;while(position<bytes){const part=await input.read(buffer,0,Math.min(buffer.length,bytes-position),position);if(!part.bytesRead)throw fail('direct_partial_changed');await output.writeFile(buffer.subarray(0,part.bytesRead));position+=part.bytesRead;}}finally{await input.close();await output?.close();}}
export function directSettings(input={}){
 const enabled=input.enabled??false,maxFileMiB=input.maxFileMiB??512,minimumFreeSpaceMiB=input.minimumFreeSpaceMiB??1024,pixeldrainKey=input.pixeldrainKey??'';
 if(typeof enabled!=='boolean'||!Number.isInteger(maxFileMiB)||maxFileMiB<1||maxFileMiB>2048||!Number.isInteger(minimumFreeSpaceMiB)||minimumFreeSpaceMiB<128||minimumFreeSpaceMiB>1048576||typeof pixeldrainKey!=='string'||pixeldrainKey.length>512||/[\x00-\x20\x7f]/.test(pixeldrainKey))throw fail('invalid_direct_settings');
 return {enabled,maxFileMiB,minimumFreeSpaceMiB,pixeldrainKey};
}
export class DirectDownloads{
 constructor({root,jobs,metadata,importer,inspect,downloadRoot,record={revision:0,...directSettings()},persist=async()=>{},request=pinnedRequest,megaDownload=openMegaDownload,linkFile=link}){Object.assign(this,{root,jobs,metadata,importer,inspect,downloadRoot,record,persist,request,megaDownload,linkFile});this.record={...record,...directSettings(record)};if(!Number.isSafeInteger(record.revision)||record.revision<0)throw fail('invalid_direct_settings');this.active=null;}
 static async fromRoot({root,...options}){const file=privateJson(root,'direct-downloads.json');return new DirectDownloads({root,...options,record:await file.read(),persist:value=>file.write(value)});}
 status(){const {pixeldrainKey,...settings}=this.record;return {settings:{...settings,pixeldrainKeyConfigured:!!pixeldrainKey},providers:[{id:'https',available:true},{id:'pixeldrain',available:true},{id:'mediafire',available:true},{id:'mega',available:true,resumeSupported:false,verification:'full-file-mac'}],items:this.jobs.all().filter(job=>job.protocol==='direct'&&!job.removedFromList).map(job=>this.publicJob(job)),proxyMode:'Pinned public DNS connections; system/outbound proxy is not used.'};}
 publicJob(job){const {id,title,state,provider,receivedBytes,totalBytes,createdAt,workerError,sha256,importedJobId}=job;return {id,title,state,provider,receivedBytes,totalBytes,createdAt,workerError,sha256,importedJobId,issueId:job.issueId??null,canResume:['failed','cancelled'].includes(state)&&!!job.resume?.sha256,resumeBytes:job.resume?.bytes||0};}
 async save(input){if(this.saving)throw fail('direct_settings_busy',409);this.saving=true;try{if(input.expectedRevision!==this.record.revision)throw fail('revision_conflict',409);const record={revision:this.record.revision+1,...directSettings({...input,pixeldrainKey:input.clearPixeldrainKey?'':input.pixeldrainKey||this.record.pixeldrainKey})};await this.persist(record);this.record=record;return this.status();}finally{this.saving=false;}}
 async queue(input){if(this.queuing)throw fail('direct_queue_busy',409);this.queuing=true;try{return await this.queueOne(input);}finally{this.queuing=false;}}
 async queueOne({url,filename,issueId=null,confirmed=false}){
  if(!this.record.enabled)throw fail('direct_downloads_disabled');if(confirmed!==true)throw fail('direct_confirmation_required');
  if(typeof filename!=='string'||filename.length>180||!filename.match(/^[^\\/:*?"<>|\x00-\x1f]+\.(pdf|epub|cbz|cbr)$/i)||filename.startsWith('.')||filename.endsWith(' ')||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(filename))throw fail('invalid_download_filename');
  if(issueId!==null&&!this.metadata.get('issue',issueId))throw fail('invalid_catalogue_issue');
  const source=classifyDownload(url),fingerprint=createHash('sha256').update(source.url).digest('hex');
  const existing=this.jobs.all().find(job=>job.protocol==='direct'&&job.fingerprint===fingerprint&&!job.removedFromList&&!['failed','cancelled'].includes(job.state));if(existing)return {...this.publicJob(existing),alreadyQueued:true};
  if(this.jobs.all().filter(job=>job.protocol==='direct'&&['queued','downloading'].includes(job.state)).length>=100)throw fail('direct_queue_full',409);
  const id='direct-'+randomUUID(),secret=privateJson(this.root,'direct-sources.json');const sources=await secret.read()||{};sources[id]=source.url;await secret.write(pruneSources(sources,this.jobs,{keep:id}));
  const job={id,issueId,protocol:'direct',provider:source.provider,title:filename,filename,fingerprint,state:'queued',createdAt:new Date().toISOString(),receivedBytes:0};this.jobs.save(job,'Direct download queued by user; issue identity requires review before import');return this.publicJob(job);
 }
 async directory(){await mkdir(this.downloadRoot,{recursive:true});const base=await realpath(this.downloadRoot),target=path.join(base,'.magarr-direct');try{if((await lstat(target)).isSymbolicLink())throw fail('linked_download_directory');}catch(error){if(error.code!=='ENOENT')throw error;}await mkdir(target,{recursive:true});if(!isWithin(base,await realpath(target)))throw fail('unsafe_download_directory');return target;}
 async checkedPartial(job,folder){
  const record=job.resume;if(!record||!Number.isSafeInteger(record.bytes)||record.bytes<1||!record.validator||!sameValidator(record.validator,transferValidator(record.validator.type==='etag'?{etag:record.validator.value}:{'last-modified':record.validator.value,date:new Date(Date.parse(record.validator.value)+60000).toUTCString()}))||typeof record.relativePath!=='string'||!/^[-a-zA-Z0-9]+\.partial$/.test(path.basename(record.relativePath)))throw fail('direct_resume_unavailable',409);
  const file=path.resolve(this.downloadRoot,record.relativePath);if(path.dirname(file)!==folder||!path.basename(file).startsWith(job.id+'-'))throw fail('unsafe_resume_path');
  const info=await lstat(file);if(!info.isFile()||info.isSymbolicLink()||info.size<record.bytes||info.size>this.record.maxFileMiB*1048576||(await prefixHash(file,record.bytes)).digest('hex')!==record.sha256)throw fail('direct_partial_changed',409);return file;
 }
 async run(job){
  const controller=new AbortController();this.active={id:job.id,controller};let handle,response,release,partial,validator,progressHash,partialCreated=false,timedOut=false,webPage=false;const timeout=setTimeout(()=>{timedOut=true;controller.abort();},this.timeLimitMs??30*60*1000);timeout.unref();
  try{
   const folder=await this.directory(),attempt=randomUUID(),destination=path.join(folder,job.id+'-'+attempt+'-'+job.filename);partial=path.join(folder,job.id+'-'+attempt+'.partial');
   const limit=this.record.maxFileMiB*1048576;try{release=await reserveCopySpace(folder,limit,this.record.minimumFreeSpaceMiB);}catch(error){throw error?.message==='insufficient-library-space'?fail('insufficient_download_space'):error;}
   const checkpoint=job.resumeRequested?structuredClone(job.resume):null,previous=checkpoint?await this.checkedPartial(job,folder):null;
   if(checkpoint?.bytes>=limit)throw fail('direct_size_limit');
   const sources=await privateJson(this.root,'direct-sources.json').read(),source=sources?.[job.id];if(!source)throw fail('direct_source_missing');
   job.state='downloading';job.receivedBytes=0;delete job.workerError;this.jobs.save(job,checkpoint?'Validating resumable direct transfer':'Starting bounded direct transfer');
   if(classifyDownload(source).provider==='mega'){if(checkpoint)throw fail('mega_resume_unsupported');const transfer=await this.megaDownload(source,{signal:controller.signal,maxBytes:limit});response=transfer.stream;response.statusCode=200;response.headers={'content-length':String(transfer.size)};}else{
   const resolved=await resolveDownload(source,{request:this.request,pixeldrainKey:this.record.pixeldrainKey,signal:controller.signal});
   response=await this.request(resolved.url,{headers:{...resolved.headers,'Accept-Encoding':'identity',...(checkpoint?{Range:'bytes='+checkpoint.bytes+'-','If-Range':checkpoint.validator.value}:{})},signal:controller.signal});
   }
   if(![200,206].includes(response.statusCode))throw fail(hostStatusReason(response.statusCode));
   if(/^\s*(text\/html|application\/xhtml\+xml)\b/i.test(String(response.headers['content-type']||'')))throw fail('host_returned_web_page');
   if(response.headers['content-encoding']&&response.headers['content-encoding']!=='identity')throw fail('encoded_download_rejected');
   const length=response.headers['content-length'],contentLength=length===undefined?null:Number(length);if(contentLength!==null&&(!Number.isSafeInteger(contentLength)||contentLength<1||contentLength>limit))throw fail('direct_size_limit');
   validator=transferValidator(response.headers);
   if(response.statusCode===206){
    const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers['content-range']||'');
    if(!checkpoint||!match||!sameValidator(validator,checkpoint.validator))throw fail('invalid_resume_response');
    const [offset,last,total]=match.slice(1).map(Number);if(![offset,last,total].every(Number.isSafeInteger)||offset!==checkpoint.bytes||last!==total-1||total<=offset||total>limit||checkpoint.totalBytes!==null&&checkpoint.totalBytes!==undefined&&total!==checkpoint.totalBytes||contentLength!==null&&contentLength!==total-offset)throw fail('invalid_resume_range');
    await copyPrefix(previous,partial,checkpoint.bytes);partialCreated=true;if(await sha256(partial)!==checkpoint.sha256)throw fail('direct_partial_changed');handle=await open(partial,'a');job.receivedBytes=offset;job.totalBytes=total;
   }else{job.totalBytes=contentLength;handle=await open(partial,'wx',0o600);partialCreated=true;if(checkpoint)this.jobs.save(job,'Host changed or ignored range; starting a separate complete attempt and retaining the previous partial');}
   progressHash=job.receivedBytes?await prefixHash(partial,job.receivedBytes):createHash('sha256');delete job.resumeRequested;delete job.resume;this.jobs.save(job,'Receiving direct document bytes');let saved=Date.now(),head=job.receivedBytes?null:Buffer.alloc(0);
   for await(const chunk of response){if(controller.signal.aborted)throw fail('direct_cancelled');if(job.receivedBytes+chunk.length>limit||job.totalBytes!==null&&job.receivedBytes+chunk.length>job.totalBytes)throw fail('direct_size_limit');await handle.writeFile(chunk);progressHash.update(chunk);job.receivedBytes+=chunk.length;if(head){head=Buffer.concat([head,chunk.subarray(0,64-head.length)]);if(looksLikeWebPage(head)){webPage=true;throw fail('host_returned_web_page');}if(head.length>=64)head=null;}if(Date.now()-saved>1000){if(validator)job.resume={relativePath:path.relative(this.downloadRoot,partial),bytes:job.receivedBytes,sha256:progressHash.copy().digest('hex'),validator,totalBytes:job.totalBytes};this.jobs.save(job);saved=Date.now();}}
   await handle.close();handle=null;if(controller.signal.aborted)throw fail('direct_cancelled');if(job.totalBytes!==null&&job.receivedBytes!==job.totalBytes||!job.receivedBytes)throw fail('incomplete_download');
   delete job.resume;
   // Hard links are refused by some network shares and FAT volumes; the attempt name is unique, so a rename cannot replace anything.
   try{await this.linkFile(partial,destination);await unlink(partial);}catch(error){if(!['EPERM','ENOTSUP','ENOSYS','EINVAL','EXDEV','UNKNOWN','EOPNOTSUPP','EACCES'].includes(error.code))throw error;let exists=true;try{await lstat(destination);}catch(missing){if(missing.code!=='ENOENT')throw missing;exists=false;}if(exists)throw error;await rename(partial,destination);}
   partialCreated=false;job.relativePath=path.relative(this.downloadRoot,destination);try{await this.inspect(destination);}catch(error){throw fail(inspectionReason(error));}job.sha256=await sha256(destination);if(controller.signal.aborted)throw fail('direct_cancelled');job.state='awaiting-review';this.jobs.save(job,'Downloaded and validated; explicit issue confirmation required; original retained');
  }catch(error){
   await handle?.close().catch(()=>{});handle=null;
   if(partialCreated&&validator&&!webPage){try{const info=await lstat(partial);if(info.isFile()&&!info.isSymbolicLink()&&info.size>0&&info.size<this.record.maxFileMiB*1048576&&(job.totalBytes===null||info.size<job.totalBytes))job.resume={relativePath:path.relative(this.downloadRoot,partial),bytes:info.size,sha256:await sha256(partial),validator,totalBytes:job.totalBytes};}catch{}}
   const cancelled=controller.signal.aborted&&!timedOut;delete job.resumeRequested;job.state=cancelled?'cancelled':'failed';job.workerError=cancelled?'direct_cancelled':timedOut?'direct_time_limit':transferReason(error);this.jobs.save(job,'Direct transfer stopped; retained data can resume only with a verified checkpoint and unchanged remote validator');
  }finally{response?.destroy();await handle?.close().catch(()=>{});release?.();clearTimeout(timeout);this.active=null;}
 }

 cancel(id){const job=this.jobs.get(id);if(job?.protocol!=='direct'||!['queued','downloading'].includes(job.state))throw fail('invalid_direct_state',409);if(this.active?.id===id)this.active.controller.abort();else{job.state='cancelled';this.jobs.save(job,'Cancelled queued transfer');}return {id,state:'cancelled'};}
 // Takes a finished row off the list. The job record, the downloaded file and any partial file all stay where they are.
 remove(id){const job=this.jobs.get(id);if(job?.protocol!=='direct'||job.removedFromList||!['completed','failed','cancelled','awaiting-review'].includes(job.state)||this.active?.id===id)throw fail('invalid_direct_state',409);job.removedFromList=true;this.jobs.save(job,'Removed from the direct download list by user; downloaded and partial files retained');return {id,removed:true};}
 retry(id){if(!this.record.enabled)throw fail('direct_downloads_disabled');const job=this.jobs.get(id);if(job?.protocol!=='direct'||job.removedFromList||!['failed','cancelled'].includes(job.state)||this.active?.id===id)throw fail('invalid_direct_state',409);job.state='queued';delete job.workerError;delete job.resumeRequested;this.jobs.save(job,'User retried direct download; previous partial files preserved');return this.publicJob(job);}
 async resume(id){if(!this.record.enabled)throw fail('direct_downloads_disabled');if(this.resuming)throw fail('direct_resume_busy',409);this.resuming=true;try{const job=this.jobs.get(id);if(job?.protocol!=='direct'||!['failed','cancelled'].includes(job.state)||this.active?.id===id)throw fail('invalid_direct_state',409);await this.checkedPartial(job,await this.directory());const current=this.jobs.get(id);if(current.state!==job.state)throw fail('invalid_direct_state',409);job.resumeRequested=true;job.state='queued';delete job.workerError;this.jobs.save(job,'User requested verified Range/If-Range resume; original partial retained');return this.publicJob(job);}finally{this.resuming=false;}}
 async import(input){if(this.importing)throw fail('direct_import_busy',409);this.importing=true;try{return await this.importOne(input);}finally{this.importing=false;}}
 async importOne({id,issueId,confirmed}){const job=this.jobs.get(id);if(job?.protocol!=='direct'||job.state!=='awaiting-review'||confirmed!==true)throw fail('direct_import_review_required');if(await sha256(path.join(this.downloadRoot,job.relativePath))!==job.sha256)throw fail('download_changed_since_inspection');const result=await this.importer.import({relativePath:job.relativePath,issueId,confirmed:true});job.state='completed';job.importedJobId=result.id;this.jobs.save(job,'Explicit identity accepted; verified copy imported; downloaded source retained');return result;}
 // With no transfer running, a job still marked as downloading lost its worker: after a restart, or when a full disk refused its last save.
 reconcile(jobs=this.jobs.all()){if(this.active)return;for(const job of jobs)if(job.protocol==='direct'&&job.state==='downloading'){job.state='failed';job.workerError='interrupted_transfer';this.jobs.save(job,'Interrupted transfer retained; explicit retry required');}}
 start(){if(this.timer)return;this.reconcile();this.timer=setInterval(()=>{if(!this.record.enabled||this.active)return;try{const jobs=this.jobs.all();this.reconcile(jobs);const job=jobs.find(job=>job.protocol==='direct'&&job.state==='queued');if(job)this.running=this.run(job).catch(()=>{});}catch{/* the job database is unavailable; asked again in a second */}},1000);this.timer.unref();}
 async stop(){clearInterval(this.timer);this.timer=null;this.active?.controller.abort();await this.running;}
}
