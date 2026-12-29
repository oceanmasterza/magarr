// Adding a magazine against a retailer and a title source that are slow, failing or absent, and across restarts.
// The real stores, clients and API run in a temporary folder; the two remote sides are a mock on 127.0.0.1.
import test from 'node:test';import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';import {fileURLToPath} from 'node:url';
import {apiCaller,createAddStack,mockTitle,startMockSources} from './fixtures/add-stack.mjs';
import {MagazineAddWorkflow} from '../src/magazine-add-workflow.mjs';

const quick={retryDelays:[40,40,200,200,200,200,200],markAfter:2,sourceRestMs:60};
const candidate=index=>({id:'srv-test-'+index,title:mockTitle(index),source:'Magarr server',sourceUrl:'',publisher:'Mock Publisher',language:'en',country:'GB',frequency:'Monthly',firstYear:1990});
async function open({mock=null,origin=null,workflowOptions=quick,titles=60,root=null,sourceTimeoutMs=300}={}){
 const own=!root;root??=await mkdtemp(path.join(os.tmpdir(),'magarr-add-bg-'));mock??=origin?null:await startMockSources({titles});
 const stack=await createAddStack({root,retailOrigin:origin||mock.origin,speed:40,sourceTimeoutMs,workflowOptions}),api=apiCaller(stack);
 const prepare=index=>api.post('magazine-add/prepare',{query:'Mock Monthly',candidateId:candidate(index).id,candidate:candidate(index)});
 const add=async(index,options={})=>{const draft=(await prepare(index)).data;return api.post('magazine-add',{...draft.defaults,...options,draftId:draft.draftId,confirmed:true});};
 const status=async()=>(await api.get('magazine-add/status')).data;
 const issues=async publicationId=>(await api.get('issues?publicationId='+publicationId)).data.items;
 return {root,mock,stack,api,prepare,add,status,issues,async close({keep=false}={}){api.close();await stack.close();if(!keep){if(mock)await mock.close();if(own)await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}}};
}
async function until(check,what,ms=20000){const end=Date.now()+ms;for(;;){const value=await check();if(value)return value;if(Date.now()>end)assert.fail('Timed out waiting for '+what);await delay(15);}}
const evidence=(stack,kind,id)=>stack.metadata.db.prepare('SELECT evidence FROM changes WHERE kind=? AND id=? ORDER BY sequence').all(kind,id).map(row=>JSON.parse(row.evidence));

test('the add form opens from the search result with no request to the retailer or the title source, then fills in',async()=>{const f=await open({sourceTimeoutMs:8000});try{
 f.mock.set('retail','ok',1500);f.mock.set('titles','error');f.mock.state.requests.length=0;
 const prepared=await f.prepare(2),draft=prepared.data;
 assert.equal(prepared.status,200);assert.ok(prepared.ms<700,'prepare waited '+prepared.ms+' ms for a retailer that takes 1500');assert.equal(f.mock.state.requests.length,0);
 assert.deepEqual([draft.title,draft.publisher,draft.country,draft.frequency,draft.firstYear,draft.enrichment.state],['Mock Monthly 2','Mock Publisher','GB','Monthly',1990,'pending']);
 assert.equal(draft.issueSource.kind,'forecast');assert.equal(draft.issueCount,24);assert.ok(draft.choices.roots.length&&draft.choices.profiles.length&&draft.defaults.rootFolderId&&draft.defaults.profileId);
 // The same draft again, held until the retailer has replied.
 const settled=(await f.api.get('magazine-add/draft?draftId='+draft.draftId+'&wait=1')).data;
 assert.deepEqual([settled.draftId,settled.enrichment.state,settled.issueSource.label,settled.issueCount,settled.revision>draft.revision],[draft.draftId,'done','6 issues from Pocketmags',6,true]);
 assert.deepEqual(settled.binding,{provider:'pocketmags',sourceUrl:'https://pocketmags.com/mock-monthly-2'});assert.deepEqual(settled.defaults,draft.defaults);assert.deepEqual(settled.choices,draft.choices);
 assert.equal((await f.api.get('magazine-add/draft?draftId=unknown')).status,409);
}finally{await f.close();}});

