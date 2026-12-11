import test from 'node:test';
import assert from 'node:assert/strict';
import {JobStore} from '../src/jobs.mjs';
test('manual retry resumes reconciliation and preserves job identity and original paths',()=>{
 const jobs=new JobStore(':memory:');try{
 jobs.save({id:'hash',protocol:'torrent',state:'attention',resumeState:'importing',attempts:5,workerError:'client-or-import-error',torrentPath:'original.torrent',importDestination:'library.pdf'},'Original failure');
 assert.deepEqual(jobs.retry('hash'),{id:'hash',state:'importing'});
 const job=jobs.get('hash');assert.equal(job.torrentPath,'original.torrent');assert.equal(job.importDestination,'library.pdf');assert.equal(job.attempts,0);
 const events=jobs.history('hash');assert.equal(events.length,2);assert.equal(events[0].event,'Original failure');assert.equal(jobs.history('hash',events[0].id).length,1);
 assert.throws(()=>jobs.retry('hash'),/recovery state/);
 }finally{jobs.close();}
});
test('completed and missing jobs cannot be requeued through retry',()=>{
 const jobs=new JobStore(':memory:');try{jobs.save({id:'complete',protocol:'torrent',state:'imported'},'Imported');assert.throws(()=>jobs.retry('complete'));assert.throws(()=>jobs.retry('missing'));assert.equal(jobs.get('complete').state,'imported');}finally{jobs.close();}
});
test('SAB attention retry retains client identity and cannot retry a failed download as a fresh grab',()=>{
 const jobs=new JobStore(':memory:');try{jobs.save({id:'nzb-test',protocol:'usenet',state:'attention',resumeState:'submitting',clientId:'original-client',name:'original-name'},'Attention');jobs.retry('nzb-test');assert.equal(jobs.get('nzb-test').clientId,'original-client');assert.equal(jobs.get('nzb-test').state,'submitting');jobs.save({id:'failed',protocol:'usenet',state:'failed'},'Upstream failed');assert.throws(()=>jobs.retry('failed'));}finally{jobs.close();}
});
