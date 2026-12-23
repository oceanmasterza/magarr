import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';import {crc32} from 'node:zlib';
import {JobStore} from '../src/jobs.mjs';import {TorrentWorker} from '../src/worker.mjs';import {SabWorker} from '../src/sab-worker.mjs';

const metadata={get:kind=>kind==='issue'?{id:'325',document:{editionId:'en',coverDate:'2025-03',coverLabel:'March 2025'}}:kind==='edition'?{document:{publicationId:'flower',label:'English'}}:{id:'flower',document:{title:'Flower'}}};
// Smallest valid CBZ: one stored PNG-signature page.
function cbz(){
 const name=Buffer.from('1.png'),data=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]),crc=crc32(data),local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
 local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(name.length,26);
 central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt32LE(crc,16);central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(name.length,28);
 const offset=local.length+name.length+data.length;end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(central.length+name.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([local,name,data,central,name,end]);
}

test('a torrent reported under a remote path is mapped to the local folder before inspection and import',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-remote-torrent-')),local=path.join(root,'nas','magazines'),bytes='%PDF-1.4\nremote torrent fixture';
 await mkdir(local,{recursive:true});await writeFile(path.join(local,'x.pdf'),bytes);const jobs=new JobStore(':memory:');
 try{
  jobs.save({id:'hash',issueId:'325',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')},'Prepared');
  const inspected=[],qbit={get:async()=>({hash:'hash',progress:1,amount_left:0,save_path:'/downloads/magazines',state:'stalledUP'}),enforceSeedPolicy:async()=>{},files:async()=>[{name:'x.pdf',size:Buffer.byteLength(bytes),progress:1}]};
  const worker=options=>new TorrentWorker({jobs,qbit,metadata,minimumFreeSpaceMiB:0,inspect:async file=>{inspected.push(file);return {pages:1};},...options});
  // Without a mapping the remote path does not exist here: nothing is imported and the job stays retryable.
  await worker({sourceMappings:[]}).tick();assert.equal(jobs.get('hash').state,'downloading');assert.equal(jobs.get('hash').attempts,1);assert.equal(inspected.length,0);
  jobs.save({...jobs.get('hash'),nextAttemptAt:0});
  await worker({sourceMappings:[{remote:'/downloads',local:path.join(root,'nas')}]}).tick();
  const job=jobs.get('hash');assert.equal(job.state,'imported');assert.ok(inspected[0].endsWith(path.join('nas','magazines','x.pdf')));
  assert.equal(await readFile(job.import.destination,'utf8'),bytes);assert.equal(await readFile(path.join(local,'x.pdf'),'utf8'),bytes);
 }finally{jobs.close();await rm(root,{recursive:true,force:true});}
});

test('a Usenet download reported under a remote path is mapped to the local folder before inspection and import',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-remote-usenet-')),local=path.join(root,'nas','complete','flower'),bytes=cbz();
 await mkdir(local,{recursive:true});await writeFile(path.join(local,'x.cbz'),bytes);const jobs=new JobStore(':memory:');
 try{
  jobs.save({id:'nzb-1',name:'Magarr-flower',clientId:'nzo-1',issueId:'325',protocol:'usenet',state:'downloading',downloadRoot:'/downloads/complete',libraryRoot:path.join(root,'library')},'Prepared');
  const sab={queue:async()=>({slots:[]}),history:async()=>({slots:[{nzo_id:'nzo-1',name:'Magarr-flower',status:'Completed',storage:'/downloads/complete/flower'}]})};
  const worker=sourceMappings=>new SabWorker({jobs,sab,metadata,root,minimumFreeSpaceMiB:0,sourceMappings});
  await worker([]).tick();assert.notEqual(jobs.get('nzb-1').state,'imported');assert.equal(jobs.get('nzb-1').import,undefined);
  jobs.save({...jobs.get('nzb-1'),nextAttemptAt:0});
  await worker([{remote:'/downloads',local:path.join(root,'nas')}]).tick();
  const job=jobs.get('nzb-1');assert.equal(job.state,'imported',job.workerError);assert.equal(job.import.format,'cbz');
  assert.ok((await readFile(job.import.destination)).equals(bytes));assert.ok((await readFile(path.join(local,'x.cbz'))).equals(bytes));
 }finally{jobs.close();await rm(root,{recursive:true,force:true});}
});
