import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {directUrl} from './download-hosts.mjs';
export function publicAddress(address){
 // Documentation and protocol blocks are /24s; their neighbours are ordinary public hosts (WordPress.com is in 192.0.64.0/18).
 if(isIP(address)===4){const [a,b,c]=address.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);}
 // Only native global unicast IPv6; exclude mapped, transition and documentation ranges.
 if(isIP(address)!==6||!/^[23]/.test(address))return false;
 const parts=address.split(':'),first=parseInt(parts[0],16),second=parseInt(parts[1]||'0',16);
 return !(first===0x2001&&(second<0x200||second===0xdb8)||first===0x2002||first===0x3fff);
}
export async function boundedLookup(hostname,lookupFn,signal){
 if(signal?.aborted)throw Object.assign(Error('download_cancelled'),{code:'download_cancelled'});
 return new Promise((resolve,reject)=>{
  let settled=false;
  const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);error?reject(error):resolve(result);};
  const abort=()=>finish(Object.assign(Error('download_cancelled'),{code:'download_cancelled'}));
  const timer=setTimeout(()=>finish(Object.assign(Error('download_dns_timeout'),{code:'download_dns_timeout'})),10000);
  timer.unref();signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted){abort();return;}
  Promise.resolve().then(()=>lookupFn(hostname,{all:true})).then(result=>finish(null,result),error=>finish(error));
 });
}
const coded=code=>Object.assign(Error(code),{code});
// Credentials stay on the origin they were given to. Transfer headers must survive a
// CDN redirect, otherwise a resumed download silently restarts from byte zero.
const portableHeaders=new Set(['accept','accept-encoding','range','if-range','user-agent']);
export function redirectHeaders(headers,sameOrigin){return sameOrigin?headers:Object.fromEntries(Object.entries(headers).filter(([name])=>portableHeaders.has(name.toLowerCase())));}
const networkReasons={ENOTFOUND:'download_host_not_found',EAI_AGAIN:'download_dns_unavailable',ECONNREFUSED:'download_connection_refused',ECONNRESET:'download_connection_lost',EPIPE:'download_connection_lost',ETIMEDOUT:'download_timeout',EHOSTUNREACH:'download_host_unreachable',ENETUNREACH:'download_host_unreachable',ENOSPC:'download_disk_full'};
// One user-facing reason per failure. Never returns free text, so private URLs stay private.
export function transferReason(error,fallback='direct_transfer_failed'){
 const code=typeof error?.code==='string'?error.code:'';
 if(/^[a-z_]+$/.test(code))return code;
 if(networkReasons[code])return networkReasons[code];
 if(/^(CERT_|ERR_TLS_|ERR_SSL_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_)/.test(code))return 'download_tls_failed';
 if(code==='ERR_STREAM_PREMATURE_CLOSE')return 'download_connection_lost';
 return fallback;
}
export async function pinnedRequest(value,{headers={},signal,redirects=0,lookupFn=lookup,requestFn=https.get,timeoutMs=30000}={}){
 const url=directUrl(value),hostname=url.hostname.replace(/^\[|\]$/g,'');
 const answers=isIP(hostname)?[{address:hostname,family:isIP(hostname)}]:await boundedLookup(hostname,lookupFn,signal);
 if(signal?.aborted)throw Object.assign(Error('download_cancelled'),{code:'download_cancelled'});
 if(!answers.length||answers.some(answer=>!publicAddress(answer.address)))throw Object.assign(Error('download_address_blocked'),{code:'download_address_blocked'});
 const selected=answers[0];
 const response=await new Promise((resolve,reject)=>{
  const request=requestFn(url,{agent:false,headers,signal,lookup:(_hostname,options,callback)=>options.all?callback(null,[selected]):callback(null,selected.address,selected.family)},resolve);
  // The idle timer also covers a body that stalls after the headers arrived.
  request.setTimeout(timeoutMs,()=>{const error=coded('download_timeout');if(request.res&&!request.res.destroyed)request.res.destroy(error);request.destroy(error);});request.on('error',reject);
 });
 if([301,302,303,307,308].includes(response.statusCode)){
  response.destroy();if(!response.headers.location)throw coded('download_redirect_invalid');if(redirects>=4)throw coded('download_redirect_limit');
  const next=directUrl(new URL(response.headers.location,url).href),nextHeaders=redirectHeaders(headers,next.origin===url.origin);
  return pinnedRequest(next.href,{headers:nextHeaders,signal,redirects:redirects+1,lookupFn,requestFn,timeoutMs});
 }
 return response;
}
