import test from 'node:test';
import assert from 'node:assert/strict';
import {MetadataStore} from '../src/metadata-store.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {PublisherRefresh} from '../src/publisher-refresh.mjs';
import {addPublication,addIssue} from '../src/catalogue-editor.mjs';
const html=month=>`<h1><a href="/issues/138">Issue 138</a></h1><p><time>${month} 2024</time></p>`;
function setup(){const metadata=new MetadataStore(':memory:'),monitors=new MonitorStore(':memory:'),evidence={provider:'test',record:'test:publisher',retrievedAt:'2024-01-01T00:00:00Z'};
 metadata.refresh('publication','pilot-magpi',{title:'MagPi'},evidence,0);metadata.refresh('edition','magpi-en',{publicationId:'pilot-magpi',label:'English',language:'en'},evidence,0);
 let calls=0,now=0,page=html('February');
 const refresh=new PublisherRefresh({metadata,monitors,clock:()=>now,fetchImpl:async()=>{calls++;return new Response(page,{headers:{'content-type':'text/html'}});}});
 return {metadata,monitors,refresh,evidence,calls:()=>calls,time:value=>now=value,page:value=>page=value,close:()=>{metadata.close();monitors.close();}};
}
test('publisher refresh inserts sourced issues, preserves overrides and avoids unchanged revisions',async()=>{
 const f=setup();try{const first=await f.refresh.refresh();assert.equal(first.added,1);const record=f.metadata.get('issue','magpi-en-138');assert.equal(record.document.coverDate,'2024-02');
 f.metadata.override('issue',record.id,{coverLabel:'My corrected label'},f.evidence,record.revision);
 const second=await f.refresh.refresh();assert.equal(second.updated,0);assert.equal(f.metadata.get('issue',record.id).document.coverLabel,'My corrected label');assert.equal(f.metadata.get('issue',record.id).revision,2);
 f.page(html('March'));assert.equal((await f.refresh.refresh()).status,'refresh-failed');assert.equal(f.metadata.get('issue',record.id).base.coverDate,'2024-02');
 }finally{f.close();}
});
test('automatic refresh is opt-in, daily and retries failed markup without adding invented issues',async()=>{
 const f=setup();try{await f.refresh.tick();assert.equal(f.calls(),0);
 f.monitors.configurePublication({editionId:'magpi-en',enabled:true,query:'MagPi'},f.metadata,{list:()=>[{document:{id:'magazine-pdf'}}]});
 f.page('changed markup');assert.equal((await f.refresh.tick()).status,'refresh-failed');assert.equal(f.metadata.list('issue').length,0);await f.refresh.tick();assert.equal(f.calls(),1);
 f.time(3600000);f.page(html('February'));await f.refresh.tick();assert.equal(f.calls(),2);await f.refresh.tick();assert.equal(f.calls(),2);
 }finally{f.close();}
});
test('latest-issue banner is discovered alongside archive cards',async()=>{
 const f=setup();try{f.page(html('February')+'<h2><a href="/issues/139">Issue 139, March 2024 out\u00a0now!</a></h2>');const result=await f.refresh.refresh();assert.equal(result.added,2);assert.equal(f.metadata.get('issue','magpi-en-139').document.coverDate,'2024-03');}finally{f.close();}
});

test('publisher refresh initializes an empty catalogue only after valid publisher evidence',async()=>{
 const metadata=new MetadataStore(':memory:'),monitors=new MonitorStore(':memory:');let page='bad markup';
 const refresh=new PublisherRefresh({metadata,monitors,fetchImpl:async()=>new Response(page,{headers:{'content-type':'text/html'}})});
 try{
  assert.equal((await refresh.refresh()).status,'refresh-failed');assert.deepEqual(metadata.list('publication'),[]);
  page=html('February');const result=await refresh.refresh();assert.equal(result.added,1);assert.equal(metadata.list('publication').length,1);assert.equal(metadata.list('issue').length,1);assert.deepEqual(monitors.publications(),[]);
 }finally{metadata.close();monitors.close();}
});
test('publisher refresh reuses a locally created English edition and issue identity',async()=>{
 const metadata=new MetadataStore(':memory:'),monitors=new MonitorStore(':memory:');
 try{
  const p=addPublication(metadata,{title:'Raspberry Pi Official Magazine',label:'English',language:'en'});
  const issue=addIssue(metadata,{editionId:p.editionId,number:'138',coverLabel:'February 2024',coverDate:'2024-02',datePrecision:'month',evidence:'Publisher listing checked',verified:true});
  const refresh=new PublisherRefresh({metadata,monitors,fetchImpl:async()=>new Response(html('February'),{headers:{'content-type':'text/html'}})});
  const result=await refresh.refresh();assert.equal(result.editionId,p.editionId);assert.equal(metadata.list('publication').length,1);assert.equal(metadata.list('issue').length,1);assert.equal(metadata.get('issue',issue.id).base.status,'publisher-verified');
 }finally{metadata.close();monitors.close();}
});
