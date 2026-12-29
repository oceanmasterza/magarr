import {randomUUID,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openReplaceable} from './store-recovery.mjs';
import {mkdir,lstat} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {childRecords} from './metadata-store.mjs';
import {coverDate} from './publisher-issues.mjs';
import {candidateSnapshot} from './magazine-add.mjs';

// Adding a magazine answers as soon as the magazine is in the catalogue. Everything that can be slow (the library
// folder, the retailer's issue list, the metadata source, monitoring, the cover, the first search) is a saved,
// resumable operation that a single background runner works through, one magazine after another.
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const clean=(value,max=200)=>typeof value==='string'?value.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max):'';
const normal=value=>clean(value,300).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
// The wait before each further attempt of a stage that failed. After the last one the magazine is left for Retry.
export const retryDelaysMs=[2000,10000,60000,300000,1800000,7200000,21600000];
// Another change was being saved at the same moment: asked again shortly, without counting as a failure.
const busyCodes=new Set(['root_folders_busy','revision_conflict','metadata_sources_busy']);
// The source's own answer rules this step out; repeating it cannot help.
const settledCodes=new Set(['metadata_mapping_limit','initial_source_review_required','initial_source_catalogue_mismatch','invalid_source_cover','invalid_metadata_mapping','invalid_publication_source_url','metadata_preview_invalid','metadata_selection_required']);
const optionKeys=['editionOptionId','rootFolderId','profileId','monitorMode','protocol','searchOnAdd','enableMetadataRefresh'];
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const stageNames=['catalogue','tags','root-folder','details','issues','monitoring','source','cover','search'];

