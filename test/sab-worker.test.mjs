import test from 'node:test';
import assert from 'node:assert/strict';
import {SabWorker} from '../src/sab-worker.mjs';
function fixture(sab){const job={id:'nzb-test',name:'deterministic',protocol:'usenet',state:'submitting'};const worker=new SabWorker({jobs:{all:()=>[job],save:()=>{}},sab,clock:()=>0});return {job,worker};}
test('SAB reconciliation recovers client ID without submitting another NZB',async()=>{const {job,worker}=fixture({queue:async()=>({slots:[{filename:'deterministic',nzo_id:'client'}]}),history:async()=>({slots:[]})});await worker.tick();assert.equal(job.clientId,'client');assert.equal(job.state,'downloading');});
test('SAB upstream failure evidence is retained without cleanup',async()=>{const {job,worker}=fixture({queue:async()=>({slots:[]}),history:async()=>({slots:[{name:'deterministic',nzo_id:'client',status:'Failed',fail_message:'Missing articles',stage_log:[{name:'Repair',actions:['Failed']}]}]})});await worker.tick();assert.equal(job.state,'failed');assert.equal(job.failure.message,'Missing articles');assert.equal(job.failure.stageLog[0].name,'Repair');});
test('SAB outage and ambiguous history do not become empty successful completion',async()=>{
 const first=fixture({queue:async()=>{throw new Error('outage');},history:async()=>({slots:[]})});await first.worker.tick();assert.equal(first.job.workerError,'sab-unavailable');assert.equal(first.job.state,'submitting');
 const second=fixture({queue:async()=>({slots:[]}),history:async()=>({slots:[{name:'deterministic'},{name:'deterministic'}]})});await second.worker.tick();assert.equal(second.job.workerError,'ambiguous-client-job');
});
