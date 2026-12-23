import {listDefaultFields,validateListDefaults} from './import-list-discovery.mjs';
import {importCatalogue,titleCatalogueFormat} from './catalogue-import.mjs';
import {privateJson} from './private-json.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
function validate(items){
 if(!Array.isArray(items)||items.length>20)throw fail(400,'invalid_import_lists');const ids=new Set();
 for(const item of items){if(!item||Object.keys(item).some(key=>!['id','name','url','enabled','autoImport','intervalMinutes','exclusions',...listDefaultFields].includes(key))||typeof item.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(item.id)||ids.has(item.id)||typeof item.name!=='string'||!item.name.trim()||item.name.length>100||typeof item.enabled!=='boolean'||typeof item.autoImport!=='boolean'||!Number.isInteger(item.intervalMinutes)||item.intervalMinutes<60||item.intervalMinutes>10080||!Array.isArray(item.exclusions)||item.exclusions.length>1000||item.exclusions.some(id=>typeof id!=='string'||!/^(publication|edition|issue|title):[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id))||typeof item.url!=='string'||item.url.length>2048)throw fail(400,'invalid_import_lists');let url;try{url=new URL(item.url);}catch{throw fail(400,'invalid_import_list_url');}if(url.protocol!=='https:'||url.username||url.password||url.hash)throw fail(400,'invalid_import_list_url');validateListDefaults(item);ids.add(item.id);}
}
function filtered(catalogue,exclusions){
 const excluded=new Set(exclusions),publications=catalogue.publications.filter(row=>!excluded.has('publication:'+row.id)),publicationIds=new Set(publications.map(row=>row.id)),editions=catalogue.editions.filter(row=>publicationIds.has(row.document.publicationId)&&!excluded.has('edition:'+row.id)),editionIds=new Set(editions.map(row=>row.id)),issues=catalogue.issues.filter(row=>editionIds.has(row.document.editionId)&&!excluded.has('issue:'+row.id)),usedEditions=new Set(issues.map(row=>row.document.editionId)),usedPublications=new Set(editions.filter(row=>usedEditions.has(row.id)).map(row=>row.document.publicationId));
 return {...catalogue,publications:publications.filter(row=>usedPublications.has(row.id)),editions:editions.filter(row=>usedEditions.has(row.id)),issues};
}
export class ImportLists{
 constructor({metadata,db,record={revision:0,items:[]},persist=async()=>{},fetcher=fetch,clock=Date.now,discovery=null,titles=null}){validate(record.items);if(!Number.isSafeInteger(record.revision)||record.revision<0)throw fail(400,'invalid_import_lists');Object.assign(this,{metadata,db,record,persist,fetcher,clock,discovery,titles});db.exec('CREATE TABLE IF NOT EXISTS import_list_cache(id TEXT PRIMARY KEY,document TEXT NOT NULL)');}
 cache(id){const row=this.db.prepare('SELECT document FROM import_list_cache WHERE id=?').get(id);const cached=row?JSON.parse(row.document):null;return cached?.revision===this.record.revision?cached:null;}
 store(id,document){this.db.prepare('INSERT INTO import_list_cache VALUES(?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(id,JSON.stringify({...document,revision:this.record.revision}));}
 status(){return {revision:this.record.revision,items:this.record.items.map(({url,...item})=>{const cached=this.cache(item.id);return {...item,endpointHost:new URL(url).host,configured:true,status:cached?.status||'not-checked',checkedAt:cached?.checkedAt||null,nextCheckAt:cached?.nextCheckAt||null,error:cached?.error||null,preview:cached?.preview||null,result:cached?.result||null};})};}
 async save({items,expectedRevision}){if(this.busy)throw fail(409,'import_lists_busy');if(expectedRevision!==this.record.revision)throw fail(409,'revision_conflict');if(!Array.isArray(items))throw fail(400,'invalid_import_lists');const resolved=items.map(({endpointHost,configured,status,checkedAt,nextCheckAt,error,preview,result,...item})=>({...item,url:item.url||this.record.items.find(old=>old.id===item.id)?.url}));validate(resolved);this.busy=true;try{const record={revision:this.record.revision+1,items:structuredClone(resolved)};await this.persist(record);this.record=record;this.db.exec('DELETE FROM import_list_cache');return this.status();}finally{this.busy=false;}}
 refresh(id){if(this.busy)return Promise.reject(fail(409,'import_lists_busy'));const item=this.record.items.find(row=>row.id===id);if(!item)return Promise.reject(fail(404,'import_list_missing'));if(this.cache(id)?.checkedAt>this.clock()-30000)return Promise.reject(fail(429,'import_list_rate_limited'));this.busy=true;this.running=this.run(item).finally(()=>{this.busy=false;this.running=null;});return this.running;}
 async run(item){const checkedAt=this.clock(),nextCheckAt=checkedAt+item.intervalMinutes*60000,failures=(this.cache(item.id)?.failures||0)+1;try{
  const response=await this.fetcher(item.url,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(120000)});if(!response.ok){await response.body?.cancel();throw fail(502,'import_list_http_'+response.status);}const original=JSON.parse((await readBoundedResponse(response,32*1024*1024)).toString('utf8'));if(original?.format===titleCatalogueFormat){
   if(!this.titles)throw fail(503,'title_catalogue_unavailable');
   // Search metadata only: nothing joins the library, so there is nothing to review.
   const loaded=await this.titles.loadTitles(original,{shouldContinue:()=>!this.stopped});
   this.store(item.id,{status:loaded.complete?'titles-loaded':'refresh-stopped',checkedAt,nextCheckAt:loaded.complete?nextCheckAt:checkedAt,result:{kind:'title-catalogue',imported:0,...loaded}});
   return this.status();
  }
  if(original?.format==='magarr-title-list'){
   if(!this.discovery)throw Error('Title discovery unavailable');
   const prepared=await this.discovery.prepare(item,original),preview=this.discovery.publicPreview(prepared);
   this.store(item.id,{status:'review-ready',checkedAt,nextCheckAt,prepared,preview});
   if(item.autoImport&&!this.stopped){const result=await this.discovery.apply(item,prepared,{confirmed:true,previewDigest:prepared.previewDigest,automatic:true,shouldContinue:()=>!this.stopped});this.store(item.id,{status:result.items.some(r=>r.state==='failed')?'add-needs-attention':result.imported?'imported':'review-ready',checkedAt,nextCheckAt,prepared,preview,result});}
   return this.status();
  }
  importCatalogue(this.metadata,{catalogue:original});
  const catalogue=filtered(original,item.exclusions);let preview=catalogue.issues.length?importCatalogue(this.metadata,{catalogue}):{additions:[],conflicts:[],unchanged:[],imported:0,requiresVerification:true};
  if(item.autoImport&&!this.stopped&&catalogue.issues.length&&!preview.conflicts.length)preview=importCatalogue(this.metadata,{catalogue,confirmed:true,previewDigest:preview.previewDigest});
  this.store(item.id,{status:preview.conflicts.length?'conflicts':preview.imported?'imported':'review-ready',checkedAt,nextCheckAt,catalogue,preview});
 }catch(error){
  // A short outage must not cost a whole week: try again after an hour, then less often, up to the chosen interval.
  this.store(item.id,{status:'refresh-failed',failures,checkedAt,nextCheckAt:Math.min(nextCheckAt,checkedAt+3600000*2**Math.min(failures-1,10)),error:/^(import_list|title_catalogue)_[a-z0-9_]{1,40}$/.test(error?.code)?error.code:null});}return this.status();}
 apply({id,previewDigest,confirmed,selectedItems}){if(this.busy)throw fail(409,'import_lists_busy');if(confirmed!==true||!this.record.items.some(item=>item.id===id))throw fail(400,'import_list_confirmation_required');const cached=this.cache(id);if(cached?.prepared)return this.applyTitles({id,previewDigest,confirmed,selectedItems},cached);if(!cached?.catalogue?.issues.length||cached.checkedAt+86400000<this.clock()||previewDigest!==cached.preview?.previewDigest)throw fail(409,'import_list_preview_expired');const preview=importCatalogue(this.metadata,{catalogue:cached.catalogue,confirmed:true,previewDigest});this.store(id,{...cached,preview,status:'imported'});return {imported:preview.imported,requiresVerification:true};}
 async applyTitles(input,cached){if(!this.discovery)throw fail(409,'title_discovery_unavailable');this.busy=true;this.running=(async()=>{const result=await this.discovery.apply(this.record.items.find(item=>item.id===input.id),cached.prepared,input);this.store(input.id,{...cached,result,status:result.items.some(r=>r.state==='failed')?'add-needs-attention':result.imported?'imported':'review-ready'});return result;})().finally(()=>{this.busy=false;this.running=null;});return this.running;}
 // A check planned beyond one interval was written before the clock was set back.
 due(row){const next=this.cache(row.id)?.nextCheckAt;return next===undefined||next<=this.clock()||next>this.clock()+row.intervalMinutes*60000;}
 start(){this.stopped=false;if(this.timer)return;this.timer=setInterval(()=>{if(this.busy)return;try{const item=this.record.items.find(row=>row.enabled&&this.due(row));if(item)this.refresh(item.id).catch(()=>{});}catch{/* unreadable now, asked again in a minute */}},60000);this.timer.unref();}
 async stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
 static async fromRoot(root,metadata,db){const file=privateJson(root,'import-lists.json');return new ImportLists({metadata,db,record:await file.read(),persist:record=>file.write(record)});}
}