export class MagazineAddWorkflow{
 constructor({drafts,metadata,monitors,profiles,jobs,magazineMetadata,rootFolders,covers,tags,filename=':memory:',clock=Date.now,retryDelays=retryDelaysMs,markAfter=2,busyDelayMs=300,pendingLimit=5000,sourceRestMs=15000}){
  Object.assign(this,{drafts,metadata,monitors,profiles,jobs,magazineMetadata,rootFolders,covers,tags,clock,retryDelays,markAfter,busyDelayMs,pendingLimit,sourceRestMs});
  this.db=new DatabaseSync(filename);
  try{
  // A commit that waits for the disk stops the whole server while it waits. Only accepting an addition does that
  // (saveAccepted); the progress marks after it are repeatable steps, so losing the last of them in a power cut
  // only repeats a step.
  this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS add_operations(id TEXT PRIMARY KEY, document TEXT NOT NULL); CREATE TABLE IF NOT EXISTS add_batches(id TEXT PRIMARY KEY, document TEXT NOT NULL)');
  this.putOperation=this.db.prepare('INSERT INTO add_operations VALUES(?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document');
  this.putBatch=this.db.prepare('INSERT INTO add_batches VALUES(?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document');
  this.operations=new Map();this.pending=new Set();
  for(const row of this.db.prepare('SELECT id,document FROM add_operations').all()){
   let operation;try{operation=JSON.parse(row.document);}catch{continue;}
   // An addition saved by an earlier version: its catalogue step also stored the issues, and its monitoring step did both halves.
   if(!operation.done&&operation.version!==2){operation.earlier=true;operation.issuesInserted=!!operation.inserted;operation.configured=operation.reconciled=!!operation.monitored;operation.version=2;}
   this.operations.set(row.id,operation);if(!operation.done)this.pending.add(row.id);
  }
  this.batches=new Map();
  for(const row of this.db.prepare('SELECT id,document FROM add_batches').all()){try{this.batches.set(row.id,JSON.parse(row.document));}catch{}}
  }catch(error){try{this.db.close();}catch{/* already closed */}throw error;}
  this.current=null;this.loop=null;this.batchLoop=null;this.timer=null;this.stopped=false;this.urgent=[];this.waiters=new Map();
  // A source that failed for several magazines in a row is left alone for a while, so a long queue does not wait
  // out its time limit once per magazine.
  this.sourceFailures=0;this.sourceDownUntil=0;this.sourceDownCode=null;
  if(monitors)this.monitors.db.exec('CREATE TABLE IF NOT EXISTS add_search_receipts(draft_id TEXT PRIMARY KEY,document TEXT NOT NULL)');
 }
 static async fromRoot(root,options){const directory=path.join(root,'runtime'),filename=path.join(directory,'magazine-add.sqlite');for(const target of [directory,filename])try{if((await lstat(target)).isSymbolicLink())throw Error('Linked add workflow store');}catch(error){if(error.code!=='ENOENT')throw error;}await mkdir(directory,{recursive:true});return openReplaceable(filename,target=>new MagazineAddWorkflow({...options,filename:target}),{label:'Adding magazines'});}
 get running(){return this.current!==null;}
 save(id,operation){this.putOperation.run(id,JSON.stringify(operation));}
 saveAccepted(id,operation){this.db.exec('PRAGMA synchronous=FULL');try{this.save(id,operation);}finally{this.db.exec('PRAGMA synchronous=NORMAL');}}
 saveBatch(batch){this.putBatch.run(batch.id,JSON.stringify(batch));}
 // Marked: the first attempts failed. The magazine is usable as it is, the screens stop saying it is being fetched,
 // and further attempts go on quietly until the last delay has passed.
 marked(operation){return !!operation.attention||(operation.failures||0)>=this.markAfter;}
 stageOf(operation){
  const {plan}=operation,bound=!plan.binding||!this.magazineMetadata||operation.bound;
  if(!operation.inserted)return 'catalogue';
  if(!operation.tagsAssigned)return 'tags';
  if(this.rootFolders&&!operation.rootAssigned)return 'root-folder';
  if(plan.lookup&&!operation.detailsDone&&!operation.issuesInserted)return 'details';
  if(!operation.issuesInserted)return 'issues';
  if(this.monitors&&!(operation.configured&&operation.reconciled))return 'configuration';
  if(!bound)return 'configuration';
  if(plan.lookup&&!operation.detailsDone)return 'details';
  return 'search';
 }
 describe(id,operation){
  const next=operation.nextAttemptAt||0,state=operation.suspended?'suspended':operation.attention?'attention':this.current===id?'running':next>this.clock()?'retrying':'queued';
  return {draftId:id,title:operation.plan.publication.title,publicationId:operation.publicationId,editionId:operation.editionId,suspended:!!operation.suspended,reason:operation.suspendReason||null,lastError:operation.lastError||null,stage:this.stageOf(operation),state,attempts:operation.failures||0,nextAttemptAt:next>this.clock()?new Date(next).toISOString():null,batchId:operation.batchId||null,notes:operation.notes||[]};
 }
 // `items` are the additions still being worked on (or paused after a restore); `attention` the ones whose first
 // attempts failed. `retrying` says whether Magarr will still try those again by itself.
 status(){
  const items=[],attention=[];
  for(const id of this.pending){const operation=this.operations.get(id),row=this.describe(id,operation);if(!operation.suspended&&this.marked(operation))attention.push({...row,retrying:!operation.attention});else items.push(row);}
  return {running:this.running,items,attention,batches:[...this.batches.values()].filter(batch=>!batch.dismissed).slice(-5).map(batch=>this.batchStatus(batch,{rows:false}))};
 }
 suspendPending(reason='restored_backup'){for(const id of this.pending){const o=this.operations.get(id);o.suspended=true;o.suspendReason=reason;this.save(id,o);}return this.status();}
 // Start again after a pause or after the attempts ran out, and report how this attempt ended.
 async retry(draftId,input){const operation=this.release(draftId,input);return operation.done?operation.result:this.runNow(draftId);}
 // The same, answered at once: the attempt runs in the background and shows in status().
 requeue(draftId,input){
  const operation=this.release(draftId,input);if(operation.done)return {draftId,done:true,result:operation.result};
  this.urgent.push(draftId);this.kick();
  return {draftId,done:false,publicationId:operation.publicationId};
 }
 release(draftId,{confirmed=false}={}){
  if(confirmed!==true)throw fail('add_recovery_confirmation_required',400);
  const operation=this.operations.get(draftId);if(!operation)throw fail('add_recovery_not_found',404);
  if(!operation.done){operation.suspended=false;delete operation.suspendReason;operation.attention=false;operation.failures=0;operation.busyTries=0;operation.nextAttemptAt=0;operation.asked=true;this.save(draftId,operation);}
  return operation;
 }
 // After a start: every saved addition that is not paused or given up gets its next attempt now.
 async resume(){
  this.resumeBatches();
  const results=[];
  for(const id of [...this.pending]){
   const operation=this.operations.get(id);if(!operation||operation.done||operation.suspended||operation.attention)continue;
   try{results.push({draftId:id,result:await this.runNow(id)});}catch(error){results.push({draftId:id,error:error.code||'add_recovery_attention'});}
  }
  try{await this.redateStored();}catch{}
  return results;
 }
 // Issues a source supplied whose label could not be read as a date when they were stored ("Feb-26") have no date.
 // Once the label can be read they get it, at a start, so the magazine's latest issue and its updates work.
 async redateStored(){
  const entries=this.metadata?.cache?.entries?.('issue');if(!entries)return 0;
  const undated=[];for(const {value} of entries){const stored=value.base;if(value.id.startsWith('source-')&&stored.datePrecision==='unknown'&&!stored.coverDate&&stored.status!=='forecast'&&typeof stored.coverLabel==='string'&&coverDate(stored.coverLabel).datePrecision!=='unknown')undated.push(value.id);}
  const provenance={provider:'magarr',record:'cover-label-date',retrievedAt:new Date(this.clock()).toISOString(),fields:['coverDate','datePrecision']};let changed=0;
  for(const id of undated){
   if(this.stopped)break;
   const issue=this.metadata.get('issue',id);if(!issue||issue.base.datePrecision!=='unknown'||issue.base.coverDate)continue;
   const dated=coverDate(issue.base.coverLabel);
   try{this.metadata.refresh('issue',id,{...issue.base,coverDate:dated.coverDate,datePrecision:dated.datePrecision},provenance,issue.revision);changed++;}catch{}
   // Each is one commit; the server answers other requests in between.
   await turn();
  }
  return changed;
 }
 start(){this.stopped=false;this.resumeBatches();this.kick();}
 async stop(){this.stopped=true;this.drafts?.release?.();clearTimeout(this.timer);this.timer=null;for(const list of this.waiters.values())for(const waiter of list)waiter.reject(fail('magazine_add_stopping',503));this.waiters.clear();await Promise.race([Promise.allSettled([this.loop,this.batchLoop]),new Promise(resolve=>{setTimeout(resolve,2000).unref?.();})]);}
 close(){this.stopped=true;clearTimeout(this.timer);this.db.close();}
 // Resolves when nothing is left that can run now. Additions waiting for a later attempt do not hold it.
 async idle(){while(this.loop||this.batchLoop){await Promise.allSettled([this.loop,this.batchLoop]);await turn();}}

