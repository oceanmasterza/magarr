import test from 'node:test';
import assert from 'node:assert/strict';
import {MetadataStore} from '../src/metadata-store.mjs';
import {TagStore} from '../src/tags.mjs';
test('tags enforce unique labels, valid publications and optimistic concurrency',()=>{
 const metadata=new MetadataStore(':memory:');metadata.insertBatch([{kind:'publication',id:'example',document:{title:'Example Magazine'}}],{provider:'test',record:'fixture',retrievedAt:new Date().toISOString()});
 try{const tags=new TagStore(metadata);assert.deepEqual(tags.get(),{revision:0,items:[]});
 const saved=tags.save({expectedRevision:0,items:[{id:'tag-science',label:'Science',publicationIds:['example','example']}]});assert.equal(saved.revision,1);assert.deepEqual(saved.items[0].publicationIds,['example']);
 assert.throws(()=>tags.save({expectedRevision:0,items:[]}),/changed/);
 assert.throws(()=>tags.save({expectedRevision:1,items:[...saved.items,{id:'tag-other',label:'SCIENCE',publicationIds:[]}]}),/already exists/);
 assert.throws(()=>tags.save({expectedRevision:1,items:[{...saved.items[0],publicationIds:['missing']}]}),/Unknown/);assert.deepEqual(tags.get(),saved);
 tags.save({expectedRevision:1,items:[]});assert.equal(metadata.get('publication','example').document.title,'Example Magazine');
 }finally{metadata.close();}
});
