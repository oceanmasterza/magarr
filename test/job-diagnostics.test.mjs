import test from 'node:test';
import assert from 'node:assert/strict';
import {jobDiagnostics,sabFailureCode} from '../src/job-diagnostics.mjs';
import {JobStore} from '../src/jobs.mjs';
import {SabWorker} from '../src/sab-worker.mjs';
test('failure guidance classifies SAB failures without disclosing raw URLs, passwords or paths',()=>{
 const raw='Password required https://private.example/?apikey=secret C:/private/file';
 const diagnostic=jobDiagnostics({state:'failed',protocol:'usenet',clientId:'client',failure:{message:raw,stageLog:'secret'}});
 assert.equal(diagnostic.code,'sab-password-required');assert.equal(diagnostic.canRetry,true);for(const text of ['private.example','apikey','C:/private','secret'])assert.ok(!JSON.stringify(diagnostic).includes(text));
 assert.equal(sabFailureCode('Repair failed: missing blocks'),'sab-repair-failed');assert.equal(sabFailureCode('Unclassified upstream error'),'sab-download-failed');
 assert.equal(jobDiagnostics({workerError:'https://secret.invalid',state:'attention',protocol:'torrent',resumeState:'importing'}).code,'client-or-import-error');
});
test('failed SAB job reconciliation preserves client identity and never submits a replacement',async()=>{
 const jobs=new JobStore(':memory:');try{
  jobs.save({id:'nzb',protocol:'usenet',state:'failed',clientId:'same-client',name:'same-name',nzbPath:'retained.nzb',failure:{message:'Original failure'}},'Failed');
  assert.deepEqual(jobs.retry('nzb'),{id:'nzb',state:'downloading'});
  let reads=0;const worker=new SabWorker({jobs,sab:{queue:async()=>{reads++;return {slots:[{nzo_id:'same-client',filename:'same-name'}]};},history:async()=>({slots:[]})}});
  await worker.tick();const job=jobs.get('nzb');assert.equal(reads,1);assert.equal(job.state,'downloading');assert.equal(job.clientId,'same-client');assert.equal(job.nzbPath,'retained.nzb');assert.equal(job.failure.message,'Original failure');assert.equal(jobs.all().length,1);
 }finally{jobs.close();}
});
