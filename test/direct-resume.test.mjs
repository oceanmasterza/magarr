import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdir,mkdtemp,writeFile,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {DirectDownloads,directSettings,transferValidator} from '../src/direct-downloads.mjs';
import {JobStore} from '../src/jobs.mjs';
const response=(bytes,status=200,headers={})=>Object.assign(Readable.from([Buffer.from(bytes)]),{statusCode:status,headers});
async function fixture(run){
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/resume-')),downloadRoot=path.join(root,'downloads');await mkdir(path.join(root,'runtime/connection-secrets'),{recursive:true});await writeFile(path.join(root,'runtime/connection-secrets/direct-sources.json'),JSON.stringify({'direct-resume':'https://example.com/issue.pdf'}));
 const jobs=new JobStore(path.join(root,'runtime/jobs.sqlite')),calls=[],responses=[()=>response('abc',200,{'content-length':'6',etag:'"stable"'})];
 const service=new DirectDownloads({root,jobs,downloadRoot,record:{revision:0,...directSettings({enabled:true,maxFileMiB:1,minimumFreeSpaceMiB:128})},inspect:async()=>({format:'pdf'}),request:async(url,options)=>{calls.push(options);return responses.shift()();}});
 const job={id:'direct-resume',protocol:'direct',provider:'https',filename:'issue.pdf',title:'issue.pdf',state:'queued'};jobs.save(job);
 try{await service.run(job);assert.equal(jobs.get(job.id).workerError,'incomplete_download');assert.equal(service.status().items[0].canResume,true);await run({service,jobs,downloadRoot,calls,responses,job});}finally{jobs.close();}
}
test('resume requests validated suffix into a new attempt and keeps the previous partial unchanged',()=>fixture(async({service,jobs,downloadRoot,calls,responses,job})=>{
 const old=jobs.get(job.id).resume,original=path.join(downloadRoot,old.relativePath);responses.push(()=>response('def',206,{'content-length':'3','content-range':'bytes 3-5/6',etag:'"stable"'}));
 await service.resume(job.id);await service.run(jobs.get(job.id));const completed=jobs.get(job.id);assert.equal(completed.state,'awaiting-review');assert.equal(calls[1].headers.Range,'bytes=3-');assert.equal(calls[1].headers['If-Range'],'"stable"');assert.equal(await readFile(path.join(downloadRoot,completed.relativePath),'utf8'),'abcdef');assert.equal(await readFile(original,'utf8'),'abc');assert.equal(service.status().items[0].canResume,false);
}));
test('ignored range or changed validator returning 200 starts a fresh file without appending old bytes',()=>fixture(async({service,jobs,downloadRoot,responses,job})=>{
 const old=jobs.get(job.id).resume;responses.push(()=>response('UVWXYZ',200,{'content-length':'6',etag:'"changed"'}));await service.resume(job.id);await service.run(jobs.get(job.id));const completed=jobs.get(job.id);assert.equal(completed.state,'awaiting-review');assert.equal(await readFile(path.join(downloadRoot,completed.relativePath),'utf8'),'UVWXYZ');assert.equal(await readFile(path.join(downloadRoot,old.relativePath),'utf8'),'abc');
}));
test('restart resume retains uncheckpointed tail and uses only the verified prefix',()=>fixture(async({service,jobs,downloadRoot,responses,job})=>{
 const old=jobs.get(job.id),original=path.join(downloadRoot,old.resume.relativePath);await writeFile(original,'abcUNCOMMITTED');old.state='downloading';jobs.save(old);service.start();await service.stop();assert.equal(jobs.get(job.id).workerError,'interrupted_transfer');
 responses.push(()=>response('def',206,{'content-length':'3','content-range':'bytes 3-5/6',etag:'"stable"'}));await service.resume(job.id);await service.run(jobs.get(job.id));const completed=jobs.get(job.id);assert.equal(completed.state,'awaiting-review');assert.equal(await readFile(path.join(downloadRoot,completed.relativePath),'utf8'),'abcdef');assert.equal(await readFile(original,'utf8'),'abcUNCOMMITTED');
}));
test('invalid range or changed 206 validator never appends bytes',()=>fixture(async({service,jobs,downloadRoot,responses,job})=>{
 const old=jobs.get(job.id).resume;responses.push(()=>response('def',206,{'content-length':'3','content-range':'bytes 2-4/6',etag:'"stable"'}));await service.resume(job.id);await service.run(jobs.get(job.id));assert.equal(jobs.get(job.id).workerError,'invalid_resume_range');assert.equal((await readdir(path.join(downloadRoot,'.magarr-direct'))).length,1);
 responses.push(()=>response('def',206,{'content-length':'3','content-range':'bytes 3-5/6',etag:'"changed"'}));await service.resume(job.id);await service.run(jobs.get(job.id));assert.equal(jobs.get(job.id).workerError,'invalid_resume_response');assert.equal(await readFile(path.join(downloadRoot,old.relativePath),'utf8'),'abc');
}));
test('tampered or outside staging checkpoints cannot resume',()=>fixture(async({service,jobs,downloadRoot,job})=>{
 const record=jobs.get(job.id);await writeFile(path.join(downloadRoot,record.resume.relativePath),'xyz');await assert.rejects(service.resume(job.id),/partial_changed/);record.resume.relativePath='../outside.partial';jobs.save(record);await assert.rejects(service.resume(job.id),/unsafe_resume_path/);
}));
test('validators reject weak etags and recent last-modified values',()=>{
 assert.equal(transferValidator({etag:'W/"weak"'}),null);assert.equal(transferValidator({etag:'bad'}),null);assert.equal(transferValidator({'last-modified':'Thu, 03 Dec 2026 20:00:00 GMT',date:'Thu, 03 Dec 2026 20:00:59 GMT'}),null);
 assert.deepEqual(transferValidator({'last-modified':'Thu, 03 Dec 2026 20:00:00 GMT',date:'Thu, 03 Dec 2026 20:01:00 GMT'}),{type:'last-modified',value:'Thu, 03 Dec 2026 20:00:00 GMT'});
});
