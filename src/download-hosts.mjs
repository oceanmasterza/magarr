const failure=code=>Object.assign(Error(code),{code,status:400});
export function directUrl(value){
 let url;try{url=new URL(value);}catch{throw failure('invalid_download_url');}
 if(typeof value!=='string'||value.length>4096||url.protocol!=='https:'||url.username||url.password||url.port&&url.port!=='443'||url.hash)throw failure('invalid_download_url');
 return url;
}
export function parseMegaLink(value){
 let url;try{url=new URL(value);}catch{throw failure('invalid_mega_link');}
 if(typeof value!=='string'||value.length>512||url.protocol!=='https:'||!['mega.nz','mega.co.nz'].includes(url.hostname)||url.username||url.password||url.port||url.search)throw failure('invalid_mega_link');
 let id,key;if(/^\/file\/[A-Za-z0-9_-]{8}$/.test(url.pathname)){id=url.pathname.slice(6);key=url.hash.slice(1);}else if(url.pathname==='/'){const match=url.hash.match(/^#!([A-Za-z0-9_-]{8})!([A-Za-z0-9_-]{43})$/);if(match)[,id,key]=match;}
 if(!id||!key||!/^[A-Za-z0-9_-]{43}$/.test(key)||Buffer.from(key,'base64url').length!==32||Buffer.from(key,'base64url').toString('base64url')!==key)throw failure('mega_public_file_link_required');
 return {id,key,url:'https://mega.nz/file/'+id+'#'+key};
}
export function classifyDownload(value){
 let candidate;try{candidate=new URL(value);}catch{}
 if(candidate&&['mega.nz','mega.co.nz'].includes(candidate.hostname)){const link=parseMegaLink(value);return {provider:'mega',url:link.url,host:'mega.nz'};}

 const url=directUrl(value),host=url.hostname.toLowerCase();

 if(host==='pixeldrain.com'){
  const match=url.pathname.match(/^\/(?:u|api\/file)\/([a-zA-Z0-9]{4,64})$/);
  if(!match)throw failure('pixeldrain_single_file_required');
  return {provider:'pixeldrain',url:`https://pixeldrain.com/api/file/${match[1]}`,host};
 }
 return {provider:host==='www.mediafire.com'||host==='mediafire.com'?'mediafire':'https',url:url.href,host};
}
export async function resolveDownload(value,{request,pixeldrainKey='',signal}={}){
 const source=classifyDownload(value);
 if(source.provider==='mega')throw failure('mega_transfer_adapter_required');
 if(source.provider!=='mediafire')return {...source,headers:source.provider==='pixeldrain'&&pixeldrainKey?{Authorization:'Bearer '+pixeldrainKey}:{}};
 const response=await request(source.url,{signal,maxBytes:2*1024*1024});
 if(response.statusCode!==200){response.destroy();throw failure([404,410].includes(response.statusCode)?'host_file_not_found':response.statusCode===429?'host_rate_limited':'host_page_unavailable');}
 let text='',bytes=0;for await(const part of response){bytes+=part.length;if(bytes>2*1024*1024){response.destroy();throw failure('host_page_too_large');}text+=part.toString('utf8');}
 const tags=text.match(/<a\b[^>]*>/gi)||[];
 const tag=tags.find(value=>/\bid\s*=\s*["']downloadButton["']/i.test(value));
 // Some MediaFire pages leave href inert and carry the same address Base64-encoded; it still has to pass the host check below.
 const scrambled=tag?.match(/\bdata-scrambled-url\s*=\s*["']([A-Za-z0-9+\/=]+)["']/i)?.[1];
 const target=scrambled?Buffer.from(scrambled,'base64').toString('utf8'):tag?.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g,'&');
 if(!target||!/^https:\/\//i.test(target))throw failure('host_requires_browser_review');
 const url=directUrl(target);
 if(!/^download[a-zA-Z0-9-]*\.mediafire\.com$/.test(url.hostname))throw failure('unexpected_host_download');
 return {...source,url:url.href,headers:{}};
}
