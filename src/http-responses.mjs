import {createHash} from 'node:crypto';
import zlib from 'node:zlib';

// RFC 9110: q=0 refuses a coding and "*" covers every coding that is not named.
export function acceptedEncoding(header){
 const weights=new Map();
 for(const part of String(header||'').toLowerCase().split(',')){
  const [name,...parameters]=part.split(';').map(value=>value.trim()),q=parameters.find(value=>value.startsWith('q='));
  if(name)weights.set(name,q?Number(q.slice(2))||0:1);
 }
 const weight=name=>weights.get(name)??weights.get('*')??0,br=weight('br'),gzip=weight('gzip');
 if(Math.max(br,gzip)<=0||Math.max(br,gzip)<(weights.get('identity')??0))return 'identity';
 return br>=gzip?'br':'gzip';
}

// Runs on the zlib thread pool. Resolves to null instead of rejecting, so a caller can always send the original.
function compress(bytes,encoding,quality){
 return new Promise(resolve=>{
  const done=(error,result)=>resolve(error?null:result);
  if(encoding==='br')zlib.brotliCompress(bytes,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:quality,[zlib.constants.BROTLI_PARAM_SIZE_HINT]:bytes.length}},done);
  else zlib.gzip(bytes,{level:quality},done);
 });
}

// If-None-Match uses weak comparison; a proxy that recompresses a response marks its tag weak.
export function matchesTag(header,...tags){
 if(!header)return false;
 return header.trim()==='*'||header.split(',').some(value=>tags.includes(value.trim().replace(/^W\//,'')));
}
export function entityTag(bytes,suffix=''){return '"'+createHash('sha256').update(bytes).digest('base64url').slice(0,27)+suffix+'"';}
export function deploymentVersion(contents){
 const hash=createHash('sha256');
 for(const content of contents)hash.update(entityTag(content));
 return hash.digest('base64url').slice(0,16);
}

// One file of the deployment snapshot. Bodies are compressed on first request and kept until restart.
export class StaticAsset{
 constructor(type,content){Object.assign(this,{type,content,tag:entityTag(content),compressible:!type.startsWith('image/'),bodies:new Map()});}
 async send(req,res,headers){
  let encoding=this.compressible?acceptedEncoding(req.headers['accept-encoding']):'identity',body=this.content;
  const common={'Cache-Control':'no-cache',...(this.compressible?{Vary:'Accept-Encoding'}:{}),...headers};
  const tagFor=coding=>coding==='identity'?this.tag:this.tag.slice(0,-1)+'-'+coding+'"';
  if(matchesTag(req.headers['if-none-match'],tagFor(encoding))){res.writeHead(304,{...common,ETag:tagFor(encoding)});return res.end();}
  if(encoding!=='identity'){
   if(!this.bodies.has(encoding))this.bodies.set(encoding,compress(this.content,encoding,encoding==='br'?5:6));
   const compressed=await this.bodies.get(encoding);
   if(compressed)body=compressed;else encoding='identity';
  }
  res.writeHead(200,{...common,'Content-Type':this.type+'; charset=utf-8','Content-Length':body.length,ETag:tagFor(encoding),...(encoding==='identity'?{}:{'Content-Encoding':encoding})});
  res.end(req.method==='HEAD'?undefined:body);
 }
}

// Library lists that grow with the collection. This is an allow list because compressing a response that
// holds a credential next to text a caller can choose would leak the credential through its length (BREACH).
const compressibleReads=/^\/api\/v1\/(?:publications|editions|issues|backlog|jobs|library|library\/scan|monitors|publication-monitors|cutoff-unmet|acquisition-history|changes|manual-inventory|telegram\/matches)$/;
const forwarded=['x-forwarded-for','x-forwarded-proto','x-forwarded-host','forwarded'];
// Compressing costs more time than it saves unless the bytes cross a network. A local reverse proxy says so.
function localPeer(req){
 const address=String(req.socket.remoteAddress||'').replace(/^::ffff:/,'');
 return (address==='::1'||address.startsWith('127.'))&&!forwarded.some(name=>req.headers[name]);
}
export function sendJson(req,res,status,value,pathname){
 // Serialize first, and stay synchronous unless compressing: a value that cannot be serialized must reach the caller's catch.
 // A step that returns nothing still gets a body the page can read as JSON.
 const text=JSON.stringify(value)??'{}',headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"};
 if(status===200&&req.method==='GET'&&text?.length>=16384&&compressibleReads.test(pathname)&&!localPeer(req)){
  headers.Vary='Accept-Encoding';
  const encoding=acceptedEncoding(req.headers['accept-encoding']);
  if(encoding!=='identity')return compress(Buffer.from(text),encoding,1).then(body=>{
   res.writeHead(status,body?{...headers,'Content-Encoding':encoding,'Content-Length':body.length}:headers);res.end(body||text);
  });
 }
 res.writeHead(status,headers);res.end(text);
}
