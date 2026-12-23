import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';
import {JobStore} from '../src/jobs.mjs';import {TorrentWorker} from '../src/worker.mjs';import {PackAcquisition} from '../src/pack-acquisition.mjs';import {defaultProfile} from '../src/quality.mjs';
import {ManualImporter} from '../src/manual-import.mjs';import {AcquisitionHistory} from '../src/acquisition-history.mjs';import {planAcquisition} from '../src/upgrade-plan.mjs';import {sha256} from '../src/importer.mjs';

const hash='d'.repeat(40);
const magnetJob=()=>({id:hash,issueId:'325',protocol:'torrent',state:'submitting',title:'Flower 2025-03',metadata:{infoHash:hash,files:[],totalSize:4096,magnet:true}});

test('a magnet left submitting after a timed-out add is reconciled by infohash without a second add',async()=>{
 const jobs=new JobStore(':memory:');try{
  jobs.save(magnetJob(),'Submission outcome uncertain; reconcile client before retrying');let adds=0;const asked=[];
  const qbit={submit:async()=>{adds++;},submitMagnet:async()=>{adds++;},get:async id=>{asked.push(id);return {hash,progress:0,amount_left:4096,state:'metaDL'};},enforceSeedPolicy:async()=>{}};
  await new TorrentWorker({jobs,qbit,clock:()=>1000}).tick();
  assert.deepEqual(asked,[hash]);assert.equal(jobs.get(hash).state,'downloading');assert.equal(adds,0);assert.match(jobs.history(hash).at(-1).event,/reconciled without duplicate grab/);
 }finally{jobs.close();}
});

test('a magnet the client never accepted fails cleanly after bounded retries and the issue is searched again',async()=>{
 const jobs=new JobStore(':memory:');try{
  jobs.save(magnetJob(),'Submission outcome uncertain; reconcile client before retrying');let adds=0,calls=0,time=0;const saved=[];
  const qbit={submit:async()=>{adds++;},submitMagnet:async()=>{adds++;},get:async()=>{calls++;return null;}};
  const monitors={get:id=>id==='325'?{issueId:'325',enabled:true,revision:1,failures:2,nextSearchAt:9e15}:null,isEnabled:m=>m.enabled,save:m=>saved.push(m)};
  const worker=new TorrentWorker({jobs,qbit,monitors,clock:()=>time});
  for(let i=0;i<4;i++){await worker.tick();assert.equal(jobs.get(hash).state,'submitting');time=jobs.get(hash).nextAttemptAt;}
  await worker.tick();const job=jobs.get(hash);
  assert.equal(job.state,'failed');assert.equal(job.failedFrom,'submitting');assert.equal(job.workerError,'client-job-missing');assert.equal(job.nextAttemptAt,undefined);
  assert.ok(time<=20*60000,'bounded: under twenty minutes of retries');assert.equal(adds,0);assert.equal(calls,5);
  assert.equal(saved.length,1);assert.equal(saved[0].status,'search-queued');assert.equal(saved[0].nextSearchAt,time);
  // The issue is free for the next search, and the worker leaves the failed job alone.
  assert.equal(planAcquisition(jobs.all(),'325',{title:'Other',size:1},{allowUpgrades:false}).existing,undefined);
  time+=3600000;await worker.tick();assert.equal(calls,5);assert.equal(jobs.get(hash).state,'failed');assert.equal(jobs.notifications()[0].state,'failed');
 }finally{jobs.close();}
});

