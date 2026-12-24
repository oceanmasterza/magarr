// What Magarr does with a library copy after it is imported: the Media Management options
// Sonarr applies in MediaFileDeletionService, RecycleBinProvider, DiskScanService and UpdateEpisodeFileService.
// Every action here touches a file inside a library root folder only. A download, a seeding torrent
// and the file an import was copied from are never moved, changed or deleted.

import path from 'node:path';
import {lstat,utimes,readdir,rmdir,mkdir} from 'node:fs/promises';
import {isWithin,sha256} from './importer.mjs';
import {safeSegment} from './matcher.mjs';
import {validateMediaManagement,assertRecycleBinSeparate} from './media-management.mjs';
import {moveToRecycleBin,removeFromRecycleBin,unlinkFile} from './recycle-bin.mjs';

const refuse=(status,code,message,cause)=>Object.assign(new Error(message),{status,code,cause});
export const samePath=(a,b)=>path.relative(path.resolve(a),path.resolve(b))==='';
const dayMs=86400000;
const events={
  deleted:'Library copy deleted at the user\'s request; download and original file untouched',
  recycled:'Library copy moved to the recycling bin at the user\'s request; download and original file untouched',
  upgraded:'Library copy replaced by an upgrade and moved to the recycling bin; download and original file untouched',
  missing:'Library copy is no longer on disk; issue recorded as missing'
};

// A file Magarr did not copy: it was already in the library folder when it was registered.
export const registeredInPlace=job=>job.registrationOnly===true||job.import?.registeredExisting===true||!!job.import?.source&&samePath(job.import.source,job.import.destination);

export class LibraryFiles{
  constructor({jobs,metadata,monitors=null,profiles=null,rootFolders,downloadRoot=null,mediaManagement,namingTemplate=null,clock=Date.now,hash=sha256}){
    Object.assign(this,{jobs,metadata,monitors,profiles,rootFolders,downloadRoot,namingTemplate,clock,hash});
    this.media=validateMediaManagement(mediaManagement);
    this.chain=Promise.resolve();this.timers=[];
  }
  // Saved settings apply to the next action; no restart.
  applySettings({mediaManagement,namingTemplate=null}){this.media=validateMediaManagement(mediaManagement);this.namingTemplate=namingTemplate;}
  options(){return {recycleBin:!!this.media.recycleBin,recycleBinCleanupDays:this.media.recycleBinCleanupDays,unmonitorDeletedIssues:this.media.autoUnmonitorPreviouslyDownloadedIssues,deleteEmptyFolders:this.media.deleteEmptyFolders};}
  // One file action at a time: a delete, a rename and the follow-up of an import never overlap.
  exclusive(task){const run=this.chain.then(task);this.chain=run.catch(()=>{});return run;}

  publicationOf(issueId){
    const issue=this.metadata.get('issue',issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);
    return publication?{issue,edition,publication}:null;
  }
  hasCopy(issueId){return this.jobs.all().some(job=>job.state==='imported'&&job.issueId===issueId);}

  // The library copy a job records, checked as a plain file inside a root folder. info is null when it is not on disk.
  async copyOf(job){
    const file=path.resolve(job.import.destination),root=this.rootFolders.list().find(item=>isWithin(item.path,file));
    if(!root||this.downloadRoot&&(samePath(this.downloadRoot,file)||isWithin(this.downloadRoot,file)))throw refuse(409,'library_file_not_deletable','File is not inside a library root folder');
    let info=null;
    for(let current=file;;current=path.dirname(current)){
      let entry=null;
      try{entry=await lstat(current);}catch(error){if(error.code!=='ENOENT'&&error.code!=='ENOTDIR')throw refuse(503,'library_unavailable','Library folder is not available',error);}
      if(entry?.isSymbolicLink())throw refuse(409,'linked_library_path','Library path goes through a link');
      if(current===file)info=entry;
      if(path.dirname(current)===current)break;
    }
    if(info&&!info.isFile())throw refuse(409,'library_file_not_deletable','Library path is not a file');
    if(info&&info.nlink>1)throw refuse(409,'library_file_shared','Library file shares its data with another file');
    return {file,root,info};
  }

