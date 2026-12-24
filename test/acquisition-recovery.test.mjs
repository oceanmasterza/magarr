import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';
import {JobStore} from '../src/jobs.mjs';import {TorrentWorker} from '../src/worker.mjs';import {jobDiagnostics} from '../src/job-diagnostics.mjs';
import {failJob,replacementPolicy} from '../src/failed-downloads.mjs';import {Blocklist} from '../src/blocklist.mjs';import {planAcquisition} from '../src/upgrade-plan.mjs';import {verifiedCopy} from '../src/importer.mjs';
import {MonitorStore,MonitorWorker} from '../src/monitor.mjs';import {PackAcquisition} from '../src/pack-acquisition.mjs';import {defaultProfile} from '../src/quality.mjs';

const hash='c'.repeat(40),hour=3600000;
const active=left=>({progress:left?0.5:1,amount_left:left,state:left?'downloading':'uploading',save_path:'unused'});
const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2026-01',coverLabel:'January 2026'}}:kind==='edition'?{id:'en',document:{publicationId:'pub',label:'English'}}:{id:'pub',document:{title:'Flower'}}};

test('separate client outages during one long download never add up to an abandoned job',async()=>{
 const jobs=new JobStore(':memory:');let time=0,online=true,left=1000;try{
  jobs.save({id:hash,issueId:'137',protocol:'torrent',state:'downloading'},'Fixture');
  const worker=new TorrentWorker({jobs,clock:()=>time,qbit:{get:async()=>{if(!online)throw Error('connect ECONNREFUSED');return active(left);},enforceSeedPolicy:async()=>{}}});
  for(let i=0;i<8;i++){online=false;await worker.tick();assert.equal(jobs.get(hash).workerError,'client-or-import-error');online=true;left-=10;time+=hour;await worker.tick();time+=hour;
   const job=jobs.get(hash);assert.equal(job.state,'downloading');assert.equal(job.workerError,undefined);assert.equal(job.attempts,0);assert.equal(jobDiagnostics(job),null);}
 }finally{jobs.close();}
});

test('a download without progress is reported as stalled, stays failable, and clears itself when data arrives',async()=>{
 const jobs=new JobStore(':memory:');let time=1000,left=500,state='stalledDL';try{
  jobs.save({id:hash,issueId:'137',protocol:'torrent',state:'downloading'},'Fixture');
  const worker=new TorrentWorker({jobs,clock:()=>time,qbit:{get:async()=>({...active(left),state}),enforceSeedPolicy:async()=>{}}});
  await worker.tick();time+=5*hour;await worker.tick();assert.equal(jobs.get(hash).workerError,undefined);
  time+=2*hour;await worker.tick();let job=jobs.get(hash);assert.equal(job.state,'downloading');assert.equal(job.workerError,'download-stalled');
  const shown=jobDiagnostics(job);assert.equal(shown.code,'download-stalled');assert.equal(shown.canFail,true);
  const events=jobs.history(hash).length;time+=hour;await worker.tick();assert.equal(jobs.history(hash).length,events);
  left=400;time+=hour;await worker.tick();job=jobs.get(hash);assert.equal(job.workerError,undefined);assert.equal(jobDiagnostics(job),null);
  // A torrent the user paused is not stalled.
  state='pausedDL';time+=20*hour;await worker.tick();time+=20*hour;await worker.tick();assert.equal(jobs.get(hash).workerError,undefined);
 }finally{jobs.close();}
});

test('an invalid document and an occupied destination each name their own reason, and the next job still runs',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-recovery-')),jobs=new JobStore(':memory:');try{
  const downloads=path.join(root,'downloads'),library=path.join(root,'library');await mkdir(downloads);await mkdir(library);
  const files={['1'.repeat(40)]:'broken.pdf',['2'.repeat(40)]:'other.pdf',['3'.repeat(40)]:'good.pdf'};
  for(const [id,name] of Object.entries(files)){await writeFile(path.join(downloads,name),name);jobs.save({id,issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:library,importDestination:path.join(library,name)},'Fixture');}
  await writeFile(path.join(library,'other.pdf'),'a different library file');
  const qbit={get:async()=>({...active(0),save_path:downloads}),enforceSeedPolicy:async()=>{},files:async id=>[{name:files[id],size:files[id].length,progress:1}]};
  await new TorrentWorker({jobs,qbit,metadata,minimumFreeSpaceMiB:0,inspect:async file=>{if(file.endsWith('broken.pdf'))throw Error('File is not a PDF');return {pages:1,format:'pdf'};}}).tick();
  assert.equal(jobs.get('1'.repeat(40)).workerError,'document-unreadable');assert.equal(jobs.get('2'.repeat(40)).workerError,'destination-conflict');assert.equal(jobs.get('3'.repeat(40)).state,'imported');
  assert.equal(jobDiagnostics(jobs.get('1'.repeat(40))).code,'document-unreadable');assert.equal(jobDiagnostics(jobs.get('2'.repeat(40))).code,'destination-conflict');
  assert.equal(await readFile(path.join(library,'other.pdf'),'utf8'),'a different library file');assert.deepEqual((await readdir(downloads)).sort(),['broken.pdf','good.pdf','other.pdf']);
 }finally{jobs.close();await rm(root,{recursive:true,force:true});}
});

