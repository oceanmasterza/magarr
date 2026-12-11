import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {File,decrypt} from 'megajs';
import {Transform,PassThrough} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {parseMegaLink,directUrl} from './download-hosts.mjs';
import {boundedLookup,publicAddress,pinnedRequest} from './direct-download-network.mjs';
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});

// The public-file API receives the handle, never the decryption key fragment.
// Fixed host, pinned public DNS, no redirects, no shared MEGAcmd process/session.
export async function megaPublicMetadata(id,{signal,lookupFn=lookup,requestFn=https.request}={}){
 const hostname='g.api.mega.co.nz',answers=await boundedLookup(hostname,lookupFn,signal);
 if(signal?.aborted)throw fail('mega_cancelled');
 if(!answers.length||answers.some(a=>!publicAddress(a.address)))throw fail('mega_address_blocked');
 const selected=answers[0],body=JSON.stringify([{a:'g',g:1,ssl:2,p:id}]);
 const response=await new Promise((resolve,reject)=>{
  const request=requestFn('https://'+hostname+'/cs?id='+Date.now(),{method:'POST',agent:false,signal,headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),'Accept-Encoding':'identity'},lookup:(_,options,callback)=>options.all?callback(null,[selected]):callback(null,selected.address,selected.family)},resolve);
  request.on('error',reject);request.setTimeout(30000,()=>request.destroy(fail('mega_timeout')));request.end(body);
 });
 try{
  if(response.statusCode===509||response.statusCode===429)throw fail('mega_quota_exceeded',429);
  if(response.statusCode!==200)throw fail('mega_api_unavailable',502);
  if(response.headers['x-hashcash'])throw fail('mega_challenge_requires_review',409);
  if(response.headers['content-encoding']&&response.headers['content-encoding']!=='identity')throw fail('mega_metadata_invalid',502);
  let size=0;const chunks=[];for await(const chunk of response){size+=chunk.length;if(size>1048576)throw fail('mega_metadata_too_large',502);chunks.push(chunk);}
  let result;try{const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));result=Array.isArray(data)&&data.length===1?data[0]:data;}catch{throw fail('mega_metadata_invalid',502);}
  if(typeof result==='number')throw fail([-17,-24,-401].includes(result)?'mega_quota_exceeded':result===-9?'mega_file_unavailable':'mega_api_rejected',result===-17?429:502);
  return result;
 }finally{response.destroy();}
}

export async function openMegaDownload(value,{signal,maxBytes=536870912,metadata=megaPublicMetadata,request=pinnedRequest}={}){
 const link=parseMegaLink(value);if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>2147483648)throw fail('invalid_mega_size_limit');
 const controller=new AbortController(),abort=()=>controller.abort();if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
 const timeout=setTimeout(abort,30*60*1000);timeout.unref();let raw;
 const clean=()=>{clearTimeout(timeout);signal?.removeEventListener('abort',abort);};
 try{
  const result=await metadata(link.id,{signal:controller.signal});
  if(controller.signal.aborted)throw fail('mega_cancelled');
  if(!result||!Number.isSafeInteger(result.s)||result.s<1||result.s>maxBytes||typeof result.at!=='string'||result.at.length>65536||typeof result.g!=='string')throw fail('mega_size_or_metadata_invalid');
  const target=directUrl(result.g);const file=File.fromURL(link.url);file.size=result.s;
  try{file.decryptAttributes(result.at);}catch{throw fail('mega_key_or_metadata_invalid');}
  if(!file.attributes||typeof file.name!=='string'||!file.name||file.name.length>1000)throw fail('mega_key_or_metadata_invalid');
  target.pathname=target.pathname.replace(/\/$/,'')+'/0-'+(result.s-1);
  raw=await request(target.href,{signal:controller.signal,headers:{'Accept-Encoding':'identity'}});
  if(raw.statusCode===509||raw.statusCode===429)throw fail('mega_quota_exceeded',429);
  if(raw.statusCode!==200)throw fail('mega_download_unavailable',502);
  if(raw.headers['content-encoding']&&raw.headers['content-encoding']!=='identity'||raw.headers['content-length']!==undefined&&Number(raw.headers['content-length'])!==result.s)throw fail('mega_size_changed');
  let count=0,remainder=Buffer.alloc(0);const bound=new Transform({transform(chunk,encoding,callback){count+=chunk.length;if(count>result.s)return callback(fail('mega_size_changed'));const bytes=remainder.length?Buffer.concat([remainder,chunk]):chunk,end=bytes.length-bytes.length%16;remainder=Buffer.from(bytes.subarray(end));if(end)this.push(bytes.subarray(0,end));callback();},flush(callback){if(count!==result.s)return callback(fail('mega_incomplete'));if(remainder.length)this.push(remainder);callback();}});
  const output=new PassThrough(),verifier=decrypt(file.key);verifier.on('error',error=>{error.code='mega_integrity_failed';}); // No start/end or disableVerification: full-file MAC is mandatory.
  const transfer=pipeline(raw,bound,verifier,output,{signal:controller.signal}).catch(error=>{if(!output.destroyed)output.destroy(fail(controller.signal.aborted?'mega_cancelled':'mega_integrity_failed'));}).finally(clean);
  output.once('close',()=>{controller.abort();raw?.destroy();clean();});
  // Attach a handler immediately; the caller still receives the error through iteration.
  output.on('error',()=>{});
  return {stream:output,size:result.s,name:file.name,provider:'mega',resumeSupported:false,verification:'mega-full-file-mac',completed:transfer};
 }catch(error){raw?.destroy();controller.abort();clean();if(error.code?.startsWith('mega_'))throw error;throw fail(signal?.aborted?'mega_cancelled':'mega_transfer_failed',502);}
}
