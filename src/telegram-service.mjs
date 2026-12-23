import path from 'node:path';
import {mkdir,realpath,stat,link,unlink,open,copyFile,constants} from 'node:fs/promises';
import {telegramNameMatches} from './telegram-store.mjs';
import {randomUUID} from 'node:crypto';
import {sha256,isWithin} from './importer.mjs';
import {TelegramPublicSearch} from './telegram-public-search.mjs';
const error=(code,status=400)=>Object.assign(new Error(code),{code,status});
// A long name is shortened in its stem, never its extension: the importer recognises a file by it.
const safeName=name=>{const clean=String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,''),found=/\.[A-Za-z0-9]{1,12}$/.exec(clean),extension=found&&found.index>0?found[0]:'';const stem=clean.slice(0,clean.length-extension.length).slice(0,110-extension.length).replace(/[. ]+$/g,'');return ((/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem.split('.')[0].trim())?'file '+stem:stem)+extension)||'media';};
// Publish a finished partial under its final name without ever replacing a file that is already there.
// Hard links are atomic; folders that do not support them (some network shares) get an exclusive copy.
export async function publishExclusive(partial,destination,linker=link){
 try{await linker(partial,destination);}
 catch(failure){
  if(failure?.code==='EEXIST')throw failure;
  try{await copyFile(partial,destination,constants.COPYFILE_EXCL);}
  catch(copyFailure){if(copyFailure?.code!=='EEXIST')await unlink(destination).catch(()=>{});throw copyFailure;}
 }
 await unlink(partial);
}
const importable=name=>/\.(pdf|epub|cbz|cbr)$/i.test(String(name));
const partialName=/^\.magarr-telegram-[0-9a-f-]{36}\.partial$/;
// Failures that another attempt cannot fix; the job waits for the user instead of retrying.
const terminal=['telegram_protected_content','telegram_media_changed','telegram_media_unavailable','telegram_destination_exists','telegram_unsafe_destination','telegram_type_mismatch','telegram_empty_file','telegram_channel_not_found','telegram_channel_private','telegram_invalid_api_credentials'];
// Telegram cannot be reached at all. That says nothing about this channel or file, so it is never a reason to give up on it.
const outage=code=>['telegram_connection_failed','telegram_timeout'].includes(code);
// Attempts lost to an outage lengthen the wait but do not count against the first other failure after it.
const attempt=(count,previous,code)=>(outage(previous)&&!outage(code)?0:count||0)+1;
const zip=bytes=>bytes.length>=4&&bytes[0]===0x50&&bytes[1]===0x4b&&bytes[2]===3&&bytes[3]===4;
const rar=bytes=>bytes.subarray(0,6).toString('latin1')==='Rar!\x1a\x07';
const signatures={pdf:bytes=>bytes.includes('%PDF-'),epub:zip,cbz:zip,zip,cbr:rar,rar};
// A file whose name promises a magazine format must begin like one; other names are not judged.
export async function telegramTypeMatches(filename,name){
 const check=signatures[path.extname(String(name)).slice(1).toLowerCase()];if(!check)return true;
 const handle=await open(filename,'r');
 try{const {bytesRead,buffer}=await handle.read(Buffer.alloc(1024),0,1024,0);return check(buffer.subarray(0,bytesRead));}finally{await handle.close();}
}
const retryDelay=(failure,attempts)=>Math.max(30,Number.isSafeInteger(failure.retryAfter)&&failure.retryAfter>0&&failure.retryAfter<=2147483647?failure.retryAfter:Math.min(3600,30*2**attempts))*1000;
export class TelegramService{
 constructor({store,bridge,clock=Date.now,onDownloaded=null}){Object.assign(this,{store,bridge,clock,onDownloaded});this.credentialsRejected=false;this.publicSearch=store.magazinesOnly?null:new TelegramPublicSearch({store,bridge,clock});this.running=null;this.activeJob=null;this.authState='not-checked';this.timer=null;}
 async status(){const credentials=await this.bridge.secrets();return {available:await this.bridge.available(),platform:process.platform,configured:!!credentials.apiId,apiId:credentials.apiId||null,authorized:this.authState==='authorized',authState:this.authState,codePending:!!credentials.phoneCodeHash,passwordRequired:!!credentials.passwordRequired,busy:!!this.bridge.active,activeJob:this.activeJob,credentialsRejected:this.credentialsRejected,settings:this.store.settings(),background:'Runs while the Magarr process is running, including when its browser tab is closed. Closing/stopping Magarr stops this worker.'};}
 async configureCredentials({apiId,apiHash}){
  if(!Number.isSafeInteger(apiId)||apiId<1||typeof apiHash!=='string'||!/^[a-f0-9]{32}$/i.test(apiHash))throw error('telegram_invalid_credentials');
  const previous=await this.bridge.secrets(),changed=!!previous.apiId&&(previous.apiId!==apiId||previous.apiHash!==apiHash);
  // Telegram refused the saved pair, so a mistyped ID or hash can be corrected; a working account is never switched.
  if(changed&&!this.credentialsRejected)throw error('telegram_existing_account_configuration',409);
  await this.bridge.saveSecrets(changed?{apiId,apiHash}:{...previous,apiId,apiHash});if(changed){this.credentialsRejected=false;this.authState='not-checked';}return {configured:true};
 }
 // Keep the sign-in state honest when Telegram reports a lost session or refused application credentials.
 note(failure){if(failure?.code==='telegram_login_required')this.authState='login-required';if(failure?.code==='telegram_invalid_api_credentials')this.credentialsRejected=true;return failure;}
 async auth(action,input={}){
  if(action==='check'){const result=await this.bridge.request('auth-status');this.authState=result.authorized?'authorized':'login-required';return {authorized:result.authorized};}
  const secrets=await this.bridge.secrets();
  if(action==='send-code'){
   if(typeof input.phone!=='string'||!/^\+[1-9]\d{6,14}$/.test(input.phone))throw error('telegram_invalid_phone');
   const result=await this.bridge.request('send-code',{phone:input.phone});
   await this.bridge.saveSecrets({...secrets,phone:input.phone,phoneCodeHash:result.phoneCodeHash||null,passwordRequired:false});this.authState=result.authorized?'authorized':'code-required';return {authorized:!!result.authorized,codeSent:!result.authorized};
  }
  if(action==='verify-code'){
   if(!secrets.phoneCodeHash||typeof input.code!=='string'||!/^\d{4,8}$/.test(input.code))throw error('telegram_invalid_code');
   const result=await this.bridge.request('verify-code',{phone:secrets.phone,phoneCodeHash:secrets.phoneCodeHash,code:input.code});
   await this.bridge.saveSecrets({...secrets,phoneCodeHash:result.authorized?null:secrets.phoneCodeHash,passwordRequired:!!result.passwordRequired});this.authState=result.authorized?'authorized':result.passwordRequired?'password-required':'login-required';return {authorized:!!result.authorized,passwordRequired:!!result.passwordRequired};
  }
  if(action==='verify-password'){
   if(!secrets.passwordRequired||typeof input.password!=='string'||!input.password||input.password.length>1000)throw error('telegram_invalid_password');
   const result=await this.bridge.request('verify-password',{password:input.password});await this.bridge.saveSecrets({...secrets,phoneCodeHash:null,passwordRequired:false});this.authState=result.authorized?'authorized':'login-required';return {authorized:!!result.authorized};
  }
  throw error('telegram_invalid_action');
 }
 async dialogs(token=''){
  if(this.store.magazinesOnly)throw error('telegram_magazines_only',403);
  this.dialogPages??=new Map();
  const cursor=this.dialogPages.get(token);
  if(token&&!cursor)throw error('telegram_dialog_cursor_expired');
  const {nextPage,...page}=await this.bridge.request('dialogs',cursor?{cursor}:{});
  if(nextPage){
   page.next=randomUUID();
   this.dialogPages.set(page.next,nextPage);
   if(this.dialogPages.size>64)this.dialogPages.delete(this.dialogPages.keys().next().value);
  }
  return page;
 }
 async addChannel({channel,magazineApproved}){
  if(this.store.magazinesOnly&&typeof channel==='string'&&/^-?\d+$/.test(channel)&&!/^-[1]00\d+$/.test(channel))throw error('telegram_channel_required');
  if(this.store.magazinesOnly&&magazineApproved!==true)throw error('telegram_approval_required',400);
  if(typeof channel!=='string'||!/^(@?[a-zA-Z][\w]{3,63}|-?\d{3,20}|https:\/\/t\.me\/[a-zA-Z][\w]{3,63})$/.test(channel))throw error('telegram_invalid_channel');
  channel=channel.replace('https://t.me/','@');const found=await this.bridge.request('resolve',{channel,broadcastOnly:this.store.magazinesOnly});
  if(!/^-?\d+$/.test(found.id))throw error('telegram_invalid_channel');
  if(this.store.channel(found.id))return this.store.channel(found.id);
  this.authState='authorized';return this.store.saveChannel({magazineApproved:magazineApproved===true,id:found.id,title:found.title,username:found.username||null,lastSeenId:found.latestId,historyOffset:0,historyComplete:false,historyScanning:false,autoDownload:false,types:['document'],nameFilter:'',nextSyncAt:0,failures:0,status:'ready'});
 }
 settings(input){const value=this.store.saveSettings(input);if(!value.enabled&&this.activeJob)this.controlJob(this.activeJob,'pause');return value;}
 async sync(id,history=false){
  const channel=this.store.channel(id);if(!channel)throw error('telegram_unknown_channel');
  if(history&&channel.historyComplete)return {indexed:0,complete:true};
  const result=await this.bridge.request(history?'history':'new',history?{channel:id,offsetId:channel.historyOffset}:{channel:id,minId:channel.lastSeenId});
  const current=this.store.channel(id);const indexed=this.store.upsertMediaPage(id,result.items);
  // Only advance a cursor after every discovered media record was durably stored.
  if(history)this.store.saveChannel({...current,historyOffset:result.nextOffset||current.historyOffset,historyComplete:result.complete,historyScanning:result.complete?false:current.historyScanning,status:'ready',failures:0,error:null});
  else{
   for(const item of indexed)if(this.store.settings().enabled&&current.autoDownload&&this.matches(item,current)&&!item.protected&&item.size<=this.store.settings().maxFileMiB*1048576)this.queue(item.id);
   this.store.saveChannel({...current,lastSeenId:result.lastSeenId,status:'ready',failures:0,error:null,nextSyncAt:this.clock()+(result.more?1000:this.store.settings().pollMinutes*60000)});
  }
  return {indexed:indexed.length,complete:history?result.complete:!result.more};
 }
 matches(item,channel){return (!channel.types.length||channel.types.includes(item.type))&&(!channel.nameFilter||telegramNameMatches(item.name,channel.nameFilter));}
 queue(id){
  const item=this.store.media(id);if(!item)throw error('telegram_unknown_media');
  if(this.store.magazinesOnly&&!this.store.channel(item.channelId))throw error('telegram_magazines_only',403);
  const processing=!!this.store.settings().enabled;
  const old=this.store.job(id);if(old)return {id,state:old.state,existing:true,processing};
  if(item.protected)throw error('telegram_protected_content');
  const settings=this.store.settings();if(item.size>settings.maxFileMiB*1048576)throw error('telegram_size_limit');
  const folder='channel-'+item.channelId.replace('-','n'),destination=path.join(settings.downloadRoot,folder,item.messageId+'-'+safeName(item.name));
  const job={id,channelId:item.channelId,messageId:item.messageId,name:item.name,size:item.size,type:item.type,state:'queued',bytes:0,attempts:0,createdAt:new Date(this.clock()).toISOString(),downloadRoot:settings.downloadRoot,destination,nextAttemptAt:0};this.store.saveJob(job);return {id,state:job.state,existing:false,processing};
 }
 controlJob(id,action){
  const job=this.store.job(id);if(!job)throw error('telegram_unknown_job');
  if(!['pause','resume','cancel','retry'].includes(action))throw error('telegram_invalid_action');
  if(job.state==='completed')return {id,state:job.state};
  if(['pause','cancel'].includes(action)){job.state=action==='pause'?'paused':'cancelled';this.store.saveJob(job);if(this.activeJob===id)this.bridge.cancel();}
  else{if(!['paused','cancelled','attention','retry'].includes(job.state))throw error('telegram_job_not_resumable',409);job.state='queued';job.attempts=0;job.nextAttemptAt=0;delete job.error;this.store.saveJob(job);}
  return {id,state:job.state};
 }
 async download(job){
  this.activeJob=job.id;this.store.saveJob({...job,state:'downloading'});
  try{
   await mkdir(job.downloadRoot,{recursive:true});const root=await realpath(job.downloadRoot);
   await mkdir(path.dirname(job.destination),{recursive:true});const parent=await realpath(path.dirname(job.destination));
   if(!isWithin(root,parent)||!isWithin(root,job.destination))throw error('telegram_unsafe_destination');
   let existing;try{existing=await stat(job.destination);}catch(e){if(e.code!=='ENOENT')throw e;}
   if(existing){if(job.sha256&&await sha256(job.destination)===job.sha256){this.store.saveJob({...job,state:'completed',bytes:job.size});return;}throw error('telegram_destination_exists');}
   // Continue Magarr's own retained partial when it is still a prefix of this file; otherwise start a new one.
   let partial=null,offset=0;
   if(typeof job.partial==='string'&&path.dirname(job.partial)===parent&&partialName.test(path.basename(job.partial))){
    try{const held=await stat(job.partial);if(held.isFile()&&held.size<=job.size){partial=job.partial;offset=held.size;}}catch(e){if(e.code!=='ENOENT')throw e;}
   }
   if(!partial)partial=path.join(parent,'.magarr-telegram-'+randomUUID()+'.partial');
   const started=this.store.job(job.id);if(started.state!=='downloading')return;
   this.store.saveJob({...started,partial,bytes:offset});
   if(!(offset>0&&offset===job.size))await this.bridge.request('download',{channel:job.channelId,messageId:job.messageId,expectedSize:job.size,destination:partial,resume:offset>0},progress=>{
    const current=this.store.job(job.id);if(current.state==='downloading')this.store.saveJob({...current,bytes:Math.max(0,Math.min(job.size,Number(progress.bytes)||0))});
   });
   const actual=await stat(partial);if(actual.size!==job.size)throw error('telegram_size_mismatch');
   if(!actual.size)throw error('telegram_empty_file');
   if(!await telegramTypeMatches(partial,job.name))throw error('telegram_type_mismatch');
   const hash=await sha256(partial);
   const current=this.store.job(job.id);if(current.state!=='downloading')return;
   // Persist content identity before publishing the final name, so restart can reconcile it.
   this.store.saveJob({...current,sha256:hash});await publishExclusive(partial,job.destination);
   const finalState=this.store.job(job.id);this.store.saveJob({...finalState,state:finalState.state==='downloading'?'completed':finalState.state,bytes:actual.size,completedAt:new Date(this.clock()).toISOString(),partial:null,error:null});
   const published=this.store.job(job.id);
   if(published.state==='completed'&&this.onDownloaded&&importable(published.destination)){
    // The verified copy is offered to the import queue; a refusal there never undoes the download.
    let handoff='queued';
    try{await this.onDownloaded({id:published.id,channelId:published.channelId,messageId:published.messageId,name:published.name,type:published.type,size:actual.size,sha256:hash,path:published.destination});}catch{handoff='failed';}
    this.store.saveJob({...this.store.job(job.id),handoff});
   }
  }catch(e){this.note(e);
   const current=this.store.job(job.id);if(current.state==='downloading'){
    const code=/^telegram_[a-z_]+$/.test(e.code||'')?e.code:'telegram_download_failed',attempts=attempt(current.attempts,current.error,code);
    this.store.saveJob({...current,state:attempts>=5&&!outage(code)||terminal.includes(code)?'attention':'retry',attempts,error:code,nextAttemptAt:this.clock()+retryDelay(e,attempts)});
   }
  }finally{this.activeJob=null;}
 }
 tick(){if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
 async run(){
  if(this.bridge.pending||this.bridge.active||!await this.bridge.available())return;
  const settings=this.store.settings(),secrets=await this.bridge.secrets();if(!secrets.apiId)return;
  const job=settings.enabled?this.store.runnable(this.clock()):null;
  if(job&&this.lastWork!=='download'){await this.download(job);this.lastWork='download';return;}
  const ready=this.store.channels().filter(c=>!c.nextRetryAt||c.nextRetryAt<=this.clock());
  const due=ready.filter(c=>settings.enabled&&c.autoDownload&&c.nextSyncAt<=this.clock()).sort((a,b)=>a.nextSyncAt-b.nextSyncAt);
  const histories=ready.filter(c=>(!this.store.magazinesOnly||this.clock()>=(this.nextHistoryAt||0))&&c.historyScanning&&!c.historyComplete).sort((a,b)=>(a.lastHistoryAt||0)-(b.lastHistoryAt||0));
  const useHistory=histories.length&&(!due.length||this.lastWork==='new');const channel=useHistory?histories[0]:due[0];if(!channel){if(job){await this.download(job);this.lastWork='download';}return;}
  if(useHistory&&this.store.magazinesOnly)this.nextHistoryAt=this.clock()+15000;
  try{await this.sync(channel.id,!!useHistory);this.lastWork=useHistory?'history':'new';if(useHistory)this.store.saveChannel({...this.store.channel(channel.id),lastHistoryAt:this.clock()});}
  catch(e){this.note(e);const current=this.store.channel(channel.id),code=/^telegram_[a-z_]+$/.test(e.code||'')?e.code:'telegram_sync_failed',failures=attempt(current.failures,current.error,code),stopped=failures>=5&&!outage(code);this.store.saveChannel({...current,failures,error:code,status:stopped?'attention':'retry',historyScanning:stopped?false:current.historyScanning,autoDownload:stopped?false:current.autoDownload,nextRetryAt:this.clock()+retryDelay(e,failures)});}
 }
 start(){if(this.timer)return;this.timer=setInterval(()=>this.tick().catch(()=>{}),2000);this.timer.unref();}
 async stop(){clearInterval(this.timer);this.timer=null;if(this.activeJob)this.controlJob(this.activeJob,'pause');else this.bridge.cancel();if(this.running)await this.running;}
 async route(method,pathname,query,input){try{return await this.dispatch(method,pathname,query,input);}catch(failure){throw this.note(failure);}}
 async dispatch(method,pathname,query,input){
  if(this.store.magazinesOnly&&['dialogs','public-search'].includes(pathname))throw error('telegram_magazines_only',403);
  if(method==='POST'&&pathname==='public-search')return this.publicSearch.search(input);
  if(method==='GET'&&pathname==='status')return this.status();
  // Starts the runtime once without contacting Telegram, so "Check again" proves Python and its packages load.
  if(method==='POST'&&pathname==='runtime/check'){if(!await this.bridge.available())return {available:false};await this.bridge.request('dependency');return {available:true};}
  if(method==='PUT'&&pathname==='credentials')return this.configureCredentials(input);
  if(method==='PUT'&&pathname==='settings')return this.settings(input);
  if(method==='POST'&&pathname.startsWith('auth/'))return this.auth(pathname.slice(5),input);
  if(method==='GET'&&pathname==='dialogs')return this.dialogs(query.get('cursor')||'');
  if(pathname==='search-groups'){if(method==='GET')return {items:this.store.searchGroups()};if(method==='POST')return this.store.saveSearchGroup(null,input);}
  const searchGroup=/^search-groups\/([a-f0-9-]{36})$/.exec(pathname);
  if(method==='PUT'&&searchGroup)return this.store.saveSearchGroup(searchGroup[1],input);
  if(pathname==='channels'){if(method==='GET')return {items:this.store.channels()};if(method==='POST')return this.addChannel(input);}
  const channel=/^channels\/(-?\d+)(?:\/(sync|history))?$/.exec(pathname);
  if(channel){if(method==='PUT'&&!channel[2])return this.store.configureChannel(channel[1],input);if(method==='POST'&&channel[2])return this.sync(channel[1],channel[2]==='history');}
  if(method==='GET'&&pathname==='media')return this.store.listMedia({channelId:query.get('channelId')||'',query:query.get('query')||'',groupId:query.get('groupId')||'',type:query.get('type')||'',extension:query.get('extension')||'',offset:Number(query.get('offset')||0),limit:Number(query.get('limit')||50)});
  if(method==='GET'&&pathname==='jobs')return {items:this.store.jobs().filter(j=>!this.store.magazinesOnly||this.store.channel(j.channelId))};
  if(method==='POST'&&pathname==='jobs'){if(typeof input.mediaId!=='string')throw error('telegram_invalid_media');return this.queue(input.mediaId);}
  if(method==='POST'&&pathname==='job-action'){if(typeof input.id!=='string')throw error('telegram_invalid_job');return this.controlJob(input.id,input.action);}
  throw error('telegram_route_not_found',404);
 }
}
