import path from 'node:path';
import {lstat,rmdir,unlink} from 'node:fs/promises';
import {childRecords} from './metadata-store.mjs';

const fail=(status,code)=>Object.assign(Error(code),{status,code});
// A download in one of these states is being handled right now; its magazine cannot go until it settles.
const running=['prepared','submitting','importing'];
const within=(parent,child)=>{const relative=path.relative(parent,child);return !!relative&&!relative.startsWith('..')&&!path.isAbsolute(relative);};

// Deletes a magazine from the library, as Sonarr deletes a series. Its issues, monitoring, tags and folder choice go
// with it. Files are removed only when asked, and only the library's own copies: a file inside a root folder that
// Magarr copied there and that still has the size it was imported with. Downloads, torrents and files that were
// already in the folder before Magarr are never touched.
export class MagazineDelete{
 constructor({metadata,jobs,monitors=null,tags=null,rootFolders=null,libraryRoot=null,downloadRoot=null,removeFile=unlink,removeFolder=rmdir,inspect=lstat}){
  Object.assign(this,{metadata,jobs,monitors,tags,rootFolders,libraryRoot,downloadRoot,removeFile,removeFolder,inspect});
 }
 roots(){
  const roots=[...(this.rootFolders?.list?.()||[]).map(item=>item.path),this.rootFolders?.libraryRoot||this.libraryRoot].filter(value=>typeof value==='string'&&path.isAbsolute(value));
  return [...new Set(roots.map(root=>path.resolve(root)))];
 }
 scope(publicationId){
  const publication=typeof publicationId==='string'?this.metadata.get('publication',publicationId):null;
  if(!publication)throw fail(404,'not_found');
  const editions=childRecords(this.metadata,'edition',[publicationId]),issues=childRecords(this.metadata,'issue',editions.map(edition=>edition.id));
  const issueIds=new Set(issues.map(issue=>issue.id)),jobs=(this.jobs?.all?.()||[]).filter(job=>issueIds.has(job.issueId));
  return {publication,editions,issues,jobs};
 }
 // Why a job's file stays, or null when it is a library copy that may be removed.
 async kept(job,roots){
  const file=job.import?.destination;
  if(job.state!=='imported'||typeof file!=='string'||!path.isAbsolute(file))return 'not-a-library-copy';
  if(job.registrationOnly||job.import.registeredExisting)return 'already-in-folder';
  const resolved=path.resolve(file);
  if(typeof job.import.source==='string'&&path.resolve(job.import.source)===resolved)return 'already-in-folder';
  const download=this.rootFolders?.downloadRoot||this.downloadRoot;
  if(download&&(within(path.resolve(download),resolved)||path.resolve(download)===resolved))return 'in-download-folder';
  if(!roots.some(root=>within(root,resolved)))return 'outside-root-folders';
  const info=await this.inspect(resolved).catch(()=>null);
  if(!info)return 'missing';
  if(info.isSymbolicLink()||!info.isFile())return 'not-a-file';
  if(Number.isFinite(job.import.size)&&info.size!==job.import.size)return 'changed-since-import';
  return null;
 }
 async files(jobs){
  const roots=this.roots(),removable=[],kept=[],seen=new Set();
  for(const job of jobs){
   if(job.state!=='imported'||!job.import?.destination)continue;
   const file=path.resolve(String(job.import.destination));
   if(seen.has(file))continue;seen.add(file);
   const reason=await this.kept(job,roots);
   if(reason)kept.push({reason});else removable.push({path:file,size:job.import.size||0});
  }
  return {roots,removable,kept};
 }
 // What deleting would do, for the question the page asks first.
 async preview(publicationId){
  const {publication,editions,issues,jobs}=this.scope(publicationId),{removable,kept}=await this.files(jobs);
  return {publicationId,title:publication.document.title,editions:editions.length,issues:issues.length,
   files:removable.length,fileBytes:removable.reduce((sum,file)=>sum+file.size,0),keptFiles:kept.filter(item=>item.reason!=='missing').length,
   runningDownloads:jobs.filter(job=>running.includes(job.state)).length};
 }
 async remove(publicationId,{confirmed,deleteFiles=false}={}){
  if(confirmed!==true||typeof deleteFiles!=='boolean')throw fail(400,'delete_confirmation_required');
  const {publication,editions,issues,jobs}=this.scope(publicationId);
  if(jobs.some(job=>running.includes(job.state)))throw fail(409,'magazine_download_running');
  const {roots,removable}=deleteFiles?await this.files(jobs):{roots:[],removable:[]};
  // The records of its downloads stay for History and for seeding; they leave the queue and stop counting as library copies first,
  // so nothing points at a file that is about to go.
  const removedAt=new Date().toISOString();
  for(const job of jobs){
   if(job.removedFromLibrary)continue;
   this.jobs.save({...job,stateBeforeRemoval:job.state,state:'cancelled',removedFromLibrary:{at:removedAt,title:publication.document.title,filesDeleted:deleteFiles}},
    'Magazine deleted from the library'+(deleteFiles?'; library copy removed':'; files kept')+'. Downloads and torrents were not changed');
  }
  const files={deleted:0,failed:0};
  for(const file of removable){
   try{
    await this.removeFile(file.path);files.deleted++;
    // Folders left empty go too, up to the root folder itself; a folder that still holds something stays.
    for(let folder=path.dirname(file.path);roots.some(root=>within(root,folder));folder=path.dirname(folder)){try{await this.removeFolder(folder);}catch{break;}}
   }catch(error){if(error?.code==='ENOENT')files.deleted++;else files.failed++;}
  }
  if(this.monitors?.db){
   const db=this.monitors.db;db.exec('BEGIN IMMEDIATE');
   try{
    const child=db.prepare('DELETE FROM monitors WHERE issue_id=?'),parent=db.prepare('DELETE FROM publication_monitors WHERE edition_id=?');
    for(const issue of issues)child.run(issue.id);for(const edition of editions)parent.run(edition.id);
    db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error;}
  }
  if(this.tags){
   const current=this.tags.get();
   if(current.items.some(tag=>tag.publicationIds.includes(publicationId)))this.tags.save({expectedRevision:current.revision,items:current.items.map(tag=>({...tag,publicationIds:tag.publicationIds.filter(id=>id!==publicationId)}))});
  }
  const folders=this.rootFolders;
  if(folders?.record?.assignments?.some(item=>item.publicationId===publicationId)&&typeof folders.persist==='function'){
   const record={...folders.record,revision:folders.record.revision+1,assignments:folders.record.assignments.filter(item=>item.publicationId!==publicationId)};
   await folders.persist(record);folders.record=record;
  }
  const db=this.metadata.db;db.exec('BEGIN IMMEDIATE');
  try{
   const record=db.prepare('DELETE FROM records WHERE kind=? AND id=?');
   for(const issue of issues)record.run('issue',issue.id);for(const edition of editions)record.run('edition',edition.id);record.run('publication',publicationId);
   db.prepare('INSERT INTO changes(kind,id,revision,action,document,evidence,created_at) VALUES(?,?,?,?,?,?,?)').run('publication',publicationId,publication.revision+1,'delete',
    JSON.stringify({base:{title:publication.document.title},overrides:{}}),JSON.stringify({provider:'local-user',record:'Deleted from the library',retrievedAt:removedAt}),removedAt);
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return {deleted:true,publicationId,title:publication.document.title,editions:editions.length,issues:issues.length,files};
 }
}
