// A completed Relay download reaches the library as a verified copy, with the Relay original left in place.
// The Relay server is a stub fetch; the importer is the real ManualImporter working in a temp directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {deflateRawSync,crc32} from 'node:zlib';
import {RelayDownloads} from '../src/relay-downloads.mjs';
import {ManualImporter} from '../src/manual-import.mjs';
import {JobStore} from '../src/jobs.mjs';

const metadata={get:kind=>kind==='issue'?{id:'325',document:{editionId:'en',coverDate:'2025-03',coverLabel:'March'}}:kind==='edition'?{document:{publicationId:'flower',label:'English'}}:{id:'flower',document:{title:'Flower'}},list:()=>[]};
const pdf=Buffer.from('%PDF-1.4\nsynthetic relay fixture'),hashOf=bytes=>createHash('sha256').update(bytes).digest('hex');
function zipOf(name,data){
 const packed=deflateRawSync(data),file=Buffer.from(name),local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
 local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(crc32(data),14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(file.length,26);
 central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(8,10);central.writeUInt32LE(crc32(data),16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(file.length,28);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(46+file.length,12);end.writeUInt32LE(30+file.length+packed.length,16);
 return Buffer.concat([local,file,packed,central,file,end]);
}
async function fixture(t,filename,payload,{register=true}={}){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-relay-import-')),downloads=path.join(root,'downloads'),relayRoot=path.join(root,'relay-downloads'),library=path.join(root,'library');
 await mkdir(downloads,{recursive:true});await mkdir(relayRoot,{recursive:true});
 const jobs=new JobStore(':memory:'),importer=new ManualImporter({metadata,jobs,downloadRoot:downloads,libraryRoot:library,minimumFreeSpaceMiB:0,inspect:async()=>({pages:1})});
 const remote={id:'11111111-1111-4111-8111-111111111111',state:'completed',expectedFilename:filename,filename,category:'magarr',bytes:payload.length,size:payload.length,sha256:hashOf(payload),speed:0,eta:0};
 const fetchImpl=async(url,options={})=>url.endsWith('/file')?new Response(payload):Response.json(options.method==='POST'?{id:remote.id}:remote);
 // Same layout as RelayDownloads.fromRoot: Relay keeps its files outside the importer's download root.
 const relay=new RelayDownloads({directory:path.join(root,'relay-plugin'),downloadRoot:relayRoot,jobs,metadata,importer,inspect:async()=>({pages:1}),record:{mode:'external',apiKey:'test'},fetchImpl});
 // scripts/start-server.mjs registers the Relay folder with the importer in the same way.
 if(register)importer.registerSourceRoot(relayRoot);
 t.after(async()=>{await relay.stop();jobs.close();await rm(root,{recursive:true,force:true});});
 return {root,relay,jobs,importer,relayRoot,library};
}

for(const [label,filename,payload] of [['a PDF','Flower 2025-03.pdf',pdf],['a PDF unpacked from a zip','Flower 2025-03.zip',zipOf('Flower 2025-03.pdf',pdf)]])
 test('a completed Relay download of '+label+' is imported as a verified copy and the original stays',async t=>{
  const f=await fixture(t,filename,payload);
  const queued=await f.relay.queue({issueId:'325',networkId:'network',bot:'reader',pack:1,filename});
  await f.relay.tick();
  const job=f.jobs.get(queued.id);assert.equal(job.workerMessage,undefined);assert.equal(job.state,'completed');assert.equal(job.sha256,hashOf(payload));
  const original=path.join(f.relayRoot,'.magarr-relay',job.id,filename),document=job.documentPath?path.join(f.relayRoot,job.documentPath):original;
  const imported=f.jobs.get(job.importedJobId);assert.equal(imported.state,'imported');assert.equal(imported.import.sha256,hashOf(pdf));
  assert(imported.import.destination.startsWith(f.library));assert.deepEqual(await readFile(imported.import.destination),pdf);
  // The Relay original (and, for an archive, the unpacked document) is untouched and is a separate file from the copy.
  assert.deepEqual(await readFile(original),payload);assert.deepEqual(await readFile(document),pdf);
  const source=await stat(document,{bigint:true}),copy=await stat(imported.import.destination,{bigint:true});assert.equal(source.nlink,1n);assert.notEqual(copy.ino,source.ino);
  // A second tick must not import again.
  await f.relay.tick();assert.equal(f.jobs.all().filter(item=>item.state==='imported').length,1);
 });

test('a Relay file whose bytes do not match the reported hash is not imported',async t=>{
 const f=await fixture(t,'Flower 2025-03.pdf',pdf);
 const real=f.relay.fetchImpl;f.relay.fetchImpl=async(url,options)=>url.endsWith('/file')?new Response(Buffer.from('%PDF-1.4\nsynthetic relay TAMPER')):real(url,options);
 const queued=await f.relay.queue({issueId:'325',networkId:'network',bot:'reader',pack:1,filename:'Flower 2025-03.pdf'});
 await f.relay.tick();
 const job=f.jobs.get(queued.id);assert.equal(job.state,'attention');assert.equal(job.workerError,'relay_file_hash_mismatch');assert.equal(f.jobs.all().filter(item=>item.state==='imported').length,0);
});

test('a Relay download is not imported until the Relay folder is a registered source root',async t=>{
 const f=await fixture(t,'Flower 2025-03.pdf',pdf,{register:false});
 const queued=await f.relay.queue({issueId:'325',networkId:'network',bot:'reader',pack:1,filename:'Flower 2025-03.pdf'});
 await f.relay.tick();
 let job=f.jobs.get(queued.id);assert.equal(job.state,'attention');assert.equal(job.workerError,'source_outside_registered_roots');assert.equal(f.jobs.all().filter(item=>item.state==='imported').length,0);
 assert.deepEqual(await readFile(path.join(f.relayRoot,'.magarr-relay',job.id,'Flower 2025-03.pdf')),pdf);
 f.importer.registerSourceRoot(f.relayRoot);
 assert.equal((await f.relay.action(job.id,'retry')).state,'downloading');await f.relay.tick();
 job=f.jobs.get(queued.id);assert.equal(job.state,'completed');assert.equal(f.jobs.get(job.importedJobId).state,'imported');
});

test('a Relay document recorded outside its own job folder is refused',async t=>{
 const filename='Flower 2025-03.zip',f=await fixture(t,filename,zipOf('Flower 2025-03.pdf',pdf));
 const outside=path.join(f.root,'outside');await mkdir(outside);await writeFile(path.join(outside,'Flower 2025-03.pdf'),pdf);
 const queued=await f.relay.queue({issueId:'325',networkId:'network',bot:'reader',pack:1,filename});
 // A job record naming an unpacked document elsewhere on disk, with the right hash, must not reach the importer.
 f.jobs.save({...f.jobs.get(queued.id),documentPath:path.join('..','outside','Flower 2025-03.pdf'),documentSha256:hashOf(pdf)});
 await f.relay.tick();
 const job=f.jobs.get(queued.id);assert.equal(job.state,'attention');assert.equal(job.workerError,'relay_document_outside_job');
 assert.equal(f.jobs.all().filter(item=>item.state==='imported').length,0);assert.deepEqual(await readFile(path.join(outside,'Flower 2025-03.pdf')),pdf);
});
