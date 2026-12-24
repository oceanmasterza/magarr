import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,stat,lstat,link,chmod,utimes} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {JobStore} from '../src/jobs.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {RootFolders} from '../src/root-folders.mjs';
import {LibraryFiles} from '../src/library-files.mjs';
import {LibraryRename} from '../src/library-rename.mjs';
import {LibraryScan} from '../src/library-scan.mjs';
import {verifiedCopy,sha256} from '../src/importer.mjs';
import {previewPath} from '../src/matcher.mjs';
import {writeMetadataSidecars} from '../src/metadata-sidecars.mjs';
import {createApi} from '../src/api.mjs';
import {importRefusalText} from '../web/import-errors.js';

const exists=file=>lstat(file).then(()=>true,()=>false);
const records={
  publication:{p:{title:'Example Monthly'}},
  edition:{e:{publicationId:'p',label:'UK'}},
  issue:{
    i1:{editionId:'e',coverLabel:'November 2026',coverDate:'2026-11',datePrecision:'month',number:'411'},
    i2:{editionId:'e',coverLabel:'14 November 2026',coverDate:'2026-11-14',datePrecision:'day',number:'412'},
    i3:{editionId:'e',coverLabel:'Annual 2026',coverDate:'2026',datePrecision:'year',number:null}
  }
};
const metadata={
  get:(kind,id)=>records[kind]?.[id]?{id,document:records[kind][id]}:null,
  list:kind=>Object.entries(records[kind]||{}).map(([id,document])=>({id,document}))
};
const profiles={list:()=>[{document:{id:'magazine-pdf'}}]};

async function fixture(run,{media={},namingTemplate=null}={}){
  const root=await mkdtemp(path.join(os.tmpdir(),'magarr-library-files-')),jobs=new JobStore(':memory:'),monitors=new MonitorStore(':memory:');
  try{
    const library=path.join(root,'library'),downloads=path.join(root,'downloads'),bin=path.join(root,'recycle bin');
    await Promise.all([library,downloads].map(folder=>mkdir(folder)));
    const rootFolders=new RootFolders({libraryRoot:library,downloadRoot:downloads,metadata,jobs});
    await rootFolders.save({expectedRevision:0,items:[{id:'root-library',label:'Library',path:library}]});
    let now=Date.parse('2026-12-01T10:00:00Z');
    const files=new LibraryFiles({jobs,metadata,monitors,profiles,rootFolders,downloadRoot:downloads,mediaManagement:media,namingTemplate,clock:()=>now});
    jobs.onImported=job=>{files.imported(job);};
    // A real verified copy from the download folder, recorded the way an import records it.
    const add=async(id,issueId,content,{upgrade,sidecars=false,template=namingTemplate}={})=>{
      const source=path.join(downloads,id+'.pdf');await writeFile(source,content);
      const issue=metadata.get('issue',issueId),destination=previewPath(library,'Example Monthly',{...issue.document,id:issueId+'-'+id,edition:'UK'},'pdf',template);
      // An import of the same file reuses its record, as a manual import does.
      const job={...(jobs.get(id)||{id,issueId,protocol:'manual',title:issue.document.coverLabel,libraryRoot:library,importDestination:destination}),state:'importing'};
      if(upgrade)job.upgrade={previousJobIds:upgrade};
      jobs.save(job);
      job.import=await verifiedCopy({source,destination,libraryRoot:library,minimumFreeSpaceMiB:0,inspect:async()=>({format:'pdf',pages:1})});
      if(sidecars)job.sidecars=await writeMetadataSidecars({enabled:true,libraryRoot:library,publication:{...records.publication.p,id:'p'},edition:records.edition.e,issue:{...issue.document,id:issueId},imported:job.import});
      job.state='imported';jobs.save(job,'imported');
      await files.chain;
      return {source,destination:job.import.destination};
    };
    await run({root,library,downloads,bin,jobs,monitors,rootFolders,files,add,advance:ms=>{now+=ms;},settings:next=>files.applySettings({mediaManagement:next,namingTemplate})});
  }finally{
    jobs.close();monitors.close();
    assert.ok(root.startsWith(path.join(os.tmpdir(),'magarr-library-files-')));
    await rm(root,{recursive:true,force:true});
  }
}

