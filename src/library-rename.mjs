// Rename existing library files to the current naming format, with a preview first:
// Sonarr's RenameEpisodeFileService (Preview Rename, then Organize).
// A rename stays inside the copy's own root folder and never replaces a file.
// Files registered in place are not renamed: Magarr did not make them.

import path from 'node:path';
import {lstat,mkdir,link,rename} from 'node:fs/promises';
import {isWithin,storageRefusal} from './importer.mjs';
import {previewPath} from './matcher.mjs';
import {unlinkFile} from './recycle-bin.mjs';
import {samePath,registeredInPlace} from './library-files.mjs';

const refuse=(status,code,message,cause)=>Object.assign(new Error(message),{status,code,cause});
const suffixOf=file=>/ - ([0-9a-f]{12})$/.exec(path.basename(file,path.extname(file)))?.[1]||null;

async function absent(file){try{await lstat(file);return false;}catch(error){if(error.code==='ENOENT')return true;throw error;}}

// Gives the file its new name without ever replacing another file. A hard link fails when the name is taken;
// where the drive has no hard links the name is checked first.
async function moveExclusive(source,destination){
  try{await link(source,destination);}
  catch(error){
    if(error.code==='EEXIST')throw refuse(409,'destination_conflict','Destination collision');
    if(!['EPERM','ENOSYS','ENOTSUP','EINVAL','EMLINK','EXDEV'].includes(error.code))throw error;
    if(!await absent(destination))throw refuse(409,'destination_conflict','Destination collision');
    await rename(source,destination);
    return;
  }
  try{await unlinkFile(source);}
  catch(error){await unlinkFile(destination).catch(()=>{});throw refuse(423,'library_file_in_use','Library file is open in another program',error);}
}

export class LibraryRename{
  constructor({files,jobs,metadata,rootFolders}){
    Object.assign(this,{files,jobs,metadata,rootFolders});this.busy=false;
    this.recover();
  }
  // A rename that was cut off after the file got its new name: the record follows the file.
  recover(){
    for(const job of this.jobs.all()){
      if(!job.renaming)continue;
      const {to}=job.renaming;delete job.renaming;
      this.pending=(this.pending||Promise.resolve()).then(async()=>{
        try{if(job.state==='imported'&&await absent(job.import.destination)&&!await absent(to)){job.import.destination=to;job.importDestination=to;}}catch{/* leave the record as it was */}
        this.jobs.save(job,'Interrupted rename checked');
      }).catch(()=>{});
    }
    return this.pending||Promise.resolve();
  }
  // Where the current naming format puts this copy, or null when the copy is not renamed by Magarr.
  plan(job){
    if(job.state!=='imported'||!job.import?.destination||registeredInPlace(job))return null;
    const file=path.resolve(job.import.destination),root=this.rootFolders.list().find(item=>isWithin(item.path,file)),suffix=suffixOf(file),found=this.files.publicationOf(job.issueId);
    if(!root||!suffix||!found)return null;
    const base={jobId:job.id,issueId:job.issueId,publicationId:found.publication.id,rootFolder:root.path,existingPath:path.relative(root.path,file)};
    let target;
    try{target=previewPath(root.path,found.publication.document.title,{...found.issue.document,id:'rename',edition:found.edition.document.label},path.extname(file).slice(1),this.files.namingTemplate);}
    catch(error){return {...base,newPath:null,blocked:error.code==='library_path_too_long'?'library_path_too_long':'invalid_naming_path'};}
    // The 12 characters that keep two copies of one issue apart stay as they are.
    target=target.replace(/ - [0-9a-f]{12}(\.[a-z0-9]+)$/i,' - '+suffix+'$1');
    if(samePath(target,file))return null;
    return {...base,source:file,destination:target,newPath:path.relative(root.path,target)};
  }
  preview({publicationId}={}){
    if(publicationId!==undefined&&(typeof publicationId!=='string'||!this.metadata.get('publication',publicationId)))throw refuse(400,'invalid_publication','Unknown magazine');
    const items=[];let total=0;
    for(const job of this.jobs.all()){
      const plan=this.plan(job);
      if(!plan||publicationId&&plan.publicationId!==publicationId)continue;
      total++;
      if(items.length<2000){const {source,destination,...shown}=plan;items.push(shown);}
    }
    items.sort((a,b)=>a.existingPath.localeCompare(b.existingPath,undefined,{numeric:true,sensitivity:'base'}));
    return {items,total,truncated:total>items.length,namingPattern:this.files.namingTemplate||'{Magazine}/{Edition}/{Year}/{Magazine} - {Issue}'};
  }
  async apply({jobIds,confirmed}={}){
    if(confirmed!==true)throw refuse(400,'library_rename_confirmation_required','Renaming library files must be confirmed');
    if(!Array.isArray(jobIds)||!jobIds.length||jobIds.length>2000||jobIds.some(id=>typeof id!=='string'||!id)||new Set(jobIds).size!==jobIds.length)throw refuse(400,'invalid_rename_selection','Choose the files to rename');
    if(this.busy)throw refuse(409,'library_rename_busy','A rename is already running');
    this.busy=true;
    try{
      await this.recover();
      const renamed=[],skipped=[];
      for(const jobId of jobIds){
        try{renamed.push(await this.files.exclusive(()=>this.renameOne(jobId)));}
        catch(error){skipped.push({jobId,reason:error.code&&error.status?error.code:storageRefusal(error,'library').code});}
      }
      return {renamed,skipped};
    }finally{this.busy=false;}
  }
  async renameOne(jobId){
    const job=this.jobs.get(jobId),plan=job&&this.plan(job);
    if(!plan)throw refuse(409,'library_path_unchanged','Nothing to rename');
    if(plan.blocked)throw refuse(400,plan.blocked,'New path is not allowed');
    const {file,root,info}=await this.files.copyOf(job);
    if(!info)throw refuse(404,'file_not_found','Library file is not on disk');
    if(info.size!==job.import.size)throw refuse(409,'library_file_changed','Library file is not the copy that was imported');
    const destination=plan.destination,folder=path.dirname(destination);
    if(!isWithin(root.path,destination))throw refuse(400,'invalid_library_destination','New path leaves the root folder');
    await mkdir(folder,{recursive:true});
    for(let current=folder;isWithin(root.path,current);current=path.dirname(current))if((await lstat(current)).isSymbolicLink())throw refuse(409,'linked_library_path','Library path goes through a link');
    const companions=await this.files.companions(job,file);
    // The intent is saved first, so a stop between the file's new name and the record cannot lose track of the file.
    job.renaming={from:file,to:destination};this.jobs.save(job);
    try{await moveExclusive(file,destination);}
    catch(error){delete job.renaming;this.jobs.save(job);throw error;}
    const stem=name=>name.slice(0,name.length-path.extname(name).length);
    for(const companion of companions){
      // "name.pdf.nfo" follows the whole file name; "name.opf" follows the name without its extension.
      const target=companion.file.startsWith(file)?destination+companion.file.slice(file.length):stem(destination)+companion.file.slice(stem(file).length);
      await moveExclusive(companion.file,target).catch(()=>{});
    }
    delete job.renaming;job.import.destination=destination;job.importDestination=destination;
    this.jobs.save(job,'Library copy renamed to the current naming format; download and original file untouched');
    if(this.files.media.deleteEmptyFolders)await this.files.removeEmptyFolders(path.dirname(file),root.path);
    return {jobId,existingPath:plan.existingPath,newPath:plan.newPath};
  }
}
