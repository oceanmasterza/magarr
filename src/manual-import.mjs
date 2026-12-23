import {writeMetadataSidecars} from './metadata-sidecars.mjs';
import {importExtraFiles} from './extra-file-import.mjs';
import {inspectDocument,supportedDocument,documentFormat} from './document-inspection.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {sourceFile,sha256,assertSeparateCopy,verifiedCopy,isWithin} from './importer.mjs';
import {previewPath} from './matcher.mjs';
import {realpath as resolveComponents} from 'node:fs';
import {readdir,realpath,stat,lstat} from 'node:fs/promises';
import path from 'node:path';
import {createReadStream} from 'node:fs';
const execFileAsync=promisify(execFile);
// Sonarr's empty Windows lookup is the computer drive list. This token cannot be a real directory name.
export const computerPath='computer://';
const specialFolders=new Set(['boot','bootmgr','cache','msocache','recovery','$recycle.bin','recycler','system volume information','temporary internet files','windows','.fseventd','.spotlight','.trashes','.vol','cachedmessages','caches','trash','.@__thumb','@eadir','#recycle']);
const emptyListing=(pathValue,parent,unavailable)=>({path:pathValue,current:null,parent,directories:[],files:[],truncated:false,unavailable});
function navigationParent(resolved,base){
  const parent=path.dirname(resolved);
  if(parent===resolved)return process.platform==='win32'?computerPath:null;
  if(base&&parent===base)return '';
  return parent;
}
function relativeParent(relativeDirectory){
  if(!relativeDirectory)return process.platform==='win32'?computerPath:null;
  const normalized=relativeDirectory.replace(/[\\/]+$/,'');
  const index=Math.max(normalized.lastIndexOf('/'),normalized.lastIndexOf('\\'));
  return index<0?'':normalized.slice(0,index);
}
function isSpecialFolder(name){return specialFolders.has(String(name).toLowerCase());}
const filesystemCodes=new Set(['ENOENT','ENOTDIR','EACCES','EPERM','EINVAL','EIO','EBUSY','ENXIO','UNKNOWN','ELOOP','ENAMETOOLONG','EISDIR','ETIMEDOUT','ECONNRESET','ENETUNREACH','EHOSTUNREACH']);
function isFilesystemError(error){return Boolean(error&&(filesystemCodes.has(error.code)||error.syscall==='realpath'||error.syscall==='stat'||error.syscall==='scandir'||error.syscall==='lstat'));}
function normalizeBrowseDirectory(directory){
  // A bare drive letter is the drive root in the file browser. G: is not an absolute path to Node.
  if(process.platform==='win32'&&typeof directory==='string'&&/^[A-Za-z]:$/.test(directory))return `${directory}\\`;
  return directory;
}
async function resolveReadable(candidate){
  // realpath calls GetFinalPathNameByHandle. RClone and other mounted drives reject that
  // (UNKNOWN, errno -4094) even when stat and readdir can list the folder.
  const normalized=path.resolve(candidate);
  try{const resolved=await realpath(normalized);return {path:resolved,info:await stat(resolved)};}catch(error){
    if(!isFilesystemError(error))throw error;
    try{return {path:normalized,info:await stat(normalized)};}catch(statError){
      if(!isFilesystemError(statError))throw statError;
      return null;
    }
  }
}
async function listedChildPath(joined){
  try{return await realpath(joined);}catch(error){
    if(!isFilesystemError(error))return null;
    try{await stat(joined);return joined;}catch{return null;}
  }
}
function parseLogicalDisks(stdout){
  const parsed=JSON.parse(String(stdout).replace(/^\uFEFF/,'').trim()||'[]');
  const rows=Array.isArray(parsed)?parsed:parsed?[parsed]:[];
  return rows.flatMap(row=>{
    const device=String(row.DeviceID||'').trim();
    if(!/^[A-Za-z]:$/.test(device)||Number(row.DriveType)===5)return [];
    const root=`${device}\\`,label=typeof row.VolumeName==='string'?row.VolumeName.trim():'';
    return [{name:label?`${root} (${label})`:root,path:root,type:'drive'}];
  }).sort((a,b)=>a.path.localeCompare(b.path));
}
async function listWindowsDrives(){
  let drives=[];
  try{
    const {stdout}=await execFileAsync('powershell.exe',['-NoProfile','-NonInteractive','-Command','Get-CimInstance -ClassName Win32_LogicalDisk | Select-Object DeviceID,VolumeName,DriveType | ConvertTo-Json -Compress'],{windowsHide:true,timeout:8000,maxBuffer:1024*1024});
    drives=parseLogicalDisks(stdout);
  }catch{/* The drive list is only for navigation. A failure still leaves the path field usable. */}
  if(!drives.length)try{
    const {stdout}=await execFileAsync('fsutil',['fsinfo','drives'],{windowsHide:true,timeout:5000,maxBuffer:1024*1024});
    drives=[...new Set([...String(stdout).matchAll(/[A-Za-z]:\\/g)].map(match=>match[0]))].sort().map(root=>({name:root,path:root,type:'drive'}));
  }catch{return [];}
  return drives;
}
async function previewHash(filename){const hash=createHash('sha256');let bytes=0;const stream=createReadStream(filename),timer=setTimeout(()=>stream.destroy(new Error('Manual preview hashing timed out')),60000);timer.unref();try{for await(const part of stream){bytes+=part.length;if(bytes>2*1024**3)throw new Error('Manual preview exceeds 2 GiB file limit');hash.update(part);}return hash.digest('hex');}finally{clearTimeout(timer);stream.destroy();}}
// Every refusal carries a status and code, so no caller turns a bad request into a server error.
const problem=(status,code,message)=>Object.assign(new Error(message),{status,code});
const sourceProblem=error=>['ENOENT','ENOTDIR'].includes(error?.code)?problem(404,'file_not_found','Invalid document relative path'):problem(400,'file_unreadable','Invalid document relative path');
export class ManualImporter {
  recognitionCache=new Map();
  recognitionActive=0;
  recognitionWaiters=[];
  // Content identity is evidence of an earlier reviewed mapping, not filename metadata.
  async recognitionEvidence({relativePath}){
    if(this.recognitionActive>=2){
      if(this.recognitionWaiters.length>=100)throw Object.assign(new Error('Recognition queue is full'),{status:429,code:'recognition_busy'});
      await new Promise(resolve=>this.recognitionWaiters.push(resolve));
    }else this.recognitionActive++;
    try{
      const source=await this.resolveManualSource(relativePath),before=await stat(source);
      if(before.size>2*1024**3)throw new Error('Manual preview exceeds 2 GiB file limit');
      const signature=[before.size,before.mtimeMs,before.ctimeMs].join(':'),cached=this.recognitionCache.get(source);
      const hash=cached&&cached.signature===signature&&cached.expires>Date.now()?cached.hash:await previewHash(source);
      const after=await stat(source);
      if([after.size,after.mtimeMs,after.ctimeMs].join(':')!==signature)throw new Error('Recognition source changed; scan again');
      this.recognitionCache.set(source,{signature,hash,expires:Date.now()+30000});
      while(this.recognitionCache.size>100)this.recognitionCache.delete(this.recognitionCache.keys().next().value);
      const existingIssueIds=[...new Set(this.jobs.all().filter(job=>job.state==='imported'&&job.import?.sha256===hash&&job.issueId&&this.metadata.get('issue',job.issueId)).map(job=>job.issueId))];
      return {relativePath,sha256:hash,size:before.size,existingIssueIds,identity:existingIssueIds.length===1?'previously-imported':existingIssueIds.length?'ambiguous':'unknown'};
    }finally{const next=this.recognitionWaiters.shift();if(next)next();else this.recognitionActive--;}
  }
  previews=new Map();
  async preview({issueId,relativePath}){
    if(this.busy)throw Object.assign(new Error('import_busy'),{status:409,code:'import_busy'});
    this.busy=true;
    try{
      const plan=await this.previewPlan(issueId,relativePath),blockers=[];
      let inspection={};try{inspection=await this.inspect(plan.source);}catch{blockers.push('Document inspection failed; check the document and configured inspector.');}
      if(await previewHash(plan.source)!==plan.sha256)throw problem(409,'preview_changed','Preview source changed; inspect again');
      let existingCopy='absent';
      try{
        const safe=await sourceFile(plan.libraryRoot,path.relative(plan.libraryRoot,plan.destination));
        await assertSeparateCopy(plan.source,plan.destination);
        if((await stat(safe)).size!==plan.size||await previewHash(safe)!==plan.sha256){
          existingCopy='conflict';blockers.push('Destination exists with different content.');
        }else existingCopy='verified';
      }catch(e){
        if(e.code!=='ENOENT'){existingCopy='unavailable';blockers.push('Destination is not a separate, readable library copy.');}
      }
      const now=Date.now();for(const [id,p]of this.previews)if(p.expiresAt<=now)this.previews.delete(id);
      while(this.previews.size>=100)this.previews.delete(this.previews.keys().next().value);
      const previewId=blockers.length?null:randomUUID(),expiresAt=now+15*60*1000;
      if(previewId)this.previews.set(previewId,{...plan,expiresAt});
      return {previewId,issueId,relativePath,sha256:plan.sha256,size:plan.size,format:documentFormat(plan.source),pages:Number.isSafeInteger(inspection.pages)?inspection.pages:null,destination:plan.destination,existingCopy,blockers,expiresAt:new Date(expiresAt).toISOString()};
    }finally{this.busy=false;}
  }
  async previewPlan(issueId,relativePath){
    if(typeof issueId!=='string'||!issueId||issueId.length>128)throw problem(400,'invalid_issue','Invalid catalogue issue');
    const issue=this.metadata.get('issue',issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);
    if(!publication)throw problem(404,'issue_not_found','Invalid catalogue issue');
    const source=await this.resolveManualSource(relativePath),size=(await stat(source)).size;
    if(size>2*1024**3)throw problem(413,'file_too_large','Manual preview exceeds 2 GiB file limit');
    const hash=await previewHash(source),id='manual-'+createHash('sha256').update(JSON.stringify([issueId,hash])).digest('hex'),existing=this.jobs.get(id);
    const libraryRoot=existing?.libraryRoot||(this.rootFolders?await this.rootFolders.resolvePublication(publication.id):this.libraryRoot);
    const destination=existing?.importDestination||previewPath(libraryRoot,publication.document.title,{...issue.document,id:issue.id+'-'+hash,edition:edition.document.label},documentFormat(source),this.namingTemplate);
    return {issueId,relativePath,source,size,sha256:hash,libraryRoot,destination,metadataSignature:createHash('sha256').update(JSON.stringify([issue,edition,publication])).digest('hex')};
  }
  constructor({metadata,jobs,downloadRoot,libraryRoot,rootFolders,pdfinfo,rarInspector=null,minimumFreeSpaceMiB=1024,metadataSidecars=false,namingTemplate=null,inspect=file=>inspectDocument(file,pdfinfo,rarInspector),extraFiles=null,extraSourceRoots=[]}){this.extraSourceRoots=[];for(const root of extraSourceRoots)this.registerSourceRoot(root);Object.assign(this,{rarInspector,metadataSidecars,minimumFreeSpaceMiB,metadata,jobs,downloadRoot,libraryRoot,rootFolders,namingTemplate,inspect,extraFiles});this.busy=false;}
  async browse(directory='',{includeFiles=false}={}){
    try{
      directory=normalizeBrowseDirectory(directory);
      if(directory===computerPath)return await this.browseComputer();
      const located=await this.locateDirectory(directory);
      if(located.computer)return await this.browseComputer();
      if(located.unavailable)return located.unavailable;
      return await this.listDirectory(located,{includeFiles});
    }catch(error){
      if(error?.status||!isFilesystemError(error))throw error;
      if(process.platform==='win32'&&(directory===''||directory===computerPath))return {path:computerPath,current:null,parent:null,directories:[],files:[],truncated:false,unavailable:null};
      return emptyListing(typeof directory==='string'?directory:'',process.platform==='win32'?computerPath:null,directory===''?'download-root':'selected-folder');
    }
  }
  async browseComputer(){
    if(process.platform!=='win32')return this.browse(path.parse(process.cwd()).root||'/');
    const directories=await listWindowsDrives();
    return {path:computerPath,current:null,parent:null,directories,files:[],truncated:false,unavailable:null};
  }
  async locateDirectory(directory){
    if(typeof directory!=='string'||directory.length>4096||directory.includes('\0'))throw this.invalidDirectory();
    if(directory===computerPath)return {computer:true};
    directory=normalizeBrowseDirectory(directory);
    if(!path.isAbsolute(directory)){
      this.assertRelativeDirectory(directory);
      const normalizedRoot=path.resolve(this.downloadRoot);
      let base;
      try{base=await realpath(normalizedRoot);}catch(error){
        if(error.code==='ENOENT')return {unavailable:emptyListing('',navigationParent(normalizedRoot,null),'download-root')};
        if(!isFilesystemError(error))throw error;
        // The service account can be denied the download folder. An empty open still has to list drives.
        let rootInfo;
        try{rootInfo=await stat(normalizedRoot);}catch(statError){
          if(statError.code==='ENOENT')return {unavailable:emptyListing('',navigationParent(normalizedRoot,null),'download-root')};
          if(!isFilesystemError(statError))throw statError;
          if(directory===''&&process.platform==='win32')return {computer:true};
          return {unavailable:emptyListing(directory,process.platform==='win32'?computerPath:null,directory===''?'download-root':'selected-folder')};
        }
        if(!rootInfo.isDirectory()){
          if(directory===''&&process.platform==='win32')return {computer:true};
          return {unavailable:emptyListing(directory,process.platform==='win32'?computerPath:null,directory===''?'download-root':'selected-folder')};
        }
        try{await readdir(normalizedRoot);}catch(readError){
          if(!isFilesystemError(readError))throw readError;
          if(directory===''&&process.platform==='win32')return {computer:true};
          return {unavailable:emptyListing(directory,process.platform==='win32'?computerPath:null,directory===''?'download-root':'selected-folder')};
        }
        base=normalizedRoot;
      }
      const readable=await resolveReadable(path.resolve(base,directory));
      if(!readable||!readable.info.isDirectory())return {unavailable:emptyListing(directory,relativeParent(directory),'selected-folder')};
      if(readable.path!==base&&!isWithin(base,readable.path))throw this.invalidDirectory();
      return {directory:readable.path,base,displayPath:readable.path===base?'':path.relative(base,readable.path),relative:true};
    }
    let base=null;
    try{base=await realpath(this.downloadRoot);}catch{base=null;}
    const readable=await resolveReadable(directory);
    if(!readable)return {unavailable:emptyListing(directory,navigationParent(path.resolve(directory),null),'selected-folder')};
    if(!readable.info.isDirectory()){
      const parent=path.dirname(readable.path);
      if(parent===readable.path)return {unavailable:emptyListing(directory,process.platform==='win32'?computerPath:null,'selected-folder')};
      let parentInfo;
      try{parentInfo=await stat(parent);}catch(error){
        if(isFilesystemError(error))return {unavailable:emptyListing(directory,process.platform==='win32'?computerPath:null,'selected-folder')};
        throw error;
      }
      if(!parentInfo.isDirectory())return {unavailable:emptyListing(directory,process.platform==='win32'?computerPath:null,'selected-folder')};
      return {directory:parent,base,displayPath:parent,relative:false};
    }
    return {directory:readable.path,base,displayPath:readable.path,relative:false};
  }
  async listDirectory(located,{includeFiles=false}={}){
    const {directory,base,displayPath,relative}=located,parent=navigationParent(directory,base);
    let entries;
    try{entries=await readdir(directory,{withFileTypes:true});}catch{
      return {path:displayPath,current:directory,parent,directories:[],files:[],truncated:false,unavailable:'selected-folder'};
    }
    entries.sort((a,b)=>a.name.localeCompare(b.name));
    const directories=[],files=[];let truncated=false;
    for(const entry of entries){
      if(directories.length+files.length>=400){truncated=true;break;}
      if(entry.name==='.'||entry.name==='..'||entry.name.includes('\0')||entry.isSymbolicLink())continue;
      if(entry.isDirectory()&&isSpecialFolder(entry.name))continue;
      const resolved=await listedChildPath(path.join(directory,entry.name));
      if(!resolved)continue;
      // A relative browse stays inside the download root. An absolute browse may list any folder; it still only reads names.
      if(relative&&resolved!==base&&!isWithin(base,resolved))continue;
      if(entry.isDirectory())directories.push({name:entry.name,path:resolved,type:'folder'});
      else if(includeFiles&&entry.isFile()&&supportedDocument(entry.name)){try{files.push({name:entry.name,path:resolved,size:(await stat(resolved)).size});}catch{continue;}}
    }
    return {path:displayPath,current:directory,parent,directories,files,truncated,unavailable:null};
  }
  async resolveManualSource(relativePath){
    if(typeof relativePath!=='string'||relativePath.length===0||relativePath.includes('\0')||!supportedDocument(relativePath))throw problem(400,'invalid_document_path','Invalid document relative path');
    if(path.isAbsolute(relativePath)){
      if(relativePath.length>4096)throw problem(400,'invalid_document_path','Invalid document relative path');
      let resolved;
      try{resolved=await realpath(relativePath);}catch(error){
        // WinFsp can reject GetFinalPathNameByHandle. Resolve each component instead.
        if(process.platform!=='win32'||error.code!=='UNKNOWN')throw sourceProblem(error);
        try{resolved=await promisify(resolveComponents)(relativePath);}catch(inner){throw sourceProblem(inner);}
      }
      let info;try{info=await stat(resolved);}catch(error){throw sourceProblem(error);}
      if(!info.isFile())throw problem(400,'source_not_a_file','Source is not a regular file');
      return resolved;
    }
    if(relativePath.length>1000)throw problem(400,'invalid_document_path','Invalid document relative path');
    try{return await sourceFile(this.downloadRoot,relativePath);}catch(error){if(error?.status)throw error;if(isFilesystemError(error))throw sourceProblem(error);throw Object.assign(error,{status:400,code:'invalid_document_path'});}
  }
  // A source root registered at start-up (a path, or a function returning the configured path) for
  // downloads kept outside the download root, such as Telegram files.
  registerSourceRoot(root){
    if(typeof root!=='function'&&(typeof root!=='string'||!path.isAbsolute(root)))throw new Error('Invalid source root');
    this.extraSourceRoots.push(root);return this;
  }
  // Automated handoffs name a finished download by absolute path. Unlike a folder the user browses to,
  // such a path is accepted only inside the download root or a registered source root.
  async resolveRegisteredSource(file){
    const refuse=()=>Object.assign(new Error('Source is outside the registered download folders'),{status:400,code:'source_outside_registered_roots'});
    if(typeof file!=='string'||file.length>4096||file.includes('\0')||!path.isAbsolute(file)||!supportedDocument(file))throw refuse();
    let info,resolved;try{info=await lstat(file);resolved=await realpath(file);}catch{throw refuse();}
    if(info.isSymbolicLink()||!info.isFile())throw refuse();
    for(const entry of [this.downloadRoot,...this.extraSourceRoots]){
      let base;try{const root=typeof entry==='function'?entry():entry;if(typeof root!=='string'||!path.isAbsolute(root))continue;base=await realpath(root);}catch{continue;}
      if(isWithin(base,resolved))return resolved;
    }
    throw refuse();
  }
  // A finished download enters the queue for review. Nothing is copied until the user confirms the issue.
  async queueDownloaded({protocol,id,name,size,sha256:hash,path:file,channelId=null,messageId=null}={}){
    if(typeof protocol!=='string'||!/^[a-z]{3,20}$/.test(protocol)||['torrent','usenet','manual'].includes(protocol)||typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash)||!Number.isSafeInteger(size)||size<1)throw Object.assign(new Error('Invalid downloaded file'),{status:400,code:'invalid_downloaded_file'});
    const source=await this.resolveRegisteredSource(file);
    if((await stat(source)).size!==size)throw Object.assign(new Error('Downloaded file size changed'),{status:409,code:'downloaded_file_size_mismatch'});
    const jobId=protocol+'-'+createHash('sha256').update(JSON.stringify([protocol,String(id??''),hash])).digest('hex').slice(0,40),existing=this.jobs.get(jobId);
    if(existing)return {id:existing.id,state:existing.state,existing:true};
    const job={id:jobId,protocol,state:'awaiting-review',issueId:null,title:String(name||path.basename(source)).replace(/[\u0000-\u001f]/g,' ').slice(0,300),filename:path.basename(source),sourcePath:source,sha256:hash,receivedBytes:size,totalBytes:size,origin:{id:id??null,channelId,messageId},createdAt:new Date().toISOString()};
    this.jobs.save(job,'Downloaded and validated; explicit issue confirmation required; original retained');
    return {id:job.id,state:job.state,existing:false};
  }
  async importQueued({id,issueId,confirmed}={}){
    const job=this.jobs.get(id);
    if(!job||typeof job.sourcePath!=='string'||job.state!=='awaiting-review'||confirmed!==true)throw Object.assign(new Error('Queued download requires explicit issue confirmation'),{status:409,code:'queued_import_review_required'});
    const source=await this.resolveRegisteredSource(job.sourcePath);
    if(await sha256(source)!==job.sha256)throw Object.assign(new Error('Download changed since it was validated'),{status:409,code:'download_changed_since_inspection'});
    const result=await this.import({issueId,relativePath:source,confirmed:true});
    // History shows what was imported and from where: the file's own details travel with the queue job.
    const copied=this.jobs.get(result.id)?.import;if(copied)job.inspection={format:copied.format,size:copied.size,pages:copied.pages,sha256:copied.sha256};job.provider=job.protocol;
    job.state='completed';job.issueId=issueId;job.importedJobId=result.id;this.jobs.save(job,'Explicit identity accepted; verified copy imported; downloaded source retained');
    return result;
  }
  assertRelativeDirectory(relativeDirectory){
    if(typeof relativeDirectory!=='string'||relativeDirectory.length>1000||path.isAbsolute(relativeDirectory)||relativeDirectory.split(/[\\/]/).some(part=>part==='..'||part==='.'||part.includes(':')))throw this.invalidDirectory();
  }
  invalidDirectory(){return Object.assign(new Error('Invalid pack directory'),{status:400,code:'invalid_directory'});}
  async inventory(relativeDirectory=''){
    if(relativeDirectory===computerPath)return {items:[],truncated:false,unavailable:'selected-folder'};
    const located=await this.locateDirectory(relativeDirectory);
    if(located.computer)return {items:[],truncated:false,unavailable:'selected-folder'};
    if(located.unavailable)return {items:[],truncated:false,unavailable:located.unavailable.unavailable};
    const {directory,base,relative}=located,items=[];let visited=0,truncated=false;
    const scan=async(folder,depth)=>{
      if(depth>6||truncated){truncated=true;return;}
      let entries;try{entries=await readdir(folder,{withFileTypes:true});}catch{truncated=true;return;}
      for(const entry of entries){
        if(++visited>1000||items.length>=200){truncated=true;return;}
        if(entry.isSymbolicLink()||entry.name.includes('\0'))continue;
        const filename=await listedChildPath(path.join(folder,entry.name));
        if(!filename)continue;
        if(relative&&base&&filename!==base&&!isWithin(base,filename))continue;
        if(entry.isDirectory())await scan(filename,depth+1);
        else if(entry.isFile()&&supportedDocument(entry.name)){
          let size;try{size=(await stat(filename)).size;}catch{continue;}
          const inside=base&&(filename===base||isWithin(base,filename));
          items.push({relativePath:inside?path.relative(base,filename):filename,size,issueId:null,requiresMapping:true});
        }
        if(truncated)return;
      }
    };
    await scan(directory,0);return {items:items.sort((a,b)=>a.relativePath.localeCompare(b.relativePath)),truncated};
  }
  async import({issueId,relativePath,confirmed,previewId}){
    if(confirmed!==true)throw problem(400,'confirmation_required','Invalid manual import confirmation');
    if(this.busy)throw Object.assign(new Error('import_busy'),{status:409,code:'import_busy'});
    this.busy=true;
    try{
      let reviewed;
      if(previewId!==undefined){
        reviewed=this.previews.get(previewId);
        if(!reviewed||reviewed.expiresAt<=Date.now()||reviewed.issueId!==issueId||reviewed.relativePath!==relativePath)throw problem(409,'preview_expired','Manual preview expired or mapping changed; inspect again');
        const current=await this.previewPlan(issueId,relativePath);
        if(['sha256','metadataSignature','source','destination','libraryRoot','size'].some(key=>current[key]!==reviewed[key]))throw problem(409,'preview_changed','Manual preview changed; inspect again');
      }
      if(typeof issueId!=='string'||!issueId||issueId.length>128)throw problem(400,'invalid_issue','Invalid catalogue issue');
      const issue=this.metadata.get('issue',issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);
      if(!publication)throw problem(404,'issue_not_found','Invalid catalogue issue');
      const source=await this.resolveManualSource(relativePath),hash=await sha256(source);
      if(this.jobs.all().some(job=>job.state==='imported'&&job.import?.sha256===hash&&job.issueId!==issueId&&this.metadata.get('issue',job.issueId)))throw Object.assign(new Error('This file is already imported under a different issue. Use the existing issue mapping.'),{status:409,code:'imported_identity_conflict'});
      const id='manual-'+createHash('sha256').update(JSON.stringify([issueId,hash])).digest('hex');
      const existing=this.jobs.get(id);
      // Retain a previous destination after interruption, even if metadata was subsequently edited.
      const libraryRoot=existing?.libraryRoot||(this.rootFolders?await this.rootFolders.resolvePublication(publication.id):this.libraryRoot);
      const destination=existing?.importDestination||previewPath(libraryRoot,publication.document.title,{...issue.document,id:issue.id+'-'+hash,edition:edition.document.label},documentFormat(source),this.namingTemplate);
      const job=existing||{id,issueId,protocol:'manual',title:issue.document.coverLabel,createdAt:new Date().toISOString(),downloadRoot:this.downloadRoot,libraryRoot,importDestination:destination};
      // Rechecking a completed copy must not manufacture a new completion transition.
      // Interrupted/new imports still persist their destination before any copy begins.
      if(job.state!=='imported'){
        job.state='importing';this.jobs.save(job,'User confirmed manual issue mapping; verified-copy intent');
      }
      try{
        job.import=await verifiedCopy({expectedSha256:reviewed?.sha256??hash,minimumFreeSpaceMiB:this.minimumFreeSpaceMiB,
          source,destination,libraryRoot:job.libraryRoot,inspect:this.inspect});
        job.sidecars=await writeMetadataSidecars({enabled:this.metadataSidecars,libraryRoot:job.libraryRoot,
          publication:{...publication.document,id:publication.id},edition:edition.document,issue:{...issue.document,id:issue.id},imported:job.import});
        if(this.extraFiles?.enabled)job.extraFiles=await importExtraFiles({policy:this.extraFiles,sourcePath:job.import.source,destinationPath:job.import.destination});
        job.state='imported';
        delete job.workerError;
        this.jobs.save(job,'Manual document import verified; source untouched');
      }
      catch(error){job.state='attention';job.workerError=error.message==='insufficient-library-space'?error.message:'manual-import-error';this.jobs.save(job,'Manual import needs review; source retained');throw error;}
      // An explicit manual copy can resolve an inspection download, but only for
      // the exact inspected source and hash. Keep the torrent job and its evidence.
      for(const pending of this.jobs.all().filter(item=>item.inspectionOnly&&item.state==='awaiting-review')){
        if(pending.inspection?.source!==source||pending.inspection.sha256!==hash)continue;
        pending.state='reviewed';pending.inspectionResolution={manualJobId:id,issueId,sha256:hash,reviewedAt:new Date().toISOString()};
        this.jobs.save(pending,'Identity explicitly reviewed through manual import; linked verified copy; torrent and original retained');
      }
      return {id,issueId,state:job.state,alreadyImported:job.import.alreadyImported,sha256:job.import.sha256};
    }finally{this.busy=false;}
  }
}


