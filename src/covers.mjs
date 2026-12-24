import {inspectZip,validateArchiveImage} from './document-inspection.mjs';
import {inspectRar} from './rar-inspection.mjs';
import {mkdir,readdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import path from 'node:path';
import {SourceCovers,sourceCoverUrl} from './source-covers.mjs';
import {RowChanges} from './text-index.mjs';
const usable=job=>job.state==='imported'&&job.import?.destination&&/^[a-f0-9]{64}$/.test(job.import.sha256);
// The library screen asks for every cover at once. This remembers which file is the newest of each publication
// and follows changed jobs and records, instead of reading every job again for each cover.
class ImportedFiles{
 constructor(metadata,jobs){
  Object.assign(this,{metadata,jobs,files:new Map(),publications:new Map()});this.jobChanges=new RowChanges(jobs.db,'jobs');this.recordChanges=new RowChanges(metadata.db,'records');
  const columns="SELECT rowid AS row,updated_at AS at,document FROM jobs WHERE CASE WHEN json_valid(document) THEN json_extract(document,'$.state') END='imported'";this.all=jobs.db.prepare(columns);this.one=jobs.db.prepare(columns+' AND rowid=?');this.record=metadata.db.prepare('SELECT kind,id FROM records WHERE rowid=?');
 }
 put({row,at,document}){const job=JSON.parse(document);if(usable(job))this.files.set(row,{row,at,issueId:job.issueId,destination:job.import.destination,sha256:job.import.sha256});}
 refresh(){
  const jobs=this.jobChanges.take(),records=this.recordChanges.take();if(jobs?.length===0&&records?.length===0)return;
  this.newest=null;
  try{
   if(!jobs){this.files.clear();for(const row of this.all.iterate())this.put(row);}
   else for(const id of jobs){this.files.delete(id);const row=this.one.get(id);if(row)this.put(row);}
   // An issue keeps its publication unless that issue or any edition changed.
   for(const id of records||[null]){const record=id===null?null:this.record.get(id);if(record?.kind==='issue')this.publications.delete(record.id);else if(record?.kind!=='publication')this.publications.clear();}
  }catch(error){this.jobChanges.reset();this.recordChanges.reset();throw error;}
 }
 publicationOf(issueId){if(typeof issueId!=='string')return null;if(!this.publications.has(issueId)){const issue=this.metadata.get('issue',issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId);this.publications.set(issueId,edition?.document.publicationId);}return this.publications.get(issueId);}
 get(publicationId){
  this.refresh();
  if(!this.newest){const newest=new Map();for(const file of this.files.values()){const id=this.publicationOf(file.issueId),best=newest.get(id);if(!best||file.at>best.at||file.at===best.at&&file.row>best.row)newest.set(id,file);}this.newest=newest;}
  return this.newest.get(publicationId)||null;
 }
}
const png=Buffer.from([137,80,78,71,13,10,26,10]);
// An interrupted render of an earlier version could leave an empty file or half a picture behind.
const incomplete=bytes=>!bytes.length||bytes.subarray(0,8).equals(png)&&bytes.lastIndexOf('IEND')<bytes.length-12;
const renderLimit=2,retryAfter=300000;
export class Covers{
 constructor({root,metadata,jobs,pdfinfo,rarInspector,sourceCovers,magazineMetadata,metadataCache,run=promisify(execFile)}){Object.assign(this,{root,metadata,jobs,pdfinfo,rarInspector,magazineMetadata,metadataCache,run});this.pending=new Map();this.failures=new Map();this.rendering=0;this.waiting=[];this.sourceCovers=sourceCovers||new SourceCovers({root});}
 register(publicationId,url){return this.sourceCovers.register(publicationId,url);}
 source(url){return this.sourceCovers.source(url);}
 async sourceForPublication(publicationId){
  const existing=await this.sourceCovers.get(publicationId);if(existing)return existing;
  if(!this.magazineMetadata||!this.metadataCache)return null;
  const mappings=this.magazineMetadata.status().mappings.filter(m=>m.provider==='pocketmags'&&this.metadata.get('edition',m.editionId)?.document.publicationId===publicationId);
  const urls=new Set();for(const mapping of mappings){const cached=this.metadataCache.get('pocketmags-issue',mapping.sourceUrl);try{if(cached?.latestIssue?.sourceUrl===mapping.sourceUrl)urls.add(sourceCoverUrl(cached.latestIssue.imageUrl));}catch{}}
  // Do not arbitrarily choose between different language/market editions.
  if(urls.size!==1)return null;const url=[...urls][0];await this.register(publicationId,url);return this.source(url);
 }
 async get(publicationId){
  if(!this.metadata.get('publication',publicationId))return null;
  const file=this.importedFile(publicationId);
  const own=file&&await this.fileCover(file).catch(()=>null);
  return own||this.sourceForPublication(publicationId);
 }
 // The magazines that have a cover to ask for: an imported file, a cover remembered from the source, or a source that
 // supplies one. Nothing is rendered or fetched, so a page can leave the others on their placeholder without a request.
 async known(){
  const stored=new Set(await readdir(path.join(this.root,'runtime','covers')).catch(()=>[]));
  const mapped=new Set((this.magazineMetadata?.status?.().mappings||[]).filter(mapping=>mapping.provider==='pocketmags').map(mapping=>this.metadata.get('edition',mapping.editionId)?.document.publicationId));
  return this.metadata.list('publication').map(publication=>publication.id).filter(id=>this.importedFile(id)||mapped.has(id)||stored.has('publication-'+createHash('sha256').update(id).digest('hex')+'.json'));
 }
 importedFile(publicationId){
  if(this.jobs.db&&this.metadata.db)return (this.files??=new ImportedFiles(this.metadata,this.jobs)).get(publicationId);
  return this.jobs.all().filter(usable).reverse().find(j=>{const i=this.metadata.get('issue',j.issueId),e=i&&this.metadata.get('edition',i.document.editionId);return e?.document.publicationId===publicationId;})?.import||null;
 }
 // Requests for the same file share one render. A file that has no readable cover is tried again after five minutes.
 fileCover({sha256:key,destination}){
  if(this.pending.has(key))return this.pending.get(key);
  const promise=this.readCover(key,destination).finally(()=>this.pending.delete(key));this.pending.set(key,promise);return promise;
 }
 async readCover(key,destination){
  const dir=path.join(this.root,'runtime','covers'),file=path.join(dir,key+'.png');
  try{const bytes=await readFile(file);if(!incomplete(bytes))return bytes;}catch(e){if(e.code!=='ENOENT')throw e;}
  const failure=key+'\n'+destination;if((this.failures.get(failure)||0)>Date.now())return null;
  // Rendering starts a program and an archive is unpacked in memory, so only a few run at a time.
  while(this.rendering>=renderLimit)await new Promise(resolve=>this.waiting.push(resolve));
  this.rendering++;let bytes=null,stored=true;const partial=path.join(dir,key+'.tmp-'+randomUUID());
  try{
   await mkdir(dir,{recursive:true});const format=path.extname(destination).slice(1).toLowerCase();
   if(format==='pdf'){
    if(!this.pdfinfo)return null;
    await this.run(path.join(path.dirname(this.pdfinfo),process.platform==='win32'?'pdftoppm.exe':'pdftoppm'),['-f','1','-singlefile','-scale-to','500','-png',destination,partial],{timeout:30000,windowsHide:true,maxBuffer:1048576});
    bytes=await readFile(partial+'.png');if(incomplete(bytes))bytes=null;
   }else{
    bytes=(format==='cbr'?await inspectRar(destination,this.rarInspector,validateArchiveImage,{includeCover:true}):await inspectZip(destination,format,{includeCover:true})).cover||null;
    // The cover inside an archive is kept as well: finding it means checking the whole archive.
    if(bytes)stored=await writeFile(partial+'.png',bytes,{flag:'wx'}).then(()=>true,()=>false);
   }
   if(bytes&&stored)await rename(partial+'.png',file).catch(()=>{});
   return bytes;
  }finally{
   if(!bytes){this.failures.set(failure,Date.now()+retryAfter);if(this.failures.size>1000)this.failures.delete(this.failures.keys().next().value);}
   await rm(partial+'.png',{force:true}).catch(()=>{});this.rendering--;this.waiting.shift()?.();
  }
 }
}
