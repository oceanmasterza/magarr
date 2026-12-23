import test from 'node:test';
import assert from 'node:assert/strict';
import {TorrentWorker} from '../src/worker.mjs';
import {mkdir,mkdtemp,writeFile,readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {JobStore} from '../src/jobs.mjs';
import {verifiedCopy} from '../src/importer.mjs';
import {previewPath} from '../src/matcher.mjs';

test('upgrade copies to a separate destination and preserves the original library and source',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/upgrade-')),libraryRoot=path.join(root,'library');
 const issue={id:'137',edition:'English',editionId:'en',coverDate:'2024-01',coverLabel:'January 2024'},original=previewPath(libraryRoot,'MagPi',issue);
 await mkdir(path.dirname(original),{recursive:true});await writeFile(original,'original-library');const originalTime=(await stat(original)).mtimeMs;
 const source=path.join(root,'upgrade.pdf');await writeFile(source,'%PDF-1.4\nupgrade fixture');const sourceStat=await stat(source);
 const jobs=new JobStore(':memory:');try{jobs.save({id:'newhash',issueId:'137',protocol:'torrent',state:'downloading',libraryRoot,upgrade:{previousJobIds:['oldhash']}},'Upgrade prepared');
 const metadata={get:kind=>kind==='issue'?{id:'137',document:issue}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title:'MagPi'}}};
 const qbit={get:async()=>({progress:1,amount_left:0,save_path:root}),preserveForever:async()=>{},files:async()=>[{name:'upgrade.pdf',size:sourceStat.size,progress:1}]};
 await new TorrentWorker({jobs,qbit,metadata,inspect:async()=>({pages:1})}).tick();const job=jobs.get('newhash');assert.equal(job.state,'imported');assert.notEqual(job.import.destination,original);assert.equal(await readFile(original,'utf8'),'original-library');assert.equal((await stat(original)).mtimeMs,originalTime);assert.equal((await stat(source)).mtimeMs,sourceStat.mtimeMs);assert.deepEqual(await readFile(source),await readFile(job.import.destination));
 }finally{jobs.close();}
});
test('completed import recovers after copy interruption without overwriting or moving originals',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/worker-'));const source=path.join(root,'issue.pdf');await writeFile(source,'%PDF-1.4\nworker fixture bytes');const before=await stat(source);
 const filename=path.join(root,'jobs.sqlite');let jobs=new JobStore(filename);jobs.save({id:'hash',issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')},'Prepared');
 let title='Original title',preserved=0;
 const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2024-01',coverLabel:'January 2024'}}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title}}};
 const qbit={get:async()=>({progress:1,amount_left:0,save_path:root,state:'stalledUP'}),preserveForever:async()=>{preserved++;},files:async()=>[{name:'issue.pdf',size:before.size,progress:1}]};
 const inspect=async()=>({pages:1,pdfVersion:'1.4'});
 let worker=new TorrentWorker({jobs,qbit,metadata,inspect,clock:()=>0,copy:async options=>{await verifiedCopy(options);throw new Error('Simulated interruption after copy');}});
 await worker.tick();const interrupted=jobs.get('hash');assert.equal(interrupted.state,'importing');const destination=interrupted.importDestination;const copyTime=(await stat(destination)).mtimeMs;
 jobs.close();jobs=new JobStore(filename);title='Changed catalogue title';
 worker=new TorrentWorker({jobs,qbit,metadata,inspect,clock:()=>600000});await worker.tick();
 try{const recovered=jobs.get('hash');assert.equal(recovered.state,'imported');assert.equal(recovered.import.destination,destination);assert.equal(recovered.import.alreadyImported,true);assert.equal((await stat(destination)).mtimeMs,copyTime);assert.equal((await stat(source)).mtimeMs,before.mtimeMs);assert.deepEqual(await readFile(source),await readFile(destination));assert.equal(preserved,2);}finally{jobs.close();}
});
test('uncertain submission reconciles a present torrent without resubmitting',async()=>{
 const job={id:'hash',protocol:'torrent',state:'submitting'};let preserved=0;
 const worker=new TorrentWorker({jobs:{all:()=>[job],save:()=>{}},qbit:{get:async()=>({progress:.5,amount_left:100}),preserveForever:async()=>{preserved++;}}});
 await worker.tick();assert.equal(job.state,'downloading');assert.equal(preserved,1);
});
test('final job save failure remains retryable instead of being treated as completed',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/final-save-'));await writeFile(path.join(root,'issue.pdf'),'fixture');
 let saved={id:'hash',issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')};
 const jobs={all:()=>[structuredClone(saved)],save:job=>{if(job.state==='imported')throw new Error('database temporarily unavailable');saved=structuredClone(job);}};
 const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverLabel:'January',coverDate:'2024-01'}}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title:'MagPi'}}};
 const qbit={get:async()=>({progress:1,amount_left:0,save_path:root}),preserveForever:async()=>{},files:async()=>[{name:'issue.pdf',size:7,progress:1}]};
 await new TorrentWorker({jobs,metadata,qbit,copy:async()=>({sha256:'fixture'})}).tick();assert.equal(saved.state,'importing');assert.equal(saved.attempts,1);
});
test('missing torrent retries are bounded and never re-add or remove a torrent',async()=>{
 const job={id:'hash',protocol:'torrent',state:'submitting'};let time=0,calls=0;
 const worker=new TorrentWorker({clock:()=>time,jobs:{all:()=>[job],save:()=>{}},qbit:{get:async()=>{calls++;return null;}}});
 for(let i=0;i<5;i++){await worker.tick();time=job.nextAttemptAt;}
 assert.equal(job.state,'attention');assert.equal(job.resumeState,'submitting');assert.equal(job.attempts,5);await worker.tick();assert.equal(calls,5);
});
test('completed import maps a docker save path and never removes the torrent, even past its seed goal',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/qbit-remove-'));const sourceDir=path.join(root,'host-downloads'),bytes='%PDF-1.4\nseeded';await mkdir(sourceDir);await writeFile(path.join(sourceDir,'issue.pdf'),bytes);
 const jobs=new JobStore(':memory:');try{jobs.save({id:'hash',issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')},'Prepared');
 const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2024-01',coverLabel:'January 2024'}}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title:'MagPi'}}};
 const torrent={hash:'hash',progress:1,amount_left:0,save_path:'/downloads/magarr',state:'stalledUP',category:'magarr',tags:'magarr',ratio:0,ratio_limit:-1,seeding_time:0,seeding_time_limit:-1};
 let removed=0;const qbit={get:async()=>torrent,enforceSeedPolicy:async()=>{},files:async()=>[{name:'issue.pdf',size:Buffer.byteLength(bytes),progress:1}],mapSavePath:(savePath,mappings,id)=>{assert.equal(savePath,'/downloads/magarr');assert.equal(id,'hash');assert.equal(mappings[0].remote,'/downloads/magarr');return sourceDir;},removalDecision:()=>torrent.ratio_limit===0?'remove':'wait',removeAfterImport:async id=>{assert.equal(id,'hash');removed++;torrent.state='missing';}};
 await new TorrentWorker({jobs,qbit,metadata,inspect:async()=>({pages:1}),sourceMappings:[{remote:'/downloads/magarr',local:sourceDir}]}).tick();
 let job=jobs.get('hash');assert.equal(job.state,'imported');assert.equal(job.pendingTorrentRemoval,false);assert.equal(removed,0);assert.equal(await readFile(job.import.destination,'utf8'),bytes);
 torrent.ratio_limit=0;torrent.state='pausedUP';await new TorrentWorker({jobs,qbit,metadata,inspect:async()=>({pages:1}),sourceMappings:[{remote:'/downloads/magarr',local:sourceDir}]}).tick();
 job=jobs.get('hash');assert.equal(job.torrentRemoved,undefined);assert.equal(job.pendingTorrentRemoval,false);assert.equal(removed,0);assert.equal(await readFile(path.join(sourceDir,'issue.pdf'),'utf8'),bytes);
 // A removal request persisted by an older build is cancelled, not carried out.
 jobs.save({...job,pendingTorrentRemoval:true},'Legacy state');await new TorrentWorker({jobs,qbit,metadata,inspect:async()=>({pages:1})}).tick();job=jobs.get('hash');assert.equal(job.pendingTorrentRemoval,false);assert.equal(removed,0);assert.equal(await readFile(path.join(sourceDir,'issue.pdf'),'utf8'),bytes);assert.equal(await readFile(job.import.destination,'utf8'),bytes);
 }finally{jobs.close();}
});
test('worker overlap shares the same cycle and completed imports are not reprocessed',async()=>{
 let release;const gate=new Promise(r=>release=r);let calls=0;const job={id:'hash',protocol:'torrent',state:'downloading'};
 const worker=new TorrentWorker({jobs:{all:()=>[job],save:()=>{}},qbit:{get:async()=>{calls++;await gate;return {progress:.5};},preserveForever:async()=>{}}});
 const one=worker.tick(),two=worker.tick();assert.equal(one,two);release();await one;assert.equal(calls,1);job.state='imported';await worker.tick();assert.equal(calls,1);
});
