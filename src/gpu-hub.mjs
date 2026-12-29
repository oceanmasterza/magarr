import https from 'node:https';
import tls from 'node:tls';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {readConnectionSecrets} from './connection-secrets.mjs';
import {privateJson} from './private-json.mjs';

// The Hub address is deployment configuration, not source: set MAGARR_GPU_HUB_URL (https only) where Magarr runs.
// Until it is set, no saved cover-server address can equal gpuEndpoint, so the Hub path stays off.
export function hubEndpoint(value){
 try{const u=new URL(String(value||'').trim());if(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&(u.pathname==='/'||u.pathname===''))return u.origin;}catch{}
 return 'gpu-hub://not-configured';
}
export const gpuEndpoint=hubEndpoint(process.env.MAGARR_GPU_HUB_URL);
export const gpuProfile='magazine-cover-v1';
const active=new Map(),locks=new Map();
const pending=id=>Object.assign(Error('GPU Hub job pending; resume using the saved job ID '+id),{code:'GPU_HUB_PENDING',jobId:id});

export function imageType(bytes){
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>10*1024**2)throw Error('Cover must be at most 10 MiB');
 let width,height,type;
 if(bytes.length>=33&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&bytes.toString('ascii',12,16)==='IHDR'){
  width=bytes.readUInt32BE(16);height=bytes.readUInt32BE(20);type='image/png';
 }else if(bytes[0]===255&&bytes[1]===216){
  let p=2;
  while(p+4<=bytes.length){
   if(bytes[p++]!==255)break;
   while(bytes[p]===255)p++;
   const marker=bytes[p++];
   if(marker===217||marker===218)break;
   if(marker===1||(marker>=208&&marker<=215))continue;
   if(p+2>bytes.length)break;
   const size=bytes.readUInt16BE(p);
   if(size<2||p+size>bytes.length)break;
   if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&size>=8){
    height=bytes.readUInt16BE(p+3);width=bytes.readUInt16BE(p+5);type='image/jpeg';break;
   }
   p+=size;
  }
 }
 if(!type||!width||!height||width*height>24000000)throw Error('Cover must be JPEG or PNG, at most 24 million pixels');
 return type;
}

async function keyFor(root){
 const key=(await readConnectionSecrets(root)).GPU_HUB_KEY;
 if(typeof key!=='string'||!key.trim()||key.length>8192||/[\r\n]/.test(key))throw Error('Missing or invalid GPU_HUB_KEY for Magarr Covers; use the local secret setup prompt');
 return key.trim();
}

export async function hubRequest(key,route,{method='GET',body,mimeType,timeout=30000}={}){
 if(!/^\/v1\/(?:image-profiles|worker-state|images(?:\/[a-f0-9]{32})?)$/.test(route))throw Error('Invalid GPU Hub route');
 if(!gpuEndpoint.startsWith('https://'))throw Error('GPU Hub address is not set; set MAGARR_GPU_HUB_URL where Magarr runs');
 // Explicit verification stays enabled even if a parent process has unsafe TLS defaults.
 const ca=[...tls.getCACertificates('default'),...tls.getCACertificates('system')];
 if(process.env.GPU_HUB_CA)ca.push(await readFile(process.env.GPU_HUB_CA,'utf8'));
 return new Promise((resolve,reject)=>{
  const headers={Authorization:'Bearer '+key};
  if(body)Object.assign(headers,{'Content-Type':mimeType,'Content-Length':body.length,'X-Image-Profile':gpuProfile});
  const req=https.request(gpuEndpoint+route,{method,headers,ca,rejectUnauthorized:true,agent:false},res=>{
   const chunks=[];let length=0;
   res.on('error',()=>reject(Error('GPU Hub response interrupted')));
   res.on('data',chunk=>{if((length+=chunk.length)>512*1024)res.destroy();else chunks.push(chunk);});
   res.on('end',()=>{
    let data=null;
    try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{}
    resolve({status:res.statusCode,data,retryAfter:res.headers['retry-after']});
   });
  });
  const timer=setTimeout(()=>req.destroy(),timeout);
  req.on('close',()=>clearTimeout(timer));
  req.on('error',()=>reject(Error('GPU Hub HTTPS request failed or timed out')));
  req.end(body);
 });
}

export async function testGpuHub(root,{request=hubRequest,key}={}){
 key=key||await keyFor(root);
 const response=await request(key,'/v1/image-profiles');
 if(response.status!==200)throw Error('GPU Hub profile check returned HTTP '+response.status+'; the Hub API must support magazine-cover-v1');
 if(response.data?.project?.toLowerCase()!=='magarr covers')throw Error('GPU_HUB_KEY must belong to project Magarr Covers');
 if(!response.data?.profiles?.includes(gpuProfile))throw Error('GPU Hub magazine-cover-v1 profile is unavailable');
 const workers=await request(key,'/v1/worker-state');
 if(workers.status!==200||workers.data?.ready!==true||workers.data?.vision!==true||workers.data?.ocr!==true)
  throw Object.assign(Error('GPU Hub cover workers are unavailable; processing is paused until the Hub reports OCR and vision ready'),{code:'GPU_HUB_UNAVAILABLE'});
 return {ok:true,ready:true,profile:gpuProfile};
}

async function ledger(root,change){
 const previous=locks.get(root)||Promise.resolve();
 const next=previous.catch(()=>{}).then(async()=>{
  const file=privateJson(root,'gpu-hub-jobs.json'),entries=await file.read()||{};
  const result=await change(entries);await file.write(entries);return result;
 });
 locks.set(root,next);
 try{return await next;}finally{if(locks.get(root)===next)locks.delete(root);}
}

