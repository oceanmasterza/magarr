import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {JobStore} from '../src/jobs.mjs';
import {ManualImporter} from '../src/manual-import.mjs';
import {createApi} from '../src/api.mjs';
import {inspectDocument} from '../src/document-inspection.mjs';
import {runImport,importProgressText} from '../web/import-run.js';

async function fixture(t,extra={}){
  const root=await mkdtemp(path.join(tmpdir(),'magarr-background-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const downloadRoot=path.join(root,'downloads'),libraryRoot=path.join(root,'library');await mkdir(downloadRoot);
  const jobs=new JobStore(':memory:');t.after(()=>jobs.close());
  const records={issue:{i1:{id:'i1',document:{editionId:'e1',coverLabel:'November 2026',coverDate:'2026-11'}},i2:{id:'i2',document:{editionId:'e1',coverLabel:'December 2026',coverDate:'2026-12'}}},edition:{e1:{id:'e1',document:{publicationId:'p1',label:'UK'}}},publication:{p1:{id:'p1',document:{title:'Probe'}}}};
  const metadata={get:(kind,id)=>records[kind]?.[id]||null};
  const importer=new ManualImporter({metadata,jobs,downloadRoot,libraryRoot,minimumFreeSpaceMiB:0,inspect:async()=>({pages:1,format:'pdf'}),...extra});
  return {root,downloadRoot,libraryRoot,jobs,importer,metadata};
}
const settled=async(importer,id)=>{for(let tries=0;tries<400;tries++){const state=await importer.ticket(id);if(['imported','failed'].includes(state.state))return state;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('import did not finish');};

test('an import is accepted at once and its ticket reports the copy and the result',async t=>{
  // The file check is held open so the test can look while the import is still running.
  let release;const gate=new Promise(resolve=>{release=resolve;});
  const {importer,downloadRoot,jobs}=await fixture(t,{inspect:async()=>{await gate;return {pages:1,format:'pdf'};}});
  await writeFile(path.join(downloadRoot,'issue.pdf'),'%PDF-1.4\ncomplete');
  const accepted=await importer.start({issueId:'i1',relativePath:'issue.pdf',confirmed:true,background:true});
  assert.equal(typeof accepted.id,'string');
  assert.ok(['waiting','running'].includes(accepted.state));
  assert.equal(accepted.result,null);
  // A second import waits its turn instead of being refused as busy.
  await writeFile(path.join(downloadRoot,'second.pdf'),'%PDF-1.4\nsecond');
  const queued=await importer.start({issueId:'i2',relativePath:'second.pdf',confirmed:true,background:true});
  assert.equal((await importer.ticket(queued.id)).state,'waiting');
  release();
  const done=await settled(importer,accepted.id);
  assert.equal(done.state,'imported');
  assert.equal(done.phase,'done');
  assert.equal(done.result.alreadyImported,false);
  assert.equal(jobs.get(done.result.id).state,'imported');
  assert.equal(await readFile(jobs.get(done.result.id).import.destination,'utf8'),'%PDF-1.4\ncomplete');
  assert.equal((await settled(importer,queued.id)).state,'imported');
  await assert.rejects(importer.ticket('unknown'),{code:'import_ticket_not_found',status:404});
});

test('a refused background import ends with its reason; a request that cannot start is refused at once',async t=>{
  const {importer,downloadRoot}=await fixture(t,{inspect:undefined,pdfinfo:null});
  await writeFile(path.join(downloadRoot,'text.pdf'),'not a pdf');
  assert.throws(()=>importer.start({issueId:'i1',relativePath:'text.pdf'}),{code:'confirmation_required',status:400});
  assert.throws(()=>importer.start({issueId:'i1',confirmed:true}),{code:'invalid_manual_import_request',status:400});
  const failed=await settled(importer,(await importer.start({issueId:'i1',relativePath:'text.pdf',confirmed:true})).id);
  assert.deepEqual([failed.state,failed.error],['failed',{status:422,code:'not_a_pdf'}]);
  const missing=await settled(importer,(await importer.start({issueId:'i1',relativePath:'gone.pdf',confirmed:true})).id);
  assert.equal(missing.error.code,'file_not_found');
});

test('the import routes answer 202 with a ticket, and the page follows it to the result',async t=>{
  const {importer,downloadRoot,jobs,metadata}=await fixture(t,{inspect:async file=>file.endsWith('empty.pdf')?inspectDocument(file,null,null):{pages:1,format:'pdf'}});
  await writeFile(path.join(downloadRoot,'issue.pdf'),'%PDF-1.4\ncomplete');await writeFile(path.join(downloadRoot,'empty.pdf'),'');
  const token='isolated-background-import-token'.repeat(3),server=createApi({jobs,metadata,manualImporter:importer,token});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/',headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const response=await fetch(base+'manual-import',{method:'POST',headers,body:JSON.stringify({issueId:'i1',relativePath:'issue.pdf',confirmed:true,background:true})});
  assert.equal(response.status,202);
  const ticket=await response.json();
  assert.equal((await fetch(base+'manual-import/status?id='+ticket.id)).status,401);
  assert.equal((await fetch(base+'manual-import/status?id=nope',{headers})).status,404);
  // The page's own helper, over the real routes.
  const api=async(route,options={})=>{const answer=await fetch(base+route,{...options,headers}),body=await answer.json();if(!answer.ok)throw Object.assign(Error(body.error),{status:answer.status,code:body.error});return body;};
  const seen=[];
  const result=await runImport(api,{issueId:'i1',relativePath:'issue.pdf',confirmed:true},{onProgress:text=>seen.push(text),interval:5});
  assert.equal(result.alreadyImported,true);
  assert.equal(result.issueId,'i1');
  await assert.rejects(runImport(api,{issueId:'i1',relativePath:'empty.pdf',confirmed:true},{interval:5}),error=>error.code==='file_empty'&&/empty/i.test(error.message));
  // Without the background flag the route still answers with the finished import.
  const direct=await fetch(base+'manual-import',{method:'POST',headers,body:JSON.stringify({issueId:'i1',relativePath:'issue.pdf',confirmed:true})});
  assert.equal(direct.status,200);assert.equal((await direct.json()).alreadyImported,true);
});

test('the progress line says what the import is doing',()=>{
  assert.equal(importProgressText({phase:'waiting'}),'Waiting for another import to finish…');
  assert.equal(importProgressText({phase:'checking',size:100}),'Checking the file…');
  assert.equal(importProgressText({phase:'copying',size:200}),'Copying to the library…');
  assert.equal(importProgressText({phase:'copying',size:671089090}),'Copying 640 MB to the library…');
  assert.equal(importProgressText({phase:'copying',size:3221225472}),'Copying 3.0 GB to the library…');
  assert.equal(importProgressText({phase:'verifying'}),'Checking the copy…');
});
