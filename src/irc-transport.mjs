import tls from 'node:tls';
import {trustedIrcCertificate,ircTlsOptions,ircTransferError} from './irc-trust.mjs';
import net from 'node:net';
import {lookup} from 'node:dns/promises';
import {publicAddress} from './direct-download-network.mjs';
const fail=code=>Object.assign(Error(code),{code,status:400});
export function ircSettings(input={}){
 const s={connectAddress:input.connectAddress??'',trustedCertificatePem:input.trustedCertificatePem??'',enabled:input.enabled??false,server:input.server??'irc.irchighway.net',port:input.port??6697,channel:input.channel??'#ebooks',nickname:input.nickname??'MagarrReader',maxFileMiB:input.maxFileMiB??512,minimumFreeSpaceMiB:input.minimumFreeSpaceMiB??1024,timeoutMinutes:input.timeoutMinutes??30,minimumRequestIntervalSeconds:input.minimumRequestIntervalSeconds??60};
 if(typeof s.enabled!=='boolean'||typeof s.server!=='string'||!/^([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/.test(s.server)||!Number.isInteger(s.port)||s.port<1024||s.port>65535||typeof s.channel!=='string'||!/^#[a-zA-Z0-9_-]{1,60}$/.test(s.channel)||typeof s.nickname!=='string'||! /^[a-zA-Z][a-zA-Z0-9_-]{2,23}$/.test(s.nickname)||!Number.isInteger(s.maxFileMiB)||s.maxFileMiB<1||s.maxFileMiB>2048||!Number.isInteger(s.minimumFreeSpaceMiB)||s.minimumFreeSpaceMiB<128||s.minimumFreeSpaceMiB>1048576||!Number.isInteger(s.timeoutMinutes)||s.timeoutMinutes<1||s.timeoutMinutes>120||!Number.isInteger(s.minimumRequestIntervalSeconds)||s.minimumRequestIntervalSeconds<60||s.minimumRequestIntervalSeconds>3600)throw fail('invalid_irc_settings');if(typeof s.connectAddress!=='string'||s.connectAddress.length>253||s.connectAddress&&!(net.isIP(s.connectAddress)&&publicAddress(s.connectAddress)||/^([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/.test(s.connectAddress)))throw fail('invalid_irc_settings');trustedIrcCertificate(s.trustedCertificatePem,s.server);return s;
}
export function ircRequest(input){
 if(input?.mode==='xdcc'){if(typeof input.bot!=='string'||! /^[a-zA-Z0-9_\[\]{}^`|\\-]{1,64}$/.test(input.bot)||!Number.isSafeInteger(input.pack)||input.pack<1||input.pack>9999999)throw fail('invalid_irc_request');return {mode:'xdcc',bot:input.bot,pack:input.pack};}
 if(input?.mode==='book'&&typeof input.command==='string'&&input.command.length<=380&&!/[\x00-\x1f\x7f]/.test(input.command)){const match=input.command.match(/^!([a-zA-Z0-9_\[\]{}^`|\\-]{1,64}) ([^\r\n]+)$/);if(match)return {mode:'book',bot:match[1],command:input.command};}throw fail('invalid_irc_request');
}
export function ircRequestFilename(request){
 if(request.mode!=='book')return null;
 // Some Openbooks bots use a catalogue hash before the actual filename.
 return request.command.slice(request.bot.length+2).replace(/^(?:[a-f0-9]{12,64} \| |%[a-f0-9]{12,64}% )/i,'');
}
export function parseDccOffer(line,bot,maxBytes,{accept=/\.(pdf|epub|cbz|cbr)$/i}={}){
 const match=line.match(/^:([^! ]+)(?:![^ ]+)? PRIVMSG [^ ]+ :\x01DCC (S?SEND) (?:"([^"]+)"|(\S+)) (\S+) (\d+) (\d+)(?: (\S+))? *\x01$/i);if(!match||bot!==null&&match[1].toLowerCase()!==bot.toLowerCase())return null;
 const filename=match[3]||match[4],raw=match[5],port=Number(match[6]),size=Number(match[7]);let address=raw;
 // Fail at once with the reason instead of waiting out the whole transfer timeout.
 if(match[2].toUpperCase()==='SSEND')throw fail('dcc_secure_unsupported');
 if(port===0)throw fail('dcc_passive_unsupported');
 if(/^\d+$/.test(raw)){const n=Number(raw);if(!Number.isSafeInteger(n)||n<1||n>4294967295)throw fail('invalid_dcc_address');address=[24,16,8,0].map(bit=>Math.floor(n/2**bit)%256).join('.');}
 else if(!net.isIP(raw))throw fail('invalid_dcc_address');
 // Dotted IPv4 and literal IPv6 are both accepted; either must be a public unicast address.
 if(!publicAddress(address)||!Number.isInteger(port)||port<1024||port>65535)throw fail('dcc_address_blocked');
 if(!Number.isSafeInteger(size)||size<1||size>maxBytes)throw fail('irc_size_limit');if(/[\\/:\x00-\x1f]/.test(filename)||!accept.test(filename))throw fail('irc_document_format_required');return {filename,address,port,size,family:net.isIP(address),sender:match[1]};
}
async function resolvePublic(host,signal,resolver){
 return new Promise((resolve,reject)=>{let done=false;const finish=(e,v)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);e?reject(e):resolve(v);};const abort=()=>finish(fail('irc_cancelled')),timer=setTimeout(()=>finish(fail('irc_dns_timeout')),10000);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)return abort();Promise.resolve().then(()=>resolver(host,{all:true})).then(rows=>{if(!rows.length||rows.some(r=>!publicAddress(r.address)))return finish(fail('irc_address_blocked'));finish(null,rows.find(r=>r.family===4)||rows[0]);},()=>finish(fail('irc_dns_failed')));});
}
const sameNick=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const TIMEOUTS={register:30000,join:30000,bot:15000,idle:60000,resume:15000,dcc:30000};
// Numerics that end registration or the channel join; each names its own failure point.
const REJECTIONS={'403':'irc_channel_missing','405':'irc_join_rejected','432':'irc_nickname_rejected','464':'irc_password_required','465':'irc_banned','470':'irc_join_rejected','471':'irc_channel_full','473':'irc_channel_invite_only','474':'irc_channel_banned','475':'irc_channel_key_required','476':'irc_join_rejected','477':'irc_channel_requires_registration','489':'irc_join_rejected'};
// Only failures before the bot request was sent are retried, so a request is never sent twice.
const RETRYABLE=new Set(['irc_disconnected','irc_idle_timeout','irc_registration_timeout','ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','EHOSTUNREACH','ENETUNREACH']);
const DCC_ERRORS={ECONNREFUSED:'dcc_connect_failed',EHOSTUNREACH:'dcc_connect_failed',ENETUNREACH:'dcc_connect_failed',ETIMEDOUT:'dcc_connect_failed',ECONNRESET:'dcc_connection_lost',EPIPE:'dcc_connection_lost'};
export function ircSearchQuery(query){
 if(typeof query!=='string'||!query.trim()||query.length>120||/[\x00-\x1f\x7f]/.test(query))throw fail('invalid_irc_search');
 return query.trim().replace(/\s+/g,' ');
}
// One TLS IRC session: register (alternate nick on collision), join, optional bot presence check, one request.
function openIrc({settings,address,connectIrc,timeouts:t,plan,onStatus,onFatal}){
 const session={socket:null,fatal:null,nick:settings.nickname};let accept=null;
 const send=line=>session.socket.write(line+'\r\n');
 session.promise=new Promise((resolve,reject)=>{
  let buffer='',total=0,stage='register',collisions=0,versions=0,done=false,pinged=false,timer;
  const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);if(!error)return resolve(value);if(stage!=='requested'&&stage!=='offered'&&RETRYABLE.has(error?.code))error.retryable=true;reject(error);};
  const arm=(ms,code)=>{clearTimeout(timer);timer=setTimeout(()=>finish(fail(code)),ms);timer.unref?.();};
  const request=()=>{stage='requested';clearTimeout(timer);send(plan.request);onStatus('requested');};
  const handle=line=>{
   if(line.startsWith('PING ')){send('PONG '+line.slice(5));return;}
   if(line.startsWith('ERROR ')&&stage!=='offered')throw fail(/k-?line|g-?line|z-?line|banned/i.test(line)?'irc_banned':/throttl|too (?:fast|many)/i.test(line)?'irc_throttled':'irc_disconnected');
   const numeric=line.match(/^:\S+ (\d{3}) \S+(?: (.*))?$/);
   if(numeric){
    const code=numeric[1],rest=numeric[2]||'';
    if(stage==='register'&&code==='001'){session.nick=line.split(' ')[2]||session.nick;stage='join';send('JOIN '+settings.channel);arm(t.join,'irc_join_timeout');onStatus('joining');return;}
    if(stage==='register'&&['433','436','437'].includes(code)){if(++collisions>3)throw fail('irc_nickname_in_use');session.nick=settings.nickname.slice(0,21)+'_'+collisions;send('NICK '+session.nick);return;}
    if((stage==='register'||stage==='join')&&REJECTIONS[code])throw fail(REJECTIONS[code]);
    if(stage==='join'&&code==='366'&&(' '+rest+' ').toLowerCase().includes(' '+settings.channel.toLowerCase()+' ')){if(!plan.bot)return request();stage='check';send('ISON '+plan.bot);arm(t.bot,'irc_bot_check_timeout');return;}
    if(stage==='check'&&code==='303'){const online=line.slice(line.indexOf(' :')+2).trim().split(/\s+/);if(!online.some(n=>sameNick(n,plan.bot)))throw fail('irc_bot_offline');return request();}
    if(stage==='requested'&&code==='401'&&plan.bot&&sameNick(rest.split(' ')[0],plan.bot))throw fail('irc_bot_offline');
    if(stage==='requested'&&code==='404')throw fail('irc_channel_send_blocked');
    return;
   }
   const kick=line.match(/^:\S+ KICK (\S+) (\S+)/);
   if(kick&&stage!=='offered'&&sameNick(kick[1],settings.channel)&&sameNick(kick[2],session.nick))throw fail('irc_kicked');
   if(stage!=='requested'&&stage!=='offered')return;
   const message=line.match(/^:([^! ]+)(?:![^ ]+)? (PRIVMSG|NOTICE) (\S+) :(.*)$/);if(!message)return;
   const [,from,kind,target,text]=message;
   if(kind==='PRIVMSG'&&text==='\x01VERSION\x01'){if((!plan.bot||sameNick(from,plan.bot))&&++versions<=3)send('NOTICE '+from+' :\x01VERSION Magarr IRC Downloader\x01');return;}
   if(stage==='offered'){accept?.(line);return;}
   const found=plan.offer(line);if(found){stage='offered';finish(null,found);return;}
   if(sameNick(target,session.nick)&&!text.startsWith('\x01')){const value=plan.notice?.(text.replace(/[\x00-\x1f]/g,'').slice(0,300),from);if(value!==undefined){stage='offered';finish(null,value);}}
  };
  const socket=session.socket=connectIrc(ircTlsOptions(settings,address));
  // Servers ping less often than once a minute; probe a silent link before calling it dead.
  socket.setTimeout(t.idle);socket.on('timeout',()=>{if(pinged)return socket.destroy(fail('irc_idle_timeout'));pinged=true;send('PING :magarr-keepalive');});
  socket.on('error',e=>finish(ircTransferError(e)));socket.on('close',()=>finish(fail('irc_disconnected')));
  socket.once('secureConnect',()=>{send('NICK '+session.nick);send('USER '+settings.nickname+' 0 * :Magarr magazine downloader');});
  arm(t.register,'irc_registration_timeout');
  socket.on('data',chunk=>{try{pinged=false;total+=chunk.length;if(total>4*1024*1024)throw fail('irc_response_limit');buffer+=chunk.toString('utf8');if(buffer.length>65536)throw fail('irc_line_limit');let index;while((index=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,index).replace(/\r$/,'');buffer=buffer.slice(index+1);handle(line);}}catch(e){session.fatal=e;if(done){socket.destroy(e);onFatal(e);}else finish(e);}});
 });
 session.promise.catch(()=>{});
 // DCC RESUME: false means the bot did not confirm in time and the transfer restarts from zero.
 session.resume=(offer,position,ms)=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{accept=null;resolve(false);},ms);timer.unref?.();
  accept=line=>{const m=line.match(/^:([^! ]+)(?:![^ ]+)? PRIVMSG \S+ :\x01DCC ACCEPT (?:"[^"]*"|\S+) (\d+) (\d+)/i);if(!m||!sameNick(m[1],offer.sender))return;clearTimeout(timer);accept=null;if(Number(m[2])===offer.port&&Number(m[3])===position)resolve(true);else reject(fail('dcc_resume_mismatch'));};
  send('PRIVMSG '+offer.sender+' :\x01DCC RESUME '+(/\s/.test(offer.filename)?'"'+offer.filename+'"':offer.filename)+' '+offer.port+' '+position+'\x01');
 });
 return session;
}
// Reconnect with backoff, but only while no request has been sent on the failed session.
async function negotiate(open,signal,delays,onStatus){
 for(let attempt=0;;attempt++){
  let session;
  try{session=open();return await session.promise;}
  catch(error){
   try{session?.socket?.destroy();}catch{}
   if(signal?.aborted)throw fail('irc_cancelled');
   if(!error?.retryable||attempt>=delays.length)throw error;
   onStatus('reconnecting',error.code);
   await new Promise((resolve,reject)=>{const stop=()=>{clearTimeout(timer);reject(fail('irc_cancelled'));},timer=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},delays[attempt]);signal?.addEventListener('abort',stop,{once:true});});
  }
 }
}
async function receiveDcc({offer,start,state,signal,connectData,timeouts:t,onChunk,onProgress}){
 let bytes=start;
 const data=state.data=connectData({host:offer.address,port:offer.port});data.setTimeout(t.dcc,()=>data.destroy(fail('dcc_idle_timeout')));
 try{
  for await(const chunk of data){
   if(state.session.fatal)throw state.session.fatal;if(signal?.aborted)throw fail('irc_cancelled');
   bytes+=chunk.length;if(bytes>offer.size)throw fail('dcc_size_mismatch');await onChunk(chunk);
   const ack=Buffer.alloc(4);ack.writeUInt32BE(bytes>>>0);
   if(bytes<offer.size)data.write(ack);
   // Many senders never close first: stop at the declared size once the final ACK has been handed over.
   else await Promise.race([new Promise(resolve=>data.write(ack,resolve)),new Promise(resolve=>setTimeout(resolve,1000).unref?.())]);
   onProgress(bytes,offer.size);if(bytes===offer.size)break;
  }
 }catch(error){if(state.session.fatal)throw state.session.fatal;if(signal?.aborted)throw fail('irc_cancelled');throw DCC_ERRORS[error?.code]?fail(DCC_ERRORS[error.code]):error;}
 if(state.session.fatal)throw state.session.fatal;if(bytes!==offer.size)throw fail('dcc_size_mismatch');return bytes;
}
export async function receiveIrc({settings,request,signal,onOffer,onChunk,onProgress=()=>{},onStatus=()=>{},resolver=lookup,connectIrc=options=>tls.connect(options),connectData=options=>net.connect(options),reconnectDelays=[2000,5000],timeouts={}}){
 const t={...TIMEOUTS,...timeouts},maxBytes=settings.maxFileMiB*1048576,state={session:null,data:null};
 const selected=await resolvePublic(settings.connectAddress||settings.server,signal,resolver);if(signal?.aborted)throw fail('irc_cancelled');
 const abort=()=>{state.session?.socket?.destroy(fail('irc_cancelled'));state.data?.destroy(fail('irc_cancelled'));};signal?.addEventListener('abort',abort,{once:true});
 const plan={bot:request.bot,request:request.mode==='xdcc'?'PRIVMSG '+request.bot+' :XDCC SEND #'+request.pack:'PRIVMSG '+settings.channel+' :'+request.command,
  offer:line=>parseDccOffer(line,request.bot,maxBytes),
  notice:(text,from)=>{if(!sameNick(from,request.bot))return;
   if(/no such pack|invalid pack|pack.*does not exist/i.test(text))throw fail('xdcc_pack_invalid');
   if(/must be (?:on|in)|registered nick|not allowed|denied|banned/i.test(text))throw fail('irc_bot_refused');
   onStatus(/queued|added to.*queue|queue.*(?:position|number|#)\s*\d|position\s*[:#]?\s*\d/i.test(text)?'queued':'bot',text);}};
 try{
  const offer=await negotiate(()=>{const session=state.session=openIrc({settings,address:selected.address,connectIrc,timeouts:t,plan,onStatus,onFatal:e=>state.data?.destroy(e)});if(signal?.aborted)abort();return session;},signal,reconnectDelays,onStatus);
  const decision=await onOffer(offer)||{};if(state.session.fatal)throw state.session.fatal;if(signal?.aborted)throw fail('irc_cancelled');
  let start=0;
  if(Number.isSafeInteger(decision.resumeFrom)&&decision.resumeFrom>0&&decision.resumeFrom<offer.size){
   if(await state.session.resume(offer,decision.resumeFrom,t.resume))start=decision.resumeFrom;else await decision.restart?.();
   if(state.session.fatal)throw state.session.fatal;if(signal?.aborted)throw fail('irc_cancelled');
  }
  const bytes=await receiveDcc({offer,start,state,signal,connectData,timeouts:t,onChunk,onProgress});
  return {bytes,filename:offer.filename,resumedFrom:start};
 }finally{signal?.removeEventListener('abort',abort);try{state.session?.socket?.destroy();}catch{}state.data?.destroy();}
}
// Sends the channel search trigger and returns the result list the search bot sends back over DCC.
export async function searchIrc({settings,query,signal,onStatus=()=>{},resolver=lookup,connectIrc=options=>tls.connect(options),connectData=options=>net.connect(options),reconnectDelays=[2000,5000],timeouts={},maxBytes=8*1048576}){
 query=ircSearchQuery(query);const t={...TIMEOUTS,...timeouts},state={session:null,data:null};
 const selected=await resolvePublic(settings.connectAddress||settings.server,signal,resolver);if(signal?.aborted)throw fail('irc_cancelled');
 const abort=()=>{state.session?.socket?.destroy(fail('irc_cancelled'));state.data?.destroy(fail('irc_cancelled'));};signal?.addEventListener('abort',abort,{once:true});
 const plan={bot:null,request:'PRIVMSG '+settings.channel+' :@search '+query,
  // Other users' unrelated DCC offers are ignored; only a result list ends the wait.
  offer:line=>{try{return parseDccOffer(line,null,maxBytes,{accept:/^Search[\w-]*_results_for_.*\.txt(?:\.(?:zip|rar))?$/i});}catch(error){if(error.code==='irc_document_format_required')return null;throw error;}},
  notice:text=>/returned no (?:match|result)|no (?:matches|results) (?:found|for|were)/i.test(text)?{empty:true}:(onStatus('bot',text),undefined)};
 try{
  const offer=await negotiate(()=>{const session=state.session=openIrc({settings,address:selected.address,connectIrc,timeouts:t,plan,onStatus,onFatal:e=>state.data?.destroy(e)});if(signal?.aborted)abort();return session;},signal,reconnectDelays,onStatus);
  if(offer.empty)return {empty:true,filename:null,content:Buffer.alloc(0)};
  const chunks=[];await receiveDcc({offer,start:0,state,signal,connectData,timeouts:t,onChunk:async chunk=>{chunks.push(chunk);},onProgress:()=>{}});
  return {empty:false,filename:offer.filename,sender:offer.sender,content:Buffer.concat(chunks)};
 }finally{signal?.removeEventListener('abort',abort);try{state.session?.socket?.destroy();}catch{}state.data?.destroy();}
}
