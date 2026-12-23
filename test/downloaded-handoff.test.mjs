import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,stat} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';
import {ManualImporter} from '../src/manual-import.mjs';import {JobStore} from '../src/jobs.mjs';import {sha256} from '../src/importer.mjs';import {createApi} from '../src/api.mjs';

const metadata={get:kind=>kind==='issue'?{id:'325',document:{editionId:'en',coverDate:'2025-03',coverLabel:'March'}}:kind==='edition'?{document:{publicationId:'flower',label:'English'}}:{id:'flower',document:{title:'Flower'}},list:()=>[]};
const bytes='%PDF-1.4\nsynthetic telegram fixture';
async function fixture(){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-handoff-')),downloads=path.join(root,'downloads'),telegram=path.join(root,'telegram-downloads'),elsewhere=path.join(root,'elsewhere'),library=path.join(root,'library');
 for(const dir of [downloads,path.join(telegram,'channel-1'),elsewhere])await mkdir(dir,{recursive:true});
 const file=path.join(telegram,'channel-1','7-flower.pdf'),outside=path.join(elsewhere,'flower.pdf');await writeFile(file,bytes);await writeFile(outside,bytes);
 const jobs=new JobStore(':memory:'),importer=new ManualImporter({metadata,jobs,downloadRoot:downloads,libraryRoot:library,minimumFreeSpaceMiB:0,inspect:async()=>({pages:1})});
 return {root,telegram,file,outside,library,jobs,importer,hash:await sha256(file),close:async()=>{jobs.close();await rm(root,{recursive:true,force:true});}};
}
const downloaded=(f,patch={})=>({protocol:'telegram',id:'dl-1',channelId:'-1001',messageId:'7',name:'Flower March 2025.pdf',type:'pdf',size:Buffer.byteLength(bytes),sha256:f.hash,path:f.file,...patch});

test('a completed Telegram download becomes a reviewable queue job and is imported as a copy from its registered root',async()=>{
 const f=await fixture();try{
  // Before the root is registered the handoff is refused: Telegram files live outside the download root.
  await assert.rejects(f.importer.queueDownloaded(downloaded(f)),{code:'source_outside_registered_roots'});assert.equal(f.jobs.all().length,0);
  f.importer.registerSourceRoot(()=>f.telegram);
  const queued=await f.importer.queueDownloaded(downloaded(f));assert.equal(queued.state,'awaiting-review');assert.equal(queued.existing,false);
  const job=f.jobs.get(queued.id);assert.equal(job.protocol,'telegram');assert.equal(job.title,'Flower March 2025.pdf');assert.equal(job.issueId,null);assert.equal(job.origin.messageId,'7');
  assert.match(f.jobs.history(queued.id)[0].event,/explicit issue confirmation required; original retained/);assert.equal(f.jobs.notifications()[0].state,'awaiting-review');
  assert.deepEqual(await f.importer.queueDownloaded(downloaded(f)),{id:queued.id,state:'awaiting-review',existing:true});assert.equal(f.jobs.all().length,1);
  assert.deepEqual(await readdir(f.library).catch(()=>[]),[]);
  await assert.rejects(f.importer.importQueued({id:queued.id,issueId:'325'}),{code:'queued_import_review_required'});
  const before=await stat(f.file,{bigint:true}),result=await f.importer.importQueued({id:queued.id,issueId:'325',confirmed:true});
  const imported=f.jobs.get(result.id),after=await stat(f.file,{bigint:true}),copy=await stat(imported.import.destination,{bigint:true});
  assert.equal(imported.state,'imported');assert.equal(imported.import.sha256,f.hash);assert.equal(await readFile(imported.import.destination,'utf8'),bytes);
  assert.equal(await readFile(f.file,'utf8'),bytes);assert.equal(after.mtimeMs,before.mtimeMs);assert.equal(after.ino,before.ino);assert.equal(after.nlink,1n);assert.notEqual(copy.ino,after.ino);
  const done=f.jobs.get(queued.id);assert.equal(done.state,'completed');assert.equal(done.issueId,'325');assert.equal(done.importedJobId,result.id);
  await assert.rejects(f.importer.importQueued({id:queued.id,issueId:'325',confirmed:true}),{code:'queued_import_review_required'});
 }finally{await f.close();}
});

