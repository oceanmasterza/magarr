import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,stat,readFile} from 'node:fs/promises';
import path from 'node:path';
import {ManualImporter} from '../src/manual-import.mjs';
import {JobStore} from '../src/jobs.mjs';
import {sha256} from '../src/importer.mjs';

test('manual import resolves only the exact inspection source and hash without duplicating a library job',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/resolve-inspection-'));const source=path.join(root,'issue.pdf');await writeFile(source,'%PDF-1.4 fixture');const hash=await sha256(source),jobs=new JobStore(':memory:');
 const metadata={get:kind=>kind==='issue'?{id:'325',document:{editionId:'en',coverDate:'2025-03',coverLabel:'March'}}:kind==='edition'?{document:{publicationId:'linux',label:'English'}}:{document:{title:'Linux Format'}}};
 for(const [id,inspection] of [['correct',{source,sha256:hash}],['different-file',{source:source+'.other',sha256:hash}],['changed-file',{source,sha256:'old'}]])jobs.save({id,protocol:'torrent',state:'awaiting-review',inspectionOnly:true,inspection});
 const importer=new ManualImporter({metadata,jobs,downloadRoot:root,libraryRoot:path.join(root,'library'),inspect:async()=>({pages:1})});
 try{const result=await importer.import({issueId:'325',relativePath:'issue.pdf',confirmed:true});assert.equal(jobs.get('correct').state,'reviewed');assert.equal(jobs.get('correct').inspectionResolution.manualJobId,result.id);assert.equal(jobs.get('different-file').state,'awaiting-review');assert.equal(jobs.get('changed-file').state,'awaiting-review');await importer.import({issueId:'325',relativePath:'issue.pdf',confirmed:true});assert.equal(jobs.all().filter(j=>j.state==='imported').length,1);assert.equal(await sha256(source),hash);}finally{jobs.close();}
});

test('missing download root and selected folders report distinct empty inventories without creating directories',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/missing-inventory-'));
 const absent=path.join(root,'not-created'),importer=new ManualImporter({downloadRoot:absent});
 assert.deepEqual(await importer.inventory(),{items:[],truncated:false,unavailable:'download-root'});
 await assert.rejects(stat(absent),{code:'ENOENT'});
 importer.downloadRoot=root;
 assert.deepEqual(await importer.inventory('missing-pack'),{items:[],truncated:false,unavailable:'selected-folder'});
 await assert.rejects(importer.inventory('../outside'),/Invalid/);
});
test('manual mapping requires confirmation and confines source; repeated import preserves files',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/manual-')),downloadRoot=path.join(root,'downloads'),libraryRoot=path.join(root,'library');await mkdir(downloadRoot);const source=path.join(downloadRoot,'issue.pdf');await writeFile(source,'%PDF-1.4\nfixture');const before=await stat(source);
 const jobs=new JobStore(':memory:'),metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2024-01',coverLabel:'January'}}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title:'MagPi'}}};
 const importer=new ManualImporter({metadata,jobs,downloadRoot,libraryRoot,inspect:async()=>({pages:1})});
 try{await assert.rejects(importer.import({issueId:'137',relativePath:'issue.pdf'}),/confirmation/);await assert.rejects(importer.import({issueId:'137',relativePath:'../issue.pdf',confirmed:true}),/Unsafe/);
 const result=await importer.import({issueId:'137',relativePath:'issue.pdf',confirmed:true});assert.equal(result.state,'imported');
 const notice=jobs.notifications()[0];jobs.markNotificationRead(notice.id);
 const repeated=await importer.import({issueId:'137',relativePath:'issue.pdf',confirmed:true});assert.equal(repeated.id,result.id);assert.equal(repeated.alreadyImported,true);assert.equal(jobs.all().length,1);
 assert.equal(jobs.notifications().length,1);assert.ok(jobs.notifications()[0].read_at);
 assert.equal((await stat(source)).mtimeMs,before.mtimeMs);assert.deepEqual(await readFile(source),await readFile(jobs.get(result.id).import.destination));
 importer.inspect=async()=>{throw new Error('PDF inspector unavailable');};
 await assert.rejects(importer.import({issueId:'137',relativePath:'issue.pdf',confirmed:true}),/unavailable/);
 assert.equal(jobs.get(result.id).state,'attention');assert.equal(jobs.notifications()[0].state,'attention');
 assert.equal((await stat(source)).mtimeMs,before.mtimeMs);
 }finally{jobs.close();}
});
test('pack inventory lists only PDFs and does not infer issue identities or modify files',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/pack-'));await mkdir(path.join(root,'pack'));await writeFile(path.join(root,'pack','137.pdf'),'one');await writeFile(path.join(root,'pack','138.pdf'),'two');await writeFile(path.join(root,'pack','readme.txt'),'notes');
 const importer=new ManualImporter({downloadRoot:root});const inventory=await importer.inventory('pack');assert.equal(inventory.items.length,2);assert.equal(inventory.truncated,false);assert.ok(inventory.items.every(x=>x.issueId===null&&x.requiresMapping));await assert.rejects(importer.inventory('../outside'),/Invalid/);assert.equal(await readFile(path.join(root,'pack','137.pdf'),'utf8'),'one');
});
