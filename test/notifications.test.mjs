import test from 'node:test';
import assert from 'node:assert/strict';
import {JobStore} from '../src/jobs.mjs';
import {mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
test('job notifications are transition-based and read state survives database restart',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/notifications-')),file=path.join(root,'jobs.sqlite');let jobs=new JobStore(file);
 const job={id:'test',issueId:'137',state:'downloading'};jobs.save(job,'Downloading');assert.equal(jobs.notifications().length,1);
 job.state='imported';jobs.save(job,'Imported');jobs.save(job,'Rechecked');assert.equal(jobs.notifications().length,2);const id=jobs.notifications()[0].id;jobs.markNotificationRead(id);jobs.close();
 jobs=new JobStore(file);try{assert.ok(jobs.notifications()[0].read_at);assert.equal(jobs.get('test').state,'imported');job.state='attention';jobs.save(job,'Needs attention');assert.equal(jobs.notifications().length,3);assert.equal(jobs.notifications()[0].read_at,null);}finally{jobs.close();}
});
