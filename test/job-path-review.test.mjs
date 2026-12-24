import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,stat} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';
import {JobStore} from '../src/jobs.mjs';import {Blocklist} from '../src/blocklist.mjs';import {failJob} from '../src/failed-downloads.mjs';import {AcquisitionService} from '../src/acquisition.mjs';
import {TorrentWorker} from '../src/worker.mjs';import {SabWorker} from '../src/sab-worker.mjs';import {verifiedCopy} from '../src/importer.mjs';import {defaultProfile} from '../src/quality.mjs';

const hash='e'.repeat(40);
// Reaches the infohash checks of submit() without the catalogue: an inspection-only magnet grab.
async function magnetFixture(run){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-review-')),jobs=new JobStore(':memory:');try{
  const blocklist=new Blocklist(jobs.db),profile={...defaultProfile,minBytes:1},adds=[];
  const release={title:'Flower Magazine 2026-01 PDF',size:5000000,indexerId:3};
  const search={clock:()=>0,results:new Map([['result',{protocol:'torrent',expiresAt:1e6,profileId:profile.id,release}]]),profiles:{list:()=>[{document:profile}]},catalogue:()=>[{id:'flower-2026-01',publicationId:'flower',publicationTitle:'Flower Magazine',publicationAliases:[],edition:'UK',language:'en',status:'publisher-verified',kind:'regular',coverDate:'2026-01'}],blocklist};
  const qbit={submitMagnet:async(uri,options)=>{adds.push(options.hash);},get:async()=>({hash,progress:0,amount_left:1,state:'metaDL'}),enforceSeedPolicy:async()=>{}};
  const service=new AcquisitionService({search,jobs,qbit,client:{fetchTorrent:async()=>({magnet:'magnet:?xt=urn:btih:'+hash,infoHash:hash})},root,downloadRoot:path.join(root,'downloads'),libraryRoot:path.join(root,'library')});
  await run({jobs,blocklist,adds,service,release,grab:()=>service.submit('result',{inspectionOnly:true,confirmed:true})});
 }finally{jobs.close();await rm(root,{recursive:true,force:true});}
}

test('a magnet the user marked failed is blocklisted by infohash and is not grabbed again',()=>magnetFixture(async f=>{
 let first;try{first=await f.grab();}catch(error){assert.fail('fixture grab refused: '+error.message);}
 assert.equal(first.state,'downloading');assert.deepEqual(f.adds,[hash]);assert.equal(f.jobs.get(hash).releaseSize,5000000);
 const job=f.jobs.get(hash);delete job.inspectionOnly;f.jobs.save(job);
 const result=failJob({jobs:f.jobs,id:hash,blocklist:f.blocklist});
 assert.equal(result.blocked,true);
 // Another indexer lists the same torrent under a different name and size: only the infohash still matches.
 f.release.title='Flower Magazine January 2026 PDF';f.release.size=5000123;assert.equal(f.blocklist.has(f.release,'torrent'),false);assert.equal(f.blocklist.hasInfoHash(hash),true);assert.equal(f.blocklist.hasInfoHash(hash.toUpperCase()),true);
 await assert.rejects(f.grab(),{code:'release_blocklisted'});assert.deepEqual(f.adds,[hash]);assert.equal(f.jobs.get(hash).state,'failed');
 // Removing the block is the user's way back; the client still holds the torrent, nothing was removed.
 // Both entries (infohash, and title plus size) share a timestamp, so their order in the list is not fixed.
 assert.equal(f.blocklist.list().length,2);for(const row of f.blocklist.list())f.blocklist.remove(row.id);assert.equal(f.blocklist.hasInfoHash(hash),false);assert.equal((await f.grab()).existing,false);assert.equal(f.jobs.get(hash).state,'downloading');
}));

test('a job that failed for a passing reason may be grabbed again, a manual failure without a block may not',()=>magnetFixture(async f=>{
 await f.grab();const job=f.jobs.get(hash);
 f.jobs.save({...job,state:'failed',failure:{message:'The download client never accepted the magnet'}});
 assert.equal((await f.grab()).existing,false);assert.equal(f.adds.length,2);
 f.jobs.save({...f.jobs.get(hash),state:'failed',failure:{message:'Marked failed from the queue',manual:true}});
 await assert.rejects(f.grab(),{code:'release_blocklisted'});assert.equal(f.adds.length,2);
}));

test('a torrent grab records the indexer size so the title-and-size block matches what search sees',()=>{
 const jobs=new JobStore(':memory:');try{
  const blocklist=new Blocklist(jobs.db);
  jobs.save({id:hash,issueId:'i',protocol:'torrent',state:'downloading',title:'Flower 2026-01',releaseTitle:'Flower 2026-01',releaseSize:5000,metadata:{infoHash:hash,totalSize:4096}});
  failJob({jobs,id:hash,blocklist});
  assert.equal(blocklist.has({title:'Flower 2026-01',size:5000},'torrent'),true);assert.equal(blocklist.hasInfoHash(hash),true);assert.equal(jobs.get(hash).failure.infoHashBlocked,true);
 }finally{jobs.close();}
});

