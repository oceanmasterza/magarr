import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdtemp,mkdir,rm,writeFile,readdir,stat,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {MetadataStore} from '../src/metadata-store.mjs';
import {JobStore} from '../src/jobs.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {TagStore} from '../src/tags.mjs';
import {MagazineDelete} from '../src/magazine-delete.mjs';
import {defaultProfile} from '../src/quality.mjs';
import {fixtureRequests} from './app-fixture.mjs';

const provenance={provider:'local-user',record:'fixture',retrievedAt:'2026-12-24T00:00:00.000Z'};
const exists=file=>stat(file).then(()=>true,()=>false);
async function library(t){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-delete-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const libraryRoot=path.join(root,'library'),downloadRoot=path.join(root,'downloads');
 await mkdir(path.join(libraryRoot,'Flower','2026'),{recursive:true});await mkdir(path.join(libraryRoot,'Other'),{recursive:true});await mkdir(downloadRoot,{recursive:true});
 const metadata=new MetadataStore(':memory:'),jobs=new JobStore(':memory:'),monitors=new MonitorStore(':memory:'),tags=new TagStore(metadata);
 t.after(()=>{metadata.close();jobs.close();monitors.close();});
 const profiles={list:()=>[{document:defaultProfile}]};
 metadata.insertBatch([
  {kind:'publication',id:'flower',document:{title:'Flower "Magazine" <b>',aliases:[],publisher:null,status:'local-created'}},
  {kind:'edition',id:'flower-en',document:{publicationId:'flower',label:'English',language:'en',market:null,status:'local-created'}},
  {kind:'publication',id:'other',document:{title:'Other',aliases:[],publisher:null,status:'local-created'}},
  {kind:'edition',id:'other-en',document:{publicationId:'other',label:'English',language:'en',market:null,status:'local-created'}},
  ...['a','b','c','d'].map(id=>({kind:'issue',id:'flower-'+id,document:{editionId:'flower-en',coverLabel:'Issue '+id,number:null,coverDate:null,datePrecision:'unknown',kind:'regular',status:'user-verified'}})),
  {kind:'issue',id:'other-a',document:{editionId:'other-en',coverLabel:'Other a',number:null,coverDate:null,datePrecision:'unknown',kind:'regular',status:'user-verified'}}
 ],provenance);
 const file=async(name,bytes='copy')=>{const full=path.join(libraryRoot,name);await writeFile(full,bytes);return full;};
 const copy=await file('Flower/2026/a.pdf'),changed=await file('Flower/2026/b.pdf','edited after import'),inPlace=await file('Flower/own.pdf'),otherCopy=await file('Other/a.pdf');
 const original=path.join(downloadRoot,'a.pdf');await writeFile(original,'copy');
 const imported=(id,issueId,destination,extra={})=>({id,issueId,protocol:'manual',state:'imported',title:id,import:{destination,source:original,size:4,sha256:'a'.repeat(64)},...extra});
 jobs.save(imported('job-a','flower-a',copy),'imported');
 jobs.save(imported('job-b','flower-b',changed),'imported');
 jobs.save({...imported('job-c','flower-c',inPlace),registrationOnly:true},'registered');
 jobs.save(imported('job-download','flower-d',original),'imported');
 jobs.save(imported('job-other','other-a',otherCopy),'imported');
 jobs.save({id:'job-failed',issueId:'flower-d',protocol:'torrent',state:'failed',title:'failed'},'failed');
 monitors.configurePublication({editionId:'flower-en',enabled:true,mode:'all',query:'Flower',expectedRevision:0},metadata,profiles);
 monitors.configure({issueId:'flower-a',enabled:true,query:'Flower a',expectedRevision:0},metadata,profiles);
 monitors.configure({issueId:'other-a',enabled:true,query:'Other a',expectedRevision:0},metadata,profiles);
 tags.save({expectedRevision:0,items:[{id:'tag-garden',label:'Garden',publicationIds:['flower','other']}]});
 const saved=[];
 const rootFolders={libraryRoot,downloadRoot,list:()=>[{id:'root-library',path:libraryRoot}],record:{revision:3,items:[],assignments:[{publicationId:'flower',rootFolderId:'root-library'},{publicationId:'other',rootFolderId:'root-library'}]},persist:async record=>saved.push(record)};
 return {root,libraryRoot,downloadRoot,metadata,jobs,monitors,tags,rootFolders,saved,files:{copy,changed,inPlace,otherCopy,original},
  deleter:new MagazineDelete({metadata,jobs,monitors,tags,rootFolders})};
}
test('the preview counts what would go and what would stay, and changes nothing',async t=>{
 const {deleter,files,metadata}=await library(t),preview=await deleter.preview('flower');
 assert.deepEqual(preview,{publicationId:'flower',title:'Flower "Magazine" <b>',editions:1,issues:4,files:1,fileBytes:4,keptFiles:3,runningDownloads:0});
 assert.equal(await exists(files.copy),true);assert.equal(metadata.list('issue').length,5);
 await assert.rejects(()=>deleter.preview('missing'),{status:404});await assert.rejects(()=>deleter.preview(null),{status:404});
});
test('deleting needs an explicit yes and an explicit choice about files',async t=>{
 const {deleter,metadata,files}=await library(t);
 for(const input of [undefined,{},{confirmed:'true'},{confirmed:true,deleteFiles:'yes'},{deleteFiles:true}])await assert.rejects(()=>deleter.remove('flower',input),{code:'delete_confirmation_required'});
 assert.ok(metadata.get('publication','flower'));assert.equal(await exists(files.copy),true);
});
test('deleting without files removes the magazine, its issues, monitoring, tags and folder choice, and no file',async t=>{
 const {deleter,metadata,jobs,monitors,tags,rootFolders,saved,files}=await library(t);
 const result=await deleter.remove('flower',{confirmed:true,deleteFiles:false});
 assert.deepEqual(result,{deleted:true,publicationId:'flower',title:'Flower "Magazine" <b>',editions:1,issues:4,files:{deleted:0,failed:0}});
 assert.equal(metadata.get('publication','flower'),null);assert.deepEqual(metadata.list('edition').map(e=>e.id),['other-en']);assert.deepEqual(metadata.list('issue').map(i=>i.id),['other-a']);
 assert.deepEqual(monitors.list().map(m=>m.issueId),['other-a']);assert.deepEqual(monitors.publications(),[]);
 assert.deepEqual(tags.get().items[0].publicationIds,['other']);
 assert.deepEqual(rootFolders.record.assignments,[{publicationId:'other',rootFolderId:'root-library'}]);assert.equal(rootFolders.record.revision,4);assert.equal(saved.length,1);
 for(const file of Object.values(files))assert.equal(await exists(file),true,file);
 assert.deepEqual(jobs.all().map(job=>[job.id,job.state]).sort(),[['job-a','cancelled'],['job-b','cancelled'],['job-c','cancelled'],['job-download','cancelled'],['job-failed','cancelled'],['job-other','imported']]);
 assert.equal(jobs.get('job-a').stateBeforeRemoval,'imported');assert.equal(jobs.get('job-a').removedFromLibrary.filesDeleted,false);
 assert.match(jobs.history('job-a').at(-1).event,/Downloads and torrents were not changed/);
 const change=metadata.changes(0,100).at(-1);assert.equal(change.action,'delete');assert.equal(change.id,'flower');
 await assert.rejects(()=>deleter.remove('flower',{confirmed:true,deleteFiles:false}),{status:404});
});
test('deleting with files removes only the library copies Magarr made, then the folders left empty',async t=>{
 const {deleter,files,libraryRoot,downloadRoot}=await library(t);
 const result=await deleter.remove('flower',{confirmed:true,deleteFiles:true});
 assert.deepEqual(result.files,{deleted:1,failed:0});
 assert.equal(await exists(files.copy),false,'the verified copy is removed');
 assert.equal(await exists(files.changed),true,'a file that changed since import stays');
 assert.equal(await exists(files.inPlace),true,'a file that was in the folder before Magarr stays');
 assert.equal(await exists(files.original),true,'the download is never removed');
 assert.equal(await exists(files.otherCopy),true,'another magazine is untouched');
 assert.deepEqual((await readdir(path.join(libraryRoot,'Flower','2026'))),['b.pdf']);
 assert.equal(await exists(libraryRoot),true);assert.deepEqual(await readdir(downloadRoot),['a.pdf']);
});
test('an emptied folder is removed up to the root folder, never the root itself',async t=>{
 const {deleter,jobs,files,libraryRoot}=await library(t);
 await rm(files.changed);await rm(files.inPlace);
 await deleter.remove('flower',{confirmed:true,deleteFiles:true});
 assert.equal(await exists(path.join(libraryRoot,'Flower')),false);assert.deepEqual(await readdir(libraryRoot),['Other']);
 await deleter.remove('other',{confirmed:true,deleteFiles:true});
 assert.deepEqual(await readdir(libraryRoot),[]);assert.equal(await exists(libraryRoot),true);assert.equal(jobs.get('job-other').state,'cancelled');
});
test('a file outside every root folder, a link and a folder are never removed',async t=>{
 const {deleter,jobs,root,libraryRoot,files}=await library(t);
 const outside=path.join(root,'elsewhere.pdf');await writeFile(outside,'copy');
 const folder=path.join(libraryRoot,'Flower','folder.pdf');await mkdir(folder);
 const linked=path.join(libraryRoot,'Flower','link.pdf');const canLink=await symlink(files.original,linked).then(()=>true,()=>false);
 const job=(id,destination)=>({id,issueId:'flower-d',protocol:'manual',state:'imported',title:id,import:{destination,source:files.original,size:4,sha256:'b'.repeat(64)}});
 jobs.save(job('job-outside',outside),'imported');jobs.save(job('job-folder',folder),'imported');jobs.save(job('job-escape',path.join(libraryRoot,'..','downloads','a.pdf')),'imported');jobs.save(job('job-relative','Flower/2026/a.pdf'),'imported');
 if(canLink)jobs.save(job('job-link',linked),'imported');
 const preview=await deleter.preview('flower');assert.equal(preview.files,1);
 const result=await deleter.remove('flower',{confirmed:true,deleteFiles:true});assert.deepEqual(result.files,{deleted:1,failed:0});
 assert.equal(await exists(outside),true);assert.equal(await exists(folder),true);assert.equal(await exists(files.original),true);if(canLink)assert.equal(await exists(linked),true);
});
test('a magazine with a download being handled right now cannot be deleted; a failed one can',async t=>{
 const {deleter,jobs,metadata,files}=await library(t);
 jobs.save({id:'job-busy',issueId:'flower-b',protocol:'torrent',state:'importing',title:'busy'},'importing');
 assert.equal((await deleter.preview('flower')).runningDownloads,1);
 await assert.rejects(()=>deleter.remove('flower',{confirmed:true,deleteFiles:true}),{status:409,code:'magazine_download_running'});
 assert.ok(metadata.get('publication','flower'));assert.equal(await exists(files.copy),true);assert.equal(jobs.get('job-a').state,'imported');
 jobs.save({...jobs.get('job-busy'),state:'downloading'},'downloading');
 assert.equal((await deleter.remove('flower',{confirmed:true,deleteFiles:false})).deleted,true);assert.equal(jobs.get('job-busy').state,'cancelled');
});
test('a file that cannot be removed is counted and does not stop the delete',async t=>{
 const {metadata,jobs,monitors,tags,rootFolders}=await library(t);
 const deleter=new MagazineDelete({metadata,jobs,monitors,tags,rootFolders,removeFile:async()=>{throw Object.assign(Error('locked'),{code:'EBUSY'});}});
 const result=await deleter.remove('flower',{confirmed:true,deleteFiles:true});assert.deepEqual(result.files,{deleted:0,failed:1});assert.equal(metadata.get('publication','flower'),null);
});
test('the API asks before deleting: a preview route, then DELETE with the confirmation',async t=>{
 const {metadata,jobs,monitors,rootFolders,files}=await library(t);
 const request=fixtureRequests({metadata,jobs,monitors,rootFolders,profiles:{list:()=>[{document:defaultProfile}]}});
 const preview=await request('/api/v1/publications/flower/removal');assert.equal(preview.status,200);assert.equal(JSON.parse(preview.body).files,1);
 assert.equal((await request('/api/v1/publications/flower','DELETE','{}')).status,400);
 assert.equal((await request('/api/v1/publications/flower','DELETE','{"confirmed":true}')).status,200);
 assert.equal(await exists(files.copy),true);assert.equal((await request('/api/v1/publications/flower')).status,404);
 assert.equal((await request('/api/v1/publications/flower','DELETE','{"confirmed":true}')).status,404);
 assert.equal((await request('/api/v1/publications/other','DELETE','{"confirmed":true,"deleteFiles":true}')).status,200);assert.equal(await exists(files.otherCopy),false);
 assert.equal((await request('/api/v1/issues/other-a','DELETE','{"confirmed":true}')).status,405);
});
