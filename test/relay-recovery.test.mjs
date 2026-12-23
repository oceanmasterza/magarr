// Relay jobs must never be left where the user can neither retry nor dismiss them.
// Relay is a fake HTTP server on 127.0.0.1; nothing here talks to IRC.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,writeFile,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {RelayDownloads} from '../src/relay-downloads.mjs';
import {unpackRelayDocument} from '../src/relay-archives.mjs';

const tar=process.platform==='win32'?path.join(process.env.SystemRoot,'System32/tar.exe'):'tar';
const payload=Buffer.from('%PDF-1.4\nsynthetic relay recovery fixture'),request={issueId:'issue',networkId:'network',bot:'reader',filename:'sample.pdf',pack:1};

// Behaves like Relay 0.1.5 for the routes Magarr uses: bearer key, idempotent submit, 404 for unknown jobs, 409 when cancelling a completed file.
async function fakeRelay(t){
 const remote=new Map(),byKey=new Map(),calls=[];
 const server=http.createServer((req,res)=>{
  const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
  if(req.headers.authorization!=='Bearer test-key')return send(401,{error:'Valid Bearer API key required'});
  calls.push(req.method+' '+req.url);
  if(req.method==='POST'&&req.url==='/api/v1/jobs'){
   const key=req.headers['idempotency-key'];let job=remote.get(byKey.get(key));
   if(!job){job={id:randomUUID(),state:'completed',expectedFilename:'sample.pdf',filename:'sample.pdf',category:'magarr',bytes:payload.length,size:payload.length,sha256:createHash('sha256').update(payload).digest('hex'),speed:0,eta:0};remote.set(job.id,job);byKey.set(key,job.id);}
   return send(200,job);
  }
  const match=req.url.match(/^\/api\/v1\/jobs\/([a-f0-9-]{36})(?:\/(file|cancel|retry|pause|resume))?$/),job=match&&remote.get(match[1]);
  if(!job)return send(404,{error:'Unknown job'});
  if(match[2]==='file'){res.writeHead(200);return res.end(payload);}
  if(match[2]==='cancel'&&job.state==='completed')return send(409,{error:'Completed files cannot be cancelled'});
  return send(200,job);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
 return {url:'http://127.0.0.1:'+server.address().port,remote,byKey,calls};
}
async function fixture(t,options={}){
 const directory=await mkdtemp(path.join(tmpdir(),'magarr-relay-recovery-')),jobs=new Map(),imports=[];
 const importer={resolveRegisteredSource:async file=>file,import:async input=>{imports.push(input);if(importer.failure)throw importer.failure;return {id:'copy',sha256:'0'.repeat(64)};}};
 const relay=new RelayDownloads({directory,downloadRoot:directory,jobs:{all:()=>[...jobs.values()],get:id=>jobs.get(id),save:j=>jobs.set(j.id,j)},metadata:{get:()=>true},inspect:async()=>{},importer,...options});
 t.after(async()=>{await relay.stop();await rm(directory,{recursive:true,force:true});});
 return {relay,directory,importer,imports};
}

test('a job Relay no longer has stops polling as failed, and can be cancelled or submitted again',async t=>{
 const server=await fakeRelay(t),{relay}=await fixture(t,{record:{mode:'external',apiKey:'test-key',url:server.url}});
 const job=await relay.queue(request);job.state='downloading';job.relayId=randomUUID();
 await relay.tick();
 assert.equal(job.state,'failed');assert.equal(job.workerError,'relay_http_404');
 const polls=server.calls.length;await relay.tick();assert.equal(server.calls.length,polls,'a lost job is not polled again');
 assert.equal((await relay.action(job.id,'cancel')).state,'cancelled');assert.equal(job.relayId,undefined);
 assert.equal((await relay.action(job.id,'retry')).state,'submitting');
 await relay.tick();
 assert.equal(job.state,'completed');assert.equal(job.relayId,server.byKey.get(job.id),'the retry reuses the job id as its idempotency key');
});

test('a lost job that is still marked failed is submitted again by retry',async t=>{
 const server=await fakeRelay(t),{relay}=await fixture(t,{record:{mode:'external',apiKey:'test-key',url:server.url}});
 const job=await relay.queue(request);job.state='downloading';job.relayId=randomUUID();
 await relay.tick();assert.equal(job.state,'failed');
 assert.equal((await relay.action(job.id,'retry')).state,'submitting');assert.equal(job.workerError,undefined);
 await assert.rejects(relay.action(job.id,'pause'),{code:'relay_submission_pending'});
});

test('the integrated engine losing a job fails it instead of leaving it downloading',async t=>{
 const {relay}=await fixture(t);relay.start();
 const {networks:[network]}=relay.integrated().saveNetwork({name:'Test',host:'irc.invalid',nick:'reader',port:6697,channels:['#test']});
 const job=await relay.queue({...request,networkId:network.id});job.state='downloading';job.relayId=randomUUID();
 await relay.tick();
 assert.equal(job.state,'failed');assert.equal(job.workerError,'relay_unknown_job');
 assert.equal((await relay.action(job.id,'cancel')).state,'cancelled');
});

test('a download whose import failed can be dismissed, keeps the Relay original, and can still be retried',async t=>{
 const server=await fakeRelay(t),{relay,directory,importer,imports}=await fixture(t,{record:{mode:'external',apiKey:'test-key',url:server.url}});
 importer.failure=Object.assign(Error('Issue already has a file'),{code:'issue_has_file'});
 const job=await relay.queue(request);await relay.tick();
 assert.equal(job.state,'attention');assert.equal(job.workerError,'issue_has_file');
 const original=path.join(directory,'.magarr-relay',job.id,'sample.pdf');
 assert.equal((await relay.action(job.id,'cancel')).state,'cancelled');
 assert.equal(job.workerError,undefined);assert(!server.calls.some(call=>call.endsWith('/cancel')),'Relay is not asked to cancel a completed file');
 assert.deepEqual(await readFile(original),payload);
 await relay.tick();assert.equal(imports.length,1,'a dismissed job is not imported again on its own');
 importer.failure=null;
 assert.equal((await relay.action(job.id,'retry')).state,'downloading');await relay.tick();
 assert.equal(job.state,'completed');assert.equal(imports.length,2);assert.deepEqual(await readFile(original),payload);
});

test('a completion that does not match the request needs attention instead of polling forever',async t=>{
 const server=await fakeRelay(t),{relay,imports}=await fixture(t,{record:{mode:'external',apiKey:'test-key',url:server.url}});
 const job=await relay.queue(request);
 const submitted=await (await fetch(server.url+'/api/v1/jobs',{method:'POST',headers:{Authorization:'Bearer test-key','Idempotency-Key':job.id}})).json();
 server.remote.get(submitted.id).filename='other.pdf';
 await relay.tick();
 assert.equal(job.state,'attention');assert.equal(job.workerError,'relay_completion_invalid');assert.equal(imports.length,0);
 assert.equal((await relay.action(job.id,'cancel')).state,'cancelled');
});

test('an archive that cannot be used leaves no unpacked files behind and stays intact',async t=>{
 const {directory}=await fixture(t);
 for(const name of ['One.pdf','Two.pdf'])await writeFile(path.join(directory,name),'synthetic '+name);
 await promisify(execFile)(tar,['-cf','pack.tar','One.pdf','Two.pdf'],{cwd:directory});
 const archive=path.join(directory,'pack.tar'),before=await readFile(archive);
 await assert.rejects(unpackRelayDocument(archive),{code:'relay_archive_document_count',message:'Archive must contain exactly one magazine document'});
 await writeFile(path.join(directory,'broken.zip'),'not an archive');
 await assert.rejects(unpackRelayDocument(path.join(directory,'broken.zip')),{code:'relay_archive_invalid'});
 assert.deepEqual((await readdir(directory)).filter(name=>name.startsWith('unpack-')),[]);
 assert.deepEqual(await readFile(archive),before);
});

test('one large copy does not stop other jobs from polling, and a full disk is reported before anything is copied',async t=>{
 const hash=createHash('sha256').update(payload).digest('hex'),remote=new Map();let release,fileRequests=0;const held=new Promise(resolve=>{release=resolve;});
 const fetchImpl=async(url,options={})=>{
  if(options.method==='POST'){const id=randomUUID(),large=remote.size===0;remote.set(id,large?{id,state:'completed',expectedFilename:'sample.pdf',filename:'sample.pdf',category:'magarr',bytes:payload.length,size:payload.length,sha256:hash}:{id,state:'downloading',expectedFilename:'other.pdf',category:'magarr',bytes:10,size:1000});return Response.json({id});}
  const id=url.match(/jobs\/([a-f0-9-]{36})/)[1];
  if(url.endsWith('/file')){fileRequests++;await held;return new Response(payload);}
  return Response.json(remote.get(id));
 };
 const free={bytes:Infinity},{relay}=await fixture(t,{record:{mode:'external',apiKey:'test-key'},fetchImpl,freeSpace:async()=>free.bytes});
 const large=await relay.queue(request),other=await relay.queue({...request,filename:'other.pdf',pack:2});
 const first=relay.tick();
 for(let i=0;i<200&&!fileRequests;i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(large.state,'importing');assert.equal(other.receivedBytes,10);
 remote.get(other.relayId).bytes=600;
 const second=relay.tick();
 for(let i=0;i<200&&other.receivedBytes!==600;i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(other.receivedBytes,600,'the second job is polled while the first is still copying');assert.equal(large.state,'importing');
 await assert.rejects(relay.save({mode:'external',enabled:true,url:'http://127.0.0.1:8788'}),{code:'relay_busy'});
 release();await Promise.all([first,second]);
 assert.equal(large.state,'completed');assert.equal(fileRequests,1,'the copy is started once');
 // The second job finishes when the disk has no room: nothing is fetched and the job says why.
 Object.assign(remote.get(other.relayId),{state:'completed',filename:'other.pdf',bytes:payload.length,size:payload.length,sha256:hash});free.bytes=payload.length+1000;
 await relay.tick();
 assert.equal(other.state,'attention');assert.equal(other.workerError,'relay_insufficient_space');assert.equal(fileRequests,1);
 free.bytes=Infinity;assert.equal((await relay.action(other.id,'retry')).state,'downloading');await relay.tick();assert.equal(other.state,'completed');
});
