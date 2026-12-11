import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {directUrl} from './download-hosts.mjs';
export function publicAddress(address){
 if(isIP(address)===4){const [a,b]=address.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&[0,168].includes(b)||a===100&&b>=64&&b<=127||a===198&&[18,19,51].includes(b)||a===203&&b===0);}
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
export async function pinnedRequest(value,{headers={},signal,redirects=0,lookupFn=lookup,requestFn=https.get}={}){
 const url=directUrl(value),hostname=url.hostname.replace(/^\[|\]$/g,'');
 const answers=isIP(hostname)?[{address:hostname,family:isIP(hostname)}]:await boundedLookup(hostname,lookupFn,signal);
 if(signal?.aborted)throw Object.assign(Error('download_cancelled'),{code:'download_cancelled'});
 if(!answers.length||answers.some(answer=>!publicAddress(answer.address)))throw Object.assign(Error('download_address_blocked'),{code:'download_address_blocked'});
 const selected=answers[0];
 const response=await new Promise((resolve,reject)=>{
  const request=requestFn(url,{agent:false,headers,signal,lookup:(_hostname,options,callback)=>options.all?callback(null,[selected]):callback(null,selected.address,selected.family)},resolve);
  request.setTimeout(30000,()=>request.destroy(Error('download_timeout')));request.on('error',reject);
 });
 if([301,302,303,307,308].includes(response.statusCode)){
  response.destroy();if(redirects>=4||!response.headers.location)throw Error('download_redirect_limit');
  const next=directUrl(new URL(response.headers.location,url).href),nextHeaders=next.origin===url.origin?headers:{};
  return pinnedRequest(next.href,{headers:nextHeaders,signal,redirects:redirects+1,lookupFn,requestFn});
 }
 return response;
}
