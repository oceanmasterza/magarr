// The Magarr metadata server: title search and cover checks for installed apps.
// It runs on the owner's machine, apart from the app. The GPU Hub key stays here;
// an installed app holds only its own random token. Queries and images are not logged.
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import https from 'node:https';
import {appendFileSync,renameSync,statSync} from 'node:fs';
import {readFile,stat as fileStat} from 'node:fs/promises';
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

export const defaultLimits=Object.freeze({requestsPerMinute:240,searchesPerMinute:3000,registrationsPerDay:20,coversPerClientPerDay:300,coversPerDay:3000,coversActive:2,coversWaiting:60,coversWaitingPerClient:8,uploadsActive:8,uploadsPerClient:2,connectionsPerAddress:40});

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
 count(){return this.db.prepare('SELECT COUNT(*) AS n FROM clients WHERE blocked=0').get().n;}
 covers(now,client){return client?this.db.prepare('SELECT covers FROM usage WHERE client=? AND day=?').get(client,day(now))?.covers||0:this.db.prepare('SELECT COALESCE(SUM(covers),0) AS n FROM usage WHERE day=?').get(day(now)).n;}
 countCover(now,client){this.db.prepare('INSERT INTO usage VALUES(?,?,1) ON CONFLICT(client,day) DO UPDATE SET covers=covers+1').run(client,day(now));}
 close(){this.db.close();}
}

