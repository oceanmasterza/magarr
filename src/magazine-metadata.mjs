import {editionCompletion,ownedIssueIds} from './metadata-completion.mjs';
import {DatabaseSync} from 'node:sqlite';
import {openReplaceable} from './store-recovery.mjs';
import {createHash} from 'node:crypto';
import {mkdir,lstat} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {PublisherIssues,magazineProviders,validatePublisherUrl} from './publisher-issues.mjs';
import {childRecords,validateMetadata} from './metadata-store.mjs';
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normal=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export class MagazineMetadata{
 constructor({filename=':memory:',metadata,clock=Date.now,fetcher=fetch,provider,jobs,metadataCache}={}){
  this.metadata=metadata;this.jobs=jobs;this.metadataCache=metadataCache;this.clock=clock;this.provider=provider||new PublisherIssues({fetcher,clock});this.busy=false;this.db=new DatabaseSync(filename);
  try{this.load();}catch(error){try{this.db.close();}catch{/* already closed */}throw error;}
 }
 load(){
  this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS magazine_state (id INTEGER PRIMARY KEY CHECK(id=1), document TEXT NOT NULL)');
  const row=this.db.prepare('SELECT document FROM magazine_state WHERE id=1').get();this.record=row?JSON.parse(row.document):{revision:0,settings:{enabled:false,intervalHours:24},mappings:[]};
  // Reuse a recent retained preview on first upgrade to the persistent cache.
  // Archive pages must not be mistaken for a current-issue response.
  if(this.metadataCache)for(const mapping of this.record.mappings){const retained=mapping.pending||mapping.lastAppliedPreview,key=JSON.stringify([mapping.provider,mapping.sourceUrl]);if(!retained||retained.source?.record!==mapping.sourceUrl||this.metadataCache.get('publisher-issues',key)!==undefined)continue;const remaining=this.metadataCache.status().settings.ttlHours-(this.clock()-Date.parse(retained.createdAt))/3600000;if(remaining>0)this.metadataCache.put('publisher-issues',key,{source:retained.source,verification:retained.verification,coverage:retained.coverage,issues:retained.issues.map(i=>({...i.document,sourceIssueId:i.sourceIssueId,sourceUrl:i.sourceUrl,onSaleDate:i.onSaleDate}))},{ttlHours:remaining});}
 }
 static async fromRoot({root,metadata,...options}){const directory=path.join(root,'runtime'),filename=path.join(directory,'magazine-metadata.sqlite');for(const f of [directory,filename])try{if((await lstat(f)).isSymbolicLink())throw fail('linked_metadata_store');}catch(e){if(e.code!=='ENOENT')throw e;}await mkdir(directory,{recursive:true});return openReplaceable(filename,target=>new MagazineMetadata({filename:target,metadata,...options}),{label:'Issue metadata'});}
 commit(record){record.revision=this.record.revision+1;this.db.prepare('INSERT INTO magazine_state(id,document) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(JSON.stringify(record));this.record=record;}
 guard(revision){if(this.busy)throw fail('metadata_sources_busy',409);if(revision!==this.record.revision)throw fail('revision_conflict',409);}
 status(){const record=structuredClone(this.record),owned=ownedIssueIds(this.jobs);record.mappings=record.mappings.map(m=>({...m,completion:editionCompletion(this.metadata,this.jobs,m.editionId,owned)}));return {...record,providers:magazineProviders,editions:this.metadata.list('edition').map(e=>({id:e.id,label:e.document.label,publicationTitle:this.metadata.get('publication',e.document.publicationId)?.document.title||''})),busy:this.busy};}
 save({expectedRevision,settings}={}){this.guard(expectedRevision);if(!settings||Object.keys(settings).some(k=>!['enabled','intervalHours'].includes(k))||typeof settings.enabled!=='boolean'||!Number.isInteger(settings.intervalHours)||settings.intervalHours<6||settings.intervalHours>168)throw fail('invalid_metadata_settings');const next=structuredClone(this.record);next.settings={...settings};this.commit(next);return this.status();}
 map({expectedRevision,editionId,provider,sourceUrl,confirmed,scheduled=false,autoApply=false,completed=false,followNewIssues=false}={}){
  this.guard(expectedRevision);if(confirmed!==true||typeof scheduled!=='boolean'||typeof autoApply!=='boolean'||typeof completed!=='boolean'||typeof followNewIssues!=='boolean'||!this.metadata.get('edition',editionId))throw fail('invalid_metadata_mapping');
  sourceUrl=validatePublisherUrl(provider,sourceUrl);const next=structuredClone(this.record),id='mapping-'+hash([editionId,provider]).slice(0,24),old=next.mappings.find(v=>v.id===id),same=old?.sourceUrl===sourceUrl;
  if(autoApply&&(!same||!old.reviewedAt||old.reviewedEditionFingerprint!==hash(this.metadata.get('edition',editionId))||!['new-scientist','national-geographic','history-extra','pocketmags'].includes(provider)))throw fail('metadata_initial_review_required',409);
  const mapping={...(same?old:{}),id,editionId,provider,sourceUrl,scheduled,autoApply,completed,followNewIssues,reviewedAt:same?old.reviewedAt||null:null,lastCheckedAt:same?old.lastCheckedAt||null:null,lastError:null,pending:same?old.pending||null:null};
  if(old)next.mappings[next.mappings.indexOf(old)]=mapping;else{if(next.mappings.length>=100)throw fail('metadata_mapping_limit');next.mappings.push(mapping);}this.commit(next);return this.status();
 }
 snapshot(mapping){const edition=this.metadata.get('edition',mapping.editionId);if(!edition)throw fail('metadata_edition_missing',409);const issues=childRecords(this.metadata,'issue',[mapping.editionId]);return {edition,issues,fingerprint:hash({edition,issues})};}
 build(mapping,result){
  const snapshot=this.snapshot(mapping),seen=new Set(),promoted=new Set(),period=value=>typeof value==='string'&&value.length>=7?value.slice(0,7):value||null;
  if(!Array.isArray(result.issues)||result.issues.length>500)throw fail('metadata_preview_invalid',502);
  const issues=result.issues.map(issue=>{
   if(!issue.sourceIssueId||!issue.sourceUrl||seen.has(issue.sourceIssueId))throw fail('metadata_preview_invalid',502);seen.add(issue.sourceIssueId);
   const id='source-'+hash([mapping.provider,mapping.sourceUrl,mapping.editionId,issue.sourceIssueId]).slice(0,40),document={editionId:mapping.editionId,number:issue.number||null,volume:null,coverDate:issue.coverDate||null,coverLabel:issue.coverLabel,datePrecision:issue.datePrecision,releaseDate:null,releaseDateStatus:'unknown',summary:'',kind:issue.kind,status:result.verification==='publisher-sourced'?'publisher-verified':'user-verified'};validateMetadata('issue',id,document);
   const existing=snapshot.issues.find(v=>v.id===id),duplicate=snapshot.issues.find(v=>v.document.kind===document.kind&&(normal(v.document.coverLabel)===normal(document.coverLabel)||(document.number&&v.document.number===document.number))),ambiguous=snapshot.issues.find(v=>document.coverDate&&v.document.coverDate===document.coverDate&&v.document.datePrecision===document.datePrecision&&v.document.kind===document.kind);
   // A forecast issue for the same period or number is the same issue, now known for real: it is updated in
   // place, keeping its id, so its monitor and wanted state carry over. Each forecast is promoted once.
   const forecast=!existing&&snapshot.issues.find(v=>v.document.status==='forecast'&&!promoted.has(v.id)&&v.document.kind===document.kind&&((document.coverDate&&v.document.coverDate&&period(v.document.coverDate)===period(document.coverDate))||(document.number&&v.document.number===document.number)));
   if(forecast){promoted.add(forecast.id);return {id:forecast.id,document,sourceIssueId:issue.sourceIssueId,sourceUrl:issue.sourceUrl,onSaleDate:issue.onSaleDate||null,action:'promote',existingId:forecast.id};}
   const agrees=duplicate&&['number','coverDate','datePrecision','kind'].every(k=>(duplicate.document[k]||null)===(document[k]||null));
   const action=existing?(hash(existing.document)===hash(document)?'existing':'conflict'):duplicate?(agrees?'existing':'conflict'):ambiguous?'conflict':'add';
   return {id,document,sourceIssueId:issue.sourceIssueId,sourceUrl:issue.sourceUrl,onSaleDate:issue.onSaleDate||null,action,existingId:existing?.id||duplicate?.id||ambiguous?.id||null};
  });
  const preview={mappingId:mapping.id,source:result.source,verification:result.verification,coverage:result.coverage,issues,catalogueFingerprint:snapshot.fingerprint,createdAt:new Date(this.clock()).toISOString(),requiresReview:true};preview.previewDigest=hash(preview);return preview;
 }
 async preview({mappingId}={}){
  if(this.stopping||this.busy)throw fail('metadata_sources_busy',409);const mapping=this.record.mappings.find(v=>v.id===mappingId);if(!mapping)throw fail('metadata_mapping_missing',404);if(mapping.completed||(!mapping.followNewIssues&&editionCompletion(this.metadata,this.jobs,mapping.editionId).complete)){const cached=mapping.pending||mapping.lastAppliedPreview;if(cached)return {...this.build(mapping,{source:cached.source,verification:cached.verification,coverage:cached.coverage,issues:cached.issues.map(i=>({...i.document,sourceIssueId:i.sourceIssueId,sourceUrl:i.sourceUrl}))}),revision:this.record.revision,completed:true,cached:true};throw fail('metadata_collection_completed',409);}this.busy=true;
  try{const result=await (this.metadataCache?this.metadataCache.wrap('publisher-issues',JSON.stringify([mapping.provider,mapping.sourceUrl]),()=>this.provider.preview(mapping)):this.provider.preview(mapping)),next=structuredClone(this.record),target=next.mappings.find(v=>v.id===mappingId),preview=this.build(mapping,result);target.pending=preview;target.lastCheckedAt=new Date(this.clock()).toISOString();target.lastError=null;this.commit(next);return {...structuredClone(preview),revision:this.record.revision};}
  catch(error){const next=structuredClone(this.record),target=next.mappings.find(v=>v.id===mappingId);target.lastCheckedAt=new Date(this.clock()).toISOString();target.lastError={code:error.code||'metadata_source_failed',at:target.lastCheckedAt};target.pending=null;this.commit(next);throw error;}
  finally{this.busy=false;}
 }
 async backfill({mappingId,kind='regular',restart=false,pageIndex}={}){
  if(this.stopping||this.busy)throw fail('metadata_sources_busy',409);
  if(!['regular','special'].includes(kind)||typeof restart!=='boolean')throw fail('invalid_archive_request');
  const mapping=this.record.mappings.find(m=>m.id===mappingId);if(!mapping)throw fail('metadata_mapping_missing',404);
  if(pageIndex===undefined&&(mapping.completed||(!mapping.followNewIssues&&editionCompletion(this.metadata,this.jobs,mapping.editionId).complete)))return {completed:true,skipped:'completed-collection',history:mapping.history?.[kind]||null};
  if(!this.metadataCache)throw fail('persistent_cache_required',503);
  const previous=mapping.history?.[kind],history=restart||!previous?{pages:[],seenIds:[],forceRefresh:restart,nextCursor:null,total:null,totalPages:null,sourceTraversalComplete:false,complete:false}:structuredClone(previous);
  if(pageIndex!==undefined&&(!Number.isInteger(pageIndex)||pageIndex<0||pageIndex>=history.pages.length))throw fail('invalid_archive_page');
  if(history.sourceTraversalComplete&&pageIndex===undefined)return {cached:true,history,revision:this.record.revision};
  this.busy=true;
  try{
   const key=pageIndex!==undefined?history.pages[pageIndex].key:JSON.stringify([mapping.provider,mapping.sourceUrl,kind,history.nextCursor]);
   const result=pageIndex!==undefined?this.metadataCache.get('issue-archive',key):await this.metadataCache.wrap('issue-archive',key,()=>this.provider.history(mapping,{kind,cursor:history.nextCursor}),{permanent:true,force:restart||history.forceRefresh});
   if(!result)throw fail('archive_cached_page_missing',409);
   if(pageIndex===undefined){
    if(result.page!==history.pages.length+1||history.pages.length&&((result.total??null)!==history.total||result.totalPages!==history.totalPages))throw fail('archive_inventory_changed_restart_required',409);
    const ids=result.issues.map(i=>i.sourceIssueId),seen=new Set(history.seenIds);if(ids.some(id=>seen.has(id))||new Set(ids).size!==ids.length)throw fail('archive_duplicate_or_shifted_page',409);
    if(history.seenIds.length+ids.length>12000||history.pages.length>=250)throw fail('archive_inventory_limit',409);
    history.seenIds.push(...ids);history.pages.push({key,page:result.page,count:ids.length,year:result.year});history.total=result.total??null;history.totalPages=result.totalPages;history.nextCursor=result.nextCursor;
    history.sourceTraversalComplete=!!result.pageExhausted&&history.pages.length===result.totalPages;
    history.complete=history.sourceTraversalComplete&&history.total!==null&&history.seenIds.length===history.total;
    if(history.sourceTraversalComplete&&history.total!==null&&!history.complete)throw fail('archive_inventory_count_mismatch',409);
   }
   const preview=this.build(mapping,result),next=structuredClone(this.record),target=next.mappings.find(m=>m.id===mappingId);target.history={...target.history,[kind]:history};target.pending=preview;target.lastError=null;this.commit(next);
   return {...preview,history,revision:this.record.revision};
  }finally{this.busy=false;}
 }
 apply({mappingId,expectedRevision,previewDigest,selectedIssueIds,confirmed}={}){
  this.guard(expectedRevision);const mapping=this.record.mappings.find(v=>v.id===mappingId),preview=mapping?.pending;
  if(confirmed!==true||!preview||preview.previewDigest!==previewDigest)throw fail('metadata_preview_changed',409);
  if(this.clock()-Date.parse(preview.createdAt)>24*3600000||this.snapshot(mapping).fingerprint!==preview.catalogueFingerprint)throw fail('metadata_preview_stale',409);
  if(!Array.isArray(selectedIssueIds)||selectedIssueIds.length>500||new Set(selectedIssueIds).size!==selectedIssueIds.length||(!selectedIssueIds.length&&(!preview.issues.length||preview.issues.some(v=>v.action!=='existing'))))throw fail('metadata_selection_required');
  const selected=selectedIssueIds.map(id=>preview.issues.find(v=>v.id===id));if(selected.some(v=>!v||!['add','promote'].includes(v.action)))throw fail('metadata_selection_invalid');
  const provenance={...preview.source,record:preview.source.record+'#review-'+preview.previewDigest,fields:['editionId','number','coverDate','coverLabel','datePrecision','kind']},adds=selected.filter(v=>v.action==='add'),promotions=selected.filter(v=>v.action==='promote');
  let imported=adds.length?this.metadata.insertBatch(adds.map(v=>({kind:'issue',id:v.id,document:v.document})),provenance):0;
  for(const v of promotions){const current=this.metadata.get('issue',v.id);if(!current||current.document.status!=='forecast')throw fail('metadata_preview_stale',409);this.metadata.refresh('issue',v.id,v.document,provenance,current.revision);imported++;}
  const next=structuredClone(this.record),target=next.mappings.find(v=>v.id===mappingId);target.reviewedAt=new Date(this.clock()).toISOString();target.reviewedEditionFingerprint=hash(this.metadata.get('edition',mapping.editionId));target.lastAppliedPreview=preview;target.pending=null;target.lastAppliedAt=target.reviewedAt;target.lastImported=imported;this.commit(next);return {imported,status:this.status()};
 }
 reviewInitialMapping({mappingId,issues,source,coverage}){
  this.guard(this.record.revision);const mapping=this.record.mappings.find(m=>m.id===mappingId);
  if(!mapping||mapping.provider!=='pocketmags'||source?.record!==mapping.sourceUrl||!Array.isArray(issues)||!issues.length)throw fail('initial_source_review_required',409);
  const result={source:{provider:mapping.provider,record:mapping.sourceUrl,retrievedAt:source.retrievedAt},verification:'retailer-supplied-unverified',issues,coverage};const preview=this.build(mapping,result);
  if(preview.issues.some(i=>i.action!=='existing'))throw fail('initial_source_catalogue_mismatch',409);
  const next=structuredClone(this.record),target=next.mappings.find(m=>m.id===mappingId);Object.assign(target,{reviewedAt:new Date(this.clock()).toISOString(),reviewedEditionFingerprint:hash(this.metadata.get('edition',mapping.editionId)),lastAppliedPreview:preview,pending:null,autoApply:true,scheduled:true,followNewIssues:true});
  this.commit(next);this.metadataCache?.put('publisher-issues',JSON.stringify([mapping.provider,mapping.sourceUrl]),result);return this.status();
 }
 async tick(){
  if(this.stopping||this.ticking||this.busy||!this.record.settings.enabled)return {refreshed:0};const owned=ownedIssueIds(this.jobs);this.ticking=true;let refreshed=0;
  try{for(const mapping of [...this.record.mappings]){
   if(!this.record.settings.enabled)break;if(mapping.completed||(!mapping.followNewIssues&&editionCompletion(this.metadata,this.jobs,mapping.editionId,owned).complete))continue;if(!mapping.scheduled||mapping.lastCheckedAt&&this.clock()-Date.parse(mapping.lastCheckedAt)<this.record.settings.intervalHours*3600000)continue;
   try{const preview=await this.preview({mappingId:mapping.id});refreshed++;const current=this.record.mappings.find(v=>v.id===mapping.id);if(current.autoApply&&current.reviewedAt&&current.reviewedEditionFingerprint===hash(this.metadata.get('edition',current.editionId))&&['new-scientist','national-geographic','history-extra','pocketmags'].includes(current.provider)&&(preview.verification==='publisher-sourced'||current.provider==='pocketmags'&&preview.verification==='retailer-supplied-unverified')&&!preview.issues.some(v=>v.action==='conflict')){const ids=preview.issues.filter(v=>v.action==='add'||v.action==='promote').map(v=>v.id);if(ids.length)this.apply({mappingId:mapping.id,expectedRevision:this.record.revision,previewDigest:preview.previewDigest,selectedIssueIds:ids,confirmed:true});}}
   catch(error){if(error.code==='metadata_source_rate_limited')break;}
   // One bounded provider request per tick; the next scheduled tick handles the next binding.
   break;
  }return {refreshed};}finally{this.ticking=false;}
 }
 start(){this.stopping=false;if(!this.timer)this.timer=setInterval(()=>{this.tick().catch(()=>{});},60000).unref();}
 async stop(){this.stopping=true;clearInterval(this.timer);this.timer=null;while(this.busy||this.ticking)await delay(10);}
 async close(){await this.stop();this.db.close();}
}