 // ----- accepting an addition: local writes only -----
 async add(input={}){
  if(typeof input.draftId!=='string'||input.confirmed!==true)throw fail('invalid_add_confirmation',400);
  let operation=this.operations.get(input.draftId);
  if(operation?.suspended)throw fail('add_recovery_suspended');
  // A chosen frequency is part of the request; a request without one reads as it always did.
  const fingerprint=JSON.stringify([...optionKeys.map(key=>input[key]??null),...(input.frequency===undefined||input.frequency===null?[]:[input.frequency])]);
  if(operation&&(operation.fingerprint!==fingerprint||JSON.stringify(operation.input.tagIds||[])!==JSON.stringify(input.tagIds||[])))throw fail('add_retry_options_changed');
  if(operation?.done)return operation.result;
  // The same confirmed addition sent again while its background work is still going: the same answer.
  if(operation){this.kick();return this.resultOf(operation);}
  const plan=this.drafts.resolve(input);if(plan.alreadyCompleted)return plan.result;
  if(this.pending.size>=this.pendingLimit)throw fail('magazine_add_recovery_limit');
  operation={version:2,plan,fingerprint,input:structuredClone(input),publicationId:'publication-'+randomUUID(),editionId:'edition-'+randomUUID(),createdAt:new Date(this.clock()).toISOString()};
  const result=this.begin(input.draftId,operation);
  if(this.drafts.drafts?.has(input.draftId))this.drafts.complete(input.draftId,result);
  return result;
 }
 begin(id,operation){
  this.saveAccepted(id,operation);this.operations.set(id,operation);this.pending.add(id);
  try{this.stageCatalogue(id,operation);}
  catch(error){
   // Saved, and only the progress mark failed: the runner repeats the step and finds the records there.
   if(this.metadata.get('publication',operation.publicationId)){this.kick();return this.resultOf(operation);}
   // Nothing reached the catalogue, so nothing is left half-added.
   this.pending.delete(id);this.operations.delete(id);try{this.db.prepare('DELETE FROM add_operations WHERE id=?').run(id);}catch{}
   throw error;
  }
  // The magazine is in the library. Its issues, folder, monitoring and cover follow from the runner, as a refresh follows an added series in Sonarr.
  this.kick();
  return this.resultOf(operation);
 }
 resultOf(operation){
  const {plan}=operation;
  return {publicationId:operation.publicationId,editionId:operation.editionId,issuesAdded:operation.issuesInserted?operation.issueCount??plan.issueCandidates.length:0,searchQueued:operation.searchQueued||0,searchRequested:plan.searchOnAdd,monitorMode:plan.monitor.mode,metadataRefreshEnabled:this.refreshWanted(plan)&&!!plan.binding,pending:!operation.done};
 }
 refreshWanted(plan){return plan.enableMetadataRefresh===true&&plan.monitor.enabled;}

