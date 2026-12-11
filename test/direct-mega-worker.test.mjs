import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {DirectDownloads,directSettings} from '../src/direct-downloads.mjs';
import {JobStore} from '../src/jobs.mjs';
test('Mega worker consumes successful full stream before inspection and never promotes integrity failures',async()=>{
 for(const corrupt of [false,true]){
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/mega-worker-')),downloadRoot=path.join(root,'downloads');await mkdir(path.join(root,'runtime/connection-secrets'),{recursive:true});
  const url='https://mega.nz/file/abcdefgh#'+Buffer.alloc(32).toString('base64url');await writeFile(path.join(root,'runtime/connection-secrets/direct-sources.json'),JSON.stringify({'direct-mega':url}));
  const jobs=new JobStore(path.join(root,'runtime/jobs.sqlite'));let inspected=false;
  const service=new DirectDownloads({root,jobs,downloadRoot,record:{revision:0,...directSettings({enabled:true,maxFileMiB:1,minimumFreeSpaceMiB:128})},inspect:async()=>{inspected=true;},request:async()=>{throw Error('Generic HTTP resolver must not handle Mega');},megaDownload:async(value,{maxBytes})=>{assert.equal(value,url);assert.equal(maxBytes,1048576);return {size:9,stream:Readable.from((async function*(){yield Buffer.from('%PDF-test');if(corrupt)throw Object.assign(Error('MAC failed'),{code:'mega_integrity_failed'});})())};}});
  const job={id:'direct-mega',protocol:'direct',provider:'mega',state:'queued',filename:'issue.pdf',title:'issue.pdf'};jobs.save(job);
  try{await service.run(job);const result=jobs.get(job.id);assert.equal(inspected,!corrupt);assert.equal(result.state,corrupt?'failed':'awaiting-review');assert.equal(service.status().items[0].canResume,false);if(!corrupt)assert.equal(await readFile(path.join(downloadRoot,result.relativePath),'utf8'),'%PDF-test');else assert.equal(result.workerError,'mega_integrity_failed');}finally{jobs.close();}
 }
});
