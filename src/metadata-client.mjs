// The installed app's connection to the Magarr metadata server.
// config/metadata-server.json is written when the installer is built:
//   {"schemaVersion":1,"urls":["https://address:8790"],"certificate":"-----BEGIN CERTIFICATE-----..."}
// With a certificate, only that exact certificate is trusted, whatever address is used.
// Without one (a public domain), the normal certificate rules apply. No file: no server, and the app works alone.
import https from 'node:https';
import path from 'node:path';
import {X509Certificate} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import {privateJson} from './private-json.mjs';

export const metadataServerEndpoint='magarr-server';
const fail=(code,extra={})=>Object.assign(Error(code),{code,...extra});

export function validateServerConfig(value){
 if(value?.schemaVersion!==1||!Array.isArray(value.urls)||!value.urls.length||value.urls.length>5)throw fail('invalid_metadata_server');
 const urls=value.urls.map(item=>{const url=new URL(item);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw fail('invalid_metadata_server');return url.origin;});
 return {urls:[...new Set(urls)],certificate:value.certificate?new X509Certificate(value.certificate).toString():''};
}

export class MetadataClient{
 constructor({config=null,readIdentity=async()=>null,saveIdentity=async()=>{},clock=Date.now,sleep=delay,connectMs=3000}={}){
  Object.assign(this,{readIdentity,saveIdentity,clock,sleep,connectMs});
  this.urls=config?.urls||[];this.certificate=config?.certificate||'';
  this.fingerprint=this.certificate?new X509Certificate(this.certificate).fingerprint256:'';
  this.stopping=new AbortController();
  this.agent=new https.Agent({keepAlive:true,maxSockets:8});
 }
 static async fromRoot(root,options={}){
  let config=null;
  try{config=validateServerConfig(JSON.parse(await readFile(path.join(root,'config','metadata-server.json'),'utf8')));}
  catch(error){if(error.code!=='ENOENT')throw Error('config/metadata-server.json is not valid');}
  const file=privateJson(root,'metadata-client.json');
  return new MetadataClient({config,readIdentity:()=>file.read(),saveIdentity:value=>file.write(value),...options});
 }
 available(){return this.urls.length>0;}

