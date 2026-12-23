import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {ManualImporter} from '../src/manual-import.mjs';
import {JobStore} from '../src/jobs.mjs';
test('manual import rejects same content assigned to another valid issue without creating jobs',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-identity-'));await writeFile(path.join(root,'issue.pdf'),'%PDF-1.4 fixture');
 const jobs=new JobStore(':memory:');
 const metadata={get:(kind,id)=>kind==='issue'?{id,document:{editionId:'en',coverLabel:id,coverDate:'2026-01'}}:kind==='edition'?{document:{publicationId:'publication',label:'English'}}:{document:{title:'Example'}}};
 const importer=new ManualImporter({metadata,jobs,downloadRoot:root,libraryRoot:path.join(root,'library'),inspect:async()=>({pages:1})});
 try{
  await importer.import({issueId:'first',relativePath:'issue.pdf',confirmed:true});
  await assert.rejects(importer.import({issueId:'second',relativePath:'issue.pdf',confirmed:true}),{status:409,code:'imported_identity_conflict'});
  assert.equal(jobs.all().length,1);
  assert.equal((await importer.import({issueId:'first',relativePath:'issue.pdf',confirmed:true})).alreadyImported,true);
 }finally{jobs.close();}
});
test('recognition reuses content identity only and invalidates changed content',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-recognition-')),file=path.join(root,'issue.pdf');
 await writeFile(file,'first document');const jobs=[];
 const importer=new ManualImporter({downloadRoot:root,jobs:{all:()=>jobs},metadata:{get:()=>({})}});
 const first=await importer.recognitionEvidence({relativePath:'issue.pdf'});
 assert.equal(first.identity,'unknown');
 jobs.push({state:'imported',issueId:'one',import:{sha256:first.sha256}});
 assert.deepEqual((await importer.recognitionEvidence({relativePath:'issue.pdf'})).existingIssueIds,['one']);
 jobs.push({state:'imported',issueId:'two',import:{sha256:first.sha256}});
 assert.equal((await importer.recognitionEvidence({relativePath:'issue.pdf'})).identity,'ambiguous');
 await writeFile(file,'replacement document');
 const changed=await importer.recognitionEvidence({relativePath:'issue.pdf'});
 assert.equal(changed.identity,'unknown');assert.notEqual(changed.sha256,first.sha256);
 assert.equal(jobs.length,2);
});
