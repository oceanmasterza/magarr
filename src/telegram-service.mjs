import path from 'node:path';
import {mkdir,realpath,stat,link,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {sha256,isWithin} from './importer.mjs';
import {TelegramPublicSearch} from './telegram-public-search.mjs';
const error=(code,status=400)=>Object.assign(new Error(code),{code,status});
const safeName=name=>String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,'').slice(0,110)||'media';
const retryDelay=(failure,attempts)=>Math.max(30,Number.isSafeInteger(failure.retryAfter)&&failure.retryAfter>0&&failure.retryAfter<=2147483647?failure.retryAfter:Math.min(3600,30*2**attempts))*1000;
export class TelegramService{
 constructor({store,bridge,clock=Date.now}){Object.assign(this,{store,bridge,clock});this.publicSearch=new TelegramPublicSearch({store,bridge,clock});this.running=null;this.activeJob=null;this.authState='not-checked';this.timer=null;}
 async status(){const credentials=await this.bridge.secrets();return {available:await this.bridge.available(),configured:!!credentials.apiId,apiId:credentials.apiId||null,authorized:this.authState==='authorized',authState:this.authState,codePending:!!credentials.phoneCodeHash,passwordRequired:!!credentials.passwordRequired,busy:!!this.bridge.active,settings:this.store.settings(),background:'Runs while the Magarr process is running, including when its browser tab is closed. Closing/stopping Magarr stops this worker.'};}
 async configureCredentials({apiId,apiHash}){
  if(!Number.isSafeInteger(apiId)||apiId<1||typeof apiHash!=='string'||!/^[a-f0-9]{32}$/i.test(apiHash))throw error('telegram_invalid_credentials');
  const previous=await this.bridge.secrets();if(previous.apiId&&(previous.apiId!==apiId||previous.apiHash!==apiHash))throw error('telegram_existing_account_configuration',409);
  await this.bridge.saveSecrets({...previous,apiId,apiHash});return {configured:true};
 }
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
 async dialogs(){return this.bridge.request('dialogs');}
 async addChannel({channel}){
  if(typeof channel!=='string'||!/^(@?[a-zA-Z][\w]{3,63}|-?\d{3,20}|https:\/\/t\.me\/[a-zA-Z][\w]{3,63})$/.test(channel))throw error('telegram_invalid_channel');
  channel=channel.replace('https://t.me/','@');const found=await this.bridge.request('resolve',{channel});
  if(!/^-?\d+$/.test(found.id))throw error('telegram_invalid_channel');
  if(this.store.channel(found.id))return this.store.channel(found.id);
  this.authState='authorized';return this.store.saveChannel({id:found.id,title:found.title,username:found.username||null,lastSeenId:found.latestId,historyOffset:0,historyComplete:false,historyScanning:false,autoDownload:false,types:['document'],nameFilter:'',nextSyncAt:0,failures:0,status:'ready'});
 }
 settings(input){const value=this.store.saveSettings(input);if(!value.enabled&&this.activeJob)this.controlJob(this.activeJob,'pause');return value;}
 async sync(id,history=false){
  const channel=this.store.channel(id);if(!channel)throw error('telegram_unknown_channel');
  if(history&&channel.historyComplete)return {indexed:0,complete:true};
  const result=await this.bridge.request(history?'history':'new',history?{channel:id,offsetId:channel.historyOffset}:{channel:id,minId:channel.lastSeenId});
  const current=this.store.channel(id);const indexed=result.items.map(item=>this.store.upsertMedia(id,item));
  // Only advance a cursor after every discovered media record was durably stored.
  if(history)this.store.saveChannel({...current,historyOffset:result.nextOffset||current.historyOffset,historyComplete:result.complete,historyScanning:result.complete?false:current.historyScanning,status:'ready',failures:0});
  else{
   for(const item of indexed)if(this.store.settings().enabled&&current.autoDownload&&this.matches(item,current)&&!item.protected&&item.size<=this.store.settings().maxFileMiB*1048576)this.queue(item.id);
   this.store.saveChannel({...current,lastSeenId:result.lastSeenId,status:'ready',failures:0,nextSyncAt:this.clock()+(result.more?1000:this.store.settings().pollMinutes*60000)});
  }
  return {indexed:indexed.length,complete:history?result.complete:!result.more};
 }
 matches(item,channel){return (!channel.types.length||channel.types.includes(item.type))&&(!channel.nameFilter||item.name.toLowerCase().includes(channel.nameFilter.toLowerCase()));}
 queue(id){
  const item=this.store.media(id);if(!item)throw error('telegram_unknown_media');
  const old=this.store.job(id);if(old)return {id,state:old.state,existing:true};
  if(item.protected)throw error('telegram_protected_content');
  const settings=this.store.settings();if(item.size>settings.maxFileMiB*1048576)throw error('telegram_size_limit');
  const folder='channel-'+item.channelId.replace('-','n'),destination=path.join(settings.downloadRoot,folder,item.messageId+'-'+safeName(item.name));
  const job={id,channelId:item.channelId,messageId:item.messageId,name:item.name,size:item.size,type:item.type,state:'queued',bytes:0,attempts:0,createdAt:new Date(this.clock()).toISOString(),downloadRoot:settings.downloadRoot,destination,nextAttemptAt:0};this.store.saveJob(job);return {id,state:job.state,existing:false};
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
  this.activeJob=job.id;this.store.saveJob({...job,state:'downloading',bytes:0});
  try{
   await mkdir(job.downloadRoot,{recursive:true});const root=await realpath(job.downloadRoot);
   await mkdir(path.dirname(job.destination),{recursive:true});const parent=await realpath(path.dirname(job.destination));
   if(!isWithin(root,parent)||!isWithin(root,job.destination))throw error('telegram_unsafe_destination');
   let existing;try{existing=await stat(job.destination);}catch(e){if(e.code!=='ENOENT')throw e;}
   if(existing){if(job.sha256&&await sha256(job.destination)===job.sha256){this.store.saveJob({...job,state:'completed',bytes:job.size});return;}throw error('telegram_destination_exists');}
   const partial=path.join(parent,'.magarr-telegram-'+randomUUID()+'.partial');this.store.saveJob({...this.store.job(job.id),partial});
   await this.bridge.request('download',{channel:job.channelId,messageId:job.messageId,expectedSize:job.size,destination:partial},progress=>{
    const current=this.store.job(job.id);if(current.state==='downloading')this.store.saveJob({...current,bytes:Math.max(0,Math.min(job.size,Number(progress.bytes)||0))});
   });
   const actual=await stat(partial);if(actual.size!==job.size)throw error('telegram_size_mismatch');const hash=await sha256(partial);
   const current=this.store.job(job.id);if(current.state!=='downloading')return;
   // Persist content identity before publishing the final name, so restart can reconcile it.
   this.store.saveJob({...current,sha256:hash});await link(partial,job.destination);await unlink(partial);
   const finalState=this.store.job(job.id);this.store.saveJob({...finalState,state:finalState.state==='downloading'?'completed':finalState.state,bytes:actual.size,completedAt:new Date(this.clock()).toISOString(),partial:null,error:null});
  }catch(e){
   const current=this.store.job(job.id);if(current.state==='downloading'){
    const attempts=current.attempts+1;const code=/^telegram_[a-z_]+$/.test(e.code||'')?e.code:'telegram_download_failed';
    this.store.saveJob({...current,state:attempts>=5||['telegram_protected_content','telegram_media_changed','telegram_destination_exists','telegram_unsafe_destination'].includes(code)?'attention':'retry',attempts,error:code,nextAttemptAt:this.clock()+retryDelay(e,attempts)});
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
  const histories=ready.filter(c=>c.historyScanning&&!c.historyComplete).sort((a,b)=>(a.lastHistoryAt||0)-(b.lastHistoryAt||0));
  const useHistory=histories.length&&(!due.length||this.lastWork==='new');const channel=useHistory?histories[0]:due[0];if(!channel){if(job){await this.download(job);this.lastWork='download';}return;}
  try{await this.sync(channel.id,!!useHistory);this.lastWork=useHistory?'history':'new';if(useHistory)this.store.saveChannel({...this.store.channel(channel.id),lastHistoryAt:this.clock()});}
  catch(e){const current=this.store.channel(channel.id),failures=(current.failures||0)+1;this.store.saveChannel({...current,failures,status:failures>=5?'attention':'retry',historyScanning:failures>=5?false:current.historyScanning,autoDownload:failures>=5?false:current.autoDownload,nextRetryAt:this.clock()+retryDelay(e,failures)});}
 }
 start(){if(this.timer)return;this.timer=setInterval(()=>this.tick().catch(()=>{}),2000);this.timer.unref();}
 async stop(){clearInterval(this.timer);this.timer=null;if(this.activeJob)this.controlJob(this.activeJob,'pause');else this.bridge.cancel();if(this.running)await this.running;}
 async route(method,pathname,query,input){
  if(method==='POST'&&pathname==='public-search')return this.publicSearch.search(input);
  if(method==='GET'&&pathname==='status')return this.status();
  if(method==='PUT'&&pathname==='credentials')return this.configureCredentials(input);
  if(method==='PUT'&&pathname==='settings')return this.settings(input);
  if(method==='POST'&&pathname.startsWith('auth/'))return this.auth(pathname.slice(5),input);
  if(method==='GET'&&pathname==='dialogs')return this.dialogs();
  if(pathname==='search-groups'){if(method==='GET')return {items:this.store.searchGroups()};if(method==='POST')return this.store.saveSearchGroup(null,input);}
  const searchGroup=/^search-groups\/([a-f0-9-]{36})$/.exec(pathname);
  if(method==='PUT'&&searchGroup)return this.store.saveSearchGroup(searchGroup[1],input);
  if(pathname==='channels'){if(method==='GET')return {items:this.store.channels()};if(method==='POST')return this.addChannel(input);}
  const channel=/^channels\/(-?\d+)(?:\/(sync|history))?$/.exec(pathname);
  if(channel){if(method==='PUT'&&!channel[2])return this.store.configureChannel(channel[1],input);if(method==='POST'&&channel[2])return this.sync(channel[1],channel[2]==='history');}
  if(method==='GET'&&pathname==='media')return this.store.listMedia({channelId:query.get('channelId')||'',query:query.get('query')||'',groupId:query.get('groupId')||'',type:query.get('type')||'',extension:query.get('extension')||'',offset:Number(query.get('offset')||0),limit:Number(query.get('limit')||50)});
  if(method==='GET'&&pathname==='jobs')return {items:this.store.jobs()};
  if(method==='POST'&&pathname==='jobs'){if(typeof input.mediaId!=='string')throw error('telegram_invalid_media');return this.queue(input.mediaId);}
  if(method==='POST'&&pathname==='job-action'){if(typeof input.id!=='string')throw error('telegram_invalid_job');return this.controlJob(input.id,input.action);}
  throw error('telegram_route_not_found',404);
 }
}