function monitorFixture(submit,all=()=>[]){
 const store=new MonitorStore(':memory:'),profiles={list:()=>[{document:defaultProfile}]},item=id=>({id,issueId:'137',eligible:true});
 store.configure({issueId:'137',enabled:true,query:'Flower 137'},metadata,profiles);
 return {store,worker:new MonitorWorker({store,metadata,profiles,jobs:{all},clock:()=>0,search:{search:async()=>({items:[item('first'),item('second'),item('third')]})},acquisition:{submit}})};
}
test('automatic search moves on to the next release when the best one cannot be grabbed',async()=>{
 const asked=[],f=monitorFixture(async id=>{asked.push(id);if(id==='first')throw Error('Invalid torrent payload; single document matching the selected format required');return {existing:false};});
 try{await f.worker.tick();assert.deepEqual(asked,['first','second']);assert.equal(f.store.get('137').status,'submitted');assert.equal(f.store.get('137').failures,0);}finally{f.store.close();}
});
test('automatic search never grabs a second release once a submission may have reached a client',async()=>{
 const asked=[],jobs=[],f=monitorFixture(async id=>{asked.push(id);jobs.push({issueId:'137',state:'submitting'});throw Object.assign(Error('submission_requires_reconciliation'),{code:'submission_requires_reconciliation'});},()=>jobs);
 try{await f.worker.tick();assert.deepEqual(asked,['first']);}finally{f.store.close();}
});
test('a grab that is already running postpones the monitor without counting a failure',async()=>{
 const asked=[],f=monitorFixture(async id=>{asked.push(id);throw Object.assign(Error('submission_busy'),{code:'submission_busy'});});
 try{await f.worker.tick();const saved=f.store.get('137');assert.deepEqual(asked,['first']);assert.equal(saved.failures,0);assert.equal(saved.nextSearchAt,60000);}finally{f.store.close();}
});

const encode=value=>Buffer.isBuffer(value)?Buffer.concat([Buffer.from(value.length+':'),value]):typeof value==='string'?encode(Buffer.from(value)):typeof value==='number'?Buffer.from('i'+value+'e'):Array.isArray(value)?Buffer.concat([Buffer.from('l'),...value.map(encode),Buffer.from('e')]):Buffer.concat([Buffer.from('d'),...Object.keys(value).sort().flatMap(key=>[encode(key),encode(value[key])]),Buffer.from('e')]);
async function packFixture(run){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-pack-recovery-')),jobs=new JobStore(':memory:');try{
  const downloadRoot=path.join(root,'downloads'),clientDirectory=path.join(root,'client-folder'),libraryRoot=path.join(root,'library');for(const dir of [downloadRoot,path.join(clientDirectory,'Pack'),libraryRoot])await mkdir(dir,{recursive:true});
  for(const name of ['one.pdf','two.pdf'])await writeFile(path.join(clientDirectory,'Pack',name),'%PDF-'+name.slice(0,3));
  const bytes=encode({announce:'https://tracker.invalid/a',info:{name:'Pack',files:[{length:8,path:['one.pdf']},{length:8,path:['two.pdf']}]}}),state={present:false,submits:0,refuse:false};
  const candidate={protocol:'torrent',expiresAt:1e6,profileId:defaultProfile.id,release:{title:'Magazine PDF pack',size:16}};
  const search={clock:()=>0,results:new Map([['result',candidate]]),profiles:{list:()=>[{document:{...defaultProfile,minBytes:1}}]},sourcePermitted:()=>true,catalogue:()=>[]};
  const qbit={directory:clientDirectory,submit:async()=>{state.submits++;if(state.refuse)throw Error('connect ECONNREFUSED');state.present=true;},get:async()=>state.present?{progress:1,amount_left:0,state:'uploading',save_path:state.savePath||clientDirectory}:null,enforceSeedPolicy:async()=>{},files:async()=>['one','two'].map(name=>({name:'Pack/'+name+'.pdf',size:8,progress:1}))};
  const meta={get:(kind,id)=>kind==='issue'?{id,document:{editionId:'ed',coverLabel:id,number:id,status:'user-verified',kind:'regular'}}:kind==='edition'?{id:'ed',document:{publicationId:'pub',label:'English'}}:{id:'pub',document:{title:'Magazine'}}};
  await run({root,jobs,state,service:new PackAcquisition({jobs,search,metadata:meta,qbit,client:{fetchTorrent:async()=>bytes},downloadRoot,libraryRoot,inspect:async()=>({pages:1,format:'pdf'}),minimumFreeSpaceMiB:0,clock:()=>0})});
 }finally{jobs.close();await rm(root,{recursive:true,force:true});}
}
const grab=async service=>service.grab({reviewId:(await service.preview({resultId:'result'})).reviewId,confirmed:true});
test('a pack saved in the folder set on the download client can be mapped and imported',()=>packFixture(async f=>{
 const parent=await grab(f.service);await f.service.tick();assert.equal((await f.service.inventory({parentId:parent.id})).items.length,2);
 const review=await f.service.previewImports({parentId:parent.id,mappings:[{name:'Pack/one.pdf',issueId:'one'}]});assert.equal((await f.service.importReviewed({reviewId:review.reviewId,confirmed:true})).items[0].state,'imported');
 // A location that is neither the download root nor the client's own folder is still refused.
 f.state.savePath=f.root;await assert.rejects(f.service.inventory({parentId:parent.id}),{code:'pack_source_root_changed'});
}));
test('a pack that never reached the client can be reviewed and grabbed again',()=>packFixture(async f=>{
 f.state.refuse=true;await assert.rejects(grab(f.service),{code:'pack_submission_requires_reconciliation'});await f.service.tick();assert.equal(f.jobs.all()[0].workerError,'pack_reconciliation_required');
 f.state.refuse=false;const again=await grab(f.service);assert.equal(again.state,'pack-downloading');assert.equal(f.state.submits,2);assert.equal(f.jobs.all().length,1);assert.equal(f.jobs.all()[0].workerError,undefined);
 // Once the client has it, another review reuses the job and submits nothing.
 assert.equal((await grab(f.service)).existing,true);assert.equal(f.state.submits,2);
}));