// Covers are identified by the SHA-256 of their bytes, so the same cover is read once
// and sending it again after a lost answer is safe.
export class CoverJobs{
 constructor({identify,active=defaultLimits.coversActive,waiting=defaultLimits.coversWaiting,waitingPerClient=defaultLimits.coversWaitingPerClient,clock=Date.now,keep=2000,retryAfterMs=600000}){
  Object.assign(this,{identify,maximumActive:active,maximumWaiting:waiting,maximumPerClient:waitingPerClient,clock,keep,retryAfterMs});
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
  // One app cannot fill the queue: an image waits in memory until its turn.
  if(this.waiting.filter(waiting=>this.jobs.get(waiting)?.owner===client).length>=this.maximumPerClient)throw fail(429,'cover_queue_full',30);
  const job={state:'pending',at:this.clock(),clients:new Set([client]),owner:client,bytes};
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
   Promise.resolve().then(()=>this.identify(bytes)).then(result=>{job.result=publicCover(result);job.state='done';},error=>{job.state='error';job.code=error?.code==='GPU_HUB_PENDING'?'cover_still_running':'cover_check_failed';})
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
 take(key,limit,windowMs,count=1){
  const now=this.clock();let entry=this.windows.get(key);
  if(!entry||now-entry.at>=windowMs){entry={at:now,n:0,windowMs};this.windows.set(key,entry);}
  if(this.windows.size>20000){
   for(const [name,value] of this.windows)if(now-value.at>=value.windowMs)this.windows.delete(name);
   // Still full of live windows: the oldest go, so the list and the time spent on it stay bounded.
   for(const name of this.windows.keys()){if(this.windows.size<=15000)break;if(name!==key)this.windows.delete(name);}
  }
  if((entry.n+=count)>limit)throw fail(429,'too_many_requests',Math.max(1,Math.ceil((entry.at+windowMs-now)/1000)));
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
 constructor({titles,maximumBytes=64*1024**2,maximumAnswers=20000}){Object.assign(this,{titles,maximumBytes,maximumAnswers,source:null,bytes:0,hits:0,misses:0});this.answers=new Map();}
 find(query,maximum){
  if(typeof query!=='string'||query.trim().length<2||query.length>100||/[\u0000-\u001f]/.test(query))throw fail(400,'invalid_query');
  const source=this.titles(),text=query.trim().toLowerCase().replace(/\s+/g,' '),key=maximum+' '+text;
  if(source!==this.source){this.answers.clear();this.bytes=0;this.source=source;}
  let answer=this.answers.get(key);
  if(answer){this.hits++;this.answers.delete(key);this.answers.set(key,answer);return answer;}
  this.misses++;
  const found=source?.search(text,{limit:maximum});
  if(!found?.available)throw fail(503,'titles_unavailable',30);
  answer={json:own(Buffer.from(JSON.stringify({items:found.items.map(publicTitle),limited:found.limited===true})))};
  answer.gzip=answer.json.length>1400?own(gzipSync(answer.json)):null;
  this.answers.set(key,answer);this.bytes+=size(answer);
  for(const [name,value] of this.answers){if((this.bytes<=this.maximumBytes&&this.answers.size<=this.maximumAnswers)||name===key)break;this.answers.delete(name);this.bytes-=size(value);}
  return answer;
 }
}
const size=answer=>answer.json.length+(answer.gzip?.length||0)+200;
// A copy that holds only its own bytes. A small Buffer shares an 8 KB block with others, and a compressed one
// sits in a 16 KB block: kept as they are, 20,000 answers would hold hundreds of megabytes that are never counted.
const own=bytes=>{const copy=Buffer.allocUnsafeSlow(bytes.length);bytes.copy(copy);return copy;};

const loopback=address=>address==='127.0.0.1'||address==='::1';

// titles(): the current TitleDatabase. coverStatus(): 'ready', 'unavailable' or 'not-configured'.
// log(line): told about a request that failed inside the server, by route only. Search words,
// addresses and images are never passed to it. details(): extra fields for /v1/status.
export function metadataHandler({titles,clients,covers=null,coverStatus=async()=>'not-configured',limits={},clock=Date.now,log=()=>{},details=()=>({})}){
 const limit={...defaultLimits,...limits},rates=new Rates(clock),started=clock();
 const answers=new TitleAnswers({titles}),wantedRows=(value,most,usual)=>Number.isInteger(value)&&value>0?Math.min(value,most):usual;
 const counts={requests:0,searches:0,covers:0,registrations:0,limited:0,refused:0,failed:0},uploads=new Map();
 const client=req=>{const id=clients.find(/^Bearer (.+)$/.exec(req.headers.authorization||'')?.[1]);if(!id)throw fail(401,'unknown_client');return id;};
 // An image is held in memory while it arrives, so only a few may arrive at once.
 const upload=async(req,id)=>{
  const all=[...uploads.values()].reduce((sum,n)=>sum+n,0),mine=uploads.get(id)||0;
  if(all>=limit.uploadsActive||mine>=limit.uploadsPerClient)throw fail(429,'too_many_uploads',5);
  uploads.set(id,mine+1);
  try{return await readBody(req,maximumCoverBytes);}finally{const left=uploads.get(id)-1;if(left>0)uploads.set(id,left);else uploads.delete(id);}
 };
 const route=async(req,url,address)=>{
  const at=req.method+' '+url.pathname;
  if(at==='GET /v1/health'){const info=titles()?.info();return [200,{service:metadataServerName,status:info?'ready':'starting',titles:info?{count:info.titles,builtAt:info.builtAt}:null,covers:await coverStatus()}];}
  // For the person who runs the server: counts only, and only from the server PC itself.
  if(at==='GET /v1/status'&&loopback(address)){
   const info=titles()?.info(),memory=process.memoryUsage();
   return [200,{service:metadataServerName,status:info?'ready':'starting',startedAt:new Date(started).toISOString(),uptimeSeconds:Math.round((clock()-started)/1000),
    titles:info?{count:info.titles,builtAt:info.builtAt}:null,answers:{kept:answers.answers.size,bytes:answers.bytes,reused:answers.hits,searched:answers.misses},
    requests:{...counts},clients:clients.count(),covers:{status:await coverStatus(),waiting:covers?.waiting.length||0,running:covers?.running||0,kept:covers?.jobs.size||0,today:clients.covers(clock())},
    memory:{rssBytes:memory.rss,heapBytes:memory.heapUsed,heapReservedBytes:memory.heapTotal,otherBytes:memory.external},...details()}];
  }
  if(at==='GET /v1/titles'){rates.take('search:'+address,limit.searchesPerMinute,60000);counts.searches++;return [200,answers.find(url.searchParams.get('q'),wantedRows(Number(url.searchParams.get('limit')),500,200))];}
  if(at==='POST /v1/titles/bulk'){
   let input;try{input=JSON.parse((await readBody(req,65536)).toString('utf8'));}catch(error){throw error.status?error:fail(400,'invalid_query');}
   if(!Array.isArray(input?.queries)||!input.queries.length||input.queries.length>100)throw fail(400,'invalid_query');
   rates.take('search:'+address,limit.searchesPerMinute,60000,input.queries.length);counts.searches+=input.queries.length;
   // A folder of unusual names can take seconds. Other requests are answered in between.
   const rows=wantedRows(input.limit,25,10),results=[];let since=performance.now();
   for(const query of input.queries){
    results.push('{"query":'+JSON.stringify(query)+','+answers.find(query,rows).json.toString().slice(1));
    if(performance.now()-since>10){await new Promise(resolve=>setImmediate(resolve));since=performance.now();}
   }
   return [200,{json:Buffer.from('{"results":['+results.join(',')+']}')}];
  }
  if(at==='POST /v1/clients'){rates.take('register:'+address,limit.registrationsPerDay,86400000);counts.registrations++;return [201,clients.register(clock())];}
  if(at==='POST /v1/covers'){
   const id=client(req);
   if(!covers||await coverStatus()==='not-configured')throw fail(503,'covers_not_configured');
   const bytes=await upload(req,id);
   try{imageType(bytes);}catch{throw fail(415,'invalid_image');}
   if(!covers.known(digest(bytes))){
    if(clients.covers(clock(),id)>=limit.coversPerClientPerDay||clients.covers(clock())>=limit.coversPerDay)throw fail(429,'daily_cover_limit',3600);
   }
   const {id:cover,job,isNew}=covers.submit(bytes,id);if(isNew){clients.countCover(clock(),id);counts.covers++;}
   return [job.state==='done'?200:202,coverAnswer(cover,job)];
  }
  const wanted=/^\/v1\/covers\/([^/]+)$/.exec(url.pathname)?.[1];
  if(wanted&&req.method==='GET'){
   const id=client(req),job=covers&&coverId.test(wanted)?covers.get(wanted,id):null;
   if(!job)throw fail(404,'unknown_cover');return [200,coverAnswer(wanted,job)];
  }
  throw fail(404,'not_found');
 };
 // What a failed request is called in the log: never its address, its query or a cover's id.
 const named=req=>{const path=String(req.url||'').split('?')[0];return req.method+' '+(['/v1/health','/v1/status','/v1/titles','/v1/titles/bulk','/v1/clients','/v1/covers'].includes(path)?path:path.startsWith('/v1/covers/')?'/v1/covers/{id}':'(other)');};
 return Object.assign(async(req,res)=>{
  let status=500,payload={error:'internal_error'},retryAfter;
  counts.requests++;
  try{
   const address=String(req.socket.remoteAddress||'').replace(/^::ffff:/,'');
   let url;try{url=new URL(req.url,'https://magarr.invalid');}catch{throw fail(400,'bad_request');}
   // The health check has its own count: an app that is over its limit can still tell "busy" from "gone".
   rates.take((url.pathname==='/v1/health'?'health:':'request:')+address,limit.requestsPerMinute,60000);
   [status,payload]=await route(req,url,address);
  }catch(error){
   if(error.status){status=error.status;payload={error:error.code};retryAfter=error.retryAfter;if(status===429)counts.limited++;else counts.refused++;}
   else{counts.failed++;try{log('Request failed: '+named(req)+' ('+(error?.code||error?.name||'error')+')');}catch{}}
  }
  let body=Buffer.isBuffer(payload.json)?payload.json:Buffer.from(JSON.stringify(payload)),packed=false;
  if(body.length>1400&&/\bgzip\b/.test(req.headers['accept-encoding']||'')){body=payload.gzip||gzipSync(body);packed=true;}
  if(res.destroyed)return;
  // An unread upload would block the next request on this connection.
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':body.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(packed?{'Content-Encoding':'gzip'}:{}),...(retryAfter?{'Retry-After':retryAfter}:{}),...(req.complete?{}:{Connection:'close'})});
  res.end(body);
 },{counts,rates});
}
const coverAnswer=(id,job)=>({id,state:job.state,...(job.state==='done'?{result:job.result}:job.state==='error'?{error:job.code}:{})});

export function createMetadataServer({key,cert,...options}){
 const handler=metadataHandler(options),server=https.createServer({key,cert,minVersion:'TLSv1.2'},handler);
 server.counts=handler.counts;
 server.maxConnections=500;server.headersTimeout=15000;server.requestTimeout=60000;server.keepAliveTimeout=10000;
 // A connection that sends or receives nothing for a minute is closed.
 server.setTimeout(60000,socket=>socket.destroy());
 // One address cannot hold every connection. Counted before the TLS handshake, so a refused one costs nothing.
 const most=options.limits?.connectionsPerAddress||defaultLimits.connectionsPerAddress,open=new Map();
 server.on('connection',socket=>{
  const address=String(socket.remoteAddress||'').replace(/^::ffff:/,''),held=(open.get(address)||0)+1;
  if(held>most){socket.destroy();return;}
  open.set(address,held);
  socket.once('close',()=>{const left=open.get(address)-1;if(left>0)open.set(address,left);else open.delete(address);});
 });
 // A broken TLS handshake or a request that is not HTTP ends its own connection and nothing else.
 server.on('tlsClientError',(error,socket)=>socket.destroy());
 server.on('clientError',(error,socket)=>{if(socket.writable&&!socket.destroyed)socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');else socket.destroy();});
 return server;
}

// The title database held in memory, replaced when the file on disk changes.
// A file that cannot be read or does not pass its check is refused, and the titles already loaded stay in use.
export class TitleSource{
 constructor({file,open,read=readFile,stat=fileStat,log=()=>{}}){Object.assign(this,{file,open,read,stat,log,current:null,version:'',refused:'',loadedAt:null,problem:''});}
 titles(){return this.current;}
 async refresh(){
  const info=await this.stat(this.file),version=Math.round(info.mtimeMs)+'-'+info.size;
  if(version===this.version||version===this.refused)return false;
  let next=null;
  try{
   next=this.open(await this.read(this.file));
   const details=next.info();
   if(!details||!(details.titles>0))throw Error('it is not a title database');
   next.check?.();next.warm?.();
   const old=this.current;this.current=next;this.version=version;this.refused='';this.problem='';this.loadedAt=new Date().toISOString();
   old?.close();
   this.log('Titles loaded: '+details.titles+' (built '+details.builtAt+')');
   return true;
  }catch(error){
   try{next?.close();}catch{}
   // Said once for each file, not every minute.
   this.refused=version;this.problem=String(error?.message||error).slice(0,200);
   this.log('The title database on disk could not be loaded ('+this.problem+')'+(this.current?'; the titles already loaded stay in use.':'.'));
   if(!this.current)throw Error('The title database cannot be read: '+this.problem);
   return false;
  }
 }
 status(){return {titlesLoadedAt:this.loadedAt,titlesProblem:this.problem||null};}
 close(){this.current?.close();this.current=null;}
}

// The server's own log file. It runs without a window, so this file is the only place its lines are kept.
// One older file is kept beside it; together they stay under twice `maximumBytes`.
// The last answer of a slow check, given at once. When it is older than maximumAgeMs the next caller
// starts a new check in the background and still gets the last answer. Only callers that arrive
// before the first check has finished wait for it.
export function keptAnswer(check,{maximumAgeMs=60000,clock=Date.now}={}){
 let at=-Infinity,value,known=false,running=null;
 return ()=>{
  if(!running&&clock()-at>=maximumAgeMs){
   at=clock();
   running=Promise.resolve().then(check).then(answer=>{value=answer;},()=>{}).finally(()=>{known=true;running=null;});
  }
  return known||!running?value:running.then(()=>value);
 };
}

export function fileLog(filename,{maximumBytes=1024**2,clock=Date.now,echo=()=>{}}={}){
 return line=>{
  const text=new Date(clock()).toISOString()+' '+String(line).replace(/[\r\n]+/g,' ').slice(0,1000)+'\n';
  echo(text);
  try{
   let size=0;try{size=statSync(filename).size;}catch{}
   if(size+text.length>maximumBytes){try{renameSync(filename,filename+'.1');}catch{}}
   appendFileSync(filename,text);
  }catch{/* a full or locked disk must not stop the server */}
 };
}

// One sentence for a person, for what stopped the server from starting.
export function startProblem(error,step){
 const code=error?.code||'';
 if(step==='settings')return code==='ENOENT'?'runtime/metadata-server/settings.json is missing. Run scripts/Setup-MetadataServer.ps1 first.':'runtime/metadata-server/settings.json cannot be used: '+(error instanceof SyntaxError?'it is not valid JSON.':error.message);
 if(step==='certificate')return code==='ENOENT'?'The certificate or its key is missing from runtime/metadata-server. Run scripts/Setup-MetadataServer.ps1 again.':'The certificate or its key cannot be used ('+(code||error.message)+').';
 if(step==='titles')return code==='ENOENT'?'The title database file is missing: '+error.path:String(error.message||error);
 if(step==='listen')return code==='EADDRINUSE'?'The port is already in use. Another copy of the metadata server may be running.':code==='EACCES'?'Windows did not allow the port to be opened.':code==='EADDRNOTAVAIL'?'bindAddress in settings.json is not an address of this PC.':'The port could not be opened ('+(code||error.message)+').';
 return String(error?.message||error);
}
