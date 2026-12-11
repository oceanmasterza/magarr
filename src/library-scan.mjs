import {realpath,readdir,lstat,stat,open} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isWithin,sha256,sourceFile} from './importer.mjs';
import {inspectDocument,supportedDocument} from './document-inspection.mjs';
import {decideRescan} from './library-watch.mjs';

// A scan never changes an acquisition or a file. Missing/changed files are reported
// for explicit review, rather than causing replacement downloads automatically.
export class LibraryScan {
 constructor({jobs,libraryRoot,rootFolders,metadata,pdfinfo,rarInspector,inspect=file=>inspectDocument(file,pdfinfo,rarInspector),clock=Date.now,maximumEntries=10000}){
  Object.assign(this,{jobs,libraryRoot,rootFolders,metadata,inspect,clock,maximumEntries});this.db=jobs.db;
  this.publicationVerification=null;this.publicationVerifiedAt=new Map();
  this.db.exec('CREATE TABLE IF NOT EXISTS library_scan(id INTEGER PRIMARY KEY CHECK(id=1),document TEXT NOT NULL)');
  const previous=this.status();if(previous.state==='running')this.save({...previous,state:'interrupted',completedAt:this.clock()});
 }
 status(){const row=this.db.prepare('SELECT document FROM library_scan WHERE id=1').get();return row?JSON.parse(row.document):{state:'never-run',items:[],truncated:false};}
 verifyPublication({publicationId}={}){
  if(typeof publicationId!=='string'||!this.metadata?.get('publication',publicationId))throw Object.assign(Error('Unknown publication'),{status:400,code:'invalid_publication'});
  if(this.publicationVerification){if(this.publicationVerification.publicationId===publicationId)return this.publicationVerification.promise;throw Object.assign(Error('Publication verification busy'),{status:409,code:'verification_busy'});}
  if(this.publicationVerifiedAt.has(publicationId)&&this.clock()-this.publicationVerifiedAt.get(publicationId)<30000)throw Object.assign(Error('Publication verification rate limited'),{status:429,code:'verification_rate_limited'});
  const promise=this.verifyPublicationFiles(publicationId).finally(()=>{this.publicationVerification=null;this.publicationVerifiedAt.set(publicationId,this.clock());if(this.publicationVerifiedAt.size>1000)this.publicationVerifiedAt.delete(this.publicationVerifiedAt.keys().next().value);});this.publicationVerification={publicationId,promise};return promise;
 }
 async verifyPublicationFiles(publicationId){
  const startedAt=this.clock(),deadline=Date.now()+60000,editions=new Set(this.metadata.list('edition').filter(e=>e.document.publicationId===publicationId).map(e=>e.id)),issues=new Set(this.metadata.list('issue').filter(i=>editions.has(i.document.editionId)).map(i=>i.id)),jobs=this.jobs.all().filter(j=>j.state==='imported'&&issues.has(j.issueId)&&j.import?.destination),items=[],counts={verified:0,missing:0,changed:0,unreadable:0,skipped:0};let bytes=0,truncated=jobs.length>this.maximumEntries;
  for(const job of jobs.slice(0,this.maximumEntries)){
   const item={jobId:job.id,issueId:job.issueId,relativePath:null,status:'unreadable'};let handle;
   try{
    if(Date.now()>deadline){item.status='limit-skipped';truncated=true;continue;}
    const directory=job.libraryRoot||this.libraryRoot;if(this.rootFolders&&!this.rootFolders.containsRoot(directory)){item.status='outside-current-root';continue;}
    const configured=path.resolve(directory),filename=path.resolve(job.import.destination);if(!isWithin(configured,filename)){item.status='outside-current-root';continue;}
    // Check even ancestors above the configured root; realpath alone would silently follow a junction.
    let linked=false;for(let current=filename;;current=path.dirname(current)){if((await lstat(current)).isSymbolicLink()){linked=true;break;}if(path.dirname(current)===current)break;}
    if(linked){item.status='linked-path-skipped';continue;}
    const base=await realpath(configured),resolved=await realpath(filename);if(!isWithin(base,resolved)){item.status='outside-current-root';continue;}item.relativePath=path.relative(base,resolved);
    handle=await open(resolved,'r');const before=await handle.stat();if(!before.isFile()){item.status='not-file';continue;}
    if(before.size!==job.import.size){item.status='changed';continue;}
    if(before.size>2147483648||bytes+before.size>8589934592){item.status='limit-skipped';truncated=true;continue;}
    if(!/^[a-f0-9]{64}$/i.test(job.import.sha256||'')){item.status='checksum-unavailable';continue;}
    bytes+=before.size;const hash=createHash('sha256'),stream=handle.createReadStream({autoClose:false,signal:AbortSignal.timeout(Math.max(1,deadline-Date.now()))});for await(const chunk of stream)hash.update(chunk);const after=await handle.stat(),atPath=await lstat(resolved);item.status=atPath.isSymbolicLink()||atPath.ino!==before.ino||atPath.dev!==before.dev||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ino!==after.ino?'changed-during-scan':hash.digest('hex')===job.import.sha256.toLowerCase()?'verified':'changed';
   }catch(error){item.status=error.code==='ENOENT'?'missing':error.name==='AbortError'?'limit-skipped':'unreadable';if(item.status==='limit-skipped')truncated=true;}
   finally{await handle?.close().catch(()=>{});counts[item.status==='verified'?'verified':item.status==='missing'?'missing':item.status.startsWith('changed')?'changed':item.status==='unreadable'?'unreadable':'skipped']++;items.push(item);}
  }
  return {publicationId,state:truncated?'partial':'completed',startedAt,completedAt:this.clock(),counts,items,truncated,registeredFiles:jobs.length,bytesHashed:bytes};
 }
 async register({relativePath,issueId,confirmed,rootFolderId='configured-library'}){
  if(confirmed!==true||typeof relativePath!=='string'||relativePath.length>1000||!supportedDocument(relativePath)||!this.metadata?.get('issue',issueId))throw Error('Invalid library registration');if(this.registering)throw Object.assign(Error('Library registration busy'),{status:409,code:'library_registration_busy'});this.registering=true;
  try{const directory=this.rootFolders?await this.rootFolders.checked(this.rootFolders.selection(rootFolderId).path):this.libraryRoot;const source=await sourceFile(directory,relativePath),base=await realpath(directory);for(let current=path.resolve(base,relativePath);current!==base;current=path.dirname(current))if((await lstat(current)).isSymbolicLink())throw Error('Invalid linked library file');const before=await stat(source),inspection=await this.inspect(source),hash=await sha256(source),after=await stat(source);if(before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw Error('Library file changed during inspection');const id='library-'+createHash('sha256').update(JSON.stringify([issueId,source,hash])).digest('hex'),existing=this.jobs.get(id);if(existing)return {id,state:existing.state,existing:true};
   this.jobs.save({id,issueId,protocol:'library',state:'imported',title:this.metadata.get('issue',issueId).document.coverLabel,libraryRoot:base,createdAt:new Date(this.clock()).toISOString(),registrationOnly:true,import:{source,destination:source,size:after.size,sha256:hash,...inspection,registeredExisting:true}},'User verified issue identity; registered existing library file without changing it');return {id,state:'imported',existing:false};
  }finally{this.registering=false;}
 }
 save(value){this.db.prepare('INSERT INTO library_scan VALUES(1,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(JSON.stringify(value));return value;}
 request(trigger='manual'){if(!decideRescan({policy:this.libraryWatch||{},trigger}))return {...this.status(),skipped:true,reason:'rescan-policy'};if(this.running)return this.status();const previous=this.status();if(previous.completedAt&&this.clock()-previous.completedAt<30000)throw Object.assign(Error('Scan rate limited'),{status:429,code:'scan_rate_limited'});this.stopped=false;this.save({state:'running',startedAt:this.clock(),items:[],truncated:false});this.running=this.run().catch(()=>this.save({...this.status(),state:'failed',completedAt:this.clock(),error:'library-unavailable'})).finally(()=>{this.running=null;});return this.status();}
 async run(){
  if(!this.rootFolders)return this.save(await this.runRoot(this.libraryRoot));
  const items=[],startedAt=this.status().startedAt;let visited=0,truncated=false;
  for(const root of this.rootFolders.list()){if(this.stopped||visited>=this.maximumEntries){truncated=true;break;}try{const directory=await this.rootFolders.checked(root.path),result=await this.runRoot(directory,root.id,this.maximumEntries-visited);visited+=result.visited;truncated||=result.truncated;items.push(...result.items.map(item=>({...item,rootFolderId:root.id})));}catch{items.push({rootFolderId:root.id,status:'root-unavailable'});}}
  return this.save({state:this.stopped?'interrupted':'completed',startedAt,completedAt:this.clock(),truncated,visited,items:items.slice(0,this.maximumEntries),resultsTruncated:items.length>this.maximumEntries});
 }
 async runRoot(directory,rootFolderId='configured-library',maximumEntries=this.maximumEntries){
  const base=await realpath(directory),items=[],known=new Map(),incomplete=[],startedAt=this.status().startedAt;let visited=0,truncated=false;
  const key=value=>process.platform==='win32'?value.toLowerCase():value;
  for(const job of this.jobs.all().filter(job=>job.state==='imported'&&job.import?.destination)){
   const filename=path.resolve(job.import.destination);if(!isWithin(base,filename)){if(!this.rootFolders||rootFolderId==='configured-library'&&!this.rootFolders.list().some(root=>isWithin(root.path,filename)))items.push({jobId:job.id,issueId:job.issueId,status:'outside-current-root'});continue;}
   if(!known.has(key(filename)))known.set(key(filename),[]);known.get(key(filename)).push(job);
  }
  const scan=async(folder,depth=0)=>{
   if(depth>12){truncated=true;return;}
   let entries;try{entries=await readdir(folder,{withFileTypes:true});}catch{incomplete.push(folder);items.push({relativePath:path.relative(base,folder),status:'unreadable-directory'});return;}
   for(const entry of entries){
    if(this.stopped||this.clock()-startedAt>1800000||++visited>maximumEntries){truncated=true;return;}
    const filename=path.join(folder,entry.name),relativePath=path.relative(base,filename),records=known.get(key(filename))||[];known.delete(key(filename));
    try{
     const info=await lstat(filename),resolved=await realpath(filename);
     if(info.isSymbolicLink()||!isWithin(base,resolved)){incomplete.push(filename);items.push({relativePath,status:'linked-path-skipped'});continue;}
     if(info.isDirectory()){await scan(filename,depth+1);if(truncated)return;continue;}
     if(!info.isFile())continue;
     if(!records.length){if(/\.(pdf|epub|cbz|cbr)$/i.test(filename))items.push({relativePath,size:info.size,status:'untracked'});continue;}
     let digest=null;if(info.size<=2147483648&&records.some(record=>record.import.size===info.size))digest=await sha256(resolved);
     const after=await stat(resolved),stable=info.size===after.size&&info.mtimeMs===after.mtimeMs;
     for(const job of records)items.push({jobId:job.id,issueId:job.issueId,relativePath,size:info.size,status:!stable?'changed-during-scan':digest&&digest===job.import.sha256?'verified':'changed'});
    }catch{for(const job of records.length?records:[{}])items.push({jobId:job.id,issueId:job.issueId,relativePath,status:'unreadable'});}
   }
  };
  await scan(base);
  for(const records of known.values())for(const job of records)items.push({jobId:job.id,issueId:job.issueId,relativePath:path.relative(base,job.import.destination),status:truncated||incomplete.some(folder=>isWithin(folder,job.import.destination))?'not-scanned':'missing'});
  return {state:this.stopped?'interrupted':'completed',startedAt,completedAt:this.clock(),truncated,visited,items:items.slice(0,maximumEntries),resultsTruncated:items.length>maximumEntries};
 }
 async stop(){this.stopped=true;if(this.running)await this.running;}
}
