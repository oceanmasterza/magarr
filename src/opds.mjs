import path from 'node:path';
import {lstat,realpath,open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {privateJson} from './private-json.mjs';
import {isWithin} from './importer.mjs';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
const xml=value=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const mimeTypes={'.pdf':'application/pdf','.epub':'application/epub+zip','.cbz':'application/vnd.comicbook+zip','.cbr':'application/vnd.comicbook-rar'};
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(id);
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export class OpdsLibrary{
 constructor({metadata,jobs,libraryRoot,rootFolders,record={revision:0,enabled:false},persist=async()=>{}}){if(!Number.isSafeInteger(record.revision)||record.revision<0||typeof record.enabled!=='boolean')throw fail(400,'invalid_opds_settings');Object.assign(this,{metadata,jobs,libraryRoot,rootFolders,record,persist});this.opening=0;}
 static async fromRoot(root,options){const file=privateJson(root,'opds.json');return new OpdsLibrary({...options,record:await file.read(),persist:value=>file.write(value)});}
 status(){return {...this.record,authentication:'Existing Magarr session or Authorization: Bearer header. Tokens in URLs and HTTP Basic authentication are not supported.',readOnly:true};}
 async save({enabled,expectedRevision}){if(typeof enabled!=='boolean')throw fail(400,'invalid_opds_settings');if(this.saving||expectedRevision!==this.record.revision)throw fail(409,'opds_revision_conflict');this.saving=true;try{const record={enabled,revision:this.record.revision+1};await this.persist(record);this.record=record;return this.status();}finally{this.saving=false;}}
 entries(jobs=this.jobs.all()){return jobs.filter(job=>job.state==='imported'&&validId(job.id)&&job.issueId&&job.import?.destination&&job.import?.source&&!job.registrationOnly&&!job.import.registeredExisting&&path.resolve(job.import.destination)!==path.resolve(job.import.source)&&mimeTypes[path.extname(job.import.destination).toLowerCase()]&&Number.isSafeInteger(job.import.size)&&job.import.size>0&&job.import.size<=2147483648&&/^[a-f0-9]{64}$/.test(job.import.sha256||'')).sort((a,b)=>a.id.localeCompare(b.id));}
 catalogue({basePath='',page=1,limit=25}={}){
  if(!this.record.enabled)throw fail(404,'opds_disabled');if(typeof basePath!=='string'||basePath&&!/^\/[a-zA-Z0-9/_-]+$/.test(basePath)||basePath.includes('//')||!Number.isInteger(page)||page<1||page>10000||!Number.isInteger(limit)||limit<1||limit>100)throw fail(400,'invalid_opds_page');
  const rows=this.entries(),prefix=basePath.replace(/\/$/,''),url=p=>prefix+'/api/v1/opds?page='+p+'&limit='+limit,updated=rows.map(j=>j.createdAt).filter(d=>Number.isFinite(Date.parse(d))).sort().at(-1)||'1970-01-01T00:00:00.000Z';
  const links=[['self',page],['start',1],...(page>1?[['previous',page-1]]:[]),...(page*limit<rows.length?[['next',page+1]]:[])].map(([rel,p])=>'<link rel="'+rel+'" href="'+xml(url(p))+'" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>').join('');
  const entries=rows.slice((page-1)*limit,page*limit).map(job=>{const issue=this.metadata.get('issue',job.issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId),title=[publication?.document.title,edition?.document.label,issue?.document.coverLabel||job.title||job.issueId].filter(Boolean).join(' — '),mime=mimeTypes[path.extname(job.import.destination).toLowerCase()],date=Number.isFinite(Date.parse(job.createdAt))?new Date(job.createdAt).toISOString():'1970-01-01T00:00:00.000Z';return '<entry><id>urn:magarr:library:'+xml(job.id)+'</id><title>'+xml(title)+'</title><updated>'+date+'</updated><author><name>'+xml(publication?.document.publisher||'Unknown publisher')+'</name></author><summary type="text">'+xml(issue?.document.summary||publication?.document.summary||'Verified library copy')+'</summary><link rel="http://opds-spec.org/acquisition" type="'+mime+'" href="'+xml(prefix+'/api/v1/opds/files/'+encodeURIComponent(job.id))+'" length="'+job.import.size+'"/></entry>';}).join('');
  return '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><id>urn:magarr:library</id><title>Magarr magazine library</title><updated>'+new Date(updated).toISOString()+'</updated><author><name>Magarr</name></author><opensearch:totalResults>'+rows.length+'</opensearch:totalResults><opensearch:startIndex>'+((page-1)*limit+1)+'</opensearch:startIndex><opensearch:itemsPerPage>'+limit+'</opensearch:itemsPerPage>'+links+entries+'</feed>';
 }
 async openFile(id){
  if(!this.record.enabled)throw fail(404,'opds_disabled');if(!validId(id))throw fail(400,'invalid_opds_file');const stored=this.jobs.get?[this.jobs.get(id)].filter(Boolean):this.jobs.all(),job=this.entries(stored).find(j=>j.id===id);if(!job)throw fail(404,'opds_file_missing');if(this.opening>=2)throw fail(429,'opds_reader_busy');this.opening++;let handle,released=false;const release=()=>{if(!released){released=true;this.opening--;}};
  try{
   if(this.rootFolders&&job.libraryRoot&&!this.rootFolders.containsRoot(job.libraryRoot))throw fail(409,'opds_file_outside_library');const configured=path.resolve(this.rootFolders?(job.libraryRoot||this.libraryRoot):this.libraryRoot),base=await realpath(configured),target=path.resolve(job.import.destination);if(!isWithin(base,target))throw fail(409,'opds_file_outside_library');
   for(let current=configured;;current=path.dirname(current)){if((await lstat(current)).isSymbolicLink())throw fail(409,'opds_linked_file');if(path.dirname(current)===current)break;}
   for(let current=target;!samePath(current,base);current=path.dirname(current)){if((await lstat(current)).isSymbolicLink())throw fail(409,'opds_linked_file');if(path.dirname(current)===current)throw fail(409,'opds_file_outside_library');}
   if(!isWithin(base,await realpath(target)))throw fail(409,'opds_file_outside_library');
   handle=await open(target,'r');const before=await handle.stat();if(!before.isFile()||before.size!==job.import.size)throw fail(409,'opds_file_changed');
   const hash=createHash('sha256'),buffer=Buffer.allocUnsafe(1024*1024);let position=0;while(position<before.size){const {bytesRead}=await handle.read(buffer,0,Math.min(buffer.length,before.size-position),position);if(!bytesRead)throw fail(409,'opds_file_changed');hash.update(buffer.subarray(0,bytesRead));position+=bytesRead;}
   const after=await handle.stat();if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||hash.digest('hex')!==job.import.sha256)throw fail(409,'opds_file_changed');
   const extension=path.extname(target).toLowerCase(),stream=handle.createReadStream({start:0,end:before.size-1,autoClose:true});stream.once('close',release);stream.once('error',release);handle=null;
   return {stream,size:before.size,mime:mimeTypes[extension],filename:job.id+extension};
  }catch(error){await handle?.close().catch(()=>{});release();if(error.status)throw error;throw fail(404,'opds_file_unavailable');}
 }
}

