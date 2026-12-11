import {inspectZip,validateArchiveImage} from './document-inspection.mjs';
import {inspectRar} from './rar-inspection.mjs';
import {mkdir,readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {SourceCovers,sourceCoverUrl} from './source-covers.mjs';
export class Covers{
 constructor({root,metadata,jobs,pdfinfo,rarInspector,sourceCovers,magazineMetadata,metadataCache}){Object.assign(this,{root,metadata,jobs,pdfinfo,rarInspector,magazineMetadata,metadataCache});this.pending=new Map();this.sourceCovers=sourceCovers||new SourceCovers({root});}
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
  const job=this.jobs.all().filter(j=>j.state==='imported'&&j.import?.destination&&/^[a-f0-9]{64}$/.test(j.import.sha256)).reverse().find(j=>{const i=this.metadata.get('issue',j.issueId),e=i&&this.metadata.get('edition',i.document.editionId);return e?.document.publicationId===publicationId;});
  if(!job)return this.sourceForPublication(publicationId);const key=job.import.sha256;
  if(this.pending.has(key)){try{return await this.pending.get(key)||await this.sourceForPublication(publicationId);}catch{return this.sourceForPublication(publicationId);}}
  const promise=(async()=>{const dir=path.join(this.root,'runtime','covers');await mkdir(dir,{recursive:true});const prefix=path.join(dir,key),file=prefix+'.png';try{return await readFile(file);}catch(e){if(e.code!=='ENOENT')throw e;}
   const format=path.extname(job.import.destination).slice(1).toLowerCase();if(format!=='pdf'){const result=format==='cbr'?await inspectRar(job.import.destination,this.rarInspector,validateArchiveImage,{includeCover:true}):await inspectZip(job.import.destination,format,{includeCover:true});return result.cover||null;}if(!this.pdfinfo)return null;
   await promisify(execFile)(path.join(path.dirname(this.pdfinfo),process.platform==='win32'?'pdftoppm.exe':'pdftoppm'),['-f','1','-singlefile','-scale-to','500','-png',job.import.destination,prefix],{timeout:30000,windowsHide:true,maxBuffer:1048576});return readFile(file);
  })();this.pending.set(key,promise);try{return await promise||await this.sourceForPublication(publicationId);}catch{return this.sourceForPublication(publicationId);}finally{this.pending.delete(key);}
 }
}
