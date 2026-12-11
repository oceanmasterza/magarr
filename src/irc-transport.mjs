import tls from 'node:tls';
import net from 'node:net';
import {lookup} from 'node:dns/promises';
import {publicAddress} from './direct-download-network.mjs';
const fail=code=>Object.assign(Error(code),{code,status:400});
export function ircSettings(input={}){
 const s={enabled:input.enabled??false,server:input.server??'irc.irchighway.net',port:input.port??6697,channel:input.channel??'#ebooks',nickname:input.nickname??'MagarrReader',maxFileMiB:input.maxFileMiB??512,minimumFreeSpaceMiB:input.minimumFreeSpaceMiB??1024,timeoutMinutes:input.timeoutMinutes??30,minimumRequestIntervalSeconds:input.minimumRequestIntervalSeconds??60};
 if(typeof s.enabled!=='boolean'||typeof s.server!=='string'||!/^([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/.test(s.server)||!Number.isInteger(s.port)||s.port<1024||s.port>65535||typeof s.channel!=='string'||!/^#[a-zA-Z0-9_-]{1,60}$/.test(s.channel)||typeof s.nickname!=='string'||! /^[a-zA-Z][a-zA-Z0-9_-]{2,23}$/.test(s.nickname)||!Number.isInteger(s.maxFileMiB)||s.maxFileMiB<1||s.maxFileMiB>2048||!Number.isInteger(s.minimumFreeSpaceMiB)||s.minimumFreeSpaceMiB<128||s.minimumFreeSpaceMiB>1048576||!Number.isInteger(s.timeoutMinutes)||s.timeoutMinutes<1||s.timeoutMinutes>120||!Number.isInteger(s.minimumRequestIntervalSeconds)||s.minimumRequestIntervalSeconds<60||s.minimumRequestIntervalSeconds>3600)throw fail('invalid_irc_settings');return s;
}
export function ircRequest(input){
 if(input?.mode==='xdcc'){if(typeof input.bot!=='string'||! /^[a-zA-Z0-9_\[\]{}^`|\\-]{1,64}$/.test(input.bot)||!Number.isSafeInteger(input.pack)||input.pack<1||input.pack>9999999)throw fail('invalid_irc_request');return {mode:'xdcc',bot:input.bot,pack:input.pack};}
 if(input?.mode==='book'&&typeof input.command==='string'&&input.command.length<=380&&!/[\x00-\x1f\x7f]/.test(input.command)){const match=input.command.match(/^!([a-zA-Z0-9_\[\]{}^`|\\-]{1,64}) ([^\r\n]+)$/);if(match)return {mode:'book',bot:match[1],command:input.command};}throw fail('invalid_irc_request');
}
export function parseDccOffer(line,bot,maxBytes){
 const match=line.match(/^:([^! ]+)(?:![^ ]+)? PRIVMSG [^ ]+ :\x01DCC SEND (?:"([^"]+)"|(\S+)) (\d+|[0-9.]+) (\d+) (\d+)\x01$/i);if(!match||match[1].toLowerCase()!==bot.toLowerCase())return null;
 const filename=match[2]||match[3],raw=match[4],port=Number(match[5]),size=Number(match[6]);let address=raw;
 if(/^\d+$/.test(raw)){const n=Number(raw);if(!Number.isSafeInteger(n)||n<1||n>4294967295)throw fail('invalid_dcc_address');address=[24,16,8,0].map(bit=>Math.floor(n/2**bit)%256).join('.');}
 if(!publicAddress(address)||net.isIP(address)!==4||!Number.isInteger(port)||port<1024||port>65535)throw fail('dcc_address_blocked');
 if(!Number.isSafeInteger(size)||size<1||size>maxBytes)throw fail('irc_size_limit');if(/[\\/:\x00-\x1f]/.test(filename)||! /\.(pdf|epub|cbz|cbr)$/i.test(filename))throw fail('irc_document_format_required');return {filename,address,port,size};
}
async function resolvePublic(host,signal,resolver){
 return new Promise((resolve,reject)=>{let done=false;const finish=(e,v)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);e?reject(e):resolve(v);};const abort=()=>finish(fail('irc_cancelled')),timer=setTimeout(()=>finish(fail('irc_dns_timeout')),10000);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)return abort();Promise.resolve().then(()=>resolver(host,{all:true})).then(rows=>{if(!rows.length||rows.some(r=>!publicAddress(r.address)))return finish(fail('irc_address_blocked'));finish(null,rows[0]);},()=>finish(fail('irc_dns_failed')));});
}
export async function receiveIrc({settings,request,signal,onOffer,onChunk,onProgress=()=>{},resolver=lookup,connectIrc=options=>tls.connect(options),connectData=options=>net.connect(options)}){
 const selected=await resolvePublic(settings.server,signal,resolver);if(signal?.aborted)throw fail('irc_cancelled');let irc,data,fatal;const abort=()=>{irc?.destroy(fail('irc_cancelled'));data?.destroy(fail('irc_cancelled'));};signal?.addEventListener('abort',abort,{once:true});
 try{
  const offer=await new Promise((resolve,reject)=>{let buffer='',total=0,joined=false,sent=false,done=false;const finish=(error,value)=>{if(done)return;done=true;error?reject(error):resolve(value);};const send=line=>irc.write(line+'\r\n');
   irc=connectIrc({host:selected.address,port:settings.port,servername:settings.server,rejectUnauthorized:true});irc.setTimeout(60000,()=>irc.destroy(fail('irc_idle_timeout')));irc.on('error',e=>finish(e));irc.on('close',()=>finish(fail('irc_disconnected')));
   irc.once('secureConnect',()=>{send('NICK '+settings.nickname);send('USER '+settings.nickname+' 0 * :Magarr magazine downloader');});
   irc.on('data',chunk=>{try{total+=chunk.length;if(total>4*1024*1024)throw fail('irc_response_limit');buffer+=chunk.toString('utf8');if(buffer.length>65536)throw fail('irc_line_limit');let index;while((index=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,index).replace(/\r$/,'');buffer=buffer.slice(index+1);if(line.startsWith('PING ')){send('PONG '+line.slice(5));continue;}if(/^:[^ ]+ 001 /.test(line)&&!joined){joined=true;send('JOIN '+settings.channel);}if(/^:[^ ]+ (?:433|474|475|471|473) /.test(line))throw fail('irc_connection_rejected');if(joined&&!sent&&/^:[^ ]+ 366 /.test(line)&&line.includes(' '+settings.channel+' ')){sent=true;send(request.mode==='xdcc'?'PRIVMSG '+request.bot+' :XDCC SEND #'+request.pack:'PRIVMSG '+settings.channel+' :'+request.command);}if(sent&&!done){const found=parseDccOffer(line,request.bot,settings.maxFileMiB*1048576);if(found)finish(null,found);}}}catch(e){fatal=e;if(done){irc.destroy(e);data?.destroy(e);}else finish(e);}});
   if(signal?.aborted)abort();
  });
  await onOffer(offer);if(fatal)throw fatal;if(signal?.aborted)throw fail('irc_cancelled');data=connectData({host:offer.address,port:offer.port});data.setTimeout(30000,()=>data.destroy(fail('dcc_idle_timeout')));let bytes=0;
  for await(const chunk of data){if(fatal)throw fatal;if(signal?.aborted)throw fail('irc_cancelled');bytes+=chunk.length;if(bytes>offer.size)throw fail('dcc_size_mismatch');await onChunk(chunk);const ack=Buffer.alloc(4);ack.writeUInt32BE(bytes>>>0);data.write(ack);onProgress(bytes,offer.size);}
  if(fatal)throw fatal;if(bytes!==offer.size)throw fail('dcc_size_mismatch');return {bytes,filename:offer.filename};
 }finally{signal?.removeEventListener('abort',abort);irc?.destroy();data?.destroy();}
}
