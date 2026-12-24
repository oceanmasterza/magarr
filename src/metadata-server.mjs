// The Magarr metadata server: title search and cover checks for installed apps.
// It runs on the owner's machine, apart from the app. The GPU Hub key stays here;
// an installed app holds only its own random token. Queries and images are not logged.
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import https from 'node:https';
import {DatabaseSync} from 'node:sqlite';
import {gzipSync} from 'node:zlib';
import {imageType} from './gpu-hub.mjs';

export const metadataServerName='magarr-metadata';
// Only the server has this file. It is never part of an installed app.
export const TITLE_DATABASE_FILE='data/title-database.sqlite';
export const maximumCoverBytes=10*1024**2;
const fail=(status,code,retryAfter)=>Object.assign(Error(code),{status,code,retryAfter});
const digest=value=>createHash('sha256').update(value).digest('hex');
const day=now=>new Date(now).toISOString().slice(0,10);
const coverId=/^[a-f0-9]{64}$/;

export const defaultLimits=Object.freeze({requestsPerMinute:240,registrationsPerDay:20,coversPerClientPerDay:300,coversPerDay:3000,coversActive:2,coversWaiting:60});

// Installed apps and how many covers each has sent today. Only a hash of a token is stored.
export class ClientStore{
 constructor(filename=':memory:'){
  this.db=new DatabaseSync(filename);
  this.db.exec(`PRAGMA journal_mode=WAL;
   CREATE TABLE IF NOT EXISTS clients(id TEXT PRIMARY KEY,token_hash TEXT UNIQUE NOT NULL,created TEXT NOT NULL,blocked INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE IF NOT EXISTS usage(client TEXT NOT NULL,day TEXT NOT NULL,covers INTEGER NOT NULL,PRIMARY KEY(client,day));`);
 }
 register(now){
  const id=randomUUID(),token=randomBytes(32).toString('base64url');
  this.db.prepare('INSERT INTO clients(id,token_hash,created) VALUES(?,?,?)').run(id,digest(token),new Date(now).toISOString());
  return {id,token};
 }
 find(token){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;
  const row=this.db.prepare('SELECT id,blocked FROM clients WHERE token_hash=?').get(digest(token));
  return row&&!row.blocked?row.id:null;
 }
 covers(now,client){return client?this.db.prepare('SELECT covers FROM usage WHERE client=? AND day=?').get(client,day(now))?.covers||0:this.db.prepare('SELECT COALESCE(SUM(covers),0) AS n FROM usage WHERE day=?').get(day(now)).n;}
 countCover(now,client){this.db.prepare('INSERT INTO usage VALUES(?,?,1) ON CONFLICT(client,day) DO UPDATE SET covers=covers+1').run(client,day(now));}
 close(){this.db.close();}
}

// Covers are identified by the SHA-256 of their bytes, so the same cover is read once
// and sending it again after a lost answer is safe.
export class CoverJobs{
 constructor({identify,active=defaultLimits.coversActive,waiting=defaultLimits.coversWaiting,clock=Date.now,keep=2000,retryAfterMs=600000}){
  Object.assign(this,{identify,maximumActive:active,maximumWaiting:waiting,clock,keep,retryAfterMs});
  this.jobs=new Map();this.waiting=[];this.running=0;
 }
 known(id){
  const job=this.jobs.get(id);
  if(job?.state==='error'&&this.clock()-job.at>this.retryAfterMs){this.jobs.delete(id);return null;}
  return job||null;
 }
 submit(bytes,client){
  const id=digest(bytes),existing=this.known(id);
  if(existing){existing.clients.add(client);return {id,job:existing,isNew:false};}
  if(this.waiting.length>=this.maximumWaiting)throw fail(429,'cover_queue_full',60);
  const job={state:'pending',at:this.clock(),clients:new Set([client]),bytes};
  this.jobs.set(id,job);this.waiting.push(id);this.trim();this.next();
  return {id,job,isNew:true};
 }
 // A cover is visible only to an app that sent it.
 get(id,client){const job=this.known(id);return job?.clients.has(client)?job:null;}
 trim(){for(const [id,job] of this.jobs){if(this.jobs.size<=this.keep)break;if(job.state!=='pending')this.jobs.delete(id);}}
 next(){
  while(this.running<this.maximumActive&&this.waiting.length){
   const job=this.jobs.get(this.waiting.shift());if(!job)continue;
   const bytes=job.bytes;delete job.bytes;this.running++;
   Promise.resolve().then(()=>this.identify(bytes)).then(result=>{job.state='done';job.result=result;},error=>{job.state='error';job.code=error?.code==='GPU_HUB_PENDING'?'cover_still_running':'cover_check_failed';})
    .finally(()=>{job.at=this.clock();this.running--;this.next();});
  }
 }
}