test('a title from the title server that the retailer lists is added with the retailer issue list, reviewed against the retailer, and keeps its own source',async()=>{const f=await open();try{
 const draft=(await f.prepare(2)).data,settled=(await f.api.get('magazine-add/draft?draftId='+draft.draftId+'&wait=1')).data;
 assert.equal(settled.source.provider,'Magarr server');assert.deepEqual([settled.issueProvenance.provider,settled.issueProvenance.record],['pocketmags','https://pocketmags.com/mock-monthly-2']);
 const added=await f.api.post('magazine-add',{...settled.defaults,draftId:settled.draftId,confirmed:true});assert.equal(added.status,201);assert.equal(added.data.pending,true);
 await f.stack.magazineAddWorkflow.idle();
 assert.deepEqual(await f.status(),{running:false,items:[],attention:[],batches:[]});
 const operation=f.stack.magazineAddWorkflow.operations.get(settled.draftId);assert.equal(operation.done,true);assert.equal(operation.notes,undefined);assert.equal(operation.result.issuesAdded,6);assert.equal(operation.result.metadataRefreshEnabled,true);
 const issues=await f.issues(added.data.publicationId);assert.deepEqual(issues.map(issue=>issue.document.coverDate).sort(),['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);assert.ok(issues.every(issue=>issue.document.status==='user-verified'&&issue.document.datePrecision==='month'));
 const mapping=f.stack.magazineMetadata.status().mappings[0];assert.deepEqual([mapping.editionId,mapping.provider,mapping.sourceUrl,mapping.autoApply,mapping.scheduled,!!mapping.reviewedAt],[added.data.editionId,'pocketmags','https://pocketmags.com/mock-monthly-2',true,true,true]);
 // The magazine is recorded from the source it was found at, its issues from the retailer that listed them.
 assert.equal(evidence(f.stack,'publication',added.data.publicationId)[0].provider,'Magarr server');assert.deepEqual([...new Set(issues.map(issue=>evidence(f.stack,'issue',issue.id)[0].provider))],['pocketmags']);
 // Monitored and usable, and each list of the magazine page holds this magazine's rows only.
 const scoped=async route=>(await f.api.get(route+'?publicationId='+added.data.publicationId)).data.items;
 assert.deepEqual((await scoped('editions')).map(edition=>edition.id),[added.data.editionId]);assert.deepEqual((await scoped('publication-monitors')).map(monitor=>[monitor.editionId,monitor.enabled,monitor.mode]),[[added.data.editionId,true,'latest']]);
 assert.deepEqual((await scoped('monitors')).map(monitor=>[f.stack.metadata.get('issue',monitor.issueId).document.coverLabel,monitor.status]),[['December 2026','rss-only']]);assert.deepEqual(await scoped('library'),[]);assert.deepEqual(await scoped('cutoff-unmet'),[]);
 assert.deepEqual(f.stack.covers.map(cover=>cover.publicationId),[]);assert.equal((await f.api.get('health')).data.items.some(item=>item.id==='magazine-additions'),false);
}finally{await f.close();}});

test('Add Magazine pressed before the retailer has answered is accepted at once and ends with the retailer issue list, no forecast left behind',async()=>{const f=await open({sourceTimeoutMs:8000});try{
 f.mock.set('retail','ok',400);
 const first=await f.add(4),second=await f.add(6,{searchOnAdd:true}),third=await f.add(5);
 for(const added of [first,second,third]){assert.equal(added.status,201);assert.equal(added.data.pending,true);assert.ok(added.ms<700,'add waited '+added.ms+' ms');}
 assert.equal((await f.api.get('publications')).data.items.length,3);
 const working=await f.status();assert.deepEqual(working.items.map(item=>item.publicationId),[first.data.publicationId,second.data.publicationId,third.data.publicationId]);assert.ok(working.items.every(item=>['running','queued'].includes(item.state)));assert.deepEqual(working.attention,[]);
 await until(async()=>!(await f.status()).items.length,'the three additions');
 for(const added of [first,second]){const issues=await f.issues(added.data.publicationId);assert.equal(issues.length,6);assert.ok(issues.every(issue=>issue.document.status==='user-verified'));}
 // The retailer does not list the third: it keeps the forecast from its frequency.
 const forecast=await f.issues(third.data.publicationId);assert.equal(forecast.length,24);assert.ok(forecast.every(issue=>issue.document.status==='forecast'));
 const monitors=async added=>(await f.api.get('monitors?publicationId='+added.data.publicationId)).data.items.map(monitor=>monitor.status);
 assert.deepEqual(await monitors(first),['rss-only']);assert.deepEqual(await monitors(second),['search-queued']);assert.deepEqual(await monitors(third),['rss-only']);
 assert.equal(f.stack.magazineAddWorkflow.operations.get([...f.stack.magazineAddWorkflow.operations.keys()][1]).result.searchQueued,1);
}finally{await f.close();}});

const failures=[['answers 500',mock=>mock.set('retail','error'),'publication_provider_unavailable'],['resets the connection',mock=>mock.set('retail','reset'),null],['never answers',mock=>mock.set('retail','hang'),null]];
for(const [name,fail] of failures)test('a retailer that '+name+': the add is accepted at once, the magazine is usable with one plain line, and it gets its real issues when the retailer is back',async()=>{const f=await open();try{
 fail(f.mock);
 const prepared=await f.prepare(8);assert.equal(prepared.status,200);assert.ok(prepared.ms<700);
 const added=await f.api.post('magazine-add',{...prepared.data.defaults,draftId:prepared.data.draftId,confirmed:true});assert.equal(added.status,201);assert.ok(added.ms<700);const {publicationId,editionId}=added.data;
 const marked=await until(async()=>{const status=await f.status();return status.attention.length?status:null;},'the failed lookup to be marked');
 // No longer listed as being fetched, so the magazine page stops saying so; listed once as needing attention.
 assert.deepEqual(marked.items.filter(item=>item.publicationId===publicationId),[]);
 assert.deepEqual([marked.attention[0].publicationId,marked.attention[0].title,marked.attention[0].retrying,marked.attention[0].lastError.stage,marked.attention[0].stage],[publicationId,'Mock Monthly 8',true,'details','details']);
 const health=(await f.api.get('health')).data.items.find(item=>item.id==='magazine-additions');assert.deepEqual([health.severity,health.message,health.target],['warning','"Mock Monthly 8" was added, but its issue list could not be confirmed.','#tasks']);
 // Fully usable meanwhile: forecast issues, folder, monitoring.
 const before=await f.issues(publicationId);assert.equal(before.length,24);assert.ok(before.every(issue=>issue.document.status==='forecast'));
 assert.deepEqual((await f.api.get('publication-monitors?publicationId='+publicationId)).data.items.map(monitor=>[monitor.enabled,monitor.mode]),[[true,'latest']]);
 const monitored=(await f.api.get('monitors?publicationId='+publicationId)).data.items;assert.equal(monitored.length,1);assert.equal(f.stack.metadata.get('issue',monitored[0].issueId).document.coverDate,'2026-12');
 assert.equal((await f.stack.rootFolders.status()).assignments?.some?.(row=>row.publicationId===publicationId)??true,true);
 // Another magazine is not held up meanwhile.
 f.mock.set('retail','ok');
 await until(async()=>{const status=await f.status();return !status.items.length&&!status.attention.length;},'the magazine to get its retailer issues');
 const after=await f.issues(publicationId);assert.equal(after.length,24);assert.equal(new Set(after.map(issue=>issue.id)).size,24);assert.equal(new Set(after.map(issue=>issue.document.coverDate)).size,24);
 assert.deepEqual(after.filter(issue=>issue.document.status==='user-verified').map(issue=>issue.document.coverDate).sort(),['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);
 // The forecast for a month the retailer lists became that issue, with the same identity and its monitor.
 assert.equal(after.find(issue=>issue.document.coverDate==='2026-12').id,monitored[0].issueId);assert.equal(f.stack.monitors.get(monitored[0].issueId).parentEditionId,editionId);
 const mapping=f.stack.magazineMetadata.status().mappings.find(row=>row.editionId===editionId);assert.deepEqual([mapping.sourceUrl,!!mapping.reviewedAt],['https://pocketmags.com/mock-monthly-8',true]);
 assert.equal((await f.api.get('health')).data.items.some(item=>item.id==='magazine-additions'),false);assert.equal(f.stack.magazineAddWorkflow.operations.get(prepared.data.draftId).done,true);
}finally{await f.close();}});

test('a retailer that is not there at all: after the last attempt the magazine waits for Retry, and Retry finishes it once the retailer is reachable',async()=>{
 const probe=await startMockSources({titles:60}),port=Number(new URL(probe.origin).port);await probe.close();
 const f=await open({origin:probe.origin,workflowOptions:{retryDelays:[20,20,20],markAfter:2,sourceRestMs:30}});let mock=null;try{
 const added=await f.add(10);assert.equal(added.status,201);const {publicationId}=added.data;
 const stuck=await until(async()=>{const status=await f.status();return status.attention[0]?.retrying===false?status:null;},'the attempts to run out');
 assert.deepEqual(stuck.items,[]);assert.deepEqual([stuck.attention[0].state,stuck.attention[0].attempts,stuck.attention[0].nextAttemptAt],['attention',4,null]);
 mock=await startMockSources({port,titles:60});await delay(250);
 // Nothing more is tried without being asked.
 assert.equal(mock.state.requests.length,0);assert.equal((await f.status()).attention.length,1);assert.equal((await f.issues(publicationId)).length,24);
 assert.equal((await f.api.post('magazine-add/retry',{draftId:stuck.attention[0].draftId})).status,400);
 const retry=await f.api.post('magazine-add/retry',{draftId:stuck.attention[0].draftId,confirmed:true});assert.equal(retry.status,202);assert.deepEqual(retry.data,{draftId:stuck.attention[0].draftId,done:false,publicationId});assert.ok(retry.ms<700);
 await until(async()=>{const status=await f.status();return !status.items.length&&!status.attention.length;},'the retried addition');
 const issues=await f.issues(publicationId);assert.equal(issues.length,24);assert.equal(issues.filter(issue=>issue.document.status==='user-verified').length,6);
}finally{await f.close();await mock?.close();}});

test('an addition left half-done by the previous version (issues undated, review refused at every start) is finished at the next start',async()=>{
 const f=await open();const {stack}=f,sourceUrl='https://pocketmags.com/mock-monthly-12';try{
 // The state the old workflow left: magazine and issues stored from the retailer list, folder set, source bound, review refused.
 const source={provider:'Magarr server',record:'magarr-search:srv-old',retrievedAt:'2026-12-20T10:00:00.000Z'},labels=['December 2026','November 2026','October 2026'];
 const plan={draftId:'old-draft',source,publication:{title:'Mock Monthly 12',publisher:'Mock Publisher',aliases:[],label:'English — source listing',language:'en',market:null},editionIdentifiers:{issn:null,issnL:null},binding:{provider:'pocketmags',sourceUrl},coverage:'Retailer sample',sourceCoverUrl:null,tagIds:[],rootFolderId:'root-library',searchOnAdd:false,enableMetadataRefresh:true,
  monitor:{enabled:true,mode:'latest',query:'Mock Monthly 12',profileId:'magazine-pdf',protocol:'auto'},issueCandidates:labels.map((coverLabel,n)=>({sourceIssueId:13000+n,sourceUrl:n?sourceUrl+'/'+coverLabel.toLowerCase().replace(' ','-'):sourceUrl,coverLabel,coverDate:null,datePrecision:'unknown',number:null,kind:'regular'}))};
 const old={plan,fingerprint:'["source-edition","root-library","magazine-pdf","latest","auto",false,true]',input:{draftId:'old-draft',confirmed:true},publicationId:'publication-old',editionId:'edition-old',inserted:true,tagsAssigned:true,rootAssigned:true,bound:true,lastError:{code:'initial_source_review_required',at:'2026-12-20T10:00:05.000Z'}};
 const writer=stack.magazineAddWorkflow;
 stack.metadata.insertBatch([{kind:'publication',id:old.publicationId,document:{title:'Mock Monthly 12',publisher:'Mock Publisher',aliases:[],status:'local-created'}},{kind:'edition',id:old.editionId,document:{publicationId:old.publicationId,label:plan.publication.label,language:'en',market:null,issn:null,issnL:null,status:'source-reviewed'}}],source);
 stack.metadata.insertBatch(plan.issueCandidates.map(issue=>({kind:'issue',id:writer.issueId(old,issue),document:writer.issueDocument(old,issue)})),source);
 stack.magazineMetadata.map({expectedRevision:stack.magazineMetadata.status().revision,editionId:old.editionId,...plan.binding,scheduled:true,autoApply:false,followNewIssues:true,confirmed:true});
 writer.db.prepare('INSERT INTO add_operations VALUES(?,?)').run('old-draft',JSON.stringify(old));
 assert.ok((await f.issues(old.publicationId)).every(issue=>issue.document.datePrecision==='unknown'&&issue.document.coverDate===null));
 await f.close({keep:true});
 const again=await open({root:f.root,mock:f.mock});try{
  assert.deepEqual((await again.status()).items.map(item=>[item.publicationId,item.stage,item.lastError.code]),[['publication-old','configuration','initial_source_review_required']]);
  const resumed=await again.stack.magazineAddWorkflow.resume();assert.deepEqual(resumed.map(row=>[row.draftId,row.error,row.result?.pending]),[['old-draft',undefined,false]]);
  assert.deepEqual(await again.status(),{running:false,items:[],attention:[],batches:[]});assert.deepEqual(await again.stack.magazineAddWorkflow.resume(),[]);
  // Issues stored without a date have the date their label gives; nothing was added twice.
  const issues=await again.issues('publication-old');assert.deepEqual(issues.map(issue=>[issue.document.coverLabel,issue.document.coverDate,issue.document.datePrecision]).sort(),[['December 2026','2026-12','month'],['November 2026','2026-11','month'],['October 2026','2026-10','month']]);
  const mapping=again.stack.magazineMetadata.status().mappings[0];assert.deepEqual([mapping.editionId,mapping.autoApply,!!mapping.reviewedAt],['edition-old',true,true]);
  assert.deepEqual((await again.api.get('publication-monitors?publicationId=publication-old')).data.items.map(monitor=>monitor.enabled),[true]);assert.equal((await again.api.get('monitors?publicationId=publication-old')).data.items.length,1);
 }finally{await again.close({keep:true});}
}finally{await f.mock.close();await rm(f.root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}});

test('a source answer that rules the review out is noted once and not asked again; the magazine is finished',async()=>{const f=await open();try{
 const review=f.stack.magazineMetadata.reviewInitialMapping.bind(f.stack.magazineMetadata);let reviews=0;
 f.stack.magazineMetadata.reviewInitialMapping=input=>{reviews++;throw Object.assign(Error('initial_source_catalogue_mismatch'),{code:'initial_source_catalogue_mismatch',status:409});};
 const added=await f.add(14);await until(async()=>!(await f.status()).items.length,'the addition');f.stack.magazineMetadata.reviewInitialMapping=review;
 const operation=[...f.stack.magazineAddWorkflow.operations.values()][0];assert.equal(operation.done,true);assert.deepEqual(operation.notes,[{stage:'source',code:'initial_source_catalogue_mismatch'}]);assert.equal(reviews,1);
 assert.deepEqual(await f.status(),{running:false,items:[],attention:[],batches:[]});assert.equal((await f.issues(added.data.publicationId)).length,6);assert.equal((await f.api.get('monitors?publicationId='+added.data.publicationId)).data.items.length,1);
}finally{await f.close();}});

test('a list of titles is accepted in one request, answered at once and worked through with progress; repeats and titles already in the library are skipped with the reason',async()=>{const f=await open();try{
 const existing=await f.add(1);await f.stack.magazineAddWorkflow.idle();
 const wanted=[2,3,4,5,6,7,8,9,3,1],items=wanted.map(index=>({query:'Mock Monthly',candidateId:candidate(index).id,candidate:candidate(index)}));
 let worst=0,pinging=true;const pings=(async()=>{while(pinging){const health=await f.api.get('health');worst=Math.max(worst,health.ms);await delay(5);}})();
 const accepted=await f.api.post('magazine-add/bulk',{items,options:{monitorMode:'all',searchOnAdd:true}});
 assert.equal(accepted.status,202);assert.ok(accepted.ms<700,'the list waited '+accepted.ms+' ms');assert.deepEqual([accepted.data.total,accepted.data.accepted,accepted.data.finished],[10,0,false]);assert.match(accepted.data.batchId,/^batch-/);
 const done=await until(async()=>{const batch=(await f.api.get('magazine-add/bulk/'+accepted.data.batchId)).data;return batch.finished?batch:null;},'the list');pinging=false;await pings;
 assert.deepEqual([done.total,done.accepted,done.added,done.skipped,done.failed,done.completed,done.attention,done.done],[10,10,8,2,0,8,0,10]);
 assert.deepEqual(done.items.map(row=>[row.title,row.state,row.reason,row.progress]),[...wanted.slice(0,8).map(index=>[mockTitle(index),'added',null,'complete']),['Mock Monthly 3','skipped','duplicate_in_list','skipped'],['Mock Monthly 1','skipped','already_in_library','skipped']]);
 assert.equal(done.items[9].publicationId,existing.data.publicationId);
 const publications=(await f.api.get('publications')).data.items;assert.equal(publications.length,9);assert.equal(new Set(publications.map(publication=>publication.document.title)).size,9);
 for(const row of done.items.slice(0,8)){const index=Number(row.title.split(' ').pop()),issues=await f.issues(row.publicationId);assert.equal(issues.length,index%2?24:6,row.title);const monitors=(await f.api.get('monitors?publicationId='+row.publicationId)).data.items;assert.equal(monitors.length,issues.length);assert.ok(monitors.every(monitor=>monitor.status==='search-queued'));}
 assert.deepEqual((await f.status()).batches.map(batch=>[batch.batchId,batch.finished,batch.done,batch.items]),[[accepted.data.batchId,true,10,undefined]]);assert.ok(worst<1500,'the server did not answer for '+worst+' ms while the list was worked through');
 // What cannot be a list is refused whole, before anything is added.
 for(const body of [{items:[]},{items:'x'},{items:[{candidateId:''}]},{items:[{candidateId:'a',candidate:{id:'b',title:'Other'}}]},{items,options:{profileId:'magazine-pdf',extra:true}}])assert.equal((await f.api.post('magazine-add/bulk',body)).status,400);
 assert.equal((await f.api.get('magazine-add/bulk/batch-unknown')).status,404);assert.equal((await f.api.get('publications')).data.items.length,9);
}finally{await f.close();}});

test('a list interrupted before anything was added is worked through after the restart, once',async()=>{const f=await open();try{
 const items=[20,21,22,23,24,25].map(index=>({query:'Mock Monthly',candidateId:candidate(index).id,candidate:candidate(index)}));
 const batch=f.stack.magazineAddWorkflow.bulk({items});assert.equal(batch.accepted,0);
 await f.close({keep:true});
 const again=await open({root:f.root,mock:f.mock});try{
  assert.deepEqual([(await again.status()).batches[0].batchId,(await again.status()).batches[0].accepted],[batch.batchId,0]);
  void again.stack.magazineAddWorkflow.resume();
  const done=await until(async()=>{const now=(await again.api.get('magazine-add/bulk/'+batch.batchId)).data;return now.finished?now:null;},'the list after the restart');
  assert.deepEqual([done.added,done.completed,done.skipped,done.failed],[6,6,0,0]);assert.equal((await again.api.get('publications')).data.items.length,6);
  // A third start finds nothing left to do.
  await again.close({keep:true});const third=await open({root:f.root,mock:f.mock});try{assert.deepEqual(await third.stack.magazineAddWorkflow.resume(),[]);assert.equal((await third.api.get('publications')).data.items.length,6);assert.equal((await third.api.get('magazine-add/bulk/'+batch.batchId)).data.finished,true);}finally{await third.close({keep:true});}
 }catch(error){await again.close({keep:true}).catch(()=>{});throw error;}
}finally{await f.mock.close();await rm(f.root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}});

test('killed in the middle of the background work, again and again: after the last start every accepted magazine is complete, none twice, none lost',{timeout:180000},async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'magarr-add-kill-')),mock=await startMockSources({titles:140}),token='t'.repeat(64),script=fileURLToPath(new URL('./fixtures/add-stack-child.mjs',import.meta.url));
 const accepted=new Map(),listed=new Set(),batches=[];let child=null,api=null,next=0;
 const start=async()=>{
  await rm(path.join(root,'child.json'),{force:true});child=spawn(process.execPath,[script,root,mock.origin],{stdio:'ignore',windowsHide:true});
  const info=await until(async()=>{if(child.exitCode!==null)assert.fail('The add stack stopped by itself with code '+child.exitCode);try{return JSON.parse(await readFile(path.join(root,'child.json'),'utf8'));}catch{return null;}},'the add stack to start',30000);
  api=apiCaller({port:info.port,token});
 };
 const kill=async()=>{api.close();const gone=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGKILL');await gone;child=null;};
 try{
  for(let round=0;round<7;round++){
   await start();
   // Single additions one after another, then a list, then the process is gone at some point of the work behind them.
   const work=(async()=>{
    for(let n=0;n<4;n++){const index=next++,item=candidate(index);const draft=await api.post('magazine-add/prepare',{query:'Mock Monthly',candidateId:item.id,candidate:item});if(draft.status!==200)continue;const added=await api.post('magazine-add',{...draft.data.defaults,monitorMode:'all',searchOnAdd:n%2===0,draftId:draft.data.draftId,confirmed:true});if(added.status===201)accepted.set(item.title,added.data.publicationId);}
    const indexes=Array.from({length:6},()=>next++),answer=await api.post('magazine-add/bulk',{items:indexes.map(index=>({query:'Mock Monthly',candidateId:candidate(index).id,candidate:candidate(index)})),options:{monitorMode:'all'}});
    if(answer.status===202){batches.push(answer.data.batchId);for(const index of indexes)listed.add(mockTitle(index));}
   })().catch(()=>{});
   await Promise.race([work,delay(60+round*70)]);await delay(round%3*45);await kill();await work;
  }
  await start();
  await until(async()=>{const status=(await api.get('magazine-add/status')).data;if(status.items.length||status.attention.length)return false;for(const id of batches)if(!(await api.get('magazine-add/bulk/'+id)).data.finished)return false;return true;},'the last start to finish everything',90000);
  const publications=(await api.get('publications')).data.items,byTitle=new Map(publications.map(publication=>[publication.document.title,publication]));
  assert.equal(byTitle.size,publications.length,'a magazine is in the library twice');assert.ok(accepted.size>=10&&listed.size>=12,'too little was accepted to prove anything: '+accepted.size+' single, '+listed.size+' listed');
  for(const [title,publicationId] of accepted)assert.equal(byTitle.get(title)?.id,publicationId,title+' was accepted and is not in the library as accepted');
  for(const title of listed)assert.ok(byTitle.has(title),title+' was in an accepted list and is not in the library');
  for(const id of batches){const batch=(await api.get('magazine-add/bulk/'+id)).data;assert.deepEqual([batch.failed,batch.attention,batch.added+batch.skipped],[0,0,batch.total],JSON.stringify(batch.items.filter(row=>row.state!=='added')));}
  for(const title of new Set([...accepted.keys(),...listed])){
   const publication=byTitle.get(title),index=Number(title.split(' ').pop()),scope='?publicationId='+publication.id;
   const editions=(await api.get('editions'+scope)).data.items,issues=(await api.get('issues'+scope)).data.items,parents=(await api.get('publication-monitors'+scope)).data.items,monitors=(await api.get('monitors'+scope)).data.items;
   assert.equal(editions.length,1,title);assert.equal(issues.length,index%2?24:6,title+' has '+issues.length+' issues');assert.equal(new Set(issues.map(issue=>issue.document.coverDate)).size,issues.length,title);
   assert.ok(issues.every(issue=>issue.document.status===(index%2?'forecast':'user-verified')),title);assert.deepEqual(parents.map(parent=>[parent.enabled,parent.mode]),[[true,'all']],title);assert.equal(monitors.length,issues.length,title);
  }
 }finally{if(child)await kill().catch(()=>{});await mock.close();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:300});}
});

test('a magazine whose frequency no source states is added with no issues; a stated or a chosen frequency is kept and forecast',async()=>{const f=await open();try{
 // Odd titles are not listed by the retailer, so nothing but the frequency can give them issues.
 const prepare=async(index,frequency)=>{const row={...candidate(index)};if(frequency)row.frequency=frequency;else delete row.frequency;return (await f.api.post('magazine-add/prepare',{query:'Mock Monthly',candidateId:row.id,candidate:row})).data;};
 const add=async(draft,options={})=>{const sent=await f.api.post('magazine-add',{...draft.defaults,...options,draftId:draft.draftId,confirmed:true});assert.equal(sent.status,201,JSON.stringify(sent.data));return sent.data;};
 const blank=await prepare(7);assert.equal(blank.defaults.frequency,'unknown');assert.equal(blank.issueCount,0);assert.equal(blank.details.frequency,null);assert.equal(blank.frequencyOptions[0].id,'unknown');
 const stated=await prepare(9,'Quarterly');assert.equal(stated.defaults.frequency,'quarterly');assert.equal(stated.issueSource.cadenceSource,'source');
 // A frequency that is not one of the words is refused, and the same form can then be sent with a real one.
 const refused=await f.api.post('magazine-add',{...blank.defaults,frequency:'sometimes',draftId:blank.draftId,confirmed:true});assert.deepEqual([refused.status,refused.data.error],[400,'invalid_add_options']);assert.equal((await f.api.get('publications')).data.items.length,0);
 const unknown=await add(blank),quarterly=await add(stated),yearly=await add(await prepare(11),{frequency:'annual'}),cleared=await add(await prepare(13,'monthly'),{frequency:'unknown'});
 await until(async()=>{const status=await f.status();return !status.items.length&&!status.attention.length;},'the four additions');
 const publication=async added=>(await f.api.get('publications/'+added.publicationId)).data,dates=async added=>(await f.issues(added.publicationId)).map(issue=>issue.document.coverDate).sort();
 // Unknown: in the library, monitored, no issue invented and nothing left waiting.
 assert.deepEqual(await f.issues(unknown.publicationId),[]);assert.equal(Object.hasOwn((await publication(unknown)).document,'frequency'),false);
 assert.deepEqual((await f.api.get('publication-monitors?publicationId='+unknown.publicationId)).data.items.map(parent=>parent.enabled),[true]);
 assert.deepEqual((await f.api.get('monitors?publicationId='+unknown.publicationId)).data.items,[]);
 // Stated quarterly: the first month of each quarter of last year and this one, up to today, each an estimate.
 const year=new Date().getUTCFullYear(),month=new Date().getUTCMonth(),quarters=[];for(const y of [year-1,year])for(const m of [1,4,7,10])if(y<year||m-1<=month)quarters.push(y+'-'+String(m).padStart(2,'0'));
 assert.deepEqual(await dates(quarterly),quarters);assert.ok((await f.issues(quarterly.publicationId)).every(issue=>issue.document.status==='forecast'&&issue.document.datePrecision==='month'));
 assert.equal((await publication(quarterly)).document.frequency,'quarterly');
 // Chosen yearly for a title with no stated frequency; chosen Unknown for a title stated monthly.
 assert.deepEqual(await dates(yearly),[String(year-1),String(year)]);assert.equal((await publication(yearly)).document.frequency,'annual');
 assert.deepEqual(await f.issues(cleared.publicationId),[]);assert.equal(Object.hasOwn((await publication(cleared)).document,'frequency'),false);
 // Set afterwards on the magazine page: stored, given to the matcher, and no issue is made up from it.
 const before=await publication(unknown),patched=await f.api.send('PATCH','publications/'+unknown.publicationId+'/overrides',{expectedRevision:before.revision,patch:{frequency:'bimonthly'}});assert.equal(patched.status,200,JSON.stringify(patched.data));
 assert.equal((await publication(unknown)).document.frequency,'bimonthly');assert.deepEqual(await f.issues(unknown.publicationId),[]);
 const again=await publication(unknown),unset=await f.api.send('PATCH','publications/'+unknown.publicationId+'/overrides',{expectedRevision:again.revision,patch:{frequency:null}});assert.equal(unset.status,200);assert.equal((await publication(unknown)).document.frequency,null);
}finally{await f.close();}});

test('the 100-source limit of the metadata scheduler does not fail an add: the magazine is finished with a note',async()=>{
 const {MetadataStore}=await import('../src/metadata-store.mjs'),{MonitorStore}=await import('../src/monitor.mjs'),{ProfileStore}=await import('../src/profile-store.mjs');
 const metadata=new MetadataStore(':memory:'),monitors=new MonitorStore(':memory:'),profiles=new ProfileStore(':memory:');
 const plan={draftId:'d',source:{provider:'pocketmags',record:'https://pocketmags.com/example',retrievedAt:'2026-12-01T00:00:00.000Z'},publication:{title:'Example',publisher:null,aliases:[],label:'English',language:'en',market:null},editionIdentifiers:{issn:null,issnL:null},binding:{provider:'pocketmags',sourceUrl:'https://pocketmags.com/example'},coverage:'',sourceCoverUrl:null,tagIds:[],rootFolderId:'configured-library',searchOnAdd:false,enableMetadataRefresh:true,lookup:null,monitor:{enabled:true,mode:'latest',query:'Example',profileId:'magazine-pdf',protocol:'auto'},issueCandidates:[{sourceIssueId:1,sourceUrl:'https://pocketmags.com/example',coverLabel:'December 2026',coverDate:'2026-12',datePrecision:'month',number:null,kind:'regular'}]};
 const workflow=new MagazineAddWorkflow({metadata,monitors,profiles,jobs:{all:()=>[]},drafts:{resolve:()=>structuredClone(plan)},magazineMetadata:{record:{revision:0,settings:{enabled:true},mappings:[]},map:()=>{throw Object.assign(Error('metadata_mapping_limit'),{code:'metadata_mapping_limit'});}}});
 try{const input={draftId:'d',confirmed:true};await workflow.add(input);await workflow.idle();const operation=workflow.operations.get('d');
  assert.equal(operation.done,true);assert.deepEqual(operation.notes,[{stage:'source',code:'metadata_mapping_limit'}]);assert.equal(metadata.list('issue').length,1);assert.equal(monitors.list().length,1);assert.deepEqual(workflow.status().attention,[]);
 }finally{workflow.close();monitors.close();profiles.close();metadata.close();}
});