 // ----- the runner -----
 kick(){
  if(this.stopped||this.loop)return;
  clearTimeout(this.timer);this.timer=null;
  this.loop=this.run().catch(()=>{}).finally(()=>{this.loop=null;if(this.stopped)return;if(this.urgent.length||this.runnable())this.kick();else this.arm();});
 }
 arm(){
  clearTimeout(this.timer);this.timer=null;let soonest=Infinity;
  for(const id of this.pending){const o=this.operations.get(id);if(o.suspended||o.attention||!o.nextAttemptAt)continue;soonest=Math.min(soonest,o.nextAttemptAt);}
  if(soonest===Infinity)return;
  this.timer=setTimeout(()=>this.kick(),Math.min(Math.max(soonest-this.clock(),0)+1,2**31-1));this.timer.unref?.();
 }
 // The next addition whose turn has come: one asked for by name first, then the oldest that is not waiting.
 runnable(){const now=this.clock();for(const id of this.pending){const o=this.operations.get(id);if(o.suspended||o.attention||(o.nextAttemptAt||0)>now)continue;return id;}return null;}
 next(){while(this.urgent.length){const id=this.urgent.shift();if(this.pending.has(id)||this.waiters.has(id))return id;}return this.runnable();}
 runNow(id){return new Promise((resolve,reject)=>{if(this.stopped)return reject(fail('magazine_add_stopping',503));if(!this.waiters.has(id))this.waiters.set(id,[]);this.waiters.get(id).push({resolve,reject});this.urgent.push(id);this.kick();});}
 async run(){
  for(;;){
   // The request that started this is answered first.
   await turn();
   const id=this.next();if(!id||this.stopped)return;
   const operation=this.operations.get(id);let problem=null;
   if(operation&&!operation.done){this.current=id;try{problem=await this.advance(id,operation);}catch(error){problem=error;}finally{this.current=null;}}
   const waiting=this.waiters.get(id);this.waiters.delete(id);
   for(const waiter of waiting||[]){if(operation?.done)waiter.resolve(operation.result);else waiter.reject(problem||fail('add_recovery_not_found',404));}
  }
 }
 // One attempt at everything that is still open for this magazine. A step that fails does not hold back the steps
 // that do not depend on it. Returns the first failure, or null when the addition is complete.
 async advance(id,operation){
  let problem=null;const failed=new Set();
  // Each step is one short piece of work, and the server answers other requests between them.
  const step=async(stage,work)=>{
   try{await work();}
   catch(error){
    if(this.stopped)throw error;
    // Settled by the source's own answer: recorded on the magazine and not asked again.
    if(settledCodes.has(error?.code)){this.note(id,operation,stage,error.code);return;}
    failed.add(stage);if(!problem){problem=error;problem.stage=stage;}
   }
   await turn();
  };
  await step('catalogue',()=>this.stageCatalogue(id,operation));
  if(operation.inserted){
   await step('tags',()=>this.stageTags(id,operation));
   // What the search result already gave is stored before anything that has to wait.
   await step('issues',()=>this.stageIssues(id,operation));
   await step('root-folder',()=>this.stageRoot(id,operation));
   await step('details',()=>this.stageDetails(id,operation));
   // The source did not answer on the first attempts: carry on with what the search result gave.
   if(failed.has('details')&&!operation.fallback&&((operation.failures||0)+1>=this.markAfter||this.clock()<this.sourceDownUntil)){operation.fallback=true;this.save(id,operation);}
   if(!failed.has('issues'))await step('issues',()=>this.stageIssues(id,operation));
   await step('monitoring',()=>this.stageConfigure(id,operation));
   await step('source',()=>this.stageSource(id,operation));
   await step('monitoring',()=>this.stageReconcile(id,operation));
   await step('cover',()=>this.stageCover(id,operation));
   await step('search',()=>this.stageSearch(id,operation));
  }
  if(this.stopped)return problem;
  if(!problem){this.complete(id,operation);return null;}
  const code=typeof problem.code==='string'&&problem.code?problem.code:'add_recovery_attention';
  if(busyCodes.has(code)&&(operation.busyTries||0)<20){operation.busyTries=(operation.busyTries||0)+1;operation.nextAttemptAt=this.clock()+this.busyDelayMs;}
  else{
   operation.busyTries=0;operation.failures=(operation.failures||0)+1;
   const wait=this.retryDelays[operation.failures-1];
   if(wait===undefined){operation.attention=true;operation.nextAttemptAt=0;}else operation.nextAttemptAt=this.clock()+wait;
  }
  operation.lastError={code,stage:problem.stage,at:new Date(this.clock()).toISOString()};
  this.save(id,operation);
  return problem;
 }
 note(id,operation,stage,code){operation.notes=[...(operation.notes||[]).filter(note=>note.stage!==stage),{stage,code}];operation.skipped={...(operation.skipped||{}),[stage]:true};this.save(id,operation);}
 complete(id,operation){
  operation.result={...this.resultOf(operation),pending:false};operation.done=true;delete operation.lastError;delete operation.nextAttemptAt;
  // Kept for a repeat of the same request and for the import list that made it; the plan itself is no longer needed.
  operation.plan={publication:{title:operation.plan.publication.title},monitor:{profileId:operation.plan.monitor.profileId}};
  this.save(id,operation);this.pending.delete(id);
  if(this.drafts.completed?.has(id))this.drafts.completed.set(id,structuredClone(operation.result));
 }