const encode=value=>Buffer.isBuffer(value)?Buffer.concat([Buffer.from(value.length+':'),value]):typeof value==='string'?encode(Buffer.from(value)):typeof value==='number'?Buffer.from('i'+value+'e'):Array.isArray(value)?Buffer.concat([Buffer.from('l'),...value.map(encode),Buffer.from('e')]):Buffer.concat([Buffer.from('d'),...Object.keys(value).sort().flatMap(key=>[encode(key),encode(value[key])]),Buffer.from('e')]);
test('a pack reported under a remote path is mapped through source mappings before inspection and import',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-pack-remote-')),jobs=new JobStore(':memory:');try{
  const downloadRoot=path.join(root,'downloads'),nas=path.join(root,'nas'),libraryRoot=path.join(root,'library');for(const dir of [downloadRoot,path.join(nas,'packs','Pack'),libraryRoot])await mkdir(dir,{recursive:true});
  for(const name of ['one.pdf','two.pdf'])await writeFile(path.join(nas,'packs','Pack',name),'%PDF-'+name.slice(0,3));
  const bytes=encode({announce:'https://tracker.invalid/a',info:{name:'Pack',files:[{length:8,path:['one.pdf']},{length:8,path:['two.pdf']}]}}),state={present:false},inspected=[];
  const search={clock:()=>0,results:new Map([['result',{protocol:'torrent',expiresAt:1e6,profileId:defaultProfile.id,release:{title:'Magazine PDF pack',size:16}}]]),profiles:{list:()=>[{document:{...defaultProfile,minBytes:1}}]},sourcePermitted:()=>true,catalogue:()=>[]};
  // The client runs elsewhere: it reports its own paths and has no mapping of its own.
  const qbit={directory:'/downloads/packs',submit:async()=>{state.present=true;},get:async()=>state.present?{progress:1,amount_left:0,state:'uploading',save_path:'/downloads/packs'}:null,enforceSeedPolicy:async()=>{},files:async()=>['one','two'].map(name=>({name:'Pack/'+name+'.pdf',size:8,progress:1}))};
  const meta={get:(kind,id)=>kind==='issue'?{id,document:{editionId:'ed',coverLabel:id,number:id,status:'user-verified',kind:'regular'}}:kind==='edition'?{id:'ed',document:{publicationId:'pub',label:'English'}}:{id:'pub',document:{title:'Magazine'}}};
  const service=sourceMappings=>new PackAcquisition({jobs,search,metadata:meta,qbit,client:{fetchTorrent:async()=>bytes},downloadRoot,libraryRoot,inspect:async file=>{inspected.push(file);return {pages:1,format:'pdf'};},minimumFreeSpaceMiB:0,clock:()=>0,sourceMappings});
  const mapped=service([{remote:'/downloads',local:nas}]),parent=await mapped.grab({reviewId:(await mapped.preview({resultId:'result'})).reviewId,confirmed:true});await mapped.tick();
  // Without the mapping the remote folder does not exist on this machine: nothing can be listed or imported.
  await assert.rejects(service([]).inventory({parentId:parent.id}));assert.equal(inspected.length,0);
  assert.equal((await mapped.inventory({parentId:parent.id})).items.length,2);
  const review=await mapped.previewImports({parentId:parent.id,mappings:[{name:'Pack/one.pdf',issueId:'one'}]}),result=await mapped.importReviewed({reviewId:review.reviewId,confirmed:true});
  assert.equal(result.items[0].state,'imported');assert.ok(inspected.length>0&&inspected.every(file=>file.includes(path.join('nas','packs','Pack')+path.sep)));
  const imported=jobs.all().find(job=>job.state==='imported'&&job.import);assert.equal(await readFile(imported.import.destination,'utf8'),'%PDF-one');assert.equal(await readFile(path.join(nas,'packs','Pack','one.pdf'),'utf8'),'%PDF-one');
 }finally{jobs.close();await rm(root,{recursive:true,force:true});}
});

const catalogue={get:(kind,id)=>kind==='issue'?(id==='325'?{id:'325',document:{editionId:'en',coverDate:'2025-03',coverLabel:'March'}}:null):kind==='edition'?{id:'en',document:{publicationId:'flower',label:'English'}}:{id:'flower',document:{title:'Flower'}},list:kind=>({publication:[{id:'flower',document:{title:'Flower'}}],edition:[{id:'en',document:{publicationId:'flower'}}],issue:[{id:'325',document:{editionId:'en'}}]}[kind]||[])};
async function importerFixture(){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-gaps-')),downloads=path.join(root,'downloads'),telegram=path.join(root,'telegram-downloads');await mkdir(downloads);await mkdir(telegram);
 const file=path.join(telegram,'flower.pdf'),bytes='%PDF-1.4\ngaps fixture';await writeFile(file,bytes);
 const jobs=new JobStore(':memory:'),importer=new ManualImporter({metadata:catalogue,jobs,downloadRoot:downloads,libraryRoot:path.join(root,'library'),minimumFreeSpaceMiB:0,inspect:async()=>({pages:3,format:'pdf'}),extraSourceRoots:[telegram]});
 return {root,downloads,file,bytes,jobs,importer,close:async()=>{jobs.close();await rm(root,{recursive:true,force:true});}};
}