  // The small files Magarr wrote beside a copy: its metadata sidecars and the extra files it copied.
  async companions(job,file){
    const found=[],stem=file.slice(0,file.length-path.extname(file).length);
    const add=async candidate=>{try{const info=await lstat(candidate);if(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1)found.push({file:candidate,size:info.size});}catch{/* not there */}};
    for(const result of job.sidecars?.results||[])if(result?.status==='created'&&['.magarr.json','.opf'].includes(result.format))await add(stem+result.format);
    for(const result of job.extraFiles?.results||[])if(result?.status==='copied'&&/^[a-z0-9]{1,8}$/i.test(result.extension||''))await add(file+'.'+result.extension);
    return found;
  }

  // Removes the folders a file left empty, up to but never including the root folder.
  async removeEmptyFolders(folder,rootPath){
    let removed=0;
    for(let current=path.resolve(folder);isWithin(rootPath,current);current=path.dirname(current)){
      try{const info=await lstat(current);if(!info.isDirectory()||info.isSymbolicLink())break;await rmdir(current);removed++;}catch{break;}
    }
    return removed;
  }
  async removeEmptySubfolders(folder,depth=0,budget={left:50000}){
    if(depth>12)return 0;
    let entries;try{entries=await readdir(folder,{withFileTypes:true});}catch{return 0;}
    let removed=0;
    for(const entry of entries){
      if(--budget.left<0)break;
      if(!entry.isDirectory()||entry.isSymbolicLink())continue;
      const child=path.join(folder,entry.name);
      removed+=await this.removeEmptySubfolders(child,depth+1,budget);
      // rmdir refuses a folder that holds anything, so a folder with files is never touched.
      try{await rmdir(child);removed++;}catch{/* not empty */}
    }
    return removed;
  }

  // Stops monitoring one issue as the user's own choice, so the magazine's settings do not switch it back on.
  unmonitor(issueId){
    if(!this.monitors)return false;
    try{
      const old=this.monitors.get(issueId);
      if(old){
        if(!old.enabled)return false;
        const {parentEditionId,parentRevision,...own}=old;
        this.monitors.save({...own,enabled:false,status:'disabled',revision:(old.revision||0)+1});
        return true;
      }
      const found=this.publicationOf(issueId),parent=found&&this.monitors.publication(found.issue.document.editionId);
      if(!parent?.enabled||!this.profiles)return false;
      const detail=found.issue.document;
      this.monitors.configure({issueId,enabled:false,query:(parent.query+' '+(detail.number||detail.coverLabel||'')).trim().slice(0,150),profileId:parent.profileId,intervalMinutes:parent.intervalMinutes,protocol:parent.protocol,indexerId:parent.indexerId??null},this.metadata,this.profiles);
      return true;
    }catch{return false;}
  }

