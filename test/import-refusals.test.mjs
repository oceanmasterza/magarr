import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {inspectPdf,programPath,verifiedCopy,storageRefusal} from '../src/importer.mjs';
import {inspectDocument} from '../src/document-inspection.mjs';
import {importFailureCode} from '../src/import-failures.mjs';
import {jobDiagnostics} from '../src/job-diagnostics.mjs';
import {importMessages,importRefusalText} from '../web/import-errors.js';
import {apiErrorMessage,errorCodeMessage} from '../web/api-errors.js';
import {directReason} from '../web/direct-downloads.js';
import {ManualImporter} from '../src/manual-import.mjs';
import {JobStore} from '../src/jobs.mjs';
import {readFileSync} from 'node:fs';

const folder=async t=>{const root=await mkdtemp(path.join(tmpdir(),'magarr-refusal-'));t.after(()=>rm(root,{recursive:true,force:true}));return root;};
const coded=(code,status=422)=>error=>error.code===code&&error.status===status;
const pdfinfoSays=(stdout,stderr='',fails=false)=>async()=>{if(fails)throw Object.assign(Error('Command failed'),{code:1,stdout,stderr});return {stdout,stderr};};

test('a PDF is refused with the reason: empty, not a PDF, password, damaged',async t=>{
  const root=await folder(t),file=name=>path.join(root,name);
  await writeFile(file('empty.pdf'),'');await writeFile(file('text.pdf'),'plain text');await writeFile(file('real.pdf'),'%PDF-1.4\n');
  await assert.rejects(inspectPdf(file('empty.pdf'),'pdfinfo'),coded('file_empty'));
  await assert.rejects(inspectPdf(file('text.pdf'),'pdfinfo'),coded('not_a_pdf'));
  await assert.rejects(inspectPdf(file('real.pdf'),null),coded('pdf_inspector_missing',409));
  await assert.rejects(inspectPdf(file('real.pdf'),'pdfinfo',{run:pdfinfoSays('','Command Line Error: Incorrect password\n',true)}),coded('pdf_password_protected'));
  await assert.rejects(inspectPdf(file('real.pdf'),'pdfinfo',{run:pdfinfoSays('','Command Line Error: Incorrect password\n')}),coded('pdf_password_protected'));
  await assert.rejects(inspectPdf(file('real.pdf'),'pdfinfo',{run:pdfinfoSays('',"Syntax Error: Couldn't read xref table\n",true)}),coded('pdf_unreadable'));
  await assert.rejects(inspectPdf(file('real.pdf'),'pdfinfo',{run:pdfinfoSays('Title: x\n')}),coded('pdf_unreadable'));
  await assert.rejects(inspectPdf(file('real.pdf'),path.join(root,'missing-pdfinfo.exe')),coded('pdf_inspector_missing',409));
});

test('a PDF that opens without a password is accepted even when it carries print or copy restrictions',async t=>{
  const root=await folder(t),file=path.join(root,'locked.pdf');await writeFile(file,'%PDF-1.4\n');
  assert.deepEqual(await inspectPdf(file,'pdfinfo',{run:pdfinfoSays('Pages:           12\nEncrypted:       yes (print:yes copy:no change:no addNotes:no algorithm:RC4)\nPDF version:     1.4\n')}),{pages:12,pdfVersion:'1.4',encrypted:true});
  assert.deepEqual(await inspectPdf(file,'pdfinfo',{run:pdfinfoSays('Pages:           3\nEncrypted:       no\nPDF version:     1.7\n')}),{pages:3,pdfVersion:'1.7'});
});

