import test from 'node:test';
import assert from 'node:assert/strict';
import {SabAcquisition} from '../src/sab-acquisition.mjs';
import {defaultProfile} from '../src/quality.mjs';
import {mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {JobStore} from '../src/jobs.mjs';

test('automatic SAB replacement requires opt-in, retains failures and routes through the selected source',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/sab-replacement-'));await mkdir(path.join(root,'runtime'));const jobs=new JobStore(':memory:');
 try{jobs.save({id:'failed-original',protocol:'usenet',issueId:'137',state:'failed'},'Confirmed client failure');let fetches=0,submits=0;
 const candidate={protocol:'usenet',source:'prowlarr',expiresAt:1000,profileId:defaultProfile.id,issueId:'137',eligible:true,release:{guid:'replacement-guid',title:'The MagPi Issue 137 January 2024 [ENG / PDF]',size:40000000}};
 const search={results:new Map([['result',candidate]]),clock:()=>0,profiles:{list:()=>[{document:defaultProfile}]},catalogue:()=>[{id:'137',publicationId:'pilot-magpi',edition:'English',language:'en',number:'137',coverDate:'2024-01',status:'publisher-verified'}]};
 const service=new SabAcquisition({search,jobs,client:{getNzb:async(release,source)=>{fetches++;assert.equal(source,'prowlarr');return Buffer.from('<nzb/>');}},sab:{ensurePilotCategory:async()=>{},submit:async()=>{submits++;return {nzo_ids:['replacement']};}},root,libraryRoot:path.join(root,'library')});
 await assert.rejects(service.submit('result',{automatic:true}),/failed download replacement/);assert.equal(fetches,0);
 service.failedPolicy={autoRedownloadFailed:true,maximumFailedReplacements:1};const result=await service.submit('result',{automatic:true});assert.equal(submits,1);assert.deepEqual(jobs.get(result.id).replacementFor,['failed-original']);assert.equal(jobs.get('failed-original').state,'failed');assert.equal(jobs.all().length,2);
 jobs.save({...jobs.get(result.id),state:'failed'},'Replacement failed');candidate.release.guid='third-guid';await assert.rejects(service.submit('result',{automatic:true}),/failed download replacement/);assert.equal(fetches,1);assert.equal(submits,1);
 }finally{jobs.close();}
});

test('SAB upgrade persists retention evidence and submits only once while keeping the old import',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/sab-upgrade-'));await mkdir(path.join(root,'runtime'));const jobs=new JobStore(':memory:');
 try{jobs.save({id:'old',issueId:'137',state:'imported',title:'The MagPi PDF',import:{sha256:'old-hash',size:40000000}},'Old import');let submits=0;
 const candidate={protocol:'usenet',expiresAt:1000,profileId:defaultProfile.id,issueId:'137',eligible:true,release:{guid:'upgrade-guid',title:'The MagPi Issue 137 January 2024 [ENG / PDF] TruePDF retail',size:40000000}};
 const search={results:new Map([['result',candidate]]),clock:()=>0,profiles:{list:()=>[{document:defaultProfile}]},catalogue:()=>[{id:'137',publicationId:'pilot-magpi',edition:'English',language:'en',number:'137',coverDate:'2024-01',status:'publisher-verified'}]};
 const service=new SabAcquisition({search,jobs,client:{getNzb:async()=>Buffer.from('<nzb/>')},sab:{ensurePilotCategory:async()=>{},submit:async()=>{submits++;return {nzo_ids:['client-upgrade']};}},root,libraryRoot:path.join(root,'library')});
 const result=await service.submit('result',{upgrade:true});assert.equal(result.existing,false);assert.equal(jobs.get(result.id).upgrade.existingLibraryAction,'retain');assert.equal(jobs.get('old').state,'imported');assert.equal((await service.submit('result',{upgrade:true})).existing,true);assert.equal(submits,1);
 }finally{jobs.close();}
});
test('lost SAB response leaves durable intent and retry never submits a second NZB',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/sab-submit-'));await mkdir(path.join(root,'runtime'));
 const filename=path.join(root,'runtime/jobs.sqlite');let jobs=new JobStore(filename),submits=0;
 const candidate={protocol:'usenet',expiresAt:1000,profileId:defaultProfile.id,issueId:'137',eligible:true,release:{guid:'fixture-guid',title:'The MagPi Issue 137 January 2024 [ENG / PDF]',size:40000000}};
 const search={results:new Map([['result',candidate]]),clock:()=>0,profiles:{list:()=>[{document:defaultProfile}]},catalogue:()=>[{id:'137',publicationId:'pilot-magpi',edition:'English',language:'en',number:'137',coverDate:'2024-01',status:'publisher-verified'}]};
 const client={getNzb:async()=>Buffer.from('<nzb></nzb>')},sab={ensurePilotCategory:async()=>{},submit:async()=>{submits++;assert.equal(jobs.all()[0].state,'submitting');throw new Error('connection lost after sending');}};
 let service=new SabAcquisition({search,jobs,client,sab,root,libraryRoot:path.join(root,'library')});await assert.rejects(service.submit('result'),/reconciliation/);assert.equal(jobs.all()[0].state,'submitting');jobs.close();
 jobs=new JobStore(filename);try{service=new SabAcquisition({search,jobs,client,sab,root});assert.equal((await service.submit('result')).existing,true);assert.equal(submits,1);assert.equal(jobs.all().length,1);}finally{jobs.close();}
});
test('Usenet grab reuses existing issue without fetching or submitting NZB',async()=>{
 let calls=0;const candidate={protocol:'usenet',expiresAt:1000,profileId:defaultProfile.id,issueId:'137',eligible:true,release:{title:'The MagPi Issue 137 January 2024 [ENG / PDF]',size:40000000}};
 const search={results:new Map([['result',candidate]]),clock:()=>0,profiles:{list:()=>[{document:defaultProfile}]},catalogue:()=>[{id:'137',publicationId:'pilot-magpi',edition:'English',language:'en',number:'137',coverDate:'2024-01',status:'publisher-verified'}]};
 const service=new SabAcquisition({search,jobs:{all:()=>[{id:'original',issueId:'137',state:'imported'}]},client:{getNzb:()=>{calls++;}},sab:{},root:'.'});
 assert.equal((await service.submit('result')).existing,true);assert.equal(calls,0);candidate.protocol='torrent';await assert.rejects(service.submit('result'),/Invalid/);
});
