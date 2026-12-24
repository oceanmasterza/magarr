import {realpath,readdir,lstat,stat,open} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isWithin,sha256,sourceFile} from './importer.mjs';
import {inspectDocument,supportedDocument} from './document-inspection.mjs';
import {decideRescan} from './library-watch.mjs';
import {identifyFile} from './file-identity.mjs';
const exec=promisify(execFile);

// A scan never changes an acquisition or a file. Missing/changed files are reported
// for explicit review, rather than causing replacement downloads automatically.
export class LibraryScan {
 constructor({jobs,libraryRoot,rootFolders,metadata,pdfinfo,rarInspector,catalogue=null,readIdentity=null,inspect=file=>inspectDocument(file,pdfinfo,rarInspector),clock=Date.now,maximumEntries=10000}){
  Object.assign(this,{jobs,libraryRoot,rootFolders,metadata,pdfinfo,catalogue,readIdentity,inspect,clock,maximumEntries});this.db=jobs.db;this.identifying=false;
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
  if(confirmed!==true||typeof relativePath!=='string'||relativePath.length>1000||!supportedDocument(relativePath)||!this.metadata?.get('issue',issueId))throw Object.assign(Error('Invalid library registration'),{status:400,code:'invalid_library_registration'});if(this.registering)throw Object.assign(Error('Library registration busy'),{status:409,code:'library_registration_busy'});this.registering=true;
  try{const directory=this.rootFolders?await this.rootFolders.checked(this.rootFolders.selection(rootFolderId).path):this.libraryRoot;const source=await sourceFile(directory,relativePath).catch(error=>{throw error?.status?error:Object.assign(error,{status:['ENOENT','ENOTDIR'].includes(error?.code)?404:400,code:['ENOENT','ENOTDIR'].includes(error?.code)?'file_not_found':'invalid_library_registration'});}),base=await realpath(directory);for(let current=path.resolve(base,relativePath);current!==base;current=path.dirname(current))if((await lstat(current)).isSymbolicLink())throw Object.assign(Error('Invalid linked library file'),{status:409,code:'linked_library_path'});const before=await stat(source),inspection=await this.inspect(source),hash=await sha256(source),after=await stat(source);if(before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw Object.assign(Error('Library file changed during inspection'),{status:409,code:'library_file_changing'});const id='library-'+createHash('sha256').update(JSON.stringify([issueId,source,hash])).digest('hex'),existing=this.jobs.get(id);if(existing)return {id,state:existing.state,existing:true};
   this.jobs.save({id,issueId,protocol:'library',state:'imported',title:this.metadata.get('issue',issueId).document.coverLabel,libraryRoot:base,createdAt:new Date(this.clock()).toISOString(),registrationOnly:true,import:{source,destination:source,size:after.size,sha256:hash,...inspection,registeredExisting:true}},'User verified issue identity; registered existing library file without changing it');return {id,state:'imported',existing:false};
  }  finally{this.registering=false;}
 }
 identityIssues(){
  if(!this.metadata?.list)return [];
  let publications=[],editions=[],issues=[];
  try{publications=this.metadata.list('publication');editions=this.metadata.list('edition');issues=this.metadata.list('issue');}catch{return [];}
  const pubs=new Map(publications.map(item=>[item.id,item])),eds=new Map(editions.map(item=>[item.id,item])),pages=new Map();
  for(const job of this.jobs?.all?.()||[])if(job.state==='imported'&&job.issueId&&Number.isInteger(job.import?.pages))pages.set(job.issueId,job.import.pages);
  const isbnByKey=new Map();
  try{if(this.catalogue?.db)for(const row of this.catalogue.db.prepare(`SELECT i.isbn AS isbn, i.cover_date AS coverDate, t.title AS title FROM catalogue_issues i JOIN catalogue_titles t ON t.id=i.title_id WHERE i.isbn IS NOT NULL`).all())if(row.isbn&&row.title)isbnByKey.set(row.title+'\n'+(row.coverDate||''),row.isbn);}catch{/* ISBN evidence is optional */}
  return issues.flatMap(issue=>{const edition=eds.get(issue.document?.editionId),publication=edition&&pubs.get(edition.document?.publicationId);if(!publication?.document?.title)return [];return [{id:issue.id,publicationId:publication.id,publicationTitle:publication.document.title,aliases:publication.document.aliases||[],issn:edition.document.issn||null,issnL:edition.document.issnL||null,number:issue.document.number||null,coverDate:issue.document.coverDate||null,datePrecision:issue.document.datePrecision||null,pages:pages.get(issue.id)||null,isbn:isbnByKey.get(publication.document.title+'\n'+(issue.document.coverDate||''))||null}];});
 }
 async readPdfInfo(filename){
  if(this.readIdentity)return this.readIdentity(filename);
  if(!this.pdfinfo)throw Object.assign(Error('PDF inspection executable is not configured'),{status:400,code:'pdfinfo_unavailable'});
  const {stdout}=await exec(this.pdfinfo,[filename],{windowsHide:true,timeout:30000,maxBuffer:1024*1024});return stdout;
 }
 async identifyUntracked({limit=10,registerAccepted=false}={}){
  if(!Number.isInteger(limit)||limit<1||limit>25)throw Object.assign(Error('Invalid identify limit'),{status:400,code:'invalid_identify_limit'});
  if(this.identifying)throw Object.assign(Error('Identification already running'),{status:409,code:'identify_busy'});
  const current=this.status();if(current.state==='running')throw Object.assign(Error('Scan still running'),{status:409,code:'scan_running'});
  this.identifying=true;
  try{
   const issues=this.identityIssues(),pending=current.items.filter(item=>item.status==='untracked'&&!item.proposal),batch=pending.slice(0,limit),replacements=new Map();
   const counts={accepted:0,review:0,unknown:0,failed:0};
   for(const item of batch){
    let proposal;
    try{
     const directory=this.rootFolders?await this.rootFolders.checked(this.rootFolders.selection(item.rootFolderId||'configured-library').path):this.libraryRoot;
     const filename=await sourceFile(directory,item.relativePath),text=await this.readPdfInfo(filename),identified=identifyFile({name:item.relativePath,text,issues});
     proposal={decision:identified.decision,issueId:identified.issueId,reasons:identified.reasons,registered:false};
     if(identified.decision==='accept'&&registerAccepted){await this.register({relativePath:item.relativePath,rootFolderId:item.rootFolderId||'configured-library',issueId:identified.issueId,confirmed:true});proposal.registered=true;counts.accepted++;}
     else if(identified.decision==='review')counts.review++;
     else if(identified.decision==='accept')counts.review++;
     else counts.unknown++;
    }catch(error){proposal={decision:'review',issueId:null,reasons:[error.code||'unreadable'],registered:false};counts.failed++;counts.review++;}
    replacements.set(`${item.rootFolderId||''}|${item.relativePath}`,{...item,proposal,status:proposal.registered?'identified':item.status});
   }
   const items=current.items.map(item=>replacements.get(`${item.rootFolderId||''}|${item.relativePath}`)||item);
   this.save({...current,items});
   return {...counts,processed:batch.length,remaining:items.filter(item=>item.status==='untracked'&&!item.proposal).length};
  }finally{this.identifying=false;}
 }
 save(value){this.db.prepare('INSERT INTO library_scan VALUES(1,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(JSON.stringify(value));return value;}
 request(trigger='manual'){if(!decideRescan({policy:this.libraryWatch||{},trigger}))return {...this.status(),skipped:true,reason:'rescan-policy'};if(this.running)return this.status();const previous=this.status();if(previous.completedAt&&this.clock()-previous.completedAt<30000)throw Object.assign(Error('Scan rate limited'),{status:429,code:'scan_rate_limited'});this.stopped=false;this.save({state:'running',startedAt:this.clock(),items:[],truncated:false});this.running=this.run().catch(()=>this.save({...this.status(),state:'failed',completedAt:this.clock(),error:'library-unavailable'})).finally(()=>{this.running=null;});return this.status();}
 async run(){
  if(!this.rootFolders)return this.finish(await this.runRoot(this.libraryRoot));
  const items=[],startedAt=this.status().startedAt;let visited=0,truncated=false;
  for(const root of this.rootFolders.list()){if(this.stopped||visited>=this.maximumEntries){truncated=true;break;}try{const directory=await this.rootFolders.checked(root.path),result=await this.runRoot(directory,root.id,this.maximumEntries-visited);visited+=result.visited;truncated||=result.truncated;items.push(...result.items.map(item=>({...item,rootFolderId:root.id})));}catch{items.push({rootFolderId:root.id,status:'root-unavailable'});}}
  return this.finish({state:this.stopped?'interrupted':'completed',startedAt,completedAt:this.clock(),truncated,visited,items:items.slice(0,this.maximumEntries),resultsTruncated:items.length>this.maximumEntries});
 }
 // What Media Management does after a scan (library-files.mjs) is part of the scan: the result is saved once, with it.
 async finish(result){let followUp=null;if(this.afterScan)try{followUp=await this.afterScan(result);}catch{/* the scan result stands */}return this.save(followUp&&!followUp.skipped?{...result,followUp}:result);}
 async runRoot(directory,rootFolderId='configured-library',maximumEntries=this.maximumEntries){
  const base=await realpath(directory),items=[],known=new Map(),incomplete=[],startedAt=this.status().startedAt;let visited=0,truncated=false;
  const key=value=>process.platform==='win32'?value.toLowerCase():value;
  for(const job of this.jobs.all().filter(job=>job.state==='imported'&&job.import?.destination)){
   const filename=path.resolve(job.import.destination);if(!isWithin(base,filename)){const listed=this.rootFolders?.list()||[];if(listed.some(root=>isWithin(root.path,filename)))continue;if(!listed.length||listed[0].id===rootFolderId)items.push({jobId:job.id,issueId:job.issueId,status:'outside-current-root'});continue;}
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
