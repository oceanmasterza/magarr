import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,stat,link,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {crc32} from 'node:zlib';
import {createHash} from 'node:crypto';
import {fixtureRequests} from './app-fixture.mjs';
import {SearchService} from '../src/search.mjs';
import {AcquisitionService} from '../src/acquisition.mjs';
import {createTorrentRouter} from '../src/client-routing.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {TorrentWorker} from '../src/worker.mjs';
import {JobStore} from '../src/jobs.mjs';
import {defaultProfile} from '../src/quality.mjs';
import {verifiedCopy} from '../src/importer.mjs';
import {ManualImporter} from '../src/manual-import.mjs';

// One stored ZIP member. Exercise Magarr's real CBZ structure, CRC and image checks.
function magazineBytes(){
 const name=Buffer.from('cover.png');
 const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
 const header=Buffer.alloc(30),entry=Buffer.alloc(46),end=Buffer.alloc(22);
 header.writeUInt32LE(0x04034b50);
 header.writeUInt16LE(20,4);
 header.writeUInt32LE(crc32(image),14);
 header.writeUInt32LE(image.length,18);
 header.writeUInt32LE(image.length,22);
 header.writeUInt16LE(name.length,26);
 entry.writeUInt32LE(0x02014b50);
 entry.writeUInt16LE(20,4);
 header.copy(entry,6,4,30);
 end.writeUInt32LE(0x06054b50);
 end.writeUInt16LE(1,8);
 end.writeUInt16LE(1,10);
 end.writeUInt32LE(entry.length+name.length,12);
 end.writeUInt32LE(header.length+name.length+image.length,16);
 return Buffer.concat([header,name,image,entry,name,end]);
}

async function temporary(t){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-flow-'));
 t.after(()=>rm(root,{force:true,recursive:true}));
 return root;
}

test('real search → grab → queued → interrupted copy → restart → verified library with no duplicate submission',async t=>{
 let jobs;
 t.after(()=>jobs?.close());
 const root=await temporary(t),filename=path.join(root,'jobs.sqlite');
 const downloadRoot=path.join(root,'downloads'),libraryRoot=path.join(root,'library');
 const bytes=magazineBytes(),digest=createHash('sha256').update(bytes).digest('hex');
 const source=path.join(downloadRoot,'issue.cbz');
 const torrent=Buffer.from(`d4:infod6:lengthi${bytes.length}e4:name9:issue.cbzee`);
 const release={title:'The MagPi - Issue 137, January 2024 [ENG / CBZ]',size:bytes.length,seeders:5};
 const records={
  publication:[{id:'pilot-magpi',document:{title:'The MagPi'}}],
  edition:[{id:'en',document:{publicationId:'pilot-magpi',label:'English',language:'en'}}],
  issue:[{id:'137',document:{editionId:'en',number:'137',coverDate:'2024-01',coverLabel:'January 2024',kind:'regular',status:'publisher-verified'}}]
 };
 const metadata={list:kind=>records[kind],get:(kind,id)=>records[kind].find(item=>item.id===id)};
 const profiles={list:()=>[{document:{...defaultProfile,formats:['cbz'],minBytes:1}}]};
 let submissions=0,lookups=0,seedChecks=0,now=10000,clientItem,cleanupAttempts=0;
 const client={search:async()=>[release],fetchTorrent:async()=>{lookups++;return torrent;}};
 const fakeDownloadClient={
  submit:async(data,{hash,savePath})=>{
   submissions++;
   assert.deepEqual(data,torrent);
   assert.equal(jobs.get(hash).state,'submitting');
   assert.equal(jobs.get(hash).downloadClientId,'legacy-qbittorrent');
   await writeFile(path.join(savePath,'issue.cbz'),bytes,{flag:'wx'});
   clientItem={hash,save_path:savePath,progress:0.5,amount_left:1,state:'downloading'};
  },
  get:async hash=>hash===clientItem?.hash?clientItem:null,
  files:async()=>[{name:'issue.cbz',progress:1,size:bytes.length}],
  enforceSeedPolicy:async()=>{seedChecks++;},
  mapSavePath:value=>value,
  removalDecision:()=>'remove',
  removeAfterImport:async()=>{cleanupAttempts++;}
 };
 function start(){
  jobs?.close();
  jobs=new JobStore(filename);
  const registry=new ClientRegistry({jobs,legacy:{qbittorrent:{baseUrl:'https://fake.invalid',removeCompleted:true,seedRatio:1}},factories:{qbittorrent:()=>fakeDownloadClient}});
  const qbit=createTorrentRouter({registry,jobs});
  const search=new SearchService({metadata,profiles,client,indexerId:1,clock:()=>now,jobs});
  const acquisition=new AcquisitionService({search,jobs,qbit,client,root,downloadRoot,libraryRoot,downloadClients:registry});
  const handle=fixtureRequests({metadata,profiles,jobs,search,acquisition,downloadClients:registry});
  return {
   tick:copy=>new TorrentWorker({jobs,metadata,qbit,clock:()=>now,minimumFreeSpaceMiB:0,copy}).tick(),
   api:async(route,body)=>{
    const result=await handle('/api/v1/'+route,body?'POST':'GET',body?JSON.stringify(body):null);
    assert.equal(result.status,200,route+': '+result.body);
    return JSON.parse(result.body);
   }
  };
 }
 let app=start();
 const find=async()=>{
  const {items}=await app.api('search',{query:'MagPi 137',issueId:'137',protocol:'torrent'});
  assert.equal(items[0].eligible,true);
  return items[0].id;
 };
 const resultId=await find();
 assert.equal((await app.api('download-client-instances')).items[0].removeCompleted,false);
 const grab=await app.api('grab',{resultId});
 assert.equal(grab.state,'downloading');
 assert.equal((await app.api('grab',{resultId})).existing,true);
 assert.equal((await app.api('jobs')).items.length,1);
 const initial=await stat(source);
 await app.tick();
 assert.deepEqual((await app.api('library')).items,[]);
 app=start();
 Object.assign(clientItem,{progress:1,amount_left:0,state:'stalledUP'});
 await app.tick(async options=>{await verifiedCopy(options);throw Error('interrupted before job commit');});
 const interrupted=jobs.get(grab.id);
 assert.equal(interrupted.state,'importing');
 const firstCopy=await stat(interrupted.importDestination);
 assert.notEqual(firstCopy.ino,initial.ino);
 now=interrupted.nextAttemptAt+1;
 app=start();
 await app.tick();
 const job=jobs.get(grab.id);
 assert.equal(job.state,'imported');
 assert.equal(job.import.alreadyImported,true);
 assert.equal(job.import.sha256,digest);
 assert.equal(job.import.pages,1);
 assert.equal(job.import.format,'cbz');
 assert.equal(job.import.destination,interrupted.importDestination);
 jobs.save({...job,pendingTorrentRemoval:true},'Fixture: old cleanup intent');
 app=start();
 await app.tick();
 assert.equal(jobs.get(grab.id).pendingTorrentRemoval,false);
 assert.equal(cleanupAttempts,0);
 assert.equal((await app.api('grab',{resultId:await find(),upgrade:true})).existing,true);
 assert.equal((await app.api('library')).items.length,1);
 assert.equal((await app.api('backlog')).items[0].verifiedCopies,1);
 assert.equal(jobs.notifications().filter(n=>n.state==='imported').length,1);
 assert.equal(lookups,1);
 assert.equal(submissions,1);
 assert.ok(seedChecks>=3);
 assert.equal(clientItem.state,'stalledUP');
 assert.deepEqual(await readFile(source),bytes);
 assert.deepEqual(await readFile(job.import.destination),bytes);
 assert.equal((await stat(source)).mtimeMs,initial.mtimeMs);
 assert.equal((await stat(job.import.destination)).ino,firstCopy.ino);
 assert.equal((await stat(job.import.destination)).mtimeMs,firstCopy.mtimeMs);
});

