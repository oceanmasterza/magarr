import test from 'node:test';
import assert from 'node:assert/strict';
import {MonitorStore} from '../src/monitor.mjs';
const metadata={get:(kind,id)=>kind==='edition'&&['a','b'].includes(id)?{document:{publicationId:'pub'}}:kind==='publication'&&id==='pub'?{document:{title:'Example Magazine'}}:null,list:()=>[]};
const profiles={list:()=>[{document:{id:'magazine-pdf'}},{document:{id:'alternate'}}]};
test('bulk editing preserves unspecified settings and rejects stale batches atomically',()=>{
 const store=new MonitorStore(':memory:');try{
  store.configurePublication({editionId:'b',enabled:true,query:'Custom Query',protocol:'usenet',mode:'all',intervalMinutes:120,expectedRevision:0},metadata,profiles);
  const initial=store.publications();
  assert.throws(()=>store.configurePublicationBatch({items:[{editionId:'a',expectedRevision:0},{editionId:'b',expectedRevision:0}],patch:{profileId:'alternate'}},metadata,profiles),/revision_conflict/);
  assert.deepEqual(store.publications(),initial);
  const result=store.configurePublicationBatch({items:[{editionId:'a',expectedRevision:0},{editionId:'b',expectedRevision:1}],patch:{profileId:'alternate'}},metadata,profiles);
  assert.equal(result.items[0].enabled,false);assert.equal(result.items[1].query,'Custom Query');assert.equal(result.items[1].protocol,'usenet');assert.equal(result.items[1].mode,'all');assert.equal(result.items[1].intervalMinutes,120);
  const current=store.publications();assert.throws(()=>store.configurePublicationBatch({items:[{editionId:'a',expectedRevision:1}],patch:{profileId:'missing'}},metadata,profiles));assert.deepEqual(store.publications(),current);
 }finally{store.close();}
});
test('bulk editing requires unique editions, explicit changes and revisions',()=>{
 const store=new MonitorStore(':memory:');try{
  for(const input of [{items:[],patch:{enabled:true}},{items:[{editionId:'a',expectedRevision:0},{editionId:'a',expectedRevision:0}],patch:{enabled:true}},{items:[{editionId:'a'}],patch:{enabled:true}},{items:[{editionId:'a',expectedRevision:0}],patch:{}},{items:[{editionId:'a',expectedRevision:0}],patch:{query:'override'}}])assert.throws(()=>store.configurePublicationBatch(input,metadata,profiles));
  assert.deepEqual(store.publications(),[]);
 }finally{store.close();}
});