// What an app needs from a Hub answer, and nothing about the Hub itself.
export function publicCover(raw){
 return {text:String(raw?.text||'').slice(0,20000),vision:raw?.vision&&typeof raw.vision==='object'?raw.vision:{},codes:Array.isArray(raw?.codes)?raw.codes.filter(code=>typeof code==='string').slice(0,50):[],warnings:Array.isArray(raw?.warnings)?raw.warnings.map(String).slice(0,20):[]};
}

class Rates{
 constructor(clock){this.clock=clock;this.windows=new Map();}
 take(key,limit,windowMs){
  const now=this.clock();let entry=this.windows.get(key);
  if(!entry||now-entry.at>=windowMs){entry={at:now,n:0,windowMs};this.windows.set(key,entry);}
  if(this.windows.size>20000)for(const [name,value] of this.windows)if(now-value.at>=value.windowMs)this.windows.delete(name);
  if(++entry.n>limit)throw fail(429,'too_many_requests',Math.max(1,Math.ceil((entry.at+windowMs-now)/1000)));
 }
}

function readBody(req,limit){
 return new Promise((resolve,reject)=>{
  if(Number(req.headers['content-length'])>limit)return reject(fail(413,'too_large'));
  const chunks=[];let size=0;
  req.on('data',chunk=>{if((size+=chunk.length)>limit){reject(fail(413,'too_large'));req.pause();}else chunks.push(chunk);});
  req.on('end',()=>resolve(Buffer.concat(chunks)));req.on('error',()=>reject(fail(400,'interrupted')));
 });
}

const publicTitle=row=>Object.fromEntries(['id','title','aliases','publisher','language','country','frequency','issn','firstYear','lastYear','website','sourceUrl','match'].filter(key=>row[key]!==undefined&&row[key]!==null&&row[key]!==''&&!(Array.isArray(row[key])&&!row[key].length)).map(key=>[key,row[key]]));

// Finished answers kept in memory, so a repeated search is neither run nor compressed again.
// A rebuilt title database starts an empty cache.
export class TitleAnswers{
 constructor({titles,maximumBytes=64*1024**2}){Object.assign(this,{titles,maximumBytes,source:null,bytes:0});this.answers=new Map();}
 find(query,maximum){
  if(typeof query!=='string'||query.trim().length<2||query.length>100||/[\u0000-\u001f]/.test(query))throw fail(400,'invalid_query');
  const source=this.titles(),text=query.trim().toLowerCase().replace(/\s+/g,' '),key=maximum+' '+text;
  if(source!==this.source){this.answers.clear();this.bytes=0;this.source=source;}
  let answer=this.answers.get(key);
  if(answer){this.answers.delete(key);this.answers.set(key,answer);return answer;}
  const found=source?.search(text,{limit:maximum});
  if(!found?.available)throw fail(503,'titles_unavailable',30);
  answer={json:Buffer.from(JSON.stringify({items:found.items.map(publicTitle),limited:found.limited===true}))};
  answer.gzip=answer.json.length>1400?gzipSync(answer.json):null;
  this.answers.set(key,answer);this.bytes+=size(answer);
  for(const [name,value] of this.answers){if(this.bytes<=this.maximumBytes||name===key)break;this.answers.delete(name);this.bytes-=size(value);}
  return answer;
 }
}
const size=answer=>answer.json.length+(answer.gzip?.length||0)+200;