test('a pre-existing hard link to the original is not a separate verified copy',async t=>{
 const root=await temporary(t),source=path.join(root,'original.cbz'),libraryRoot=path.join(root,'library');
 const destination=path.join(libraryRoot,'copy.cbz');
 await mkdir(libraryRoot);
 await writeFile(source,magazineBytes());
 await link(source,destination);
 await assert.rejects(verifiedCopy({source,destination,libraryRoot,inspect:async()=>({pages:1})}),/Unsafe existing destination/);
 assert.deepEqual(await readFile(source),magazineBytes());
});

test('manual preview never presents a hard-linked original as a verified copy',async t=>{
 const root=await temporary(t),downloadRoot=path.join(root,'downloads'),libraryRoot=path.join(root,'library');
 await mkdir(downloadRoot);
 const source=path.join(downloadRoot,'issue.cbz');
 await writeFile(source,magazineBytes());
 const metadata={get:(kind,id)=>({id,document:kind==='issue'?{editionId:'ed',coverLabel:'March 2025',coverDate:'2025-03'}:
  kind==='edition'?{publicationId:'pub',label:'English'}:{title:'Fixture'}})};
 const jobs=new JobStore(':memory:');
 t.after(()=>jobs.close());
 const importer=new ManualImporter({jobs,metadata,libraryRoot,downloadRoot,minimumFreeSpaceMiB:0});
 const input={issueId:'137',relativePath:'issue.cbz'};
 const {destination}=await importer.preview(input);
 await mkdir(path.dirname(destination),{recursive:true});
 await link(source,destination);
 const preview=await importer.preview(input);
 assert.equal(preview.existingCopy,'unavailable');
 assert.equal(preview.previewId,null);
 assert.ok(preview.blockers.length);
});

test('legacy cleanup cannot be enabled through download client settings',async()=>{
 let writes=0;
 const request=fixtureRequests({downloadClients:{save:()=>{writes++;}}});
 const response=await request('/api/v1/download-client-instances','PUT',
   JSON.stringify({expectedRevision:0,items:[{type:'qbittorrent',removeCompleted:true,seedRatio:1}]}));
 assert.equal(response.status,400);
 assert.equal(JSON.parse(response.body).error,'torrent_retention_required');
 assert.equal(writes,0);
});

test('one hundred releases perform at most one job snapshot per search',async()=>{
 let snapshots=0;
 const jobs={all:()=>{snapshots++;return [];}};
 const client={search:async()=>Array.from({length:100},(_,index)=>({
   title:'The MagPi 137 January 2024 [ENG / PDF]',size:4000000,guid:'fixture'+index
 }))};
 for(const protocol of ['torrent','usenet']){
  const service=new SearchService({jobs,metadata:{list:()=>[]},profiles:{list:()=>[{document:defaultProfile}]},
   client,usenetClient:client,indexerId:1});
  const result=await service.search({query:'MagPi 137',protocol});
  assert.equal(result.items.length,100);
  assert.equal(snapshots,protocol==='torrent'?0:1);
 }
});
