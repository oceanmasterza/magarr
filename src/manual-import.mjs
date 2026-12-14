import {writeMetadataSidecars} from './metadata-sidecars.mjs';
import {importExtraFiles} from './extra-file-import.mjs';
import {inspectDocument,supportedDocument,documentFormat} from './document-inspection.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {sourceFile,sha256,assertSeparateCopy,verifiedCopy,isWithin} from './importer.mjs';
import {previewPath} from './matcher.mjs';
import {readdir,realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {createReadStream} from 'node:fs';
async function previewHash(filename){const hash=createHash('sha256');let bytes=0;const stream=createReadStream(filename),timer=setTimeout(()=>stream.destroy(new Error('Manual preview hashing timed out')),60000);timer.unref();try{for await(const part of stream){bytes+=part.length;if(bytes>2*1024**3)throw new Error('Manual preview exceeds 2 GiB file limit');hash.update(part);}return hash.digest('hex');}finally{clearTimeout(timer);stream.destroy();}}
export class ManualImporter {
  previews=new Map();
  async preview({issueId,relativePath}){
    if(this.busy)throw Object.assign(new Error('import_busy'),{status:409,code:'import_busy'});
    this.busy=true;
    try{
      const plan=await this.previewPlan(issueId,relativePath),blockers=[];
      let inspection={};try{inspection=await this.inspect(plan.source);}catch{blockers.push('Document inspection failed; check the document and configured inspector.');}
      if(await previewHash(plan.source)!==plan.sha256)throw new Error('Preview source changed; inspect again');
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
    if(typeof relativePath!=='string'||relativePath.length>1000||!supportedDocument(relativePath))throw new Error('Invalid document relative path');
    const issue=this.metadata.get('issue',issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);
    if(!publication)throw new Error('Invalid catalogue issue');
    const source=await sourceFile(this.downloadRoot,relativePath),size=(await stat(source)).size;
    if(size>2*1024**3)throw new Error('Manual preview exceeds 2 GiB file limit');
    const hash=await previewHash(source),id='manual-'+createHash('sha256').update(JSON.stringify([issueId,hash])).digest('hex'),existing=this.jobs.get(id);
    const libraryRoot=existing?.libraryRoot||(this.rootFolders?await this.rootFolders.resolvePublication(publication.id):this.libraryRoot);
    const destination=existing?.importDestination||previewPath(libraryRoot,publication.document.title,{...issue.document,id:issue.id+'-'+hash,edition:edition.document.label},documentFormat(source),this.namingTemplate);
    return {issueId,relativePath,source,size,sha256:hash,libraryRoot,destination,metadataSignature:createHash('sha256').update(JSON.stringify([issue,edition,publication])).digest('hex')};
  }
  constructor({metadata,jobs,downloadRoot,libraryRoot,rootFolders,pdfinfo,rarInspector=null,minimumFreeSpaceMiB=1024,metadataSidecars=false,namingTemplate=null,inspect=file=>inspectDocument(file,pdfinfo,rarInspector),extraFiles=null}){Object.assign(this,{rarInspector,metadataSidecars,minimumFreeSpaceMiB,metadata,jobs,downloadRoot,libraryRoot,rootFolders,namingTemplate,inspect,extraFiles});this.busy=false;}
  async inventory(relativeDirectory=''){
    if(typeof relativeDirectory!=='string'||relativeDirectory.length>1000||path.isAbsolute(relativeDirectory)||relativeDirectory.split(/[\\/]/).some(p=>p==='..'||p==='.'||p.includes(':')))throw new Error('Invalid pack directory');
    let base,directory;
    try{base=await realpath(this.downloadRoot);}catch(error){
      if(error.code==='ENOENT')return {items:[],truncated:false,unavailable:'download-root'};
      throw error;
    }
    try{directory=await realpath(path.resolve(base,relativeDirectory));}catch(error){
      if(error.code==='ENOENT')return {items:[],truncated:false,unavailable:'selected-folder'};
      throw error;
    }
    if(directory!==base&&!isWithin(base,directory))throw new Error('Invalid pack directory outside download root');
    const items=[];let visited=0,truncated=false;
    const scan=async(folder,depth)=>{
      if(depth>6){truncated=true;return;}
      for(const entry of await readdir(folder,{withFileTypes:true})){
        if(++visited>1000||items.length>=200){truncated=true;return;}
        if(entry.isSymbolicLink())continue;
        const filename=await realpath(path.join(folder,entry.name));if(!isWithin(base,filename))continue;
        if(entry.isDirectory())await scan(filename,depth+1);
        else if(entry.isFile()&&supportedDocument(entry.name))items.push({relativePath:path.relative(base,filename),size:(await stat(filename)).size,issueId:null,requiresMapping:true});
        if(truncated)return;
      }
    };
    await scan(directory,0);return {items:items.sort((a,b)=>a.relativePath.localeCompare(b.relativePath)),truncated};
  }
  async import({issueId,relativePath,confirmed,previewId}){
    if(confirmed!==true)throw new Error('Invalid manual import confirmation');
    if(this.busy)throw Object.assign(new Error('import_busy'),{status:409,code:'import_busy'});
    this.busy=true;
    try{
      let reviewed;
      if(previewId!==undefined){
        reviewed=this.previews.get(previewId);
        if(!reviewed||reviewed.expiresAt<=Date.now()||reviewed.issueId!==issueId||reviewed.relativePath!==relativePath)throw new Error('Manual preview expired or mapping changed; inspect again');
        const current=await this.previewPlan(issueId,relativePath);
        if(['sha256','metadataSignature','source','destination','libraryRoot','size'].some(key=>current[key]!==reviewed[key]))throw new Error('Manual preview changed; inspect again');
      }
      if(typeof relativePath!=='string'||relativePath.length>1000||!supportedDocument(relativePath))throw new Error('Invalid document relative path');
      const issue=this.metadata.get('issue',issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);
      if(!publication)throw new Error('Invalid catalogue issue');
      const source=await sourceFile(this.downloadRoot,relativePath),hash=await sha256(source);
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