test('the PDF inspector is given a path it can open when the path is 260 characters or longer',{skip:process.platform!=='win32'},async()=>{
  const short='C:\\Library\\issue.pdf',long='C:\\'+'a'.repeat(120)+'\\'+'b'.repeat(140)+'\\issue.pdf',share='\\\\nas\\magazines\\'+'c'.repeat(250)+'\\issue.pdf';
  assert.equal(programPath(short),short);assert.equal(programPath(long),'\\\\?\\'+long);assert.equal(programPath(share),'\\\\?\\UNC\\'+share.slice(2));assert.equal(programPath('\\\\?\\'+long),'\\\\?\\'+long);
  let asked;const root=await mkdtemp(path.join(tmpdir(),'magarr-long-'));
  try{let deep=root;while(deep.length<270)deep=path.join(deep,'segment-'.padEnd(40,'x'));await mkdir(deep,{recursive:true});const file=path.join(deep,'issue.pdf');await writeFile(file,'%PDF-1.4\n');
    await inspectPdf(file,'pdfinfo',{run:async(program,args)=>{asked=args[0];return {stdout:'Pages: 1\n',stderr:''};}});assert.equal(asked,'\\\\?\\'+file);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('an EPUB or CBZ is refused with the reason: empty, damaged, a PDF under the wrong name',async t=>{
  const root=await folder(t),file=name=>path.join(root,name);
  await writeFile(file('empty.cbz'),'');await writeFile(file('short.epub'),'PK');await writeFile(file('pdf.epub'),'%PDF-1.4\n'+'x'.repeat(100));await writeFile(file('junk.cbz'),'x'.repeat(500));
  await assert.rejects(inspectDocument(file('empty.cbz')),coded('file_empty'));
  await assert.rejects(inspectDocument(file('short.epub')),coded('archive_unreadable'));
  await assert.rejects(inspectDocument(file('pdf.epub')),coded('wrong_file_type'));
  await assert.rejects(inspectDocument(file('junk.cbz')),coded('archive_unreadable'));
  await writeFile(file('comic.cbr'),'Rar!');await assert.rejects(inspectDocument(file('comic.cbr'),null,null),coded('rar_inspector_missing',409));
  await assert.rejects(inspectDocument(file('notes.txt')),coded('unsupported_document_format',400));
});

test('a failed file operation is reported by the side it happened on, without a path',()=>{
  const fsError=code=>Object.assign(Error(code+": operation failed, open 'C:\\private\\file.pdf'"),{code,syscall:'open'});
  const cases=[['ENOSPC','library','library_disk_full',507],['EACCES','library','library_not_writable',403],['EPERM','library','library_not_writable',403],['EROFS','library','library_not_writable',403],['ENOENT','library','library_unavailable',503],['UNKNOWN','library','library_unavailable',503],['ENAMETOOLONG','library','library_path_too_long',400],['EEXIST','library','destination_conflict',409],['ENOENT','source','file_not_found',404],['EBUSY','source','source_locked',423],['EACCES','source','source_locked',423],['EIO','source','file_unreadable',400]];
  for(const [code,side,expected,status] of cases){const made=storageRefusal(fsError(code),side);assert.equal(made.code,expected,code+' on '+side);assert.equal(made.status,status);assert.doesNotMatch(made.message,/private|file\.pdf/);assert.ok(importRefusalText(made.code)||made.code==='file_not_found',expected+' has text');}
  const own=Object.assign(Error('x'),{status:409,code:'preview_changed'});assert.equal(storageRefusal(own,'library'),own);
  const plain=Error('bug');assert.equal(storageRefusal(plain,'source'),plain);
});

test('a copy that stops part-way leaves no staging file, and the next try succeeds',async t=>{
  const root=await folder(t),source=path.join(root,'in','issue.pdf'),libraryRoot=path.join(root,'library'),destination=path.join(libraryRoot,'Title','issue.pdf');
  await mkdir(path.dirname(source));await writeFile(source,'%PDF-1.4\ncomplete');const before=await stat(source);
  const full=async(from,to)=>{await writeFile(to,'%PDF-1.4\ncom');throw Object.assign(Error('ENOSPC: no space left on device, copyfile'),{code:'ENOSPC',syscall:'copyfile'});};
  await assert.rejects(verifiedCopy({source,destination,libraryRoot,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0,copy:full}),coded('library_disk_full',507));
  assert.deepEqual(await readdir(path.dirname(destination)),[]);
  const done=await verifiedCopy({source,destination,libraryRoot,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0});
  assert.equal(done.alreadyImported,false);assert.equal(await readFile(destination,'utf8'),'%PDF-1.4\ncomplete');assert.deepEqual(await readdir(path.dirname(destination)),['issue.pdf']);
  const after=await stat(source);assert.equal(after.mtimeMs,before.mtimeMs);assert.equal(await readFile(source,'utf8'),'%PDF-1.4\ncomplete');
});

test('a staging file left by a stopped Magarr is removed by the next import and never mistaken for the issue',async t=>{
  const root=await folder(t),source=path.join(root,'issue.pdf'),libraryRoot=path.join(root,'library'),destination=path.join(libraryRoot,'Title','issue.pdf');
  await writeFile(source,'%PDF-1.4\ncomplete');await mkdir(path.dirname(destination),{recursive:true});
  const leftover=path.join(path.dirname(destination),'.magarr-11111111-2222-4333-8444-555555555555.partial'),other=path.join(path.dirname(destination),'keep.partial');
  await writeFile(leftover,'%PDF-1.4\ncom');await writeFile(other,'someone else');
  await verifiedCopy({source,destination,libraryRoot,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0});
  assert.deepEqual((await readdir(path.dirname(destination))).sort(),['issue.pdf','keep.partial']);
});

test('the library drive going away is reported as unavailable, and a different file under the same name as a conflict',async t=>{
  const root=await folder(t),source=path.join(root,'issue.pdf'),libraryRoot=path.join(root,'library'),destination=path.join(libraryRoot,'issue.pdf');
  await writeFile(source,'%PDF-1.4\none');
  const blocked=path.join(root,'not-a-folder');await writeFile(blocked,'file');
  await assert.rejects(verifiedCopy({source,destination:path.join(blocked,'library','issue.pdf'),libraryRoot:path.join(blocked,'library'),inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0}),error=>['library_unavailable','library_not_writable','destination_conflict'].includes(error.code)&&error.status>=400);
  await mkdir(libraryRoot);await writeFile(destination,'%PDF-1.4\nanother');
  await assert.rejects(verifiedCopy({source,destination,libraryRoot,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0}),coded('destination_conflict',409));
  assert.equal(await readFile(destination,'utf8'),'%PDF-1.4\nanother');
  await assert.rejects(verifiedCopy({source:path.join(root,'gone.pdf'),destination,libraryRoot,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0}),coded('file_not_found',404));
  await assert.rejects(verifiedCopy({source,destination:path.join(libraryRoot,'new.pdf'),libraryRoot,inspect:async()=>({pages:1}),minimumFreeSpaceMiB:0,getSpace:async()=>{throw Object.assign(Error('ENOENT: statfs'),{code:'ENOENT'});}}),coded('library_unavailable',503));
});

test('each refusal has a job diagnostic and a sentence for the user',()=>{
  for(const [code,diagnostic] of [['library_disk_full','library-disk-full'],['library_not_writable','library-not-writable'],['library_unavailable','library-unavailable'],['library_path_too_long','library-path-too-long'],['destination_conflict','destination-conflict'],['source_locked','source-locked'],['file_not_found','source-missing'],['source_changed_during_copy','source-changed'],['pdf_unreadable','document-unreadable'],['pdf_password_protected','document-unreadable'],['not_a_pdf','document-unreadable'],['archive_unreadable','document-unreadable'],['file_empty','document-unreadable']]){
    assert.equal(importFailureCode({code}),diagnostic);
    const shown=jobDiagnostics({state:'attention',protocol:'torrent',workerError:diagnostic});assert.equal(shown.code,diagnostic);assert.ok(shown.title&&shown.action);
  }
  assert.equal(importFailureCode(Error('insufficient-library-space')),'insufficient-library-space');assert.equal(importFailureCode(Error('other')),null);assert.equal(importFailureCode({code:'ENOENT'}),null);
  for(const [code,text] of Object.entries(importMessages)){assert.equal(errorCodeMessage(code),text);assert.equal(apiErrorMessage(422,code),text);assert.match(text,/^[A-Z].*\.$/,code);assert.doesNotMatch(text,/[_{}]|undefined/,code);}
  assert.equal(directReason('not_a_pdf'),importMessages.not_a_pdf);assert.equal(directReason('file_is_not_a_pdf'),'The downloaded file is not a PDF.');
});

// Codes are the snake_case literals an import or library module can raise.
test('every error code an import or library module raises has a sentence',()=>{
  const missing=[];
  for(const name of ['importer','document-inspection','manual-import','library-scan','library-reorganize','root-folders','naming-preview','matcher','library-files','library-rename','recycle-bin']){
    let text;try{text=readFileSync(new URL('../src/'+name+'.mjs',import.meta.url),'utf8');}catch{continue;}
    for(const match of text.matchAll(/(?:refusal|problem|fail|refuse)\((?:\d{3},)?'([a-z0-9]+(?:_[a-z0-9]+)+)'|code:'([a-z0-9]+(?:_[a-z0-9]+)+)'/g)){const code=match[1]||match[2];if(errorCodeMessage(code)===code.replaceAll('_',' '))missing.push(name+': '+code);}
  }
  assert.deepEqual([...new Set(missing)],[]);
});

test('manual import answers a refused file with its reason and keeps the original',async t=>{
  const root=await folder(t),downloadRoot=path.join(root,'downloads'),libraryRoot=path.join(root,'library');await mkdir(downloadRoot);
  const jobs=new JobStore(':memory:');t.after(()=>jobs.close?.());
  const records={issue:{'i1':{id:'i1',document:{editionId:'e1',coverLabel:'November 2026',coverDate:'2026-11'}}},edition:{'e1':{id:'e1',document:{publicationId:'p1',label:'UK'}}},publication:{'p1':{id:'p1',document:{title:'Probe'}}}};
  const metadata={get:(kind,id)=>records[kind]?.[id]||null};
  const importer=new ManualImporter({metadata,jobs,downloadRoot,libraryRoot,minimumFreeSpaceMiB:0,pdfinfo:null});
  await writeFile(path.join(downloadRoot,'empty.pdf'),'');await writeFile(path.join(downloadRoot,'text.pdf'),'not a pdf');
  await assert.rejects(importer.import({issueId:'i1',relativePath:'empty.pdf',confirmed:true}),coded('file_empty'));
  await assert.rejects(importer.import({issueId:'i1',relativePath:'text.pdf',confirmed:true}),coded('not_a_pdf'));
  const preview=await importer.preview({issueId:'i1',relativePath:'text.pdf'});
  assert.equal(preview.previewId,null);assert.deepEqual(preview.blockers,[importMessages.not_a_pdf]);assert.deepEqual(preview.blockerCodes,['not_a_pdf']);
  assert.equal(await readFile(path.join(downloadRoot,'text.pdf'),'utf8'),'not a pdf');
  assert.ok(jobs.all().every(job=>job.state==='attention'&&job.workerError==='document-unreadable'));
  await assert.rejects(stat(libraryRoot).then(()=>readdir(libraryRoot,{recursive:true})).then(names=>{if(names.some(name=>/\.pdf$/.test(name)))return;throw Object.assign(Error('none'),{code:'NONE'});}),{code:'NONE'});
});

test('a manual import cut short by a stop is marked interrupted at the next start and can be imported again',async t=>{
  const root=await folder(t),downloadRoot=path.join(root,'downloads'),libraryRoot=path.join(root,'library');await mkdir(downloadRoot);
  const jobs=new JobStore(':memory:');t.after(()=>jobs.close?.());
  const records={issue:{'i1':{id:'i1',document:{editionId:'e1',coverLabel:'November 2026',coverDate:'2026-11'}}},edition:{'e1':{id:'e1',document:{publicationId:'p1',label:'UK'}}},publication:{'p1':{id:'p1',document:{title:'Probe'}}}};
  const metadata={get:(kind,id)=>records[kind]?.[id]||null},options={metadata,jobs,downloadRoot,libraryRoot,minimumFreeSpaceMiB:0,inspect:async()=>({pages:1,format:'pdf'})};
  await writeFile(path.join(downloadRoot,'issue.pdf'),'%PDF-1.4\ncomplete');
  // The first Magarr saved its intent, wrote part of the staging file, and was stopped.
  const stopped=new ManualImporter({...options,inspect:async()=>{throw Object.assign(Error('stop'),{stop:true});}});
  await assert.rejects(stopped.import({issueId:'i1',relativePath:'issue.pdf',confirmed:true}),{stop:true});
  const job=jobs.all()[0];job.state='importing';delete job.workerError;jobs.save(job,'as a stopped process leaves it');
  await mkdir(path.dirname(job.importDestination),{recursive:true});const staging=path.join(path.dirname(job.importDestination),'.magarr-11111111-2222-4333-8444-555555555555.partial');await writeFile(staging,'%PDF-1.4\ncom');
  const next=new ManualImporter(options);
  assert.equal(jobs.get(job.id).state,'attention');assert.equal(jobs.get(job.id).workerError,'import-interrupted');assert.equal(jobDiagnostics(jobs.get(job.id)).code,'import-interrupted');
  const result=await next.import({issueId:'i1',relativePath:'issue.pdf',confirmed:true});
  assert.equal(result.state,'imported');assert.equal(result.alreadyImported,false);assert.equal(jobs.get(job.id).workerError,undefined);
  assert.deepEqual(await readdir(path.dirname(job.importDestination)),[path.basename(job.importDestination)]);
  assert.equal(await readFile(job.importDestination,'utf8'),'%PDF-1.4\ncomplete');assert.equal(await readFile(path.join(downloadRoot,'issue.pdf'),'utf8'),'%PDF-1.4\ncomplete');
});