test('a confirmed handed-off download leaves the queue and has a history entry with source, issue and file',async()=>{
 const f=await importerFixture();try{
  const queued=await f.importer.queueDownloaded({protocol:'telegram',id:'dl-9',name:'Flower March 2025.pdf',size:Buffer.byteLength(f.bytes),sha256:await sha256(f.file),path:f.file});
  const app=await readFile(new URL('../web/app.js',import.meta.url),'utf8'),source=app.match(/function isQueuedJob\(job\)\{[^}]*\}/)?.[0];assert.ok(source);
  const isQueuedJob=vm.runInNewContext('('+source+')');assert.equal(isQueuedJob(f.jobs.get(queued.id)),true);
  await f.importer.importQueued({id:queued.id,issueId:'325',confirmed:true});
  assert.equal(isQueuedJob(f.jobs.get(queued.id)),false);assert.equal(f.jobs.all().filter(isQueuedJob).length,0);
  const items=new AcquisitionHistory({jobs:f.jobs,metadata:catalogue}).list().items.filter(item=>item.jobId===queued.id),done=items.find(item=>item.eventType==='import');
  assert.equal(items.length,2);assert.ok(done);assert.match(done.event,/verified copy imported; downloaded source retained/);
  assert.equal(done.protocol,'telegram');assert.equal(done.source.provider,'telegram');assert.equal(done.issueId,'325');assert.equal(done.publicationTitle,'Flower');
  assert.equal(done.title,'Flower March 2025.pdf');assert.deepEqual(done.quality,{profile:null,format:'pdf',size:Buffer.byteLength(f.bytes),pages:3});
  assert.equal(new AcquisitionHistory({jobs:f.jobs,metadata:catalogue}).list({publicationId:'flower',eventType:'import'}).items.some(item=>item.jobId===queued.id),true);
 }finally{await f.close();}
});

test('manual import and preview refusals always carry a status and a code',async()=>{
 const f=await importerFixture();try{
  const missing=path.join(f.root,'downloads','gone.pdf'),coded=(promise,status,code)=>assert.rejects(promise,error=>{assert.equal(error.status,status,error.message);assert.equal(error.code,code);return true;});
  for(const call of [input=>f.importer.import({...input,confirmed:true}),input=>f.importer.preview(input)]){
   await coded(call({}),400,'invalid_issue');
   await coded(call({issueId:'nope',relativePath:f.file}),404,'issue_not_found');
   await coded(call({issueId:'325'}),400,'invalid_document_path');
   await coded(call({issueId:'325',relativePath:missing}),404,'file_not_found');
   await coded(call({issueId:'325',relativePath:'gone.pdf'}),404,'file_not_found');
   await coded(call({issueId:'325',relativePath:'../escape.pdf'}),400,'invalid_document_path');
   await coded(call({issueId:'325',relativePath:f.downloads+'.pdf'}),404,'file_not_found');
  }
  await mkdir(path.join(f.downloads,'folder.pdf'));await coded(f.importer.preview({issueId:'325',relativePath:path.join(f.downloads,'folder.pdf')}),400,'source_not_a_file');
  await coded(f.importer.import({}),400,'confirmation_required');
  await coded(f.importer.import({issueId:'325',relativePath:f.file,confirmed:true,previewId:'unknown'}),409,'preview_expired');
  // Busy importer: a second request during a running one is refused, not queued into a failure.
  const first=f.importer.preview({issueId:'325',relativePath:f.file});await coded(f.importer.import({issueId:'325',relativePath:f.file,confirmed:true}),409,'import_busy');await coded(f.importer.preview({issueId:'325',relativePath:f.file}),409,'import_busy');
  assert.ok((await first).previewId);assert.equal(f.jobs.all().length,0);
 }finally{await f.close();}
});
