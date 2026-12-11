import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {defaultProfile} from '../src/quality.mjs';
import {checkPayloadPolicy} from '../src/payload-policy.mjs';
import {JobStore} from '../src/jobs.mjs';
import {TorrentWorker} from '../src/worker.mjs';
import {SabWorker} from '../src/sab-worker.mjs';
test('payload policy uses the saved profile and leaves legacy policy explicitly unspecified',()=>{
 const job={qualityProfile:{...defaultProfile,minBytes:10,maxBytes:20}};
 assert.equal(checkPayloadPolicy(job,10).profileId,defaultProfile.id);assert.throws(()=>checkPayloadPolicy(job,21),/outside-profile/);assert.throws(()=>checkPayloadPolicy(job,9),/outside-profile/);assert.equal(checkPayloadPolicy({},1).policy,'legacy-unspecified');
});
test('ordered format upgrades reject a different allowed payload format before import',()=>{const job={qualityProfile:{...defaultProfile,formats:['epub','pdf'],formatOrder:['epub','pdf'],formatCutoff:'pdf'},upgrade:{candidateFormat:'pdf'}};assert.equal(checkPayloadPolicy(job,40000000,'pdf').policy,'submission-profile');assert.throws(()=>checkPayloadPolicy(job,40000000,'epub'),/payload-outside-profile/);assert.throws(()=>checkPayloadPolicy({...job,upgrade:{}},40000000,'pdf'),/payload-outside-profile/);assert.equal(checkPayloadPolicy({...job,upgrade:undefined},40000000,'epub').policy,'submission-profile');});
test('both completion workers retain oversized PDFs and request review before copying',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/payload-'));const storage=path.join(root,'completed');await mkdir(storage);const source=path.join(storage,'issue.pdf');await writeFile(source,'%PDF-1.4 oversized test');
 const metadata={get:kind=>kind==='issue'?{id:'issue',document:{editionId:'en',coverLabel:'Issue'}}:kind==='edition'?{document:{publicationId:'pub',label:'English'}}:{document:{title:'Magazine'}}};
 for(const protocol of ['torrent','usenet']){const jobs=new JobStore(':memory:');try{
  jobs.save({id:'job',issueId:'issue',clientId:'client',protocol,state:'downloading',downloadRoot:root,libraryRoot:path.join(root,'library'),qualityProfile:{...defaultProfile,minBytes:1,maxBytes:10}},'Fixture');
  let sharingChecks=0;const worker=protocol==='torrent'?new TorrentWorker({jobs,metadata,qbit:{get:async()=>({progress:1,amount_left:0,save_path:storage}),preserveForever:async()=>sharingChecks++,files:async()=>[{name:'issue.pdf',size:Buffer.byteLength('%PDF-1.4 oversized test'),progress:1}]},copy:()=>assert.fail('Must not copy rejected payload')}):new SabWorker({jobs,metadata,root,sab:{queue:async()=>({slots:[]}),history:async()=>({slots:[{nzo_id:'client',status:'Completed',storage}]})}});
  await worker.tick();assert.equal(jobs.get('job').state,'attention',JSON.stringify(jobs.get('job')));assert.equal(jobs.get('job').workerError,'payload-outside-profile');assert.equal(jobs.get('job').import,undefined);assert.equal(await readFile(source,'utf8'),'%PDF-1.4 oversized test');if(protocol==='torrent')assert.equal(sharingChecks,1);
 }finally{jobs.close();}}
});