export function coverFromHub(job){
 const result=job.result;
 if(job.state!=='done'||result?.profile!==gpuProfile||typeof result.ocr!=='string'||typeof result.description!=='string')throw Error('GPU Hub returned no magazine-cover-v1 result');
 const warnings=[];
 if(result.ocr_truncated)warnings.push('Hub OCR was truncated; check the cover.');
 if(result.vision_truncated||result.cover_error)warnings.push('Hub cover metadata is incomplete; use OCR evidence and review the masthead.');
 const vision={};
 if(result.cover&&typeof result.cover==='object'&&!Array.isArray(result.cover)){
  for(const field of ['title','subtitle','author','publisher','series','year','format','summary','issueNumber','volume','issueLabel','coverDate','language','edition'])if(typeof result.cover[field]==='string')vision[field]=result.cover[field].slice(0,500);
  if(Number.isFinite(result.cover.confidence))vision.confidence=Math.max(0,Math.min(1,result.cover.confidence));
 }
 return {text:result.ocr,vision,warnings,codes:Array.isArray(result.codes)?result.codes.filter(x=>typeof x==='string'):[],hub:{id:job.id,profile:gpuProfile,ocr:result.ocr,description:result.description,ocr_truncated:Boolean(result.ocr_truncated),vision_truncated:Boolean(result.vision_truncated)}};
}

export function readHubCover(root,bytes,options={}){
 const mimeType=imageType(bytes),hash=createHash('sha256').update(bytes).update(gpuProfile).digest('hex'),key=root+'|'+hash;
 if(active.has(key))return active.get(key);
 const run=runCover(root,bytes,mimeType,hash,options).finally(()=>active.delete(key));active.set(key,run);return run;
}

async function runCover(root,bytes,mimeType,hash,{request=hubRequest,key,save=change=>ledger(root,change),sleep=delay,now=Date.now,waitMs=300000}={}){
 key=key||await keyFor(root);
 const started=now(),deadline=started+Math.min(300000,waitMs);
 let entry=await save(entries=>entries[hash]);
 if(entry?.state==='done')return {...coverFromHub(entry.job),elapsedMs:now()-started};
 if(entry?.state==='submitting'||entry?.state==='ambiguous')throw Error('Previous GPU Hub submission is uncertain. Check Hub activity before any new POST.');
 if(entry?.state==='error')throw Error('Saved GPU Hub job failed: '+entry.id+'; review it before resubmitting');
 if(!entry){
  await testGpuHub(root,{request,key});
  await save(entries=>{
   if(Object.keys(entries).length>=10000)throw Error('GPU Hub job ledger is full; archive reviewed records first');
   entries[hash]={state:'submitting',created:new Date().toISOString()};
  });
  let response,attempt=0;
  try{
   while(true){
    response=await request(key,'/v1/images',{method:'POST',body:bytes,mimeType,timeout:Math.max(1,Math.min(60000,deadline-now()))});
    if(response.status!==429)break;
    const seconds=Number(response.retryAfter),backoff=Math.max(5000,Math.min(60000,Number.isFinite(seconds)&&seconds>0?seconds*1000:5000*2**Math.min(attempt++,4)));
    if(now()+backoff>=deadline){await save(entries=>{delete entries[hash];});throw Object.assign(Error('GPU Hub queue busy; retry later'),{knownRejected:true});}
    await sleep(backoff);
   }
  }catch(error){
   if(!error.knownRejected)await save(entries=>{entries[hash]={state:'ambiguous'};});
   throw Error(error.knownRejected?error.message:'GPU Hub submission uncertain; no POST retry was made. Check Hub activity.');
  }
  if(response.status!==202){
   if([400,401,403,413,415,422,503].includes(response.status))await save(entries=>{delete entries[hash];});
   else await save(entries=>{entries[hash]={state:'ambiguous'};});
   throw Error('GPU Hub submission returned HTTP '+response.status);
  }
  const id=response.data?.id;
  if(!/^[a-f0-9]{32}$/.test(id||''))throw Error('GPU Hub accepted the image without a valid ID. Do not repeat the POST.');
  entry={id,state:'pending'};
  await save(entries=>{entries[hash]=entry;});
  if(response.data?.profile!==gpuProfile)throw Error('Hub did not acknowledge magazine profile; job ID saved. Do not repeat the POST.');
 }
 let interval=4000;
 while(now()<deadline){
  if(now()+interval>=deadline)break;
  await sleep(interval);
  let response;
  try{response=await request(key,'/v1/images/'+entry.id,{timeout:Math.max(1,Math.min(30000,deadline-now()))});}
  catch{interval=Math.min(60000,interval*2);continue;}
  if(response.status===429||response.status>=500){const retry=Number(response.retryAfter);interval=Math.min(60000,Math.max(interval*2,Number.isFinite(retry)?retry*1000:0));continue;}
  if(response.status!==200)throw Object.assign(Error('GPU Hub polling returned HTTP '+response.status+'; job ID saved'),{jobId:entry.id});
  const job=response.data;
  if(job?.id!==entry.id||!['pending','running','done','error'].includes(job?.state))throw Error('Invalid Hub job response; job ID saved');
  if(job.state==='error'){await save(entries=>{entries[hash]={id:entry.id,state:'error'};});throw Error('GPU Hub processing failed; job ID '+entry.id);}
  if(job.state==='done'){
   const cover=coverFromHub(job);
   await save(entries=>{entries[hash]={id:entry.id,state:'done',job};});
   return {...cover,elapsedMs:now()-started};
  }
  interval=4000;
 }
 throw pending(entry.id);
}
