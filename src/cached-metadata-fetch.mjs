import {readBoundedResponse} from './bounded-response.mjs';
import {parseRaspberryPiIndex} from './publisher.mjs';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
export function createCachedMetadataFetch({metadataCache,fetcher=fetch}={}){
 if(!metadataCache)throw Error('Metadata cache required');
 return async function cachedMetadataFetch(value,options={}){
  let url;try{url=new URL(value);}catch{throw fail(400,'invalid_cached_metadata_url');}
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash)throw fail(400,'invalid_cached_metadata_url');
  let provider,maxBytes,accept;
  if(url.hostname==='archive.org'&&/^\/metadata\/[A-Za-z0-9._-]{1,200}$/.test(url.pathname)){provider='archive-public-metadata';maxBytes=2*1024*1024;accept='application/json';}
  else if(url.hostname==='magazine.raspberrypi.com'&&url.pathname==='/issues'){provider='raspberrypi-public-metadata';maxBytes=5*1024*1024;accept='text/html';}
  else throw fail(400,'invalid_cached_metadata_url');
  const headers=new Headers(options.headers);if([...headers.keys()].some(name=>name!=='accept')||options.method&&options.method!=='GET'||options.body!==undefined||options.credentials&&options.credentials!=='omit')throw fail(400,'private_metadata_request_not_cacheable');
  const payload=await metadataCache.wrap(provider,url.href,async()=>{
   let response;try{response=await fetcher(url.href,{method:'GET',headers:{Accept:accept},redirect:'error',credentials:'omit',signal:options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});}catch{throw fail(502,'metadata_provider_unavailable');}
   if(response.status!==200){await response.body?.cancel().catch(()=>{});throw fail(response.status===429?429:502,response.status===429?'metadata_provider_rate_limited':'metadata_provider_unavailable');}
   let bytes;try{bytes=await readBoundedResponse(response,maxBytes);}catch{throw fail(502,'metadata_provider_response_too_large');}
   const contentType=response.headers.get('content-type')||'';if(!contentType.toLowerCase().includes(accept))throw fail(502,'metadata_provider_invalid_response');
   try{if(provider==='archive-public-metadata'){const data=JSON.parse(bytes.toString('utf8'));if(data?.metadata?.identifier!==url.pathname.slice('/metadata/'.length))throw Error('Invalid identity');}else if(!parseRaspberryPiIndex(bytes.toString('utf8'),{source:url.href,checkedOn:new Date().toISOString().slice(0,10)}).length)throw Error('Empty publisher index');}catch{throw fail(502,'metadata_provider_invalid_response');}
   return {bodyBase64:bytes.toString('base64'),contentType:accept,checkedAt:new Date().toISOString()};
  },{force:options.force===true});
  if(typeof payload.bodyBase64!=='string'||payload.bodyBase64.length>Math.ceil(maxBytes/3)*4)throw fail(502,'metadata_provider_response_too_large');
  const bytes=Buffer.from(payload.bodyBase64,'base64');if(bytes.length>maxBytes)throw fail(502,'metadata_provider_response_too_large');
  return new Response(bytes,{status:200,headers:{'Content-Type':payload.contentType,'Content-Length':String(bytes.length)}});
 };
}
