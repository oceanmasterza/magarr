import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {JobStore} from '../src/jobs.mjs';
import {sha256} from '../src/importer.mjs';
import {LibraryScan} from '../src/library-scan.mjs';

test('library scan distinguishes verified, changed, missing and untracked files without changing records or bytes',async()=>{
 await mkdir('runtime/test',{recursive:true});const libraryRoot=await mkdtemp(path.resolve('runtime/test/library-scan-')),jobs=new JobStore(':memory:');
 try{
  for(const name of ['verified','changed','missing']){const destination=path.join(libraryRoot,name+'.pdf');if(name!=='missing')await writeFile(destination,name==='changed'?'wrong':'valid');jobs.save({id:name,issueId:name,state:'imported',import:{destination,size:5,sha256:name==='verified'?await sha256(destination):'0'.repeat(64)}},'Fixture');}
  await writeFile(path.join(libraryRoot,'unknown.epub'),'archive');const before=JSON.stringify(jobs.all()),scan=new LibraryScan({jobs,libraryRoot});assert.equal(scan.request().state,'running');await scan.running;
  assert.equal(scan.status().state,'completed');assert.deepEqual(scan.status().items.map(x=>x.status).sort(),['changed','missing','untracked','verified']);assert.equal(JSON.stringify(jobs.all()),before);assert.equal(await readFile(path.join(libraryRoot,'changed.pdf'),'utf8'),'wrong');assert.throws(()=>scan.request(),/rate limited/);
 }finally{jobs.close();}
});

test('bounded library scan does not label unchecked records as missing and recovers interrupted state',async()=>{
 await mkdir('runtime/test',{recursive:true});const libraryRoot=await mkdtemp(path.resolve('runtime/test/library-limit-')),jobs=new JobStore(':memory:');
 try{await writeFile(path.join(libraryRoot,'a.pdf'),'fixture');await writeFile(path.join(libraryRoot,'b.pdf'),'fixture');jobs.save({id:'unseen',state:'imported',import:{destination:path.join(libraryRoot,'z.pdf'),size:7,sha256:'0'.repeat(64)}},'Fixture');const scan=new LibraryScan({jobs,libraryRoot,maximumEntries:1});scan.request();await scan.running;assert.equal(scan.status().truncated,true);assert.equal(scan.status().items.find(x=>x.jobId==='unseen')?.status,undefined);assert.equal(scan.status().resultsTruncated,true);scan.save({state:'running',items:[]});assert.equal(new LibraryScan({jobs,libraryRoot}).status().state,'interrupted');
 }finally{jobs.close();}
});

test('existing library registration requires identity confirmation and never copies, renames or edits the file',async()=>{
 await mkdir('runtime/test',{recursive:true});const libraryRoot=await mkdtemp(path.resolve('runtime/test/library-register-')),jobs=new JobStore(':memory:'),filename=path.join(libraryRoot,'existing.pdf');await writeFile(filename,'original library file');
 try{const scan=new LibraryScan({jobs,libraryRoot,metadata:{get:(kind,id)=>id==='i'?{document:{coverLabel:'Fixture issue'}}:null},inspect:async()=>({pages:1,format:'pdf'})});await assert.rejects(scan.register({relativePath:'existing.pdf',issueId:'i'}),/Invalid/);await assert.rejects(scan.register({relativePath:'../outside.pdf',issueId:'i',confirmed:true}),/Unsafe/);const result=await scan.register({relativePath:'existing.pdf',issueId:'i',confirmed:true});assert.equal(jobs.get(result.id).registrationOnly,true);assert.equal(jobs.get(result.id).import.source,filename);assert.equal((await scan.register({relativePath:'existing.pdf',issueId:'i',confirmed:true})).existing,true);assert.equal(jobs.all().length,1);assert.equal(await readFile(filename,'utf8'),'original library file');scan.request();await scan.running;assert.equal(scan.status().items[0].status,'verified');}finally{jobs.close();}
});

test('identification registers a file whose name and PDF title agree and leaves the bytes unchanged',async()=>{
 await mkdir('runtime/test',{recursive:true});const libraryRoot=await mkdtemp(path.resolve('runtime/test/library-identify-')),jobs=new JobStore(':memory:'),filename=path.join(libraryRoot,'Golf Monthly December 2026.pdf');await writeFile(filename,'original magazine');
 const issue={id:'issue-golf',document:{editionId:'ed',coverLabel:'December 2026',coverDate:'2026-12',datePrecision:'month',number:null,kind:'regular',status:'user-verified'}},edition={id:'ed',document:{publicationId:'pub',label:'UK',language:'en'}},publication={id:'pub',document:{title:'Golf Monthly',aliases:[]}};
 const metadata={get:(kind,id)=>kind==='issue'&&id==='issue-golf'?issue:null,list:kind=>kind==='issue'?[issue]:kind==='edition'?[edition]:kind==='publication'?[publication]:[]};
 try{const scan=new LibraryScan({jobs,libraryRoot,metadata,clock:()=>1_000_000,inspect:async()=>({pages:12,format:'pdf'}),readIdentity:async()=>'Title: Golf Monthly December 2026\nPages: 12\n'});scan.request();await scan.running;const result=await scan.identifyUntracked({registerAccepted:true,limit:10});assert.equal(result.accepted,1);assert.equal(result.review,0);assert.equal(jobs.all()[0].issueId,'issue-golf');assert.equal(jobs.all()[0].registrationOnly,true);assert.equal(await readFile(filename,'utf8'),'original magazine');assert.equal(scan.status().items[0].proposal.registered,true);}finally{jobs.close();}
});

test('rescan policy skips automatic scans and still accepts an explicit manual scan',async()=>{
 await mkdir('runtime/test',{recursive:true});const libraryRoot=await mkdtemp(path.resolve('runtime/test/library-watch-scan-')),jobs=new JobStore(':memory:');
 try{const held=new LibraryScan({jobs,libraryRoot,libraryWatch:{watchLibrary:true,rescan:'never'},clock:()=>0});assert.equal(held.request('refresh').skipped,true);assert.equal(held.request('watch').reason,'rescan-policy');assert.equal(held.status().state,'never-run');assert.equal(held.request('manual').state,'running');await held.running;assert.equal(held.status().state,'completed');assert.equal(held.request('refresh').skipped,true);}finally{jobs.close();}
});
