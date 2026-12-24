import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {MetadataStore} from '../src/metadata-store.mjs';
import {MonitorStore,MonitorWorker} from '../src/monitor.mjs';
import {ProfileStore} from '../src/profile-store.mjs';
import {RootFolders} from '../src/root-folders.mjs';
import {MetadataCache} from '../src/metadata-cache.mjs';
import {MagazineMetadata} from '../src/magazine-metadata.mjs';
import {MagazineAdd} from '../src/magazine-add.mjs';
import {MagazineAddWorkflow} from '../src/magazine-add-workflow.mjs';
import {Covers} from '../src/covers.mjs';
import {SourceCovers} from '../src/source-covers.mjs';
import {createApi} from '../src/api.mjs';

test('authenticated source add joins real stores, selected root/profile, cached cover and replay without downloads',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'magarr-core-add-'));
 const metadata=new MetadataStore(':memory:'),profiles=new ProfileStore(':memory:'),monitors=new MonitorStore(':memory:'),metadataCache=new MetadataCache();
 let server,workflow,magazineMetadata,sourceRequests=0,imageRequests=0,downloadCalls=0;
 const token='isolated-core-add-token-'.repeat(3),sourceUrl='https://pocketmags.com/example',imageUrl='https://files.coverscdn.com/imgix-covers/example-cover.png';
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0ZkAAAAASUVORK5CYII=','base64');
 try{
  const libraryRoot=path.join(root,'library'),selectedRoot=path.join(root,'selected-library'),downloadRoot=path.join(root,'downloads');
  await Promise.all([libraryRoot,selectedRoot,downloadRoot].map(p=>mkdir(p,{recursive:true})));
  const jobs={all:()=>[]},rootFolders=new RootFolders({libraryRoot,downloadRoot,metadata,jobs});
  await rootFolders.save({expectedRevision:0,items:[{id:'root-selected',label:'Selected library',path:selectedRoot}]});
  const profile={...profiles.list()[0].document,id:'api-selected',name:'API selected profile'};profiles.save(profile,0);
  const discovery={search:async()=>({items:[{id:'candidate',title:'Example',source:'Pocketmags',sourceUrl}]})};
  const publicationIssues={preview:async options=>metadataCache.wrap('pocketmags-test',options.sourceUrl,async()=>{sourceRequests++;return {publication:{title:'Example',publisher:'Fixture Publisher',language:'en'},latestIssue:{sourceIssueId:'latest',coverLabel:'December 2026',sourceUrl,imageUrl},backIssues:{items:[{sourceIssueId:'older',coverLabel:'November 2026',sourceUrl:sourceUrl+'/november'},{sourceIssueId:'unknown',coverLabel:'Winter special',sourceUrl:sourceUrl+'/winter'}]},specialIssues:{items:[]},coverage:'Synthetic fixture only'};})};
  const covers=new Covers({root,metadata,jobs,sourceCovers:new SourceCovers({root,request:async url=>{assert.equal(url,imageUrl);imageRequests++;return Object.assign(Readable.from([png]),{statusCode:200,headers:{'content-type':'image/png'}});}})});
  magazineMetadata=new MagazineMetadata({metadata,jobs,metadataCache,provider:{preview:async()=>{throw Error('Unexpected publisher request during confirmed add');}}});
  const magazineAdd=new MagazineAdd({discovery,publicationIssues,metadata,profiles,rootFolders,libraryRoot});
  workflow=await MagazineAddWorkflow.fromRoot(root,{drafts:magazineAdd,metadata,profiles,monitors,jobs,rootFolders,magazineMetadata,covers});
  server=createApi({metadata,profiles,monitors,jobs,rootFolders,metadataCache,magazineMetadata,magazineAdd,magazineAddWorkflow:workflow,covers,token,acquisition:{grab:async()=>{downloadCalls++;throw Error('Unexpected download');}}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const call=(route,data)=>fetch(base+'/api/v1/'+route,{method:data?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
  assert.equal((await fetch(base+'/api/v1/magazine-add/prepare',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:'Example',candidateId:'candidate'})})).status,401);
  const invalid=await call('magazine-add',{draftId:'unknown',confirmed:true});assert.equal(invalid.status,409);assert.equal((await invalid.json()).error,'add_draft_expired');
  assert.equal(metadata.list('publication').length,0);assert.equal(sourceRequests,0);
  // The form's fields come back at once; the retailer's part (issue list, cover) is read from the draft when it has answered.
  const prepared=await call('magazine-add/prepare',{query:'Example',candidateId:'candidate'});assert.equal(prepared.status,200);const quick=await prepared.json();
  assert.equal(quick.title,'Example');assert.equal(quick.enrichment.state,'pending');assert.ok(quick.choices.roots.some(r=>r.id==='root-selected'));
  const settled=route=>call('magazine-add/draft?draftId='+encodeURIComponent(route)+'&wait=1').then(response=>response.json());
  const draft=await settled(quick.draftId);assert.equal(draft.enrichment.state,'done');assert.equal(draft.sourceCoverUrl,imageUrl);assert.equal(draft.issueCount,3);
  await settled((await (await call('magazine-add/prepare',{query:'Example',candidateId:'candidate'})).json()).draftId);assert.equal(sourceRequests,1);
  const image=await call('magazine-add/cover?draftId='+encodeURIComponent(draft.draftId));assert.equal(image.status,200);assert.equal(image.headers.get('content-type'),'image/png');assert.equal(image.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);
  assert.notEqual((await call('magazine-add/cover?draftId=invalid')).status,200);assert.equal(metadata.list('publication').length,0);
  const input={...draft.defaults,draftId:draft.draftId,profileId:'api-selected',rootFolderId:'root-selected',searchOnAdd:false,enableMetadataRefresh:true,confirmed:true};
  const added=await call('magazine-add',input);assert.equal(added.status,201);const accepted=await added.json();assert.equal(accepted.pending,true);assert.equal(metadata.list('publication').length,1);
  // The folder, the issue list, monitoring and the cover follow in the background.
  await workflow.idle();const result=await (await call('magazine-add',input)).json();assert.equal(result.publicationId,accepted.publicationId);assert.equal(result.pending,false);assert.equal(result.issuesAdded,3);assert.equal(result.searchQueued,0);
  assert.equal(await rootFolders.resolvePublication(result.publicationId),selectedRoot);assert.equal(monitors.publications()[0].profileId,'api-selected');
  assert.equal(metadata.list('publication').length,1);assert.equal(metadata.list('edition').length,1);assert.equal(metadata.list('issue').length,3);
  const unknown=metadata.list('issue').find(i=>i.document.coverLabel==='Winter special');assert.equal(unknown.document.coverDate,null);assert.equal(unknown.document.releaseDate,null);
  assert.equal(magazineMetadata.status().settings.enabled,true);assert.equal(magazineMetadata.status().mappings[0].autoApply,true);
  assert.equal(monitors.list().length,1);assert.equal(monitors.list()[0].status,'rss-only');assert.equal(monitors.list()[0].nextSearchAt,Number.MAX_SAFE_INTEGER);
  const worker=new MonitorWorker({store:monitors,metadata,profiles,jobs,search:{search:async()=>{downloadCalls++;throw Error('Unchecked search must not run');}},acquisition:{}});await worker.tick();
  assert.deepEqual(await (await call('magazine-add',input)).json(),result);assert.equal(metadata.list('issue').length,3);assert.deepEqual((await (await call('magazine-add/status')).json()).items,[]);
  assert.deepEqual(Buffer.from(await (await call('covers/'+result.publicationId)).arrayBuffer()),png);assert.equal(imageRequests,1);assert.equal(downloadCalls,0);assert.equal(jobs.all().length,0);
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));if(magazineMetadata)await magazineMetadata.close();workflow?.close();metadataCache.close();monitors.close();profiles.close();metadata.close();
  assert.ok(path.resolve(root).startsWith(path.join(os.tmpdir(),'magarr-core-add-')));await rm(root,{recursive:true,force:true});
 }
});