 send(origin,route,{method='GET',body,headers={},timeout=15000,maximum=2*1024*1024}={}){
  return new Promise((resolve,reject)=>{
   const pinned=this.certificate?{ca:this.certificate,checkServerIdentity:(host,peer)=>peer.fingerprint256===this.fingerprint?undefined:fail('metadata_server_certificate')}:{};
   const req=https.request(origin+route,{method,agent:this.agent,signal:this.stopping.signal,rejectUnauthorized:true,...pinned,headers:{Accept:'application/json','Accept-Encoding':'gzip',...(body?{'Content-Length':body.length}:{}),...headers}},res=>{
    const chunks=[];let size=0;
    res.on('data',chunk=>{if((size+=chunk.length)>maximum)res.destroy(fail('metadata_server_invalid'));else chunks.push(chunk);});
    res.on('error',reject);
    res.on('end',()=>{let data=null;try{const bytes=Buffer.concat(chunks);data=JSON.parse((res.headers['content-encoding']==='gzip'?gunzipSync(bytes,{maxOutputLength:maximum*4}):bytes).toString('utf8'));}catch{}resolve({status:res.statusCode,data,retryAfter:Number(res.headers['retry-after'])||0});});
   });
   const timer=setTimeout(()=>req.destroy(fail('metadata_server_timeout')),timeout);
   req.on('close',()=>clearTimeout(timer));req.on('error',reject);req.end(body);
  });
 }
 // The first address that answers is used until it stops answering, so one build works
 // on the owner's network and outside it. After a failure the app waits before asking again.
 async origin(){
  if(!this.available())throw fail('metadata_server_not_set');
  if(this.chosen)return this.chosen;
  if(this.clock()<(this.retryAt||0))throw fail('metadata_server_unreachable');
  this.finding??=Promise.any(this.urls.map(async url=>{const answer=await this.send(url,'/v1/health',{timeout:this.connectMs});if(answer.status!==200||answer.data?.service!=='magarr-metadata')throw fail('metadata_server_invalid');return url;}))
   .then(url=>this.chosen=url,()=>{this.retryAt=this.clock()+30000;throw fail('metadata_server_unreachable');}).finally(()=>{this.finding=null;});
  return this.finding;
 }
 async request(route,options){
  const origin=await this.origin();
  try{return await this.send(origin,route,options);}
  catch{if(this.chosen===origin)this.chosen=null;throw fail('metadata_server_unreachable');}
 }
 async status(){
  if(!this.available())return {configured:false,reachable:false};
  this.retryAt=0;
  try{const {data}=await this.request('/v1/health',{timeout:8000});return {configured:true,reachable:true,titles:data?.titles?.count||0,covers:data?.covers||'not-configured'};}
  catch{return {configured:true,reachable:false};}
 }
 async searchTitles(query,{limit=500,timeout=6000}={}){
  const answer=await this.request('/v1/titles?limit='+limit+'&q='+encodeURIComponent(query),{timeout});
  if(answer.status!==200||!Array.isArray(answer.data?.items))throw fail(answer.status===429?'metadata_server_busy':'metadata_server_failed');
  return answer.data;
 }
 // Many names in one request: a folder of files must not use up the request limit. Answers keep the order asked.
 async searchMany(queries,{limit=25,timeout=15000}={}){
  const results=[];
  for(let at=0;at<queries.length;at+=100){
   const part=queries.slice(at,at+100),answer=await this.request('/v1/titles/bulk',{method:'POST',body:Buffer.from(JSON.stringify({queries:part,limit})),headers:{'Content-Type':'application/json'},timeout});
   if(answer.status!==200||answer.data?.results?.length!==part.length)throw fail(answer.status===429?'metadata_server_busy':'metadata_server_failed');
   results.push(...answer.data.results);
  }
  return results;
 }
 // Each installation asks for its own token the first time it sends a cover.
 async token(renew=false){
  if(!renew){this.identity??=await this.readIdentity().catch(()=>null);if(typeof this.identity?.token==='string')return this.identity.token;}
  this.registering??=(async()=>{
   const answer=await this.request('/v1/clients',{method:'POST'});
   if(answer.status!==201||typeof answer.data?.token!=='string')throw fail(answer.status===429?'metadata_server_busy':'metadata_server_failed');
   this.identity={id:answer.data.id,token:answer.data.token};await this.saveIdentity(this.identity);return this.identity.token;
  })().finally(()=>{this.registering=null;});
  return this.registering;
 }
 async identifyCover(bytes,mimeType,{waitMs=300000}={}){
  const deadline=this.clock()+waitMs;let token=await this.token(),renewed=false,id='',pause=2000;
  while(this.clock()<deadline){
   const auth={Authorization:'Bearer '+token};
   const answer=id?await this.request('/v1/covers/'+id,{headers:auth}):await this.request('/v1/covers',{method:'POST',body:bytes,headers:{...auth,'Content-Type':mimeType},timeout:60000});
   if(answer.status===401&&!renewed){renewed=true;id='';token=await this.token(true);continue;}
   if(answer.status===404&&id){id='';continue;} // The server restarted; the same image is safe to send again.
   if(answer.status===429&&answer.data?.error!=='daily_cover_limit'){await this.pause(Math.min(60000,Math.max(2000,answer.retryAfter*1000)));continue;}
   if(![200,202].includes(answer.status))throw fail({covers_not_configured:'cover_server_not_ready',daily_cover_limit:'cover_daily_limit',invalid_image:'cover_image_invalid'}[answer.data?.error]||'cover_check_failed');
   if(answer.data.state==='done')return answer.data.result;
   if(answer.data.state==='error')throw fail(answer.data.error==='cover_still_running'?'cover_still_running':'cover_check_failed');
   id=answer.data.id;await this.pause(pause);pause=Math.min(8000,pause*1.5);
  }
  throw fail('cover_still_running');
 }
 pause(ms){return this.sleep(ms,undefined,{signal:this.stopping.signal}).catch(()=>{throw fail('metadata_server_unreachable');});}
 close(){this.stopping.abort();this.agent.destroy();}
}
