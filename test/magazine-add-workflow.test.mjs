import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {MetadataStore} from '../src/metadata-store.mjs';import {MonitorStore,MonitorWorker} from '../src/monitor.mjs';import {ProfileStore} from '../src/profile-store.mjs';import {RssSync} from '../src/rss.mjs';
import {MagazineAdd} from '../src/magazine-add.mjs';import {MagazineAddWorkflow} from '../src/magazine-add-workflow.mjs';
import {MagazineMetadata} from '../src/magazine-metadata.mjs';
import {TagStore} from '../src/tags.mjs';

const preview=async()=>({publication:{title:'Example',publisher:'Publisher',language:'en'},latestIssue:{sourceIssueId:'latest',coverLabel:'December 2026',sourceUrl:'https://pocketmags.com/example'},backIssues:{items:[{sourceIssueId:'older',coverLabel:'November 2026',sourceUrl:'https://pocketmags.com/example/november'},{sourceIssueId:'unknown',coverLabel:'Winter special label',sourceUrl:'https://pocketmags.com/example/winter'}]},specialIssues:{items:[]}});
// A settled draft (the retailer has answered) and a workflow whose later attempts follow at once.
async function setup({searchOnAdd=false,rootFolders=null,workflowOptions={}}={}){
 const metadata=new MetadataStore(':memory:'),monitors=new MonitorStore(':memory:'),profiles=new ProfileStore(':memory:'),jobs={all:()=>[]};
 const drafts=new MagazineAdd({metadata,profiles,discovery:{search:async()=>({items:[{id:'candidate',source:'Pocketmags',sourceUrl:'https://pocketmags.com/example',title:'Example'}]})},publicationIssues:{preview},libraryRoot:'D:/Library'});
 const draft=await drafts.prepare({query:'Example',candidateId:'candidate'},{wait:true}),input={...draft.defaults,draftId:draft.draftId,confirmed:true,searchOnAdd};let mappings=0;
 const workflow=new MagazineAddWorkflow({drafts,metadata,monitors,profiles,jobs,rootFolders,retryDelays:[1,1,1,1,1,1],busyDelayMs:1,magazineMetadata:{status:()=>({revision:0,settings:{enabled:true}}),map:()=>{mappings++;}},...workflowOptions});
 return {metadata,monitors,profiles,jobs,drafts,input,workflow,mappings:()=>mappings,close(){workflow.close();monitors.close();profiles.close();metadata.close();}};
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// The answer to the request, and the result once the background work has finished.
async function added(f,input=f.input){const accepted=await f.workflow.add(input);await f.workflow.idle();return {accepted,result:f.workflow.operations.get(input.draftId).result};}
async function settled(f,id=f.input.draftId){for(let turn=0;turn<200&&!f.workflow.operations.get(id).done;turn++){await pause(5);await f.workflow.idle();}return f.workflow.operations.get(id);}

test('add answers as soon as the magazine is saved; issues, monitoring and the RSS-only wait follow in the background',async()=>{const f=await setup();try{
 const accepted=await f.workflow.add(f.input);
 assert.equal(accepted.pending,true);assert.equal(accepted.issuesAdded,0);assert.equal(f.metadata.list('publication').length,1);assert.equal(f.metadata.list('edition').length,1);assert.equal(f.metadata.list('issue').length,0);
 assert.deepEqual(f.workflow.status().items.map(item=>[item.publicationId,item.title]),[[accepted.publicationId,'Example']]);
 await f.workflow.idle();const result=f.workflow.operations.get(f.input.draftId).result;
 assert.equal(result.pending,false);assert.equal(result.publicationId,accepted.publicationId);assert.equal(result.issuesAdded,3);assert.equal(result.searchQueued,0);assert.deepEqual(f.workflow.status().items,[]);
 const issues=f.metadata.list('issue');assert.equal(issues.find(i=>i.document.coverLabel==='Winter special label').document.coverDate,null);assert.equal(issues.find(i=>i.document.coverLabel==='Winter special label').document.datePrecision,'unknown');assert.ok(issues.every(i=>i.document.releaseDate===null));
 const child=f.monitors.list()[0];assert.equal(f.monitors.list().length,1);assert.equal(f.metadata.get('issue',child.issueId).document.coverLabel,'December 2026');assert.equal(child.nextSearchAt,Number.MAX_SAFE_INTEGER);assert.equal(child.status,'rss-only');
 let searches=0;const worker=new MonitorWorker({store:f.monitors,metadata:f.metadata,profiles:f.profiles,jobs:f.jobs,search:{search:async()=>{searches++;return {items:[]};}},acquisition:{}});await worker.tick();assert.equal(searches,0);
 let rssCalls=0;const rss=new RssSync({monitors:f.monitors,metadata:f.metadata,profiles:f.profiles,jobs:f.jobs,search:{rss:async()=>{rssCalls++;return {items:[]};}},acquisition:{}});rss.configure({enabled:true,intervalMinutes:15,expectedRevision:0});await rss.tick();assert.equal(rssCalls,1);assert.equal(f.monitors.isEnabled(child),true);
}finally{f.close();}});

test('checked search queues latest and a repeated request neither reinserts nor requeues',async()=>{const f=await setup({searchOnAdd:true});try{
 const {accepted,result}=await added(f);assert.equal(result.searchQueued,1);assert.equal(result.searchRequested,true);
 const before=f.monitors.list()[0];assert.equal(before.nextSearchAt,0);assert.equal(before.status,'search-queued');
 assert.deepEqual(await f.workflow.add(f.input),result);assert.equal(f.metadata.list('publication').length,1);assert.equal(f.metadata.list('issue').length,3);assert.equal(f.monitors.list()[0].revision,before.revision);assert.equal(f.mappings(),1);assert.equal(f.drafts.drafts.has(f.input.draftId),false);
 // Even with the saved operation gone, the finished draft answers with the finished result.
 f.workflow.operations.clear();assert.deepEqual(await f.workflow.add(f.input),result);assert.equal(accepted.publicationId,result.publicationId);
}finally{f.close();}});

test('a second magazine is accepted while the first is still being worked on, and both finish in order',async()=>{
 let release;const held=new Promise(resolve=>{release=resolve;}),order=[];
 const f=await setup({rootFolders:{status:async()=>({revision:1}),assign:async({publicationId})=>{order.push(publicationId);if(order.length===1)await held;}}});
 try{
  f.drafts.discovery={search:async()=>({items:[{id:'other',source:'Pocketmags',sourceUrl:'https://pocketmags.com/other',title:'Other'}]})};
  f.drafts.publicationIssues={preview:async()=>({publication:{title:'Other',language:'en'},latestIssue:{sourceIssueId:'o1',coverLabel:'October 2026',sourceUrl:'https://pocketmags.com/other'},backIssues:{items:[]},specialIssues:{items:[]}})};
  const second=await f.drafts.prepare({query:'Other',candidateId:'other'},{wait:true});
  const first=await f.workflow.add(f.input);await pause(20);assert.equal(f.workflow.running,true);
  const other=await f.workflow.add({...second.defaults,draftId:second.draftId,confirmed:true});
  assert.ok(other.publicationId&&other.publicationId!==first.publicationId);assert.equal(f.metadata.list('publication').length,2);
  assert.deepEqual(f.workflow.status().items.map(item=>item.state),['running','queued']);
  release();await f.workflow.idle();assert.deepEqual(order,[first.publicationId,other.publicationId]);assert.deepEqual(f.workflow.status().items,[]);assert.equal(f.monitors.publications().length,2);
 }finally{release();f.close();}});

test('a library folder that cannot be set does not undo the add or duplicate records, and is set when it can be',async()=>{let attempts=0;
 const f=await setup({rootFolders:{status:async()=>({revision:1}),assign:async()=>{if(++attempts===1)throw Error('root temporarily unavailable');}},workflowOptions:{retryDelays:[40,40,40]}});try{
 const accepted=await f.workflow.add(f.input);await f.workflow.idle();
 assert.equal(f.metadata.list('publication').length,1);assert.equal(f.metadata.list('issue').length,3);assert.equal(f.monitors.list().length,0);
 const waiting=f.workflow.status().items[0];assert.equal(waiting.stage,'root-folder');assert.equal(waiting.state,'retrying');assert.equal(waiting.attempts,1);assert.equal(waiting.lastError.stage,'root-folder');assert.ok(waiting.nextAttemptAt);
 await assert.rejects(()=>f.workflow.add({...f.input,searchOnAdd:true}),{code:'add_retry_options_changed'});
 assert.equal((await f.workflow.add(f.input)).publicationId,accepted.publicationId);
 const done=await settled(f);assert.equal(done.result.publicationId,accepted.publicationId);assert.equal(attempts,2);
 assert.equal(f.metadata.list('publication').length,1);assert.equal(f.metadata.list('edition').length,1);assert.equal(f.metadata.list('issue').length,3);assert.equal(f.monitors.list().length,1);
}finally{f.close();}});

test('a step that keeps failing is tried a few times, then left for Retry: no endless attempts, and the magazine stays',async()=>{let attempts=0,offline=true;
 const f=await setup({rootFolders:{status:async()=>({revision:1}),assign:async()=>{attempts++;if(offline)throw Object.assign(Error('offline'),{code:'root_offline'});}},workflowOptions:{retryDelays:[1,1,1],markAfter:2}});try{
 const accepted=await f.workflow.add(f.input);
 for(let turn=0;turn<200&&!f.workflow.operations.get(f.input.draftId).attention;turn++){await pause(5);await f.workflow.idle();}
 assert.equal(attempts,4);await pause(30);await f.workflow.idle();assert.equal(attempts,4);
 const status=f.workflow.status();assert.deepEqual(status.items,[]);assert.equal(status.attention.length,1);
 assert.deepEqual([status.attention[0].publicationId,status.attention[0].state,status.attention[0].retrying,status.attention[0].lastError.code,status.attention[0].lastError.stage],[accepted.publicationId,'attention',false,'root_offline','root-folder']);
 assert.equal(f.metadata.list('publication').length,1);assert.equal(f.metadata.list('issue').length,3);
 // A second magazine is not held up by the one that needs attention.
 f.drafts.discovery={search:async()=>({items:[{id:'other',source:'Pocketmags',sourceUrl:'https://pocketmags.com/other',title:'Other'}]})};offline=false;
 f.drafts.publicationIssues={preview:async()=>({publication:{title:'Other',language:'en'},latestIssue:{sourceIssueId:'o1',coverLabel:'October 2026',sourceUrl:'https://pocketmags.com/other'},backIssues:{items:[]},specialIssues:{items:[]}})};
 const other=await f.drafts.prepare({query:'Other',candidateId:'other'},{wait:true});await f.workflow.add({...other.defaults,draftId:other.draftId,confirmed:true});await f.workflow.idle();assert.equal(f.workflow.operations.get(other.draftId).done,true);assert.equal(f.workflow.status().attention.length,1);
 await assert.rejects(()=>f.workflow.retry(f.input.draftId),{code:'add_recovery_confirmation_required'});
 assert.deepEqual(f.workflow.requeue(f.input.draftId,{confirmed:true}),{draftId:f.input.draftId,done:false,publicationId:accepted.publicationId});await f.workflow.idle();
 assert.equal(f.workflow.operations.get(f.input.draftId).done,true);assert.deepEqual(f.workflow.status().attention,[]);assert.equal(f.monitors.publications().length,2);
}finally{f.close();}});

test('tag receipt survives a failed progress save and never restores a manually removed assignment on retry',async()=>{const f=await setup({workflowOptions:{retryDelays:[100000]}});try{
 const tags=new TagStore(f.metadata);tags.save({expectedRevision:0,items:[{id:'tag-science',label:'Science',publicationIds:[]},{id:'tag-other',label:'Other',publicationIds:[]}]});f.drafts.tags=tags;f.workflow.tags=tags;f.drafts.drafts.get(f.input.draftId).choices.tags=[{id:'tag-science',label:'Science'}];
 const input={...f.input,tagIds:['tag-science']},save=f.workflow.save.bind(f.workflow);let failed=false;f.workflow.save=(id,op)=>{if(op.tagsAssigned&&!failed){failed=true;op.tagsAssigned=false;throw Error('checkpoint failed');}save(id,op);};
 const accepted=await f.workflow.add(input);await f.workflow.idle();assert.equal(failed,true);
 const publicationId=accepted.publicationId;assert.deepEqual(tags.get().items[0].publicationIds,[publicationId]);assert.equal(f.workflow.status().items[0].lastError.stage,'tags');
 const state=tags.get();tags.save({expectedRevision:state.revision,items:state.items.map(t=>({...t,publicationIds:t.id==='tag-other'?[publicationId]:[]}))});
 await f.workflow.retry(input.draftId,{confirmed:true});
 assert.deepEqual(tags.get().items[0].publicationIds,[]);assert.deepEqual(tags.get().items[1].publicationIds,[publicationId]);assert.equal(f.metadata.list('publication').length,1);
}finally{f.close();}});

test('selected edition identifiers survive creation and monitoring none stays disabled',async()=>{const f=await setup();try{
 const draft=f.drafts.drafts.get(f.input.draftId);draft.editionOptions[0].issn='1469-8552';draft.editionOptions[0].issnL='1469-8552';
 const {result}=await added(f,{...f.input,monitorMode:'none'});assert.equal(f.metadata.get('edition',result.editionId).document.issn,'1469-8552');assert.equal(f.metadata.get('edition',result.editionId).document.issnL,'1469-8552');assert.equal(f.monitors.publications()[0].enabled,false);assert.equal(f.monitors.list().length,0);
}finally{f.close();}});

test('confirmed initial source mapping refreshes future issues without another manual import',async()=>{const f=await setup();let now=Date.now(),fetches=0;const initial=structuredClone(f.drafts.drafts.get(f.input.draftId).issueCandidates);
 const sources=new MagazineMetadata({metadata:f.metadata,clock:()=>now,provider:{preview:async()=>{fetches++;return {source:{provider:'pocketmags',record:'https://pocketmags.com/example',retrievedAt:new Date(now).toISOString()},verification:'retailer-supplied-unverified',coverage:'Fixture',issues:[...initial,{sourceIssueId:'future',sourceUrl:'https://pocketmags.com/example/january',coverLabel:'January 2027',coverDate:'2027-01',datePrecision:'month',number:null,kind:'regular'}]};}}});f.workflow.magazineMetadata=sources;
 try{const {result}=await added(f);assert.equal(fetches,0);assert.equal(sources.status().mappings[0].autoApply,true);assert.ok(sources.status().mappings[0].reviewedAt);sources.save({expectedRevision:sources.status().revision,settings:{enabled:true,intervalHours:24}});now+=25*3600000;await sources.tick();assert.equal(fetches,1);assert.equal(f.metadata.list('issue').length,4);
  const future=f.metadata.list('issue').find(i=>i.document.coverLabel==='January 2027');assert.equal(future.document.status,'user-verified');assert.equal(future.document.releaseDate,null);f.monitors.reconcilePublications(f.metadata,f.profiles,[]);assert.equal(f.monitors.get(future.id).nextSearchAt,0);assert.equal(f.monitors.get(future.id).parentEditionId,result.editionId);
  const unknown=f.metadata.list('issue').find(i=>i.document.coverLabel==='Winter special label');assert.equal(unknown.document.coverDate,null);assert.equal(sources.status().mappings[0].pending,null);
 }finally{await sources.close();f.close();}});

// The process is lost right after a progress mark: nothing more runs, the stores are closed and opened again.
async function crashFixture(stage){
 const seed=await setup({searchOnAdd:true}),input={...seed.input,enableMetadataRefresh:false},plan=seed.drafts.resolve(input);seed.close();
 const directory=await mkdtemp(path.join(os.tmpdir(),'magarr-add-'));let metadata,monitors,profiles,workflow,resolves=0;
 const open=async()=>{metadata=new MetadataStore(path.join(directory,'metadata.sqlite'));monitors=new MonitorStore(path.join(directory,'monitors.sqlite'));profiles=new ProfileStore(path.join(directory,'profiles.sqlite'));workflow=await MagazineAddWorkflow.fromRoot(directory,{metadata,monitors,profiles,jobs:{all:()=>[]},drafts:{resolve:()=>{if(++resolves>1)throw Error('Recovery must not resolve or fetch a new draft');return structuredClone(plan);}},rootFolders:{status:async()=>({revision:0}),assign:async()=>{}}});};
 const close=()=>{workflow.close();monitors.close();profiles.close();metadata.close();};
 try{
  await open();const save=workflow.save.bind(workflow);
  workflow.save=(id,op)=>{if(stage==='metadata'&&op.inserted&&!op.rootAssigned||stage==='root'&&op.rootAssigned&&!op.reconciled||stage==='queue'&&op.done){workflow.stopped=true;throw Error('Simulated process loss before the progress mark');}save(id,op);};
  const accepted=await workflow.add(input);await workflow.idle();
  const publicationId=metadata.list('publication')[0].id;assert.equal(publicationId,accepted.publicationId);let child=monitors.list()[0],revision=child?.revision;
  if(stage==='queue'){assert.equal(monitors.db.prepare('SELECT count(*) AS count FROM add_search_receipts').get().count,1);monitors.save({...child,nextSearchAt:123456,status:'no-eligible-release',revision:revision+1});revision++;}
  close();await open();
  assert.deepEqual(workflow.status().items.map(item=>item.publicationId),[publicationId]);
  const resumed=await workflow.resume();assert.equal(resumed.length,1);assert.equal(resumed[0].error,undefined);assert.equal(resumed[0].result.publicationId,publicationId);assert.equal(resumed[0].result.pending,false);
  assert.equal(metadata.list('publication').length,1);assert.equal(metadata.list('edition').length,1);assert.equal(metadata.list('issue').length,3);assert.equal(resolves,1);
  if(stage==='queue'){assert.equal(monitors.list()[0].revision,revision);assert.equal(monitors.list()[0].nextSearchAt,123456);}else assert.equal(monitors.list()[0].status,'search-queued');
  assert.deepEqual(await workflow.resume(),[]);close();await open();assert.deepEqual(await workflow.add(input),resumed[0].result);assert.equal(resolves,1);
 }finally{close();assert.ok(path.resolve(directory).startsWith(path.join(os.tmpdir(),'magarr-add-')));await rm(directory,{recursive:true,force:true});}
}
test('restart after the magazine was saved resumes with the saved IDs without inserting twice',()=>crashFixture('metadata'));
test('restart after root assignment resumes remaining configuration',()=>crashFixture('root'));
test('restart after queue commit does not reset an already processed search',()=>crashFixture('queue'));

test('an addition saved by the previous version is picked up where it stopped and finished',async()=>{
 const seed=await setup(),plan=seed.drafts.resolve(seed.input);seed.close();delete plan.issueProvenance;delete plan.lookup;
 const directory=await mkdtemp(path.join(os.tmpdir(),'magarr-add-'));let metadata,monitors,profiles,workflow;
 try{
  metadata=new MetadataStore(path.join(directory,'metadata.sqlite'));monitors=new MonitorStore(path.join(directory,'monitors.sqlite'));profiles=new ProfileStore(path.join(directory,'profiles.sqlite'));
  // What the old workflow left behind: the magazine and its issues stored, the folder set, then a failure it repeated at every start.
  const scratch=await MagazineAddWorkflow.fromRoot(directory,{metadata,monitors,profiles,jobs:{all:()=>[]},drafts:{}});
  const old={plan,fingerprint:'x',input:{...seed.input},publicationId:'publication-old',editionId:'edition-old',inserted:true,tagsAssigned:true,rootAssigned:true,lastError:{code:'initial_source_review_required',at:'2026-12-20T00:00:00.000Z'}};
  scratch.stageCatalogue('old-draft',{...structuredClone(old),inserted:false});scratch.stageIssues('old-draft',{...structuredClone(old)});
  scratch.db.prepare('DELETE FROM add_operations').run();scratch.db.prepare('INSERT INTO add_operations VALUES(?,?)').run('old-draft',JSON.stringify(old));scratch.close();
  workflow=await MagazineAddWorkflow.fromRoot(directory,{metadata,monitors,profiles,jobs:{all:()=>[]},drafts:{},rootFolders:{status:async()=>({revision:0}),assign:async()=>{throw Error('The folder was already set');}}});
  assert.deepEqual(workflow.status().items.map(item=>[item.publicationId,item.stage]),[['publication-old','configuration']]);
  const resumed=await workflow.resume();assert.equal(resumed[0].error,undefined);assert.equal(resumed[0].result.publicationId,'publication-old');assert.equal(resumed[0].result.issuesAdded,3);
  assert.deepEqual(workflow.status(),{running:false,items:[],attention:[],batches:[]});assert.equal(metadata.list('issue').length,3);assert.equal(monitors.publications()[0].enabled,true);assert.equal(monitors.list().length,1);
 }finally{workflow?.close();monitors.close();profiles.close();metadata.close();await rm(directory,{recursive:true,force:true});}
});

test('unchecked metadata updates preserve globally disabled scheduler',async()=>{const f=await setup();let enabled=false,mapped;
 f.workflow.magazineMetadata={status:()=>({revision:0,settings:{enabled},mappings:mapped?[mapped]:[]}),map:input=>{mapped={...input,id:'mapping'};},save:()=>{enabled=true;},reviewInitialMapping:()=>{throw Error('Should not arm automatic refresh')}};
 try{const {result}=await added(f,{...f.input,enableMetadataRefresh:false});assert.equal(result.pending,false);assert.equal(enabled,false);assert.equal(mapped.scheduled,false);assert.equal(mapped.followNewIssues,false);}finally{f.close();}});

test('startup recovery reports unavailable roots and restored plans require explicit retry',async()=>{let offline=true;
 const f=await setup({rootFolders:{status:async()=>({revision:0}),assign:async()=>{if(offline)throw Error('offline')}},workflowOptions:{retryDelays:[100000,100000,100000]}});try{
 await f.workflow.add(f.input);await f.workflow.idle();
 const result=await f.workflow.resume();assert.equal(result.length,1);assert.equal(result[0].error,'add_recovery_attention');assert.equal(f.workflow.status().attention[0].lastError.code,'add_recovery_attention');assert.equal(f.workflow.status().attention[0].retrying,true);
 f.workflow.suspendPending('restored_backup');offline=false;assert.deepEqual(await f.workflow.resume(),[]);
 assert.deepEqual(f.workflow.status().items.map(item=>[item.suspended,item.reason,item.state]),[[true,'restored_backup','suspended']]);assert.deepEqual(f.workflow.status().attention,[]);
 await assert.rejects(()=>f.workflow.add(f.input),{code:'add_recovery_suspended'});await assert.rejects(()=>f.workflow.retry(f.input.draftId),{code:'add_recovery_confirmation_required'});
 const recovered=await f.workflow.retry(f.input.draftId,{confirmed:true});assert.ok(recovered.publicationId);assert.equal(f.workflow.status().items.length,0);assert.equal(f.metadata.list('publication').length,1);
}finally{f.close();}});

test('forecast issues are stored as forecasts, stay monitorable, and verified retailer issues are unchanged',async()=>{const {selectMonitoredIssues}=await import('../src/monitor-selection.mjs');
 const f=await setup();try{const {result:stored}=await added(f),retail=f.metadata.list('issue').filter(i=>i.document.editionId===stored.editionId);assert.ok(retail.length>0&&retail.every(i=>i.document.status==='user-verified'&&i.document.summary===''));}finally{f.close();}
 const g=await setup();try{g.drafts.discovery={search:async()=>({items:[{id:'arch',source:'Internet Archive',sourceUrl:'',title:'Forecast Monthly',frequency:'monthly'}]})};g.drafts.clock=()=>Date.UTC(2026,11,23);const draft=await g.drafts.prepare({query:'forecast',candidateId:'arch'},{wait:true});assert.equal(draft.issueSource.kind,'forecast');assert.equal(draft.source.record,'magarr-search:arch');
  const {result}=await added(g,{...draft.defaults,draftId:draft.draftId,confirmed:true}),issues=g.metadata.list('issue').filter(i=>i.document.editionId===result.editionId);
  assert.equal(issues.length,24);assert.ok(issues.every(i=>i.document.status==='forecast'&&/estimate/.test(i.document.summary)));assert.equal(issues.some(i=>['user-verified','publisher-verified'].includes(i.document.status)),false);
  assert.equal(selectMonitoredIssues({editionId:result.editionId,mode:'all',baselineIds:[],issueKinds:['regular']},issues).length,24);
 }finally{g.close();}});

test('accepting an addition is one durable save, and nothing is left behind when the magazine cannot be saved',async()=>{const f=await setup();try{
 const insert=f.metadata.insertBatch.bind(f.metadata);f.metadata.insertBatch=()=>{throw Object.assign(Error('disk full'),{code:'catalogue_write_failed'});};
 await assert.rejects(()=>f.workflow.add(f.input),{code:'catalogue_write_failed'});assert.equal(f.workflow.operations.size,0);assert.deepEqual(f.workflow.status().items,[]);assert.equal(f.workflow.db.prepare('SELECT count(*) AS count FROM add_operations').get().count,0);
 // The same confirmed form can simply be sent again.
 f.metadata.insertBatch=insert;const {result}=await added(f);assert.equal(result.issuesAdded,3);assert.equal(f.metadata.list('publication').length,1);
}finally{f.close();}});

test('at a start, issues a source supplied that were stored without a date get the date their label gives; forecasts and hand-made issues are left alone',async()=>{const f=await setup();try{
 const {result}=await added(f),source={provider:'pocketmags',record:'https://pocketmags.com/example',retrievedAt:'2026-12-01T00:00:00.000Z'},base={editionId:result.editionId,number:null,volume:null,coverDate:null,datePrecision:'unknown',releaseDate:null,releaseDateStatus:'unknown',summary:'',kind:'regular',status:'user-verified'};
 f.metadata.insertBatch([{kind:'issue',id:'source-undated',document:{...base,coverLabel:'March 2026'}},{kind:'issue',id:'source-day',document:{...base,coverLabel:'14 February 2026'}},{kind:'issue',id:'source-words',document:{...base,coverLabel:'Spring special'}},{kind:'issue',id:'hand-made',document:{...base,coverLabel:'April 2026'}},{kind:'issue',id:'source-forecast',document:{...base,coverLabel:'May 2026',status:'forecast',summary:'Forecast from the publication frequency; the cover date is an estimate.'}}],source);
 assert.deepEqual(await f.workflow.resume(),[]);
 const dated=id=>{const {document}=f.metadata.get('issue',id);return [document.coverDate,document.datePrecision];};
 assert.deepEqual([dated('source-undated'),dated('source-day'),dated('source-words'),dated('hand-made'),dated('source-forecast')],[['2026-03','month'],['2026-02-14','day'],[null,'unknown'],[null,'unknown'],[null,'unknown']]);
 assert.equal(f.metadata.get('issue','source-undated').revision,2);assert.equal(await f.workflow.redateStored(),0);assert.equal(f.metadata.get('issue','source-undated').revision,2);
}finally{f.close();}});