test('a magnet without peers is reported as stalled, and a paused transfer from any client is not',async()=>{
 const jobs=new JobStore(':memory:');let time=1000,row={progress:0,amount_left:0,state:'metaDL'};try{
  jobs.save({id:hash,issueId:'137',protocol:'torrent',state:'downloading'},'Fixture');
  const worker=new TorrentWorker({jobs,clock:()=>time,qbit:{get:async()=>row,enforceSeedPolicy:async()=>{}}});
  await worker.tick();time+=7*hour;await worker.tick();assert.equal(jobs.get(hash).workerError,'download-stalled');
  row={progress:0.5,amount_left:9,state:'stopped',activity:'paused'};await worker.tick();time+=20*hour;await worker.tick();assert.equal(jobs.get(hash).workerError,undefined);
 }finally{jobs.close();}
});
test('a stuck Usenet job can be marked failed, which frees its issue for another release',()=>{
 const jobs=new JobStore(':memory:');try{
  const blocklist=new Blocklist(jobs.db),job={id:'nzb-1',issueId:'137',protocol:'usenet',state:'attention',resumeState:'downloading',workerError:'payload-requires-review',title:'Flower 137',releaseTitle:'Flower 137 PDF',releaseSize:4096};
  jobs.save(job,'Fixture');assert.equal(jobDiagnostics(job).canFail,true);assert.equal(planAcquisition(jobs.all(),'137',{},{}).reason,'acquisition-pending');
  assert.deepEqual(failJob({jobs,id:'nzb-1',blocklist}),{id:'nzb-1',state:'failed',blocked:true,searchQueued:false});
  assert.equal(blocklist.has({title:'Flower 137 PDF',size:4096},'usenet'),true);assert.equal(planAcquisition(jobs.all(),'137',{},{}).existing,undefined);
  // Failing it by hand is the review; only failures nobody looked at hold back automatic replacements.
  assert.equal(replacementPolicy(jobs.all(),'137').allowed,true);
 }finally{jobs.close();}
});
test('a copy that cannot be published leaves no staging file behind and never touches the source',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-publish-'));try{
  const source=path.join(root,'issue.pdf'),library=path.join(root,'library'),destination=path.join(library,'issue.pdf');await writeFile(source,'%PDF-source');
  await assert.rejects(verifiedCopy({source,destination,libraryRoot:library,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0,publish:async(from,to)=>{await writeFile(to,'%PDF-another writer');throw Object.assign(Error('refused'),{code:'EPERM'});}}),{code:'destination_conflict',status:409});
  assert.deepEqual(await readdir(library),['issue.pdf']);assert.equal(await readFile(destination,'utf8'),'%PDF-another writer');assert.equal(await readFile(source,'utf8'),'%PDF-source');
 }finally{await rm(root,{recursive:true,force:true});}
});