const metadata={get:kind=>kind==='issue'?{id:'325',document:{editionId:'en',coverDate:'2025-03',coverLabel:'March 2025'}}:kind==='edition'?{document:{publicationId:'flower',label:'English'}}:{id:'flower',document:{title:'Flower'}}};
test('a Usenet job the user failed mid-tick is not overwritten by the worker',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-review-sab-')),jobs=new JobStore(':memory:');try{
  await mkdir(path.join(root,'complete','flower'),{recursive:true});await writeFile(path.join(root,'complete','flower','x.pdf'),'%PDF-usenet');
  const base={protocol:'usenet',issueId:'325',releaseTitle:'Flower',releaseSize:10,downloadRoot:path.join(root,'complete'),libraryRoot:path.join(root,'library')};
  jobs.save({...base,id:'nzb-a',name:'Magarr-a',clientId:'a',state:'downloading'});jobs.save({...base,id:'nzb-b',name:'Magarr-b',clientId:'b',state:'submitting'});jobs.save({...base,id:'nzb-c',name:'Magarr-c',clientId:'c',state:'downloading'});
  // The client answers while the user fails all three: a (completed, would import), b (queued), c (missing).
  const fail=()=>{for(const id of ['nzb-a','nzb-b','nzb-c'])failJob({jobs,id});return {slots:[{nzo_id:'b',filename:'Magarr-b',status:'Downloading'}]};};
  const sab={queue:async()=>fail(),history:async()=>({slots:[{nzo_id:'a',name:'Magarr-a',status:'Completed',storage:path.join(root,'complete','flower')}]})};
  await new SabWorker({jobs,sab,metadata,root,minimumFreeSpaceMiB:0}).tick();
  for(const id of ['nzb-a','nzb-b','nzb-c']){const job=jobs.get(id);assert.equal(job.state,'failed',id);assert.equal(job.failure.manual,true,id);assert.equal(job.import,undefined);assert.match(jobs.history(id).at(-1).event,/marked failed/);}
  assert.deepEqual(await readdir(path.join(root,'library')).catch(()=>[]),[]);
 }finally{jobs.close();await rm(root,{recursive:true,force:true});}
});

test('a job left prepared by a crash is found in the client or failed cleanly, never added twice',async()=>{
 const jobs=new JobStore(':memory:');try{
  let adds=0,present=false,time=Date.parse('2026-01-01T00:00:00Z');const saved=[];
  const qbit={submit:async()=>{adds++;},submitMagnet:async()=>{adds++;},get:async()=>present?{hash,progress:0.2,amount_left:5,state:'downloading'}:null,enforceSeedPolicy:async()=>{}};
  const monitors={get:()=>({issueId:'325',enabled:true,revision:1}),isEnabled:m=>m.enabled,save:m=>saved.push(m)},worker=new TorrentWorker({jobs,qbit,monitors,clock:()=>time});
  const prepared=id=>({id,issueId:'325',protocol:'torrent',state:'prepared',title:'Flower',metadata:{infoHash:id,totalSize:10},createdAt:new Date(time).toISOString()});
  jobs.save(prepared(hash));await worker.tick();assert.equal(jobs.get(hash).state,'prepared','a grab that is only seconds old is left alone');
  time+=10*60000;await worker.tick();
  const job=jobs.get(hash);assert.equal(job.state,'failed');assert.equal(job.failedFrom,'prepared');assert.notEqual(job.failure.manual,true);assert.equal(adds,0);assert.equal(saved[0].status,'search-queued');
  const other='f'.repeat(40);present=true;jobs.save(prepared(other));time+=10*60000;await worker.tick();
  assert.equal(jobs.get(other).state,'downloading');assert.equal(adds,0);assert.equal(jobs.get(hash).state,'failed');
 }finally{jobs.close();}
});

test('a crash while publishing without hard links never leaves a partial file under the final name',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-review-copy-'));try{
  const source=path.join(root,'issue.pdf'),library=path.join(root,'library'),folder=path.join(library,'Flower'),destination=path.join(folder,'issue.pdf'),bytes='%PDF-1.4\nreview fixture';await writeFile(source,bytes);await mkdir(folder,{recursive:true});
  const before=await stat(source,{bigint:true}),copy=options=>verifiedCopy({source,destination,libraryRoot:library,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0,...options});
  // Leftovers of an earlier crashed attempt, a stranger's file with a similar name, and a folder named like a staging file.
  const stale=path.join(folder,'.magarr-00000000-0000-4000-8000-000000000000.partial'),stranger=path.join(folder,'.magarr-notes.partial'),directory=path.join(folder,'.magarr-11111111-1111-4111-8111-111111111111.partial');
  await writeFile(stale,'%PDF-half');await writeFile(stranger,'keep me');await mkdir(directory);
  // The volume refuses hard links, and the process dies the moment the final name is about to be written.
  let seen=null;await assert.rejects(copy({publish:async(from,to)=>{seen={staging:await readFile(from,'utf8'),final:await readdir(folder)};throw Object.assign(Error('refused'),{code:'EPERM'});},rename:async()=>{throw Object.assign(Error('power lost'),{code:'EIO'});}}),error=>error.code==='library_unavailable'&&error.cause?.code==='EIO');
  assert.equal(seen.staging,bytes);assert.equal(seen.final.includes('issue.pdf'),false);assert.equal(seen.final.includes(path.basename(stale)),false,'stale staging file removed before the new attempt');
  assert.equal((await readdir(folder)).includes('issue.pdf'),false,'no partial file under the final name');
  // The retry succeeds instead of reporting a destination conflict, and cleans up after the crashed attempt.
  const result=await copy({publish:async()=>{throw Object.assign(Error('refused'),{code:'EPERM'});}});
  assert.equal(result.alreadyImported,false);assert.equal(await readFile(destination,'utf8'),bytes);
  assert.deepEqual((await readdir(folder)).sort(),[path.basename(directory),'.magarr-notes.partial','issue.pdf'].sort());assert.equal(await readFile(stranger,'utf8'),'keep me');
  const after=await stat(source,{bigint:true});assert.equal(await readFile(source,'utf8'),bytes);assert.equal(after.ino,before.ino);assert.equal(after.mtimeMs,before.mtimeMs);assert.deepEqual((await readdir(root)).sort(),['issue.pdf','library']);
 }finally{await rm(root,{recursive:true,force:true});}
});
