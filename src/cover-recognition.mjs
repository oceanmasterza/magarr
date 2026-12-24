import {IdentityStore} from './identity-store.mjs';
import {openReplaceable} from './store-recovery.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {isIP} from 'node:net';
import {createHash} from 'node:crypto';
import {privateJson} from './private-json.mjs';
import {metadataServerEndpoint} from './metadata-client.mjs';
import {gpuEndpoint,gpuRequest,barcodePass,readGpuCover,printedText,combineCover} from './gpu-cover.mjs';
const exec=promisify(execFile);
async function boundedJson(response,limit){const reader=response.body.getReader(),chunks=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;if((size+=value.length)>limit)throw Error('Recognition response exceeds limit');chunks.push(value);}}finally{await reader.cancel();}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
function modelProvenance(value){if(Array.isArray(value))return value.filter(x=>typeof x==='string').slice(0,10).map(x=>x.slice(0,200));const models={};for(const key of ['ocr','vision'])if(value?.[key]&&typeof value[key].name==='string')models[key]={name:value[key].name.slice(0,200),digest:/^(?:sha256:)?[a-f0-9]{64}$/i.test(value[key].digest||'')?value[key].digest:null};return models;}
export function validateCoverRecognitionSettings(value={}){
 const settings={enabled:value.enabled===true,automaticFallback:value.automaticFallback===true,endpoint:String(value.endpoint||'').trim(),token:String(value.token||''),allowInsecureLan:value.allowInsecureLan===true,checkImports:value.checkImports===true};
 if(settings.endpoint.replace(/\/$/,'')===gpuEndpoint)settings.endpoint=gpuEndpoint;
 if(settings.token.length>8192||/[\r\n]/.test(settings.token))throw Error('Invalid recognition token');
 if(settings.enabled&&!settings.endpoint)throw Error('Recognition endpoint is required');
 if(settings.endpoint&&settings.endpoint!==metadataServerEndpoint){const u=new URL(settings.endpoint);if(u.username||u.password||u.hash||u.search)throw Error('Invalid recognition endpoint');const h=u.hostname;const lan=h==='localhost'||h==='[::1]'||isIP(h)===4&&(/^127\./.test(h)||/^10\./.test(h)||/^192\.168\./.test(h)||/^172\.(1[6-9]|2\d|3[01])\./.test(h));if(u.protocol!=='https:'&&!(u.protocol==='http:'&&settings.allowInsecureLan&&lan))throw Error('Recognition requires HTTPS or explicitly allowed LAN HTTP');}
 return settings;
}
export async function renderCover(source,pdfinfo){
 if(path.extname(source).toLowerCase()!=='.pdf')throw Error('Cover recognition currently supports PDF files only');
 if(!pdfinfo)throw Error('PDF renderer is not configured');
 const dir=await mkdtemp(path.join(tmpdir(),'magarr-cover-'));
 try{const prefix=path.join(dir,'front'),binary=path.join(path.dirname(pdfinfo),process.platform==='win32'?'pdftoppm.exe':'pdftoppm');await exec(binary,['-f','1','-singlefile','-scale-to','1600','-jpeg',source,prefix],{windowsHide:true,timeout:30000,maxBuffer:1048576});const bytes=await readFile(prefix+'.jpg');if(bytes.length>6*1024**2)throw Error('Rendered cover is too large');return {bytes,mimeType:'image/jpeg'};}finally{await rm(dir,{recursive:true,force:true});}
}
export function normalizeCoverResult(raw){
 const result={evidence:(Array.isArray(raw.evidence)?raw.evidence:[raw.evidence]).filter(Boolean).slice(0,20).map(x=>String(x).slice(0,500)),models:modelProvenance(raw.models),modelDigest:/^(?:sha256:)?[a-f0-9]{64}$/i.test(raw.modelDigest||'')?raw.modelDigest:null};for(const key of ['publicationTitle','issueLabel','issueNumber','volume','language'])result[key]=String(raw[key]??'').slice(0,key==='evidence'?4000:300).trim();
 for(const key of ['coverDate','releaseDate']){const value=String(raw[key]??'');result[key]=/^(?:19|20)\d{2}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/.test(value)?value:'';if(result[key]?.length===10&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)result[key]='';}
 result.datePrecision=result.coverDate?(result.coverDate.length===4?'year':result.coverDate.length===7?'month':'day'):'unknown';result.confidence=Number.isFinite(raw.confidence)?Math.max(0,Math.min(1,raw.confidence)):0;result.warnings=Array.isArray(raw.warnings)?raw.warnings.slice(0,20).map(x=>String(x).slice(0,500)):[];return result;
}
// Answers that carry the cover's text and details, which are combined with local evidence here.
const readsCovers=endpoint=>endpoint===gpuEndpoint||endpoint===metadataServerEndpoint;
export class CoverRecognition{
 cache=new Map(); previews=new Map();
 active=0;waiters=[];
 async test(){if(this.settings.endpoint===metadataServerEndpoint){
  const status=await this.server?.status();
  if(!status?.reachable)throw Object.assign(Error('metadata_server_unreachable'),{status:503,code:'metadata_server_unreachable'});
  if(status.covers!=='ready')throw Object.assign(Error('cover_server_not_ready'),{status:503,code:'cover_server_not_ready'});
  return {ok:true,ready:true};
 }if(/:11440$/.test(this.settings.endpoint))throw Error('Select the GPU Hub address and provision the Magarr Covers backend key to migrate the old cover service');if(this.settings.endpoint===gpuEndpoint){
  return gpuRequest(this.root,'readiness');
 }const base=this.settings.endpoint.replace(/\/$/,'').replace(/\/v1\/recognize$/,'');if(!base)throw Error('Recognition endpoint is required');const response=await this.fetchImpl(base+'/health',{redirect:'error',signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error('Recognition health check returned HTTP '+response.status);const health=await boundedJson(response,16384);if(health?.status!=='ready')throw Error('Recognition service is not ready');return {ok:true,ready:true};}
 static async fromRoot({root,...options}){const file=privateJson(root,'cover-recognition.json');const record=await file.read();const identities=options.metadata?openReplaceable(path.join(root,'runtime','magazine-identities.sqlite'),target=>new IdentityStore(target),{label:'Cover recognition'}):null;
 if(identities)identities.syncLibrary(options.metadata);
 // A new installation uses the Magarr server when its build has one. A saved choice is always kept.
 const fresh=options.server?.available()?{enabled:true,automaticFallback:true,checkImports:true,endpoint:metadataServerEndpoint}:{};
 // The first cover service used port 11440 and is gone, so an upgrade moves its users to the Magarr server.
 const retired=Boolean(fresh.enabled)&&/:11440(?:\/|$)/.test(record?.endpoint||'');
 return new CoverRecognition({root,identities,...options,settings:retired?{...record,...fresh}:record||fresh,persist:record=>file.write(record)});}
 constructor({root,identities,server=null,metadata,manualImporter,pdfinfo,settings={},fetchImpl=fetch,renderer=renderCover,persist=async()=>{}}){Object.assign(this,{root,identities,server,metadata,manualImporter,pdfinfo,fetchImpl,renderer,persist});this.revision=settings.revision||0;this.configure(settings);}
 async save(input){if(this.saving||input.expectedRevision!==this.revision)throw Object.assign(Error('revision_conflict'),{status:409,code:'revision_conflict'});this.saving=true;try{const settings=validateCoverRecognitionSettings({...this.settings,...input,token:input.clearToken===true?'':input.token?input.token:this.settings.token}),revision=this.revision+1;await this.persist({...settings,revision});this.configure(settings);this.revision=revision;return this.status();}finally{this.saving=false;}}
 configure(settings){this.settings=validateCoverRecognitionSettings(settings);this.cache.clear();this.previews.clear();}
 status(){const {token,...settings}=this.settings;return {...settings,magarrServer:this.server?.available()===true,revision:this.revision,hasToken:Boolean(token),supportedFormats:['pdf']};}
 async recognize(input){if(this.active>=2){if(this.waiters.length>=20)throw Object.assign(Error('Recognition queue full'),{status:429});await new Promise(resolve=>this.waiters.push(resolve));}else this.active++;try{return await this.recognizeFile(input);}finally{const next=this.waiters.shift();if(next)next();else this.active--;}}
 // Only the first-page image leaves this PC. The document's own text and the library stay local.
 async readCover(source,filename,{bytes,mimeType,endpoint}){
  const read=endpoint===metadataServerEndpoint?this.server?this.server.identifyCover(bytes,mimeType).catch(error=>{throw Object.assign(Error(error.code||'cover_check_failed'),{status:503,code:error.code||'cover_check_failed'});}):Promise.reject(Object.assign(Error('metadata_server_unreachable'),{status:503,code:'metadata_server_unreachable'})):readGpuCover(this.root,bytes);
  const [raw,embedded,codes]=await Promise.all([read,printedText(source,this.pdfinfo),barcodePass(this.root,source,this.pdfinfo)]);
  raw.codes=[...new Set([...(raw.codes||[]),...codes])];
  const initial=combineCover(raw,filename,embedded,this.metadata?.list('publication'),this.metadata?.list('edition'));
  return {raw,proposal:this.identities?.suggest(initial,raw,embedded)||initial};
 }
 // For a file already in the library: the filename is withheld, because it holds the answer being checked.
 checksImports(){return this.settings.enabled&&this.settings.checkImports&&readsCovers(this.settings.endpoint);}
 async readImported(source){
  const {bytes,mimeType}=await this.renderer(source,this.pdfinfo);
  const {proposal}=await this.readCover(source,'.pdf',{bytes,mimeType,endpoint:this.settings.endpoint});
  return normalizeCoverResult(proposal);
 }
 async recognizeFile({relativePath}){
  const settings={...this.settings};if(!settings.enabled)throw Error('Cover recognition is disabled');
  if(/:11440$/.test(settings.endpoint))throw Error('Migrate the cover server setting to GPU Hub before analyzing covers');
  const source=await this.manualImporter.resolveManualSource(relativePath),before=await this.manualImporter.recognitionEvidence({relativePath});
  const cacheKey=readsCovers(settings.endpoint)?before.sha256+'|'+path.basename(source):before.sha256;
  const cached=this.cache.get(cacheKey);if(cached)return {...cached,cached:true};
  const {bytes,mimeType}=await this.renderer(source,this.pdfinfo);
  if(bytes.length>6*1024**2)throw Error('Rendered cover is too large');
  const after=await this.manualImporter.recognitionEvidence({relativePath});if(after.sha256!==before.sha256)throw Error('Document changed while rendering cover');
  if(readsCovers(settings.endpoint)){
   const {raw,proposal}=await this.readCover(source,path.basename(source),{bytes,mimeType,endpoint:settings.endpoint});
   const result={...normalizeCoverResult(proposal),issns:proposal.issns,references:proposal.references,referenceIssns:proposal.referenceIssns,hub:raw.hub,elapsedMs:raw.elapsedMs,imageSha256:createHash('sha256').update(bytes).digest('hex'),sourceSha256:before.sha256,preview:true};
   if(this.settings.endpoint===settings.endpoint){
    this.previews.set(before.sha256,bytes);
    this.cache.set(cacheKey,result);
    while(this.cache.size>40){const oldest=this.cache.keys().next().value;this.cache.delete(oldest);const hash=oldest.split('|')[0];if(![...this.cache.keys()].some(k=>k.startsWith(hash+'|')))this.previews.delete(hash);}
   }
   return {...result,cached:false};
  }
  const url=settings.endpoint.replace(/\/$/,'').replace(/\/v1\/recognize$/,'')+'/v1/recognize';
  const response=await this.fetchImpl(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(180000),headers:{'Content-Type':'application/json',...(settings.token?{Authorization:'Bearer '+settings.token}:{})},body:JSON.stringify({imageBase64:bytes.toString('base64'),mimeType})});
  if(!response.ok)throw Error('Cover recognition service returned HTTP '+response.status);
  const reader=response.body.getReader();let size=0;const chunks=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>262144)throw Error('Recognition response exceeds limit');chunks.push(value);}}finally{await reader.cancel();}
  const result={...normalizeCoverResult(JSON.parse(Buffer.concat(chunks).toString('utf8'))),imageSha256:createHash('sha256').update(bytes).digest('hex'),sourceSha256:before.sha256};if(settings.endpoint===this.settings.endpoint&&settings.token===this.settings.token)this.cache.set(before.sha256,result);while(this.cache.size>100)this.cache.delete(this.cache.keys().next().value);return {...result,cached:false};
 }
}