  // Takes one copy out of the library: into the recycling bin when one is set, deleted otherwise.
  // reason: 'deleted' (the user asked), 'upgraded' (a better copy was imported), 'missing' (gone from disk).
  async remove(job,reason){
    const {file,root,info}=await this.copyOf(job),bin=this.media.recycleBin,inPlace=registeredInPlace(job);
    if(reason==='missing'&&info)return null;
    // A file that was registered where it already lay is the owner's own original: an upgrade never moves it.
    if(reason==='upgraded'&&(!bin||!info||inPlace))return null;
    const record={reason:info?reason:'missing',at:new Date(this.clock()).toISOString(),path:file,size:job.import.size,sha256:job.import.sha256,recycledTo:null};
    let event=events.missing;
    if(info&&bin){
      assertRecycleBinSeparate(bin,[...this.rootFolders.list().map(item=>item.path),this.downloadRoot]);
      const folder=safeSegment(this.publicationOf(job.issueId)?.publication.document.title||'Magazines');
      const companions=await this.companions(job,file);
      record.recycledTo=await moveToRecycleBin({file,recycleBin:bin,folder,clock:this.clock,hash:this.hash});
      record.recycleBin=bin;record.size=info.size;record.companions=[];
      // Magarr deletes for good only what it copied itself. A file registered in place stays in the bin.
      if(inPlace)record.original=true;
      for(const companion of companions)try{record.companions.push({size:companion.size,recycledTo:await moveToRecycleBin({file:companion.file,recycleBin:bin,folder,clock:this.clock,hash:this.hash})});}catch{/* stays beside where the copy was */}
      event=reason==='upgraded'?events.upgraded:events.recycled;
    }else if(info){
      if(inPlace)throw refuse(409,'library_file_not_deletable','This file was registered in place and is the only copy; set a recycling bin to remove it');
      if(info.size!==job.import.size||await this.hash(file)!==job.import.sha256)throw refuse(409,'library_file_changed','Library file is not the copy that was imported');
      const companions=await this.companions(job,file);
      try{await unlinkFile(file);}catch(error){throw refuse(['EBUSY','EPERM','EACCES'].includes(error.code)?423:503,['EBUSY','EPERM','EACCES'].includes(error.code)?'library_file_in_use':'library_unavailable','Library file could not be deleted',error);}
      for(const companion of companions)await unlinkFile(companion.file).catch(()=>{});
      event=events.deleted;
    }
    const released=[];
    for(const other of this.jobs.all()){
      if(other.state!=='imported'||!other.import?.destination||!samePath(other.import.destination,file))continue;
      other.state='cancelled';
      other.removedCopies=[...(other.removedCopies||[]),other.id===job.id?record:{reason:record.reason,at:record.at,path:file,recordedWith:job.id}];
      this.jobs.save(other,event);released.push(other);
    }
    if(info&&this.media.deleteEmptyFolders)await this.removeEmptyFolders(path.dirname(file),root.path);
    const unmonitored=[];
    if(reason!=='upgraded'&&this.media.autoUnmonitorPreviouslyDownloadedIssues)for(const issueId of new Set(released.map(item=>item.issueId)))if(issueId&&!this.hasCopy(issueId)&&this.unmonitor(issueId))unmonitored.push(issueId);
    return {jobId:job.id,issueId:job.issueId,reason:record.reason,recycled:!!record.recycledTo,unmonitored:unmonitored.includes(job.issueId)};
  }

  // Delete one library file from File details.
  async delete({jobId,confirmed}={}){
    if(confirmed!==true)throw refuse(400,'library_file_delete_confirmation_required','Deleting a library file must be confirmed');
    return this.exclusive(async()=>{
      const job=typeof jobId==='string'?this.jobs.get(jobId):null;
      if(job?.state!=='imported'||!job.import?.destination)throw refuse(404,'library_file_not_found','No library file is recorded for this job');
      return this.remove(job,'deleted');
    });
  }

  // Sets the copy's modified time to the cover date. A day is used as given, a month as its first day.
  async applyFileDate(job){
    const mode=this.media.fileDate;
    if(mode==='none'||registeredInPlace(job))return false;
    const match=/^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(this.metadata.get('issue',job.issueId)?.document.coverDate||'');
    if(!match)return false;
    const [year,month,day]=[Number(match[1]),Number(match[2]),Number(match[3]||1)];
    const target=mode==='utcCoverDate'?new Date(Date.UTC(year,month-1,day)):new Date(year,month-1,day);
    if((mode==='utcCoverDate'?target.getUTCDate():target.getDate())!==day||year<1980)return false;
    const {file,info}=await this.copyOf(job);
    if(!info||Math.abs(info.mtimeMs-target.getTime())<2000)return false;
    await utimes(file,new Date(this.clock()),target);
    return true;
  }

  // Runs once for each finished import: the file date, and the copies an upgrade replaced.
  imported(job){
    return this.exclusive(async()=>{
      const current=this.jobs.get(job.id);
      if(current?.state!=='imported'||!current.import?.destination)return;
      await this.applyFileDate(current).catch(()=>{});
      if(!this.media.recycleBin||!Array.isArray(current.upgrade?.previousJobIds))return;
      // The older copies go only once the new one is on disk.
      try{if(!(await lstat(current.import.destination)).isFile())return;}catch{return;}
      for(const id of current.upgrade.previousJobIds){
        const previous=this.jobs.get(id);
        if(previous?.state!=='imported'||previous.issueId!==current.issueId||!previous.import?.destination||samePath(previous.import.destination,current.import.destination))continue;
        try{await this.remove(previous,'upgraded');}catch{/* the older copy stays in the library */}
      }
    }).catch(()=>{});
  }