// titles(): the current TitleDatabase. coverStatus(): 'ready', 'unavailable' or 'not-configured'.
export function metadataHandler({titles,clients,covers=null,coverStatus=async()=>'not-configured',limits={},clock=Date.now}){
 const limit={...defaultLimits,...limits},rates=new Rates(clock);
 const answers=new TitleAnswers({titles}),wantedRows=(value,most,usual)=>Number.isInteger(value)&&value>0?Math.min(value,most):usual;
 const client=req=>{const id=clients.find(/^Bearer (.+)$/.exec(req.headers.authorization||'')?.[1]);if(!id)throw fail(401,'unknown_client');return id;};
 const route=async(req,url,address)=>{
  const at=req.method+' '+url.pathname;
  if(at==='GET /v1/health'){const info=titles().info();return [200,{service:metadataServerName,status:info?'ready':'starting',titles:info?{count:info.titles,builtAt:info.builtAt}:null,covers:await coverStatus()}];}
  if(at==='GET /v1/titles')return [200,answers.find(url.searchParams.get('q'),wantedRows(Number(url.searchParams.get('limit')),500,200))];
  if(at==='POST /v1/titles/bulk'){
   let input;try{input=JSON.parse((await readBody(req,65536)).toString('utf8'));}catch(error){throw error.status?error:fail(400,'invalid_query');}
   if(!Array.isArray(input?.queries)||!input.queries.length||input.queries.length>100)throw fail(400,'invalid_query');
   const rows=wantedRows(input.limit,25,10),results=input.queries.map(query=>'{"query":'+JSON.stringify(query)+','+answers.find(query,rows).json.toString().slice(1));
   return [200,{json:Buffer.from('{"results":['+results.join(',')+']}')}];
  }
  if(at==='POST /v1/clients'){rates.take('register:'+address,limit.registrationsPerDay,86400000);return [201,clients.register(clock())];}
  if(at==='POST /v1/covers'){
   const id=client(req);
   if(!covers||await coverStatus()==='not-configured')throw fail(503,'covers_not_configured');
   const bytes=await readBody(req,maximumCoverBytes);
   try{imageType(bytes);}catch{throw fail(415,'invalid_image');}
   if(!covers.known(digest(bytes))){
    if(clients.covers(clock(),id)>=limit.coversPerClientPerDay||clients.covers(clock())>=limit.coversPerDay)throw fail(429,'daily_cover_limit',3600);
   }
   const {id:cover,job,isNew}=covers.submit(bytes,id);if(isNew)clients.countCover(clock(),id);
   return [job.state==='done'?200:202,coverAnswer(cover,job)];
  }
  const wanted=/^\/v1\/covers\/([^/]+)$/.exec(url.pathname)?.[1];
  if(wanted&&req.method==='GET'){
   const id=client(req),job=covers&&coverId.test(wanted)?covers.get(wanted,id):null;
   if(!job)throw fail(404,'unknown_cover');return [200,coverAnswer(wanted,job)];
  }
  throw fail(404,'not_found');
 };
 return async(req,res)=>{
  let status=500,payload={error:'internal_error'},retryAfter;
  try{
   const address=String(req.socket.remoteAddress||'').replace(/^::ffff:/,'');
   rates.take('request:'+address,limit.requestsPerMinute,60000);
   [status,payload]=await route(req,new URL(req.url,'https://magarr.invalid'),address);
  }catch(error){if(error.status){status=error.status;payload={error:error.code};retryAfter=error.retryAfter;}}
  let body=Buffer.isBuffer(payload.json)?payload.json:Buffer.from(JSON.stringify(payload)),packed=false;
  if(body.length>1400&&/\bgzip\b/.test(req.headers['accept-encoding']||'')){body=payload.gzip||gzipSync(body);packed=true;}
  if(res.destroyed)return;
  // An unread upload would block the next request on this connection.
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':body.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(packed?{'Content-Encoding':'gzip'}:{}),...(retryAfter?{'Retry-After':retryAfter}:{}),...(req.complete?{}:{Connection:'close'})});
  res.end(body);
 };
}
const coverAnswer=(id,job)=>({id,state:job.state,...(job.state==='done'?{result:publicCover(job.result)}:job.state==='error'?{error:job.code}:{})});

export function createMetadataServer({key,cert,...options}){
 const server=https.createServer({key,cert,minVersion:'TLSv1.2'},metadataHandler(options));
 server.maxConnections=500;server.headersTimeout=15000;server.requestTimeout=60000;server.keepAliveTimeout=10000;
 return server;
}
