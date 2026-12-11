import path from 'node:path';
import {constants} from 'node:fs';
import {lstat,mkdir,copyFile,statfs} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {eventSnapshot} from './event-snapshot.mjs';
import {previewPath} from './matcher.mjs';
import {documentFormat} from './document-inspection.mjs';
import {sha256,isWithin,reserveCopySpace} from './importer.mjs';
const fail=code=>Object.assign(Error(code),{code,status:409});
async function checked(file,{missing=false}={}){for(let current=path.resolve(file);;current=path.dirname(current)){try{const info=await lstat(current);if(info.isSymbolicLink()||(current===file&&info.isFile()&&info.nlink!==1))throw fail('linked_library_path');}catch(error){if(error.code!=='ENOENT'||!missing)throw error;}if(path.dirname(current)===current)break;}}
export class LibraryReorganize{
 constructor({jobs,metadata,rootFolders,namingTemplate=null,minimumFreeSpaceMiB=1024,clock=Date.now,getSpace=statfs}){Object.assign(this,{jobs,metadata,rootFolders,namingTemplate,minimumFreeSpaceMiB,clock,getSpace});this.busy=false;jobs.db.exec('CREATE TABLE IF NOT EXISTS library_reorganization(id TEXT PRIMARY KEY,document TEXT NOT NULL)');}
 save(plan){this.jobs.db.prepare('INSERT INTO library_reorganization VALUES(?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(plan.previewId,JSON.stringify(plan));}
 rootReferences(directory){return this.jobs.db.prepare('SELECT document FROM library_reorganization').all().map(row=>JSON.parse(row.document)).filter(plan=>!plan.done&&(plan.started||plan.expiresAt>this.clock())&&(plan.root===directory||isWithin(directory,plan.source))).map(plan=>plan.previewId);}
 async preview({jobId,rootFolderId='configured-library'}={}){
  const job=this.jobs.get(jobId);if(job?.state!=='imported'||!job.import?.destination||!/^[a-f0-9]{64}$/.test(job.import.sha256))throw fail('library_job_unavailable');
  const source=path.resolve(job.import.destination);if(!this.rootFolders.list().some(root=>isWithin(root.path,source)))throw fail('source_outside_library');await checked(source);const info=await lstat(source);if(!info.isFile())throw fail('invalid_library_file');if(await sha256(source)!==job.import.sha256)throw fail('library_hash_changed');
  const issue=this.metadata.get('issue',job.issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);if(!publication)throw fail('library_metadata_missing');
  const root=await this.rootFolders.checked(this.rootFolders.selection(rootFolderId).path),destination=previewPath(root,publication.document.title,{...issue.document,id:issue.id,edition:edition.document.label},documentFormat(source),this.namingTemplate);
  if(destination===source)throw fail('library_path_unchanged');if(!isWithin(root,destination))throw fail('invalid_library_destination');await checked(destination,{missing:true});try{await lstat(destination);throw fail('library_destination_exists');}catch(error){if(error.code!=='ENOENT')throw error;}
  const plan={previewId:randomUUID(),jobId,rootFolderId,root,source,destination,sha256:job.import.sha256,size:info.size,mtimeMs:info.mtimeMs,jobSnapshot:JSON.stringify(job),metadataSnapshot:JSON.stringify([issue,edition,publication,this.namingTemplate]),expiresAt:this.clock()+15*60000};this.save(plan);return this.view(plan);
 }
 view(plan){const {jobSnapshot,metadataSnapshot,...view}=plan;return {...view,oldCopyRetained:true};}
 async apply({previewId,confirmed}={}){
  if(confirmed!==true)throw fail('library_copy_confirmation_required');if(this.busy)throw fail('library_copy_busy');const row=this.jobs.db.prepare('SELECT document FROM library_reorganization WHERE id=?').get(previewId);if(!row)throw fail('library_preview_missing');const plan=JSON.parse(row.document);if(plan.done)return this.view(plan);if(!plan.started&&plan.expiresAt<=this.clock())throw fail('library_preview_expired');this.busy=true;
  try{const job=this.jobs.get(plan.jobId);if(JSON.stringify(job)!==plan.jobSnapshot)throw fail('library_preview_stale');const root=await this.rootFolders.checked(this.rootFolders.selection(plan.rootFolderId).path);if(root!==plan.root||!isWithin(root,plan.destination))throw fail('library_root_changed');await checked(plan.source);const before=await lstat(plan.source);if(before.size!==plan.size||before.mtimeMs!==plan.mtimeMs||await sha256(plan.source)!==plan.sha256)throw fail('library_source_changed');await checked(plan.destination,{missing:true});
   const issue=this.metadata.get('issue',job.issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);if(JSON.stringify([issue,edition,publication,this.namingTemplate])!==plan.metadataSnapshot)throw fail('library_metadata_changed');
   let exists=false;try{await lstat(plan.destination);exists=true;}catch(error){if(error.code!=='ENOENT')throw error;}
   if(exists&&!plan.started)throw fail('library_destination_exists');
   if(!exists){await mkdir(path.dirname(plan.destination),{recursive:true});await checked(path.dirname(plan.destination));const release=await reserveCopySpace(path.dirname(plan.destination),plan.size,this.minimumFreeSpaceMiB,this.getSpace);try{plan.started=true;this.save(plan);await copyFile(plan.source,plan.destination,constants.COPYFILE_EXCL);}finally{release();}}
   await checked(plan.destination);if(await sha256(plan.destination)!==plan.sha256||await sha256(plan.source)!==plan.sha256)throw fail('library_copy_hash_mismatch');if(JSON.stringify(this.jobs.get(plan.jobId))!==plan.jobSnapshot)throw fail('library_preview_stale');
   const updated={...job,libraryRoot:root,importDestination:plan.destination,import:{...job.import,destination:plan.destination},retainedLibraryCopies:[...new Set([...(job.retainedLibraryCopies||[]),plan.source])]};
   // Both checkpoint and job switch commit atomically in the same database.
   plan.done=true;const at=new Date(this.clock()).toISOString();this.jobs.db.exec('BEGIN IMMEDIATE');try{this.jobs.db.prepare('UPDATE jobs SET document=?,updated_at=? WHERE id=?').run(JSON.stringify(updated),at,job.id);const event=this.jobs.db.prepare('INSERT INTO events(job_id,at,event) VALUES(?,?,?)').run(job.id,at,'Verified library copy selected; previous library copy and original download retained');this.jobs.db.prepare('INSERT INTO event_snapshots(event_id,document) VALUES(?,?)').run(event.lastInsertRowid,JSON.stringify(eventSnapshot(updated)));this.save(plan);this.jobs.db.exec('COMMIT');}catch(error){this.jobs.db.exec('ROLLBACK');throw error;}return this.view(plan);
  }finally{this.busy=false;}
 }
}
