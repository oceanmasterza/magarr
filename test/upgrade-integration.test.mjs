import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {AcquisitionService} from '../src/acquisition.mjs';
import {TorrentWorker} from '../src/worker.mjs';
import {JobStore} from '../src/jobs.mjs';
import {defaultProfile} from '../src/quality.mjs';
import {sha256} from '../src/importer.mjs';

// Integrated domain/storage/copy test. The client and PDF inspector are fixtures;
// this does not claim an external tracker upgrade or prove payload quality.
test('upgrade submission survives restart, retains both acquisitions and does not re-grab at cutoff',async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/upgrade-integration-'));
 const libraryRoot=path.join(root,'library'),downloadRoot=path.join(root,'downloads');
 await mkdir(libraryRoot);await mkdir(downloadRoot);
 const originalSource=path.join(downloadRoot,'original.pdf'),originalCopy=path.join(libraryRoot,'original.pdf');
 const original=Buffer.alloc(1048576,65),replacement=Buffer.alloc(1048576,66);
 await writeFile(originalSource,original);await writeFile(originalCopy,original);
 const before=[await stat(originalSource),await stat(originalCopy)];
 const issue={id:'137',editionId:'en',publicationId:'pilot-magpi',edition:'English',language:'en',number:'137',coverDate:'2024-01',coverLabel:'January 2024',status:'publisher-verified'};
 const profile={...defaultProfile,upgradeCutoff:20};
 const release={title:'The MagPi - Issue 137, January 2024 [ENG / TruePDF retail]',size:replacement.length};
 const search={clock:()=>0,results:new Map([['new',{eligible:true,expiresAt:1000,profileId:profile.id,issueId:issue.id,release}]]),profiles:{list:()=>[{document:profile}]},catalogue:()=>[issue]};
 const filename=path.join(root,'jobs.sqlite');let jobs=new JobStore(filename);
 jobs.save({id:'old',issueId:issue.id,protocol:'torrent',state:'imported',title:'The MagPi 137 [ENG / PDF]',import:{source:originalSource,destination:originalCopy,size:original.length,sha256:await sha256(originalSource)}},'Fixture baseline');
 let submissions=0;const retained=new Set(),clientTorrents=new Map([['old',{progress:1,amount_left:0,state:'stalledUP',ratioLimit:-1}]]);
 const qbit={submit:async(bytes,{hash,savePath})=>{submissions++;await writeFile(path.join(savePath,'upgrade.pdf'),replacement);clientTorrents.set(hash,{progress:1,amount_left:0,state:'stalledUP',save_path:savePath});},get:async hash=>clientTorrents.get(hash),preserveForever:async hash=>{retained.add(hash);clientTorrents.get(hash).ratioLimit=-1;},files:async()=>[{name:'upgrade.pdf',size:replacement.length,progress:1}]};
 const torrent=Buffer.from(`d4:infod6:lengthi${replacement.length}e4:name11:upgrade.pdfee`);
 try{
  const service=new AcquisitionService({search,jobs,qbit,client:{fetchTorrent:async()=>torrent},root,libraryRoot,downloadRoot});
  assert.equal((await service.submit('new')).existing,true);assert.equal(submissions,0);
  const submitted=await service.submit('new',{upgrade:true});assert.equal(submissions,1);
  assert.equal(jobs.get(submitted.id).upgrade.candidateScore,20);
  jobs.close();jobs=new JobStore(filename);
  const metadata={get:kind=>kind==='issue'?{id:issue.id,document:issue}:kind==='edition'?{document:{publicationId:'pilot-magpi',label:'English'}}:{document:{title:'The MagPi'}}};
  await new TorrentWorker({jobs,qbit,metadata,inspect:async()=>({pages:1,pdfVersion:'fixture'})}).tick();
  const upgraded=jobs.get(submitted.id);assert.equal(upgraded.state,'imported');
  assert.deepEqual(upgraded.upgrade.previousJobIds,['old']);assert.equal(upgraded.upgrade.payloadQualityVerified,false);
  assert.notEqual(upgraded.import.destination,originalCopy);assert.equal(upgraded.import.sha256,await sha256(path.join(downloadRoot,'upgrade.pdf')));
  assert.deepEqual(await readFile(upgraded.import.destination),replacement);
  for(const [index,file] of [originalSource,originalCopy].entries()){assert.deepEqual(await readFile(file),original);assert.equal((await stat(file)).mtimeMs,before[index].mtimeMs);}
  assert.equal(jobs.get('old').state,'imported');assert.equal(clientTorrents.size,2);assert.equal(clientTorrents.get('old').ratioLimit,-1);assert.ok(retained.has(submitted.id));
  const restartedService=new AcquisitionService({search,jobs,qbit,client:{fetchTorrent:async()=>{throw Error('must not fetch at cutoff');}},root});
  assert.equal((await restartedService.submit('new',{upgrade:true})).existing,true);assert.equal(submissions,1);
 }finally{jobs.close();}
});