test('a handoff outside every registered root, changed since validation, or malformed is refused',async()=>{
 const f=await fixture();try{
  f.importer.registerSourceRoot(f.telegram);
  await assert.rejects(f.importer.queueDownloaded(downloaded(f,{path:f.outside})),{code:'source_outside_registered_roots'});
  await assert.rejects(f.importer.queueDownloaded(downloaded(f,{path:path.join(f.telegram,'..','elsewhere','flower.pdf')})),{code:'source_outside_registered_roots'});
  await assert.rejects(f.importer.queueDownloaded(downloaded(f,{path:'channel-1/7-flower.pdf'})),{code:'source_outside_registered_roots'});
  await assert.rejects(f.importer.queueDownloaded(downloaded(f,{path:path.join(f.telegram,'channel-1')})),{code:'source_outside_registered_roots'});
  await assert.rejects(f.importer.queueDownloaded(downloaded(f,{size:1})),{code:'downloaded_file_size_mismatch'});
  await assert.rejects(f.importer.queueDownloaded(downloaded(f,{protocol:'torrent'})),{code:'invalid_downloaded_file'});
  assert.throws(()=>f.importer.registerSourceRoot('relative/folder'),/Invalid source root/);assert.equal(f.jobs.all().length,0);
  const queued=await f.importer.queueDownloaded(downloaded(f));await writeFile(f.file,bytes+' tampered');
  await assert.rejects(f.importer.importQueued({id:queued.id,issueId:'325',confirmed:true}),{code:'download_changed_since_inspection'});assert.equal(f.jobs.get(queued.id).state,'awaiting-review');
  // A queue job whose recorded path was moved outside the registered roots is refused at confirmation too.
  f.jobs.save({...f.jobs.get(queued.id),sourcePath:f.outside,sha256:await sha256(f.outside)});
  await assert.rejects(f.importer.importQueued({id:queued.id,issueId:'325',confirmed:true}),{code:'source_outside_registered_roots'});
 }finally{await f.close();}
});

test('Relay-style import by absolute path outside the download root succeeds as a copy',async()=>{
 // Relay keeps files under <root>/relay-downloads and passes the absolute document path as relativePath.
 const f=await fixture();try{
  const result=await f.importer.import({issueId:'325',relativePath:f.outside,confirmed:true}),imported=f.jobs.get(result.id);
  assert.equal(imported.state,'imported');assert.equal(await readFile(imported.import.destination,'utf8'),bytes);assert.equal(await readFile(f.outside,'utf8'),bytes);
 }finally{await f.close();}
});

test('queue import and manual preview routes require authentication and drive the importer',async()=>{
 const f=await fixture(),token='handoff-fixture-'.repeat(4);f.importer.registerSourceRoot(f.telegram);
 const server=createApi({jobs:f.jobs,metadata,token,manualImporter:f.importer});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port+'/api/v1/',headers={Authorization:'Bearer '+token,'Content-Type':'application/json'},post=(route,body,h=headers)=>fetch(base+route,{method:'POST',headers:h,body:JSON.stringify(body)});
 try{
  const queued=await f.importer.queueDownloaded(downloaded(f));
  assert.equal((await post('jobs/'+queued.id+'/import',{issueId:'325',confirmed:true},{'Content-Type':'application/json'})).status,401);
  assert.equal((await post('manual-import/preview',{issueId:'325',relativePath:f.file},{'Content-Type':'application/json'})).status,401);
  const listed=(await (await fetch(base+'jobs',{headers})).json()).items.find(item=>item.id===queued.id);assert.equal(listed.protocol,'telegram');assert.equal(listed.state,'awaiting-review');
  const previewResponse=await post('manual-import/preview',{issueId:'325',relativePath:f.file});assert.equal(previewResponse.status,200);
  const preview=await previewResponse.json();assert.equal(preview.sha256,f.hash);assert.deepEqual(preview.blockers,[]);assert.ok(preview.previewId);assert.equal(preview.existingCopy,'absent');
  assert.equal((await post('jobs/'+queued.id+'/import',{issueId:'325'})).status,409);
  const response=await post('jobs/'+queued.id+'/import',{issueId:'325',confirmed:true});assert.equal(response.status,200);
  assert.equal(f.jobs.get((await response.json()).id).state,'imported');assert.equal(f.jobs.get(queued.id).state,'completed');assert.equal(await readFile(f.file,'utf8'),bytes);
 }finally{await new Promise(resolve=>server.close(resolve));await f.close();}
});