test('deleting a library file removes the copy Magarr made and leaves the download untouched',()=>fixture(async({files,jobs,add,library})=>{
  const {source,destination}=await add('a','i1','first copy',{sidecars:true});
  assert.equal(await exists(destination.replace(/\.pdf$/,'.opf')),true);
  await assert.rejects(files.delete({jobId:'a'}),{code:'library_file_delete_confirmation_required',status:400});
  await assert.rejects(files.delete({jobId:'nope',confirmed:true}),{code:'library_file_not_found',status:404});
  const result=await files.delete({jobId:'a',confirmed:true});
  assert.deepEqual(result,{jobId:'a',issueId:'i1',reason:'deleted',recycled:false,unmonitored:false});
  assert.equal(await exists(destination),false);
  assert.equal(await exists(destination.replace(/\.pdf$/,'.opf')),false,'the sidecars Magarr wrote go with the file');
  assert.equal(await readFile(source,'utf8'),'first copy');
  assert.equal(jobs.get('a').state,'cancelled');
  assert.equal(jobs.get('a').removedCopies[0].reason,'deleted');
  assert.match(jobs.history('a').at(-1).event,/deleted at the user's request/);
  // The folders stay unless "Delete empty folders" is on.
  assert.equal(await exists(path.dirname(destination)),true);
  assert.equal(await exists(library),true);
  await assert.rejects(files.delete({jobId:'a',confirmed:true}),{code:'library_file_not_found'});
}));

test('a file Magarr must not delete is refused with a reason and stays where it is',()=>fixture(async({files,jobs,add,library,downloads})=>{
  // Registered in place: Magarr never copied it, so it is the only copy.
  const own=path.join(library,'Own scan.pdf');await writeFile(own,'my own scan');
  jobs.save({id:'own',issueId:'i1',protocol:'library',state:'imported',libraryRoot:library,registrationOnly:true,import:{source:own,destination:own,size:11,sha256:await sha256(own),registeredExisting:true}});
  await assert.rejects(files.delete({jobId:'own',confirmed:true}),{code:'library_file_not_deletable',status:409});
  assert.equal(await readFile(own,'utf8'),'my own scan');
  // Changed since the import.
  const changed=await add('b','i2','as imported');await writeFile(changed.destination,'edited by hand');
  await assert.rejects(files.delete({jobId:'b',confirmed:true}),{code:'library_file_changed'});
  assert.equal(await readFile(changed.destination,'utf8'),'edited by hand');
  // Sharing its data with another file.
  const shared=await add('c','i3','shared data');await link(shared.destination,path.join(library,'second name.pdf'));
  await assert.rejects(files.delete({jobId:'c',confirmed:true}),{code:'library_file_shared'});
  assert.equal(await exists(shared.destination),true);
  // A record that points outside the root folders, or into the download folder.
  const outside=path.join(downloads,'seeding.pdf');await writeFile(outside,'seeding');
  jobs.save({id:'d',issueId:'i1',protocol:'manual',state:'imported',import:{source:outside,destination:outside,size:7,sha256:await sha256(outside)}});
  await assert.rejects(files.delete({jobId:'d',confirmed:true}),{code:'library_file_not_deletable'});
  assert.equal(await readFile(outside,'utf8'),'seeding');
  for(const id of ['own','b','c','d'])assert.equal(jobs.get(id).state,'imported');
  for(const code of ['library_file_not_deletable','library_file_changed','library_file_shared','library_file_in_use','recycle_bin_unavailable','library_file_not_found','library_file_delete_confirmation_required'])assert.doesNotMatch(importRefusalText(code),/^(?:Request failed|[a-z_ ]+)$/,code);
}));

test('a read-only library copy can be deleted',()=>fixture(async({files,add})=>{
  const {destination}=await add('a','i1','read only copy');await chmod(destination,0o444);
  await files.delete({jobId:'a',confirmed:true});
  assert.equal(await exists(destination),false);
}));

test('with a recycling bin a deleted file is moved there, and cleanup removes it after the chosen days',()=>fixture(async({files,jobs,add,bin,library,advance,settings})=>{
  settings({recycleBin:bin,recycleBinCleanupDays:7});
  const first=await add('a','i1','first copy',{sidecars:true});
  await files.delete({jobId:'a',confirmed:true});
  const record=jobs.get('a').removedCopies[0];
  assert.equal(record.recycledTo,path.join(bin,'Example Monthly',path.basename(first.destination)));
  assert.equal(await readFile(record.recycledTo,'utf8'),'first copy');
  assert.equal(record.companions.length,2);
  assert.equal(await exists(first.destination),false);
  assert.match(jobs.history('a').at(-1).event,/moved to the recycling bin/);
  // The same name again does not replace the file already in the bin.
  await add('a','i1','first copy');
  await files.delete({jobId:'a',confirmed:true});
  const second=jobs.get('a').removedCopies[1];
  assert.match(path.basename(second.recycledTo),/_1\.pdf$/);
  assert.equal(await readFile(record.recycledTo,'utf8'),'first copy');
  // A file registered in place goes to the bin too, and cleanup never removes it.
  const own=path.join(library,'Own scan.pdf');await writeFile(own,'my own scan');
  jobs.save({id:'own',issueId:'i2',protocol:'library',state:'imported',libraryRoot:library,registrationOnly:true,import:{source:own,destination:own,size:11,sha256:await sha256(own),registeredExisting:true}});
  await files.delete({jobId:'own',confirmed:true});
  const kept=jobs.get('own').removedCopies[0].recycledTo;
  // Something the user put in the bin themselves.
  const foreign=path.join(bin,'Example Monthly','not from Magarr.pdf');await writeFile(foreign,'mine');
  advance(6*86400000);
  assert.deepEqual(await files.cleanUpRecycleBin(),{removed:0,kept:0});
  assert.equal(await exists(record.recycledTo),true);
  advance(2*86400000);
  assert.deepEqual(await files.cleanUpRecycleBin(),{removed:2,kept:0});
  assert.equal(await exists(record.recycledTo),false);
  assert.equal(await exists(second.recycledTo),false);
  assert.equal(await exists(record.companions[0].recycledTo),false);
  assert.equal(await readFile(foreign,'utf8'),'mine');
  assert.equal(await readFile(kept,'utf8'),'my own scan');
  assert.ok(jobs.get('a').removedCopies.every(item=>item.purgedAt));
  assert.deepEqual(await files.cleanUpRecycleBin(),{removed:0,kept:0});
  // 0 days: nothing is ever removed.
  await add('b','i3','third copy');await files.delete({jobId:'b',confirmed:true});
  settings({recycleBin:bin,recycleBinCleanupDays:0});advance(400*86400000);
  assert.deepEqual(await files.cleanUpRecycleBin(),{removed:0,kept:0});
  assert.equal(await exists(jobs.get('b').removedCopies[0].recycledTo),true);
}));

test('a recycled file that was replaced in the bin by something else is not removed by cleanup',()=>fixture(async({files,jobs,add,bin,advance,settings})=>{
  settings({recycleBin:bin,recycleBinCleanupDays:1});
  await add('a','i1','first copy');await files.delete({jobId:'a',confirmed:true});
  const recycled=jobs.get('a').removedCopies[0].recycledTo;
  await writeFile(recycled,'a different and longer file put here by the user');
  advance(3*86400000);
  assert.deepEqual(await files.cleanUpRecycleBin(),{removed:0,kept:0});
  assert.equal(await readFile(recycled,'utf8'),'a different and longer file put here by the user');
}));

test('a recycling bin that cannot be used leaves the file in the library',()=>fixture(async({files,jobs,add,root,library,settings})=>{
  const {destination}=await add('a','i1','first copy');
  // The bin path is a file, not a folder.
  const blocked=path.join(root,'not a folder');await writeFile(blocked,'x');
  settings({recycleBin:blocked});
  await assert.rejects(files.delete({jobId:'a',confirmed:true}),{code:'recycle_bin_unavailable',status:503});
  // A bin inside the library would be scanned as library files.
  settings({recycleBin:path.join(library,'bin')});
  await assert.rejects(files.delete({jobId:'a',confirmed:true}),{code:'invalid_recycle_bin',status:400});
  assert.equal(await readFile(destination,'utf8'),'first copy');
  assert.equal(jobs.get('a').state,'imported');
}));

test('an upgrade moves the copy it replaces to the recycling bin, and keeps it when no bin is set',()=>fixture(async({files,jobs,add,bin,settings})=>{
  const old=await add('old','i1','scan of lower quality');
  const better=await add('better','i1','retail copy',{upgrade:['old']});
  assert.equal(await exists(old.destination),true,'no recycling bin: the older copy stays beside the new one');
  assert.equal(jobs.get('old').state,'imported');
  settings({recycleBin:bin});
  const best=await add('best','i1','the best copy',{upgrade:['old','better','unknown']});
  assert.equal(await exists(old.destination),false);
  assert.equal(await exists(better.destination),false);
  assert.equal(await readFile(best.destination,'utf8'),'the best copy');
  assert.equal(await readFile(jobs.get('old').removedCopies[0].recycledTo,'utf8'),'scan of lower quality');
  assert.equal(jobs.get('better').removedCopies[0].reason,'upgraded');
  assert.deepEqual(['old','better','best'].map(id=>jobs.get(id).state),['cancelled','cancelled','imported']);
  assert.equal(await readFile(old.source,'utf8'),'scan of lower quality','the downloads are never touched');
  assert.equal(await readFile(better.source,'utf8'),'retail copy');
  // A file registered where it already lay is the owner's original, and an upgrade leaves it there.
  const own=await add('own','i2','the owner\'s own file');jobs.save({...jobs.get('own'),registrationOnly:true},'imported');
  await add('newer','i2','a better copy',{upgrade:['own']});
  assert.equal(await readFile(own.destination,'utf8'),'the owner\'s own file');assert.equal(jobs.get('own').state,'imported');
  // An upgrade recorded for another issue never removes that issue's copy.
  const other=await add('other','i2','another issue');
  await add('wrong','i1','again',{upgrade:['other']});
  assert.equal(await exists(other.destination),true);
}));

test('unmonitor deleted issues stops the search for an issue whose file was deleted, and only then',()=>fixture(async({files,jobs,monitors,add,settings})=>{
  monitors.configure({issueId:'i1',enabled:true,query:'Example Monthly 411',profileId:'magazine-pdf',intervalMinutes:360,protocol:'torrent',indexerId:null},metadata,profiles);
  monitors.configure({issueId:'i2',enabled:true,query:'Example Monthly 412',profileId:'magazine-pdf',intervalMinutes:360,protocol:'torrent',indexerId:null},metadata,profiles);
  await add('a','i1','first copy');await add('b','i2','second copy');await add('b2','i2','another copy of the second');
  assert.equal((await files.delete({jobId:'a',confirmed:true})).unmonitored,false);
  assert.equal(monitors.get('i1').enabled,true,'option off: monitoring is unchanged');
  await add('a','i1','first copy');
  settings({autoUnmonitorPreviouslyDownloadedIssues:true});
  assert.equal((await files.delete({jobId:'a',confirmed:true})).unmonitored,true);
  assert.equal(monitors.get('i1').enabled,false);
  assert.equal(monitors.isEnabled(monitors.get('i1')),false);
  // An issue that still has another copy stays monitored.
  assert.equal((await files.delete({jobId:'b',confirmed:true})).unmonitored,false);
  assert.equal(monitors.get('i2').enabled,true);
  assert.equal((await files.delete({jobId:'b2',confirmed:true})).unmonitored,true);
  assert.equal(jobs.get('b2').state,'cancelled');
}));

test('delete empty folders removes the folders a deleted file leaves empty, never the root folder or a folder with files',()=>fixture(async({files,add,library,settings})=>{
  const a=await add('a','i1','first copy'),b=await add('b','i2','second copy');
  assert.equal(path.dirname(a.destination),path.dirname(b.destination));
  settings({deleteEmptyFolders:true});
  await files.delete({jobId:'a',confirmed:true});
  assert.equal(await exists(path.dirname(b.destination)),true,'the year folder still holds the other issue');
  await files.delete({jobId:'b',confirmed:true});
  assert.equal(await exists(path.join(library,'Example Monthly')),false);
  assert.equal(await exists(library),true);
}));

test('change file date sets the copy to the cover date and leaves other files alone',()=>fixture(async({files,jobs,add,library,settings})=>{
  const untouched=await add('none','i1','no date change');
  assert.ok(Math.abs((await stat(untouched.destination)).mtimeMs-Date.now())<600000,'None: the copy keeps the time of the copy');
  settings({fileDate:'utcCoverDate'});
  const month=await add('month','i1','month precision'),day=await add('day','i2','day precision'),year=await add('year','i3','year only');
  assert.equal((await stat(month.destination)).mtime.toISOString(),'2026-11-01T00:00:00.000Z');
  assert.equal((await stat(day.destination)).mtime.toISOString(),'2026-11-14T00:00:00.000Z');
  assert.ok((await stat(year.destination)).mtime.getUTCFullYear()!==2026||Math.abs((await stat(year.destination)).mtimeMs-Date.now())<600000,'a year alone is not a date');
  assert.equal(await sha256(day.destination),jobs.get('day').import.sha256);
  const before=(await stat(day.source)).mtimeMs;
  settings({fileDate:'localCoverDate'});
  const local=await add('local','i2','local day');
  assert.equal((await stat(local.destination)).mtime.getTime(),new Date(2026,10,14).getTime());
  assert.equal((await stat(day.source)).mtimeMs,before,'the download keeps its own date');
  // A file registered in place is the user's own and keeps its date.
  const own=path.join(library,'Own scan.pdf');await writeFile(own,'my own scan');await utimes(own,new Date('2020-05-05T00:00:00Z'),new Date('2020-05-05T00:00:00Z'));
  jobs.save({id:'own',issueId:'i2',protocol:'library',state:'imported',libraryRoot:library,registrationOnly:true,import:{source:own,destination:own,size:11,sha256:await sha256(own),registeredExisting:true}});
  await files.chain;
  assert.equal((await stat(own)).mtime.toISOString(),'2020-05-05T00:00:00.000Z');
  // A rescan sets the date of copies imported before the option was chosen.
  const summary=await files.afterScan({state:'completed',truncated:false,items:[{jobId:'none',status:'verified'},{jobId:'own',status:'verified'}]});
  assert.equal(summary.dated,1);
  assert.equal((await stat(untouched.destination)).mtime.getTime(),new Date(2026,10,1).getTime());
}));

test('after a library scan: missing files are unmonitored when chosen, empty folders removed, magazine folders created',()=>fixture(async({files,jobs,monitors,add,library,rootFolders,settings})=>{
  const scan=new LibraryScan({jobs,metadata,rootFolders,libraryRoot:library,inspect:async()=>({format:'pdf',pages:1})});
  scan.afterScan=result=>files.afterScan(result);
  let now=Date.now();scan.clock=()=>now;
  const run=async()=>{now+=60000;scan.request('manual');await scan.running;return scan.status();};
  monitors.configure({issueId:'i1',enabled:true,query:'Example Monthly 411',profileId:'magazine-pdf',intervalMinutes:360,protocol:'torrent',indexerId:null},metadata,profiles);
  const a=await add('a','i1','first copy'),b=await add('b','i2','second copy');
  await rm(a.destination);
  // Options off: the scan reports and changes nothing, as before.
  let status=await run();
  assert.equal(status.items.find(item=>item.jobId==='a').status,'missing');
  assert.equal(jobs.get('a').state,'imported');
  assert.equal(monitors.get('i1').enabled,true);
  await mkdir(path.join(library,'Left over','2019'),{recursive:true});
  settings({autoUnmonitorPreviouslyDownloadedIssues:true,deleteEmptyFolders:true,createEmptyMagazineFolders:true});
  status=await run();
  assert.deepEqual(status.followUp,{released:1,unmonitored:1,dated:0,foldersRemoved:2,foldersCreated:0});
  assert.equal(jobs.get('a').state,'cancelled');
  assert.equal(jobs.get('a').removedCopies[0].reason,'missing');
  assert.equal(monitors.get('i1').enabled,false);
  assert.equal(await exists(path.join(library,'Left over')),false);
  assert.equal(await readFile(b.destination,'utf8'),'second copy');
  assert.equal(jobs.get('b').state,'imported');
  // Create folders only when empty folders are not being deleted, as in Sonarr.
  await rm(path.join(library,'Example Monthly'),{recursive:true});
  await writeFile(path.join(library,'keep.txt'),'x');
  settings({createEmptyMagazineFolders:true});
  status=await run();
  assert.equal(status.followUp.foldersCreated,1);
  assert.equal((await lstat(path.join(library,'Example Monthly'))).isDirectory(),true);
  assert.equal(jobs.get('b').state,'imported','unmonitor is off again: a missing file is only reported');
}));

test('a root folder that reads as empty does not unmonitor its issues',()=>fixture(async({files,jobs,monitors,add,library,settings})=>{
  monitors.configure({issueId:'i1',enabled:true,query:'Example Monthly 411',profileId:'magazine-pdf',intervalMinutes:360,protocol:'torrent',indexerId:null},metadata,profiles);
  await add('a','i1','first copy');
  // The share is not connected: its mount point is there and empty.
  await rm(path.join(library,'Example Monthly'),{recursive:true});
  settings({autoUnmonitorPreviouslyDownloadedIssues:true});
  const summary=await files.afterScan({state:'completed',truncated:false,items:[{jobId:'a',status:'missing'}]});
  assert.equal(summary.released,0);
  assert.equal(jobs.get('a').state,'imported');
  assert.equal(monitors.get('i1').enabled,true);
  // A scan that did not finish proves nothing either.
  await writeFile(path.join(library,'other.txt'),'x');
  assert.equal((await files.afterScan({state:'completed',truncated:true,items:[{jobId:'a',status:'missing'}]})).skipped,true);
  assert.equal(jobs.get('a').state,'imported');
}));

test('rename preview lists what the naming format changes, and renaming moves only the library copy',()=>fixture(async({files,jobs,add,library,rootFolders,settings})=>{
  const rename=new LibraryRename({files,jobs,metadata,rootFolders});
  const a=await add('a','i1','first copy',{sidecars:true}),b=await add('b','i2','second copy');
  assert.deepEqual(rename.preview(),{items:[],total:0,truncated:false,namingPattern:'{Magazine}/{Edition}/{Year}/{Magazine} - {Issue}'});
  files.applySettings({mediaManagement:{deleteEmptyFolders:true},namingTemplate:'{Magazine} ({Year})/{Magazine} {Number} - {Issue}'});
  const preview=rename.preview({publicationId:'p'});
  assert.equal(preview.total,2);
  const suffix=/ - ([0-9a-f]{12})\.pdf$/.exec(a.destination)[1];
  const planned=preview.items.find(item=>item.jobId==='a');
  assert.equal(planned.existingPath,path.relative(library,a.destination));
  assert.equal(planned.newPath,path.join('Example Monthly (2026)','Example Monthly 411 - November 2026 - '+suffix+'.pdf'));
  assert.equal(await exists(a.destination),true,'a preview changes nothing');
  await assert.rejects(rename.apply({jobIds:['a']}),{code:'library_rename_confirmation_required'});
  await assert.rejects(rename.apply({jobIds:[],confirmed:true}),{code:'invalid_rename_selection'});
  assert.throws(()=>rename.preview({publicationId:'nope'}),{code:'invalid_publication'});
  // A different file already has the new name: nothing is replaced.
  const taken=path.join(library,preview.items.find(item=>item.jobId==='b').newPath);
  await mkdir(path.dirname(taken),{recursive:true});await writeFile(taken,'already here');
  const result=await rename.apply({jobIds:['a','b','unknown'],confirmed:true});
  assert.deepEqual(result.renamed.map(item=>item.jobId),['a']);
  assert.deepEqual(result.skipped,[{jobId:'b',reason:'destination_conflict'},{jobId:'unknown',reason:'library_path_unchanged'}]);
  const moved=path.join(library,planned.newPath);
  assert.equal(await readFile(moved,'utf8'),'first copy');
  assert.equal(await exists(a.destination),false);
  assert.equal(await exists(moved.replace(/\.pdf$/,'.opf')),true,'the sidecars follow the file');
  assert.equal(await exists(moved.replace(/\.pdf$/,'.magarr.json')),true);
  assert.equal(jobs.get('a').import.destination,moved);
  assert.equal(jobs.get('a').importDestination,moved);
  assert.equal(jobs.get('a').state,'imported');
  assert.equal(await sha256(moved),jobs.get('a').import.sha256);
  assert.equal(await readFile(taken,'utf8'),'already here');
  assert.equal(await readFile(b.destination,'utf8'),'second copy');
  assert.equal(jobs.get('b').import.destination,b.destination);
  assert.equal(await readFile(a.source,'utf8'),'first copy','the download is untouched');
  assert.equal(rename.preview().items.some(item=>item.jobId==='a'),false);
  // The renamed copy can still be deleted, and its sidecars go with it.
  await files.delete({jobId:'a',confirmed:true});
  assert.equal(await exists(moved),false);
  assert.equal(await exists(moved.replace(/\.pdf$/,'.opf')),false);
  assert.equal(await exists(path.dirname(moved)),true,'the folder still holds the file that was in the way');
}));

test('files registered in place and changed files are not renamed; a rename cut off half-way is picked up',()=>fixture(async({files,jobs,add,library,rootFolders})=>{
  const own=path.join(library,'Own scan - 0123456789ab.pdf');await writeFile(own,'my own scan');
  jobs.save({id:'own',issueId:'i2',protocol:'library',state:'imported',libraryRoot:library,registrationOnly:true,import:{source:own,destination:own,size:11,sha256:await sha256(own),registeredExisting:true}});
  const a=await add('a','i1','first copy'),b=await add('b','i2','second copy');
  files.applySettings({mediaManagement:{},namingTemplate:'{Magazine}/{Issue}'});
  const rename=new LibraryRename({files,jobs,metadata,rootFolders});
  assert.deepEqual(rename.preview().items.map(item=>item.jobId).sort(),['a','b']);
  await writeFile(b.destination,'edited by hand, another size');
  const result=await rename.apply({jobIds:['own','b'],confirmed:true});
  assert.deepEqual(result,{renamed:[],skipped:[{jobId:'own',reason:'library_path_unchanged'},{jobId:'b',reason:'library_file_changed'}]});
  assert.equal(await readFile(own,'utf8'),'my own scan');
  // Stopped after the file got its new name and before the record was saved.
  const plan=rename.plan(jobs.get('a')),job=jobs.get('a');
  await mkdir(path.dirname(plan.destination),{recursive:true});await link(a.destination,plan.destination);await rm(a.destination);
  job.renaming={from:a.destination,to:plan.destination};jobs.save(job);
  const restarted=new LibraryRename({files,jobs,metadata,rootFolders});await restarted.recover();
  assert.equal(jobs.get('a').import.destination,plan.destination);
  assert.equal(jobs.get('a').renaming,undefined);
  assert.equal(await readFile(plan.destination,'utf8'),'first copy');
}));

test('the library file routes need a confirmation and answer with what happened',()=>fixture(async({files,jobs,add,rootFolders,bin,settings})=>{
  const rename=new LibraryRename({files,jobs,metadata,rootFolders}),token='isolated-library-files-token'.repeat(3);
  const server=createApi({jobs,metadata,rootFolders,libraryFiles:files,libraryRename:rename,token});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const base='http://127.0.0.1:'+server.address().port+'/api/v1/library/',headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
    const post=async(route,body,extra={})=>{const response=await fetch(base+route,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});return [response.status,await response.json()];};
    const {destination}=await add('a','i1','first copy');
    assert.equal((await fetch(base+'files/delete',{method:'POST',body:'{}'})).status,401);
    assert.equal((await post('files/delete',{jobId:'a',confirmed:true},{Origin:'https://evil.invalid'}))[0],403);
    assert.deepEqual(await post('files/delete',{jobId:'a'}),[400,{error:'library_file_delete_confirmation_required'}]);
    assert.equal(await exists(destination),true);
    assert.deepEqual(await (await fetch(base+'files/options',{headers})).json(),{recycleBin:false,recycleBinCleanupDays:7,unmonitorDeletedIssues:false,deleteEmptyFolders:false});
    settings({recycleBin:bin});
    assert.equal((await (await fetch(base+'files/options',{headers})).json()).recycleBin,true);
    assert.deepEqual(await post('files/delete',{jobId:'a',confirmed:true}),[200,{jobId:'a',issueId:'i1',reason:'deleted',recycled:true,unmonitored:false}]);
    assert.equal((await readdir(path.join(bin,'Example Monthly'))).length,1);
    assert.deepEqual((await post('rename/preview',{}))[1].items,[]);
    assert.deepEqual(await post('rename/apply',{jobIds:['a']}),[400,{error:'library_rename_confirmation_required'}]);
    assert.deepEqual(await post('rename/preview',{publicationId:'nope'}),[400,{error:'invalid_publication'}]);
  }finally{await new Promise(resolve=>server.close(resolve));}
}));
