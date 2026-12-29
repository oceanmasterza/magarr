import {writeMetadataSidecars} from './metadata-sidecars.mjs';
import {importExtraFiles} from './extra-file-import.mjs';
import {inspectDocument,supportedDocument,documentFormat} from './document-inspection.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {sourceFile,sha256,assertSeparateCopy,verifiedCopy,isWithin,removeLeftoverStaging} from './importer.mjs';
import {previewPath} from './matcher.mjs';
import {importFailureCode} from './import-failures.mjs';
import {importRefusalText} from '../web/import-errors.js';
import {realpath as resolveComponents} from 'node:fs';
import {homedir} from 'node:os';
import {readdir,realpath,stat,lstat,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {createReadStream} from 'node:fs';
const execFileAsync=promisify(execFile);
// Sonarr's empty Windows lookup is the computer drive list. This token cannot be a real directory name.
export const computerPath='computer://';
const specialFolders=new Set(['boot','bootmgr','cache','msocache','recovery','$recycle.bin','recycler','system volume information','temporary internet files','windows','.fseventd','.spotlight','.trashes','.vol','cachedmessages','caches','trash','.@__thumb','@eadir','#recycle']);
const emptyListing=(pathValue,parent,unavailable)=>({path:pathValue,current:null,parent,directories:[],files:[],truncated:false,unavailable,service:runsAsService()});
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
const listedExtensions={programs:/\.(?:exe|cmd|bat|ps1|sh|py)$/i,certificates:/\.(?:pem|crt|cer|key)$/i};
// The files a browse lists beside folders: magazine documents, programs or certificates.
function listedFile(name,kind){return kind==='documents'?supportedDocument(name):listedExtensions[kind]?.test(name)||(kind==='programs'&&process.platform!=='win32'&&!path.extname(name));}
const naturalOrder=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
const maximumFolders=5000,maximumFiles=2000;
// A network folder answers each check slowly, so the checks run side by side. The order is kept.
async function inParallel(items,work,width=32){const results=new Array(items.length);let next=0;await Promise.all(Array.from({length:Math.min(width,items.length)},async()=>{while(next<items.length){const index=next++;results[index]=await work(items[index]);}}));return results;}
// A Windows service has its own profile folder and cannot see the drives a user mapped.
export const runsAsService=(home=homedir())=>process.platform==='win32'&&/\\(?:ServiceProfiles|system32\\config\\systemprofile)(?:\\|$)/i.test(home);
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
    const network=typeof row.ProviderName==='string'?row.ProviderName.trim():'',free=Number(row.FreeSpace);
    return [{name:label?`${root} (${label})`:root,path:root,type:'drive',...(network?{network}:{}),...(row.FreeSpace!=null&&Number.isFinite(free)?{free}:{})}];
  }).sort((a,b)=>a.path.localeCompare(b.path));
}
// Asking Windows takes about a second, so the answer is shared for half a minute.
let knownDrives={until:0,list:null};
function listWindowsDrives(){
  if(knownDrives.until<Date.now())knownDrives={until:Date.now()+30000,list:readWindowsDrives()};
  return knownDrives.list;
}
// Windows' own programs by full path: a bare name is looked up along PATH, where another program of that name could come first.
const systemProgram=(...parts)=>path.join(process.env.SystemRoot||'C:\\Windows','System32',...parts);
// Names, kinds and free space come from PowerShell, which answers in about a second on an idle PC and can
// need minutes on a busy one. The folder window waits for it a second and a half at most: after that it
// shows the drive letters, and the details are there the next time the window opens.
let driveDetails=null;
async function readDriveDetails(){
  try{
    const {stdout}=await execFileAsync(systemProgram('WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-Command','Get-CimInstance -ClassName Win32_LogicalDisk | Select-Object DeviceID,VolumeName,DriveType,ProviderName,FreeSpace | ConvertTo-Json -Compress'],{windowsHide:true,timeout:180000,maxBuffer:1024*1024});
    return parseLogicalDisks(stdout);
  }catch{return [];/* The drive list is only for navigation. A failure still leaves the path field usable. */}
}
async function readDriveLetters(){
  try{
    const {stdout}=await execFileAsync(systemProgram('fsutil.exe'),['fsinfo','drives'],{windowsHide:true,timeout:5000,maxBuffer:1024*1024});
    return [...new Set([...String(stdout).matchAll(/[A-Za-z]:\\/g)].map(match=>match[0]))].sort().map(root=>({name:root,path:root,type:'drive'}));
  }catch{return [];}
}
async function readWindowsDrives({patienceMs=1500}={}){
  driveDetails??=readDriveDetails().then(list=>{if(list.length)knownDrives={until:Date.now()+30000,list:Promise.resolve(list)};return list;}).finally(()=>{driveDetails=null;});
  const details=await Promise.race([driveDetails,new Promise(resolve=>{setTimeout(resolve,patienceMs,null).unref();})]);
  if(details?.length)return details;
  return readDriveLetters();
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
      let inspection={};const blockerCodes=[];try{inspection=await this.inspect(plan.source);}catch(error){const text=importRefusalText(error?.code);if(text)blockerCodes.push(error.code);blockers.push(text||'Document inspection failed; check the document and configured inspector.');}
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
      return {previewId,issueId,relativePath,sha256:plan.sha256,size:plan.size,format:documentFormat(plan.source),pages:Number.isSafeInteger(inspection.pages)?inspection.pages:null,destination:plan.destination,existingCopy,blockers,blockerCodes,expiresAt:new Date(expiresAt).toISOString()};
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
  constructor({metadata,jobs,downloadRoot,libraryRoot,rootFolders,pdfinfo,rarInspector=null,minimumFreeSpaceMiB=1024,metadataSidecars=false,namingTemplate=null,inspect=file=>inspectDocument(file,pdfinfo,rarInspector),extraFiles=null,extraSourceRoots=[]}){this.extraSourceRoots=[];for(const root of extraSourceRoots)this.registerSourceRoot(root);Object.assign(this,{rarInspector,metadataSidecars,minimumFreeSpaceMiB,metadata,jobs,downloadRoot,libraryRoot,rootFolders,namingTemplate,inspect,extraFiles});this.busy=false;this.markInterrupted();}
  // A manual copy only runs inside a request. One still marked as copying when Magarr starts was cut short:
  // say so, and clear the staging file it left. The file can be imported again.
  markInterrupted(){
    let all;try{all=this.jobs?.all?.()||[];}catch{return;}
    for(const job of all){
      if(job?.protocol!=='manual'||job.state!=='importing')continue;
      job.state='attention';job.workerError='import-interrupted';this.jobs.save(job,'Magarr stopped during this copy; nothing was left in the library; original retained');
      if(typeof job.importDestination==='string'&&path.isAbsolute(job.importDestination))removeLeftoverStaging(path.dirname(job.importDestination)).catch(()=>{});
    }
  }
  async browse(directory='',{includeFiles=false,files=includeFiles?'documents':''}={}){
    try{
      directory=normalizeBrowseDirectory(directory);
      if(directory===computerPath)return await this.browseComputer();
      const located=await this.locateDirectory(directory);
      if(located.computer)return await this.browseComputer();
      if(located.unavailable)return located.unavailable;
      return await this.listDirectory(located,{files});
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
  async listDirectory(located,{files:kind=''}={}){
    const {directory,base,displayPath,relative}=located,parent=navigationParent(directory,base);
    let entries;
    try{entries=await readdir(directory,{withFileTypes:true});}catch{
      return {path:displayPath,current:directory,parent,directories:[],files:[],truncated:false,unavailable:'selected-folder'};
    }
    entries=entries.filter(entry=>!entry.name.includes('\0')&&!entry.isSymbolicLink()).sort((a,b)=>naturalOrder.compare(a.name,b.name));
    const folderEntries=entries.filter(entry=>entry.isDirectory()&&!isSpecialFolder(entry.name)),fileEntries=kind?entries.filter(entry=>entry.isFile()&&listedFile(entry.name,kind)):[];
    const truncated=folderEntries.length>maximumFolders||fileEntries.length>maximumFiles;
    // A relative browse stays inside the download root. An absolute browse may list any folder; it still only reads names.
    const child=async entry=>{const resolved=await listedChildPath(path.join(directory,entry.name));return !resolved||relative&&resolved!==base&&!isWithin(base,resolved)?null:resolved;};
    const [directories,files]=(await Promise.all([
      inParallel(folderEntries.slice(0,maximumFolders),async entry=>{const resolved=await child(entry);return resolved&&{name:entry.name,path:resolved,type:'folder'};}),
      inParallel(fileEntries.slice(0,maximumFiles),async entry=>{const resolved=await child(entry);if(!resolved)return null;try{return {name:entry.name,path:resolved,size:(await stat(resolved)).size};}catch{return null;}})
    ])).map(items=>items.filter(Boolean));
    return {path:displayPath,current:directory,parent,directories,files,truncated,unavailable:null};
  }
  // Shortcuts for the folder window: Magarr's own folders, then the user's when Magarr runs as that user.
  async places(){
    const wanted=[];
    if(this.rootFolders)try{for(const item of (await this.rootFolders.status()).items)wanted.push({name:path.basename(item.path)||item.path,path:item.path,kind:'folder'});}catch{/* The window works without shortcuts. */}
    if(this.downloadRoot)wanted.push({name:'Magarr downloads',path:path.resolve(this.downloadRoot),kind:'folder'});
    const service=runsAsService(),home=homedir();
    if(!service)for(const name of ['Desktop','Documents','Downloads'])wanted.push({name,path:path.join(home,name),kind:'folder'});
    const seen=new Set(),unique=wanted.filter(item=>{const key=path.resolve(item.path).toLowerCase();if(seen.has(key))return false;seen.add(key);return true;});
    const [checked,drives]=await Promise.all([inParallel(unique,async item=>{let timer;try{const info=await Promise.race([stat(item.path),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('slow')),2500);})]);return info.isDirectory()?item:null;}catch{return null;}finally{clearTimeout(timer);}}),process.platform==='win32'?listWindowsDrives():[]]);
    return {items:[...checked.filter(Boolean),...drives.map(drive=>({name:drive.name,path:drive.path,kind:drive.network?'network':'drive'}))],service};
  }
  // New folder in the folder window. It only ever adds one empty folder.
  async createFolder({parent,name}={}){
    if(typeof parent!=='string'||!path.isAbsolute(parent)||parent.length>4096||parent.includes('\0'))throw this.invalidDirectory();
    const clean=typeof name==='string'?name.trim():'';
    if(!clean||clean.length>200||/[<>:"/\\|?*\u0000-\u001f]/.test(clean)||/[. ]$/.test(clean)||/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(clean))throw problem(400,'invalid_folder_name','Invalid folder name');
    const target=path.join(parent,clean);
    try{await mkdir(target);}catch(error){
      if(error.code==='EEXIST')throw problem(409,'folder_exists','Folder already exists');
      if(error.code==='ENOENT')throw problem(404,'folder_parent_missing','Parent folder is missing');
      if(isFilesystemError(error)||error.code==='EROFS')throw problem(403,'folder_not_writable','Folder cannot be created');
      throw error;
    }
    return {path:target};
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
  // Every magazine file under a folder, in name order, one page at a time. A folder that is too deep or cannot
  // be read is counted and skipped; it never hides the files beside it.
  async inventory(relativeDirectory='',{offset=0,limit=200,maximumFiles=50000,maximumEntries=250000,maximumDepth=32,timeLimitMs=30000}={}){
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>500)throw problem(400,'invalid_inventory_page','Invalid inventory page');
    if(relativeDirectory===computerPath)return {items:[],truncated:false,unavailable:'selected-folder'};
    const located=await this.locateDirectory(relativeDirectory);
    if(located.computer)return {items:[],truncated:false,unavailable:'selected-folder'};
    if(located.unavailable)return {items:[],truncated:false,unavailable:located.unavailable.unavailable};
    const {directory,base,relative}=located,found=[],deadline=Date.now()+timeLimitMs;let visited=0,truncated=false,skippedFolders=0;
    const pending=[[directory,0]];
    while(pending.length&&!truncated){
      const [folder,depth]=pending.pop();
      let entries;try{entries=await readdir(folder,{withFileTypes:true});}catch{skippedFolders++;continue;}
      for(const entry of entries){
        if(++visited>maximumEntries||found.length>=maximumFiles||Date.now()>deadline){truncated=true;break;}
        if(entry.isSymbolicLink()||entry.name.includes('\0'))continue;
        if(entry.isDirectory()){
          if(isSpecialFolder(entry.name))continue;
          if(depth>=maximumDepth){skippedFolders++;continue;}
          const resolved=await listedChildPath(path.join(folder,entry.name));
          if(!resolved||relative&&base&&resolved!==base&&!isWithin(base,resolved)){skippedFolders++;continue;}
          pending.push([resolved,depth+1]);
        }else if(entry.isFile()&&supportedDocument(entry.name))found.push(path.join(folder,entry.name));
      }
    }
    const named=filename=>base&&(filename===base||isWithin(base,filename))?path.relative(base,filename):filename;
    const sorted=found.map(filename=>({filename,relativePath:named(filename)})).sort((a,b)=>naturalOrder.compare(a.relativePath,b.relativePath));
    const items=(await inParallel(sorted.slice(offset,offset+limit),async({filename,relativePath})=>{try{return {relativePath,size:(await stat(filename)).size,issueId:null,requiresMapping:true};}catch{return null;}})).filter(Boolean);
    return {items,truncated,total:sorted.length,offset,...(skippedFolders?{skippedFolders}:{})};
  }
  // Accepts an import at once. The copy runs after the answer is sent, one import at a time,
  // and the screen asks for its state with the ticket.
  start(input){
    if(!input||typeof input!=='object'||input.confirmed!==true)throw problem(400,'confirmation_required','Invalid manual import confirmation');
    if(typeof input.issueId!=='string'||!input.issueId||typeof input.relativePath!=='string'||!input.relativePath)throw problem(400,'invalid_manual_import_request','Invalid manual import request');
    this.tickets??=new Map();
    for(const [id,old] of this.tickets)if(this.tickets.size>200&&old.finishedAt)this.tickets.delete(id);
    const {background,...request}=input,ticket={id:randomUUID(),state:'waiting',phase:'waiting',size:null};
    this.tickets.set(ticket.id,ticket);
    this.accepted=(this.accepted||Promise.resolve()).then(async()=>{
      while(this.busy)await new Promise(resolve=>setTimeout(resolve,200));
      ticket.state='running';ticket.phase='checking';
      try{ticket.result=await this.import(request,{onPhase:step=>Object.assign(ticket,step)});ticket.state='imported';}
      catch(error){ticket.state='failed';ticket.error=error.message==='insufficient-library-space'?{status:507,code:'insufficient_library_space'}:error.status&&error.code?{status:error.status,code:error.code}:{status:500,code:'internal_error'};}
      finally{ticket.phase='done';ticket.finishedAt=Date.now();}
    });
    return this.ticket(ticket.id);
  }
  async ticket(id){
    const ticket=typeof id==='string'?this.tickets?.get(id):null;
    if(!ticket)throw problem(404,'import_ticket_not_found','Unknown import');
    return {id:ticket.id,state:ticket.state,phase:ticket.phase,size:ticket.size,result:ticket.result||null,error:ticket.error||null};
  }
  async import({issueId,relativePath,confirmed,previewId},{onPhase}={}){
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
          source,destination,libraryRoot:job.libraryRoot,inspect:this.inspect,onPhase});
        job.sidecars=await writeMetadataSidecars({enabled:this.metadataSidecars,libraryRoot:job.libraryRoot,
          publication:{...publication.document,id:publication.id},edition:edition.document,issue:{...issue.document,id:issue.id},imported:job.import});
        if(this.extraFiles?.enabled)job.extraFiles=await importExtraFiles({policy:this.extraFiles,sourcePath:job.import.source,destinationPath:job.import.destination});
        job.state='imported';
        delete job.workerError;
        this.jobs.save(job,'Manual document import verified; source untouched');
      }
      catch(error){job.state='attention';job.workerError=importFailureCode(error)||'manual-import-error';this.jobs.save(job,'Manual import needs review; source retained');throw error;}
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