  // Where a magazine's folder is, when the naming format starts with the magazine's name.
  magazineFolder(root,title){
    if(!this.namingTemplate)return path.join(root,safeSegment(title));
    const segments=this.namingTemplate.split(/[\\/]/),first=segments[0];
    if(segments.length<2||!/\{(?:Magazine|Publication)\}/.test(first)||/\{(?:Edition|Year|Issue|Number)\}/.test(first))return null;
    return path.join(root,safeSegment(first.replace(/\{(?:Magazine|Publication)\}/g,safeSegment(title))));
  }

  // Runs after a completed library scan, as Sonarr's disk scan does.
  afterScan(result){
    return this.exclusive(async()=>{
      const summary={released:0,unmonitored:0,dated:0,foldersRemoved:0,foldersCreated:0};
      if(result?.state!=='completed'||result.truncated)return {...summary,skipped:true};
      const roots=this.rootFolders.list(),usable=new Set();
      // A root folder that cannot be read, or reads as empty (a share that is not connected), proves nothing.
      for(const root of roots)try{if((await readdir(root.path)).length)usable.add(root.id);}catch{/* unavailable */}
      for(const item of result.items||[]){
        if(!item.jobId||!['missing','verified'].includes(item.status))continue;
        const job=this.jobs.get(item.jobId);
        if(job?.state!=='imported'||!job.import?.destination)continue;
        if(item.status==='verified'){if(this.media.fileDate!=='none'&&await this.applyFileDate(job).catch(()=>false))summary.dated++;continue;}
        if(!this.media.autoUnmonitorPreviouslyDownloadedIssues)continue;
        const root=roots.find(entry=>isWithin(entry.path,path.resolve(job.import.destination)));
        if(!root||!usable.has(root.id))continue;
        try{const outcome=await this.remove(job,'missing');if(outcome){summary.released++;if(outcome.unmonitored)summary.unmonitored++;}}catch{/* reported by the scan as before */}
      }
      if(this.media.deleteEmptyFolders)for(const root of roots)if(usable.has(root.id))summary.foldersRemoved+=await this.removeEmptySubfolders(root.path);
      // As in Sonarr, folders are not created while empty folders are being deleted.
      if(this.media.createEmptyMagazineFolders&&!this.media.deleteEmptyFolders)for(const publication of this.metadata.list('publication')){
        try{
          const folder=this.magazineFolder(await this.rootFolders.resolvePublication(publication.id),publication.document.title);
          if(folder){await mkdir(folder);summary.foldersCreated++;}
        }catch{/* already there, or the root folder is unavailable */}
      }
      return summary;
    });
  }

  // Removes for good the files Magarr put in the recycling bin more than the chosen number of days ago.
  cleanUpRecycleBin(){
    return this.exclusive(async()=>{
      const days=this.media.recycleBinCleanupDays,summary={removed:0,kept:0};
      if(!days)return summary;
      const before=this.clock()-days*dayMs;
      for(const job of this.jobs.all()){
        if(!Array.isArray(job.removedCopies))continue;
        let changed=false;
        for(const record of job.removedCopies){
          if(!record.recycledTo||record.purgedAt||record.original||!(Date.parse(record.at)<=before))continue;
          try{
            record.purge=await removeFromRecycleBin({file:record.recycledTo,size:record.size,recycleBin:record.recycleBin});
            for(const companion of record.companions||[])await removeFromRecycleBin({file:companion.recycledTo,size:companion.size,recycleBin:record.recycleBin}).catch(()=>{});
            record.purgedAt=new Date(this.clock()).toISOString();changed=true;
            if(record.purge==='removed')summary.removed++;
          }catch{summary.kept++;}
        }
        if(changed)this.jobs.save(job,'Recycling bin cleanup after '+days+' days');
      }
      return summary;
    });
  }
  start(){
    const run=()=>this.cleanUpRecycleBin().catch(()=>{});
    this.timers=[setTimeout(run,60000),setInterval(run,6*3600000)];
    for(const timer of this.timers)timer.unref();
  }
  stop(){for(const timer of this.timers)clearTimeout(timer);this.timers=[];}
}