 // ----- the steps: each is safe to repeat -----
 issueId(operation,issue){const {plan}=operation;return 'source-'+createHash('sha256').update(JSON.stringify([plan.binding?.provider||plan.source.provider,plan.binding?.sourceUrl||plan.source.record,operation.editionId,issue.sourceIssueId])).digest('hex').slice(0,40);}
 issueDocument(operation,issue){return {editionId:operation.editionId,number:issue.number||null,volume:null,coverDate:issue.coverDate||null,coverLabel:issue.coverLabel,datePrecision:issue.datePrecision,releaseDate:null,releaseDateStatus:'unknown',summary:issue.forecast===true?'Forecast from the publication frequency; the cover date is an estimate.':'',kind:issue.kind,status:issue.forecast===true?'forecast':'user-verified'};}
 stageCatalogue(id,operation){
  if(operation.inserted)return;
  const {plan,publicationId,editionId}=operation;
  const records=[{kind:'publication',id:publicationId,document:{title:plan.publication.title,publisher:plan.publication.publisher,aliases:plan.publication.aliases,...(plan.publication.frequency?{frequency:plan.publication.frequency}:{}),status:'local-created'}},{kind:'edition',id:editionId,document:{publicationId,label:plan.publication.label,language:plan.publication.language,market:plan.publication.market,issn:plan.editionIdentifiers?.issn||null,issnL:plan.editionIdentifiers?.issnL||null,status:'source-reviewed'}}];
  const existing=records.map(r=>this.metadata.get(r.kind,r.id));
  if(existing.some(Boolean)){if(existing.some((r,i)=>!r||!isDeepStrictEqual(r.base,records[i].document)))throw fail('add_recovery_catalogue_conflict');}
  else this.metadata.insertBatch(records,plan.source);
  operation.inserted=true;this.save(id,operation);
 }
 stageTags(id,operation){if(operation.tagsAssigned)return;this.assignTagsOnce(id,operation.publicationId,operation.plan.tagIds||[]);operation.tagsAssigned=true;this.save(id,operation);}
 async stageRoot(id,operation){
  if(!this.rootFolders||operation.rootAssigned)return;
  // Only the revision is needed; status() also measures every folder's free space.
  const revision=this.rootFolders.record?.revision??(await this.rootFolders.status()).revision;await this.rootFolders.assign({expectedRevision:revision,publicationId:operation.publicationId,rootFolderId:operation.plan.rootFolderId});
  operation.rootAssigned=true;this.save(id,operation);
 }
 // The retailer's and the identity source's answer for a magazine that was added before they replied.
 async stageDetails(id,operation){
  const {plan}=operation;if(!plan.lookup||operation.detailsDone)return;
  if(typeof this.drafts.finish!=='function'){operation.detailsDone=true;this.save(id,operation);return;}
  const asked=operation.asked===true;delete operation.asked;
  if(!asked&&this.clock()<this.sourceDownUntil)throw Object.assign(Error(this.sourceDownCode),{code:this.sourceDownCode});
  const outcome=await this.drafts.finish(plan,{force:(operation.lookups||0)>0});operation.lookups=(operation.lookups||0)+1;
  if(outcome.facts)plan.lookup.facts=outcome.facts;
  if(outcome.failure){
   if(++this.sourceFailures>=3){this.sourceDownUntil=this.clock()+Math.min(this.sourceRestMs*2**(this.sourceFailures-3),40*this.sourceRestMs);this.sourceDownCode=outcome.failure.code;}
   this.save(id,operation);throw Object.assign(Error(outcome.failure.code),{code:outcome.failure.code});
  }
  this.sourceFailures=0;this.sourceDownUntil=0;
  const final=outcome.final;
  this.describeCatalogue(operation,final);
  if(outcome.note)operation.notes=[...(operation.notes||[]),{stage:'details',code:outcome.note}];
  if(operation.issuesInserted){
   // The search result's issues are already stored. A retailer list that arrives now is merged into them.
   operation.late=!!final.binding;
  }else{plan.issueCandidates=final.issueCandidates;plan.issueProvenance=final.issueProvenance;plan.coverage=final.coverage;}
  plan.binding=final.binding;plan.sourceCoverUrl=final.sourceCoverUrl;
  plan.enableMetadataRefresh=plan.enableMetadataRefresh===true&&!!final.binding&&!final.retailerClosed;
  operation.detailsDone=true;this.save(id,operation);
 }
 // Publisher, frequency, language and ISSN the sources supplied later go onto the records the magazine was created with.
 describeCatalogue(operation,final){
  const {plan,publicationId,editionId}=operation,provenance=final.issueProvenance||plan.source;
  try{
   const publication=this.metadata.get('publication',publicationId);
   if(publication){const base={...publication.base},aliases=[...(base.aliases||[])];if(!base.publisher&&final.publisher)base.publisher=final.publisher;if(!base.frequency&&final.frequencyDefault&&final.frequencyDefault!=='unknown')base.frequency=final.frequencyDefault;if(normal(final.title)!==normal(base.title)&&!aliases.some(alias=>normal(alias)===normal(final.title)))aliases.push(final.title);base.aliases=aliases;if(!isDeepStrictEqual(base,publication.base)){this.metadata.refresh('publication',publicationId,base,provenance,publication.revision);plan.publication.publisher=base.publisher;}}
   const edition=this.metadata.get('edition',editionId);
   if(edition&&plan.lookup?.editionChosen==='source-edition'){const base={...edition.base},only=final.editionOptions.length===1?final.editionOptions[0]:null;if(base.language==='und'&&final.baseEdition.language!=='und'){base.language=final.baseEdition.language;base.label=final.baseEdition.label;}if(!base.issn&&only?.issn){base.issn=only.issn;base.issnL=only.issnL||null;}if(!isDeepStrictEqual(base,edition.base))this.metadata.refresh('edition',editionId,base,provenance,edition.revision);}
  }catch(error){operation.notes=[...(operation.notes||[]),{stage:'details',code:error.code||'catalogue_details_not_applied'}];}
 }
 // A label the retailer wrote in a form that was not understood when it was stored has no date. Once it can be read it gets one.
 redatePlan(plan){let undated=0;for(const issue of plan.issueCandidates)if(!issue.forecast&&issue.datePrecision==='unknown'&&!issue.coverDate&&typeof issue.coverLabel==='string'){undated++;Object.assign(issue,coverDate(issue.coverLabel));}return undated;}
 redate(operation){
  const provenance=operation.plan.issueProvenance||operation.plan.source;
  for(const issue of childRecords(this.metadata,'issue',[operation.editionId])){
   if(issue.base.datePrecision!=='unknown'||issue.base.coverDate||issue.base.status==='forecast')continue;
   const dated=coverDate(issue.base.coverLabel);if(!dated.coverDate||dated.datePrecision==='unknown')continue;
   try{this.metadata.refresh('issue',issue.id,{...issue.base,coverDate:dated.coverDate,datePrecision:dated.datePrecision},provenance,issue.revision);}catch{}
  }
 }
 stageIssues(id,operation){
  if(operation.issuesInserted)return;
  const {plan}=operation;
  if(plan.lookup&&!operation.detailsDone&&!operation.fallback)return;
  this.redatePlan(plan);
  const records=plan.issueCandidates.map(issue=>({kind:'issue',id:this.issueId(operation,issue),document:this.issueDocument(operation,issue)}));
  // Records that are there already (an earlier attempt, or a correction made since) are kept as they are.
  const missing=records.filter(record=>!this.metadata.get(record.kind,record.id));
  if(missing.length)this.metadata.insertBatch(missing,plan.issueProvenance||plan.source);
  if(missing.length!==records.length)this.redate(operation);
  operation.issuesInserted=true;operation.issueCount=records.length;this.save(id,operation);
 }
 // Monitoring starts once the folder is known and the first issues are stored: "new issues only" counts from them.
 stageConfigure(id,operation){
  if(!this.monitors||operation.configured)return;
  if(!operation.issuesInserted||this.rootFolders&&!operation.rootAssigned)return;
  const {plan,editionId}=operation;
  if(!this.monitors.publication(editionId))this.monitors.configurePublication({...plan.monitor,editionId},this.metadata,this.profiles);
  operation.configured=true;this.save(id,operation);
 }
 sourceState(){return this.magazineMetadata.record||this.magazineMetadata.status();}
 mapping(operation){const {plan,editionId}=operation;return (this.sourceState().mappings||[]).find(m=>m.editionId===editionId&&m.provider===plan.binding.provider&&m.sourceUrl===plan.binding.sourceUrl);}
 // Bind the edition to the source its issues came from, and confirm the stored issues against it.
 async stageSource(id,operation){
  const {plan,editionId}=operation;
  if(!plan.binding||!this.magazineMetadata||!operation.issuesInserted||operation.skipped?.source)return;
  if(plan.lookup&&!operation.detailsDone)return;
  const refresh=this.refreshWanted(plan);
  if(!operation.bound){if(!this.mapping(operation))this.magazineMetadata.map({expectedRevision:this.sourceState().revision,editionId,...plan.binding,scheduled:refresh,autoApply:false,followNewIssues:refresh,confirmed:true});operation.bound=true;this.save(id,operation);await turn();}
  if(operation.late&&!operation.merged&&typeof this.magazineMetadata.preview==='function'){
   // Issues forecast while the retailer was away become the retailer's issues for the same period; the rest are added.
   const mapping=this.mapping(operation);if(!mapping)throw fail('add_source_mapping_missing');
   this.redate(operation);
   const preview=await this.magazineMetadata.preview({mappingId:mapping.id}),ids=preview.issues.filter(v=>v.action==='add'||v.action==='promote').map(v=>v.id);
   if(ids.length||preview.issues.every(v=>v.action==='existing'))this.magazineMetadata.apply({mappingId:mapping.id,expectedRevision:this.sourceState().revision,previewDigest:preview.previewDigest,selectedIssueIds:ids,confirmed:true});
   if(preview.issues.some(v=>v.action==='conflict'))operation.notes=[...(operation.notes||[]),{stage:'source',code:'issue_list_partly_merged'}];
   else if(refresh)this.magazineMetadata.map({expectedRevision:this.sourceState().revision,editionId,...plan.binding,scheduled:true,autoApply:true,followNewIssues:true,confirmed:true});
   operation.merged=true;operation.reconciled=false;
   // "New issues only" counts from the issues the magazine has now, not from the forecast it started with.
   if(plan.monitor.mode==='future')this.monitors?.rebasePublication?.(editionId,this.metadata);
   this.save(id,operation);
  }
  if(!operation.late&&refresh&&plan.binding.provider==='pocketmags'&&plan.issueCandidates.length&&this.magazineMetadata.reviewInitialMapping&&!operation.initialReviewed){
   const mapping=this.mapping(operation);if(!mapping)throw fail('add_source_mapping_missing');
   if(this.redatePlan(plan)||operation.earlier){this.redate(operation);await turn();}
   // The review is given the source the issues came from, which for a title found elsewhere is not the title's own source.
   if(!mapping.reviewedAt)await this.magazineMetadata.reviewInitialMapping({mappingId:mapping.id,issues:plan.issueCandidates,source:{provider:plan.binding.provider,record:plan.binding.sourceUrl,retrievedAt:(plan.issueProvenance||plan.source).retrievedAt},coverage:plan.coverage});
   operation.initialReviewed=true;this.save(id,operation);
  }
  if(refresh&&!operation.refreshEnabled){const state=this.sourceState();if(!state.settings.enabled)this.magazineMetadata.save({expectedRevision:state.revision,settings:{...state.settings,enabled:true}});operation.refreshEnabled=true;this.save(id,operation);}
 }
 stageReconcile(id,operation){
  if(!this.monitors||operation.reconciled||!operation.configured)return;
  const {plan,editionId}=operation;
  // One commit for the magazine and all its issues: every commit waits for the disk.
  const db=this.monitors.db,own=db&&!db.isTransaction;
  if(own){this.monitors.children?.view();db.exec('BEGIN IMMEDIATE');}
  try{
   if(typeof this.monitors.reconcileEdition==='function')this.monitors.reconcileEdition(editionId,this.metadata,this.profiles,[]);else this.monitors.reconcilePublications(this.metadata,this.profiles,this.jobs?.all()||[]);
   // Without "search on add" the new issues wait for the RSS sync instead of being searched for at once.
   if(!plan.searchOnAdd)for(const issue of childRecords(this.metadata,'issue',[editionId])){const monitor=this.monitors.get(issue.id);if(monitor?.parentEditionId===editionId&&monitor.status==='waiting'&&monitor.nextSearchAt===0)this.monitors.save({...monitor,nextSearchAt:Number.MAX_SAFE_INTEGER,status:'rss-only'});}
   if(own)db.exec('COMMIT');
  }catch(error){if(own)db.exec('ROLLBACK');throw error;}
  operation.reconciled=true;operation.monitored=true;this.save(id,operation);
 }
 async stageCover(id,operation){
  const {plan}=operation;
  if(!plan.sourceCoverUrl||!this.covers||operation.coverRegistered||operation.skipped?.cover)return;
  if(plan.lookup&&!operation.detailsDone)return;
  await this.covers.register(operation.publicationId,plan.sourceCoverUrl);
  // Fetched now so the magazine page has it; a failure here is tried again when the page asks for the cover.
  try{Promise.resolve(this.covers.source?.(plan.sourceCoverUrl)).catch(()=>{});}catch{}
  operation.coverRegistered=true;this.save(id,operation);
 }
 stageSearch(id,operation){
  const {plan}=operation;
  if(!plan.searchOnAdd||!this.monitors||operation.searchDone||!operation.reconciled)return;
  operation.searchQueued=this.queueOnce(id,operation.editionId).length;operation.searchDone=true;this.save(id,operation);
 }
 queueOnce(draftId,editionId){
  const db=this.monitors.db,receipt=db.prepare('SELECT document FROM add_search_receipts WHERE draft_id=?').get(draftId);if(receipt)return JSON.parse(receipt.document);
  const monitors=childRecords(this.metadata,'issue',[editionId]).map(issue=>this.monitors.get(issue.id)).filter(monitor=>monitor?.parentEditionId===editionId&&this.monitors.isEnabled(monitor)).slice(0,100);
  const active=['prepared','submitting','downloading','importing','imported','attention','awaiting-review'],jobs=monitors.length?this.jobs?.all()||[]:[],queued=[];
  db.exec('BEGIN IMMEDIATE');
  try{for(const monitor of monitors){if(jobs.some(j=>j.issueId===monitor.issueId&&active.includes(j.state)))continue;this.monitors.save({...monitor,nextSearchAt:0,status:'search-queued',failures:0,revision:monitor.revision+1});queued.push(monitor.issueId);}db.prepare('INSERT INTO add_search_receipts VALUES(?,?)').run(draftId,JSON.stringify(queued));db.exec('COMMIT');return queued;}catch(error){db.exec('ROLLBACK');throw error;}
 }
 assignTagsOnce(draftId,publicationId,tagIds){
  if(!tagIds.length)return;if(!this.tags)throw fail('add_tags_unavailable');const db=this.tags.db;db.exec('CREATE TABLE IF NOT EXISTS add_tag_receipts(draft_id TEXT PRIMARY KEY,publication_id TEXT NOT NULL)');db.exec('BEGIN IMMEDIATE');try{const receipt=db.prepare('SELECT publication_id FROM add_tag_receipts WHERE draft_id=?').get(draftId);if(!receipt){const state=this.tags.get();if(tagIds.some(id=>!state.items.some(t=>t.id===id)))throw fail('add_tag_removed');if(state.items.some(tag=>tagIds.includes(tag.id)&&!tag.publicationIds.includes(publicationId)&&tag.publicationIds.length>=5000))throw fail('add_tag_limit');const items=state.items.map(tag=>tagIds.includes(tag.id)?{...tag,publicationIds:[...new Set([...tag.publicationIds,publicationId])].sort()}:tag);db.prepare('INSERT INTO local_tags(singleton,revision,document) VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET revision=excluded.revision,document=excluded.document').run(state.revision+1,JSON.stringify({items}));db.prepare('INSERT INTO add_tag_receipts VALUES(?,?)').run(draftId,publicationId);}else if(receipt.publication_id!==publicationId)throw Error('add_tag_receipt_conflict');db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
 }

 // ----- a list of titles added in one request -----
 bulk({items,options={}}={}){
  if(!Array.isArray(items)||!items.length||items.length>1000||!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(key=>!['rootFolderId','profileId','monitorMode','protocol','searchOnAdd','enableMetadataRefresh','tagIds'].includes(key)))throw fail('invalid_bulk_add',400);
  const rows=items.map(item=>{
   if(!item||typeof item!=='object'||typeof item.candidateId!=='string'||!item.candidateId||item.candidateId.length>150)throw fail('invalid_bulk_add',400);
   const candidate=candidateSnapshot(item.candidate);if(item.candidate!==undefined&&(!candidate||candidate.id!==item.candidateId))throw fail('invalid_bulk_add',400);
   return {query:clean(item.query,100),candidateId:item.candidateId,candidate,title:candidate?.title||'',state:'queued'};
  });
  const batch={id:'batch-'+randomUUID(),createdAt:new Date(this.clock()).toISOString(),options:structuredClone(options),items:rows};
  this.saveBatch(batch);this.batches.set(batch.id,batch);
  if(this.batches.size>20){const oldest=this.batches.keys().next().value;this.batches.delete(oldest);this.db.prepare('DELETE FROM add_batches WHERE id=?').run(oldest);}
  this.kickBatches();
  return this.batchStatus(batch);
 }
 resumeBatches(){
  // A list that was still being accepted long ago (a restored backup, for one) is not started again by itself.
  for(const batch of this.batches.values()){if(!batch.items.some(item=>item.state==='queued'))continue;if(this.clock()-Date.parse(batch.createdAt)>3600000){for(const item of batch.items)if(item.state==='queued'){item.state='failed';item.reason='interrupted';}this.saveBatch(batch);}}
  this.kickBatches();
 }
 kickBatches(){if(this.stopped||this.batchLoop)return;if(![...this.batches.values()].some(batch=>batch.items.some(item=>item.state==='queued')))return;this.batchLoop=this.acceptBatches().catch(()=>{}).finally(()=>{this.batchLoop=null;});}
 // Each title is a few local writes; the loop gives way after every one so the server keeps answering.
 async acceptBatches(){
  // The request that brought the list is answered first.
  await turn();
  for(const batch of this.batches.values()){
   const seen=new Set(batch.items.filter(item=>item.state==='added').map(item=>normal(item.title)));let unsaved=0;
   for(let index=0;index<batch.items.length;index++){
    const item=batch.items[index];if(item.state!=='queued')continue;if(this.stopped)return;
    const draftId='bulk-'+batch.id.slice(6)+'-'+index,known=this.operations.get(draftId);
    if(known){item.state='added';item.publicationId=known.publicationId;}
    else try{
     const direct=this.drafts.direct({query:item.query,candidateId:item.candidateId,candidate:item.candidate??undefined,draftId,options:batch.options});
     item.title=direct.title||item.title;
     if(seen.has(normal(item.title))){item.state='skipped';item.reason='duplicate_in_list';}
     else if(direct.skipped){item.state='skipped';item.reason=direct.skipped;item.publicationId=direct.publicationId;}
     else{
      if(this.pending.size>=this.pendingLimit)throw fail('magazine_add_recovery_limit');
      const input={draftId,...batch.options,editionOptionId:direct.plan.lookup?.editionChosen||null,confirmed:true};
      const operation={version:2,plan:direct.plan,fingerprint:JSON.stringify(optionKeys.map(key=>input[key]??null)),input,batchId:batch.id,publicationId:'publication-'+randomUUID(),editionId:'edition-'+randomUUID(),createdAt:new Date(this.clock()).toISOString()};
      this.begin(draftId,operation);item.state='added';item.publicationId=operation.publicationId;seen.add(normal(item.title));
     }
    }catch(error){
     if(error.code==='publication_already_added'){item.state='skipped';item.reason=seen.has(normal(item.title))?'duplicate_in_list':'already_in_library';}
     else{item.state='failed';item.reason=typeof error.code==='string'&&error.code?error.code:'add_failed';}
    }
    delete item.candidate;
    if(++unsaved>=25){this.saveBatch(batch);unsaved=0;}
    await turn();
   }
   if(unsaved)this.saveBatch(batch);
  }
 }
 batch(id){const batch=this.batches.get(id);if(!batch)throw fail('add_batch_not_found',404);return this.batchStatus(batch);}
 batchStatus(batch,{rows=true}={}){
  const counts={queued:0,added:0,skipped:0,failed:0},items=[];let completed=0,attention=0;
  batch.items.forEach((item,index)=>{
   counts[item.state]++;let progress=item.state;
   if(item.state==='added'){const operation=this.operations.get('bulk-'+batch.id.slice(6)+'-'+index);if(!operation||operation.done){completed++;progress='complete';}else if(this.marked(operation)){attention++;progress='attention';}else progress='working';}
   if(rows)items.push({title:item.title,state:item.state,reason:item.reason||null,publicationId:item.publicationId||null,progress});
  });
  const total=batch.items.length;
  return {batchId:batch.id,createdAt:batch.createdAt,total,accepted:total-counts.queued,added:counts.added,skipped:counts.skipped,failed:counts.failed,completed,attention,done:counts.skipped+counts.failed+completed+attention,finished:!counts.queued&&completed+attention===counts.added,...(rows?{items}:{})};
 }
}
