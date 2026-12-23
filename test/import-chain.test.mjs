import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,stat} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';
import {JobStore} from '../src/jobs.mjs';import {Blocklist} from '../src/blocklist.mjs';import {failTorrentJob} from '../src/failed-downloads.mjs';
import {verifiedCopy} from '../src/importer.mjs';import {planAcquisition} from '../src/upgrade-plan.mjs';import {TorrentWorker} from '../src/worker.mjs';import {createApi} from '../src/api.mjs';

const hash='a'.repeat(40);
const stuck=()=>({id:hash,issueId:'issue-1',protocol:'torrent',state:'attention',resumeState:'downloading',workerError:'client-needs-attention',attempts:5,nextAttemptAt:1,title:'Flower Magazine 2026-01 PDF',metadata:{infoHash:hash,totalSize:4096}});

test('a stuck torrent job is marked failed, blocklisted and searched again without touching the client',()=>{
 const jobs=new JobStore(':memory:');try{
  const blocklist=new Blocklist(jobs.db),saved=[],monitors={get:id=>id==='issue-1'?{issueId:'issue-1',enabled:true,revision:2,failures:4,nextSearchAt:9e15}:null,isEnabled:m=>m.enabled,save:m=>saved.push(m)};
  jobs.save(stuck(),'Worker attempt 5: client-needs-attention');
  // Before the fix the issue stayed blocked for good: a pending job stops every later grab.
  assert.equal(planAcquisition(jobs.all(),'issue-1',{title:'Other release',size:5000},{allowUpgrades:false}).reason,'acquisition-pending');
  const result=failTorrentJob({jobs,id:hash,blocklist,monitors,clock:()=>1000});
  assert.deepEqual(result,{id:hash,state:'failed',blocked:true,searchQueued:true});
  const job=jobs.get(hash);assert.equal(job.state,'failed');assert.equal(job.failedFrom,'downloading');assert.equal(job.resumeState,undefined);assert.equal(job.failure.manual,true);
  assert.equal(blocklist.has({title:'Flower Magazine 2026-01 PDF',size:4096},'torrent'),true);
  assert.equal(saved[0].nextSearchAt,1000);assert.equal(saved[0].status,'search-queued');assert.equal(saved[0].revision,3);
  assert.equal(planAcquisition(jobs.all(),'issue-1',{title:'Other release',size:5000},{allowUpgrades:false}).existing,undefined);
  assert.match(jobs.history(hash).at(-1).event,/retained in the download client/);
  assert.equal(jobs.notifications()[0].state,'failed');
  // A failed job is not picked up again, and the worker never contacts the client for it.
  let calls=0;return new TorrentWorker({jobs,qbit:{get:async()=>{calls++;return null;}}}).tick().then(()=>{assert.equal(calls,0);assert.equal(jobs.get(hash).state,'failed');});
 }finally{setImmediate(()=>jobs.close());}
});

test('only an unfinished torrent or Usenet job can be marked failed',()=>{
 const jobs=new JobStore(':memory:');try{
  for(const [id,patch] of [['imported',{state:'imported'}],['importing',{state:'importing'}],['direct',{protocol:'direct'}],['inspect',{inspectionOnly:true}]]){jobs.save({...stuck(),id,...patch},'Fixture');assert.throws(()=>failTorrentJob({jobs,id}),{code:'invalid_job_failure_state',status:409});assert.notEqual(jobs.get(id).state,'failed');}
  assert.throws(()=>failTorrentJob({jobs,id:'missing'}),{code:'invalid_job_failure_state'});
  // No size on the job: still failed and searchable, simply not blocklisted.
  jobs.save({...stuck(),id:'nosize',metadata:undefined},'Fixture');assert.deepEqual(failTorrentJob({jobs,id:'nosize',blocklist:new Blocklist(jobs.db)}),{id:'nosize',state:'failed',blocked:false,searchQueued:false});
 }finally{jobs.close();}
});

test('fail route requires authentication and reports the outcome',async()=>{
 const jobs=new JobStore(':memory:'),token='chain-fixture-'.repeat(4),blocklist=new Blocklist(jobs.db);jobs.save(stuck(),'Fixture');
 const server=createApi({jobs,metadata:{list:()=>[]},token,search:{blocklist}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/api/v1/jobs/'+hash+'/fail',headers={Authorization:'Bearer '+token};
 try{
  assert.equal((await fetch(url,{method:'POST'})).status,401);assert.equal(jobs.get(hash).state,'attention');
  const response=await fetch(url,{method:'POST',headers});assert.equal(response.status,200);assert.deepEqual(await response.json(),{id:hash,state:'failed',blocked:true,searchQueued:false});
  assert.equal((await fetch(url,{method:'POST',headers})).status,409);
 }finally{await new Promise(resolve=>server.close(resolve));jobs.close();}
});

test('the worker skips a job the user changed after the cycle started',async()=>{
 const first={id:'b'.repeat(40),protocol:'torrent',state:'downloading'},second={id:hash,protocol:'torrent',state:'downloading'},store=new Map([[first.id,first],[second.id,{...second}]]),asked=[];
 const jobs={all:()=>[first,second],get:id=>store.get(id),save:job=>store.set(job.id,{...job})};
 const qbit={get:async id=>{asked.push(id);if(id===first.id)store.set(second.id,{...second,state:'failed'});return {progress:0.5,amount_left:10,state:'downloading'};},enforceSeedPolicy:async()=>{}};
 await new TorrentWorker({jobs,qbit}).tick();
 assert.deepEqual(asked,[first.id]);assert.equal(store.get(second.id).state,'failed');
});

test('import still completes as a verified separate copy on a volume without hard links',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-chain-'));try{
  const downloads=path.join(root,'downloads'),library=path.join(root,'library'),source=path.join(downloads,'issue.pdf'),destination=path.join(library,'Flower','issue.pdf'),bytes='%PDF-1.4\nsynthetic fixture';
  await mkdir(downloads);await writeFile(source,bytes);const before=await stat(source,{bigint:true});
  const refused=[],publish=async(from,to)=>{refused.push([from,to]);throw Object.assign(Error('operation not permitted'),{code:'EPERM'});};
  const result=await verifiedCopy({source,destination,libraryRoot:library,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0,publish});
  assert.equal(refused.length,1);assert.equal(result.alreadyImported,false);assert.equal(await readFile(destination,'utf8'),bytes);
  const after=await stat(source,{bigint:true}),copy=await stat(destination,{bigint:true});
  assert.equal(await readFile(source,'utf8'),bytes);assert.equal(after.mtimeMs,before.mtimeMs);assert.equal(after.ino,before.ino);assert.equal(after.nlink,1n);assert.notEqual(copy.ino,after.ino);
  assert.deepEqual(await readdir(path.dirname(destination)),['issue.pdf']);assert.deepEqual(await readdir(downloads),['issue.pdf']);
  // An existing different library file is never overwritten by the fallback.
  const other=path.join(downloads,'other.pdf');await writeFile(other,'%PDF-1.4\ndifferent');
  await assert.rejects(verifiedCopy({source:other,destination,libraryRoot:library,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0,publish}),/Destination collision/);
  assert.equal(await readFile(destination,'utf8'),bytes);
 }finally{await rm(root,{recursive:true,force:true});}
});
