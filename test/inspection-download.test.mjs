import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,stat,readFile} from 'node:fs/promises';
import path from 'node:path';
import {TorrentWorker} from '../src/worker.mjs';
import {AcquisitionService} from '../src/acquisition.mjs';
import {defaultProfile} from '../src/quality.mjs';
test('inspection-only completion hashes PDF without accessing catalogue or copying and leaves source unchanged',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/inspection-'));const file=path.join(root,'issue.pdf');await writeFile(file,'fixture');const before=await stat(file);
 const job={id:'inspection',protocol:'torrent',state:'downloading',inspectionOnly:true,issueId:null};let retained=0;
 const worker=new TorrentWorker({jobs:{all:()=>[job],save:()=>{}},qbit:{get:async()=>({progress:1,amount_left:0,save_path:root}),preserveForever:async()=>{retained++;},files:async()=>[{name:'issue.pdf',size:7,progress:1}]},metadata:{get:()=>{throw Error('must not resolve catalogue');}},inspect:async()=>({pages:1}),copy:()=>{throw Error('must not copy');}});
 await worker.tick();assert.equal(job.state,'awaiting-review');assert.equal(job.issueId,null);assert.equal(job.inspection.pages,1);assert.equal(job.inspection.sha256.length,64);assert.equal(job.import,undefined);assert.equal((await stat(file)).mtimeMs,before.mtimeMs);assert.equal(await readFile(file,'utf8'),'fixture');await worker.tick();assert.equal(retained,1);
});
test('inspection requests require confirmation and still reject packs, VIP and non-PDF payload claims',async()=>{
 const candidate={protocol:'torrent',expiresAt:100,profileId:defaultProfile.id,release:{title:'Linux Format - March 2025 UK.pdf',size:20000000,seeders:3}};
 let fetched=0;const service=new AcquisitionService({search:{results:new Map([['r',candidate]]),clock:()=>0,profiles:{list:()=>[{document:defaultProfile}]},catalogue:()=>[]},client:{fetchTorrent:async()=>{fetched++;throw Error('fixture boundary');}},jobs:{all:()=>[]},root:'.'});
 await assert.rejects(service.submit('r',{inspectionOnly:true}),/confirmation/);
 for(const title of ['Linux Format Complete Collection.pdf','Linux Format March 2025 [VIP].pdf','Linux Format March 2025.epub']){candidate.release.title=title;await assert.rejects(service.submit('r',{inspectionOnly:true,confirmed:true}),/Invalid inspection/);}
 assert.equal(fetched,0);candidate.release.title='Linux Format - March 2025 UK.pdf';await assert.rejects(service.submit('r',{inspectionOnly:true,confirmed:true}),/fixture boundary/);assert.equal(fetched,1);
});
