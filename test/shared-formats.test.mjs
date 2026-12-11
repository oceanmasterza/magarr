import test from 'node:test';
import assert from 'node:assert/strict';
import {ProfileStore} from '../src/profile-store.mjs';
const definition={id:'retail',name:'Retail',mode:'all',conditions:[{type:'title',value:'retail',negate:false}]};
test('shared definitions propagate atomically while each profile keeps its own score',()=>{
 const store=new ProfileStore(':memory:');try{
  const base=store.list()[0];store.save({...base.document,customFormats:[{...definition,score:20}]},base.revision);store.save({...base.document,id:'second',name:'Second',customFormats:[{...definition,score:-30}]},0);
  store.saveFormatLibrary({items:[definition],expectedRevision:0});const before=store.list();const edited={...definition,name:'Preferred retail',conditions:[{type:'title',value:'truepdf',negate:false}]};store.saveFormatLibrary({items:[edited],expectedRevision:1});
  const after=store.list();assert.deepEqual(after.map(profile=>profile.document.customFormats[0].score),before.map(profile=>profile.document.customFormats[0].score));assert.ok(after.every(profile=>profile.document.customFormats[0].name==='Preferred retail'));assert.ok(after.every((profile,i)=>profile.revision===before[i].revision+1));
  assert.throws(()=>store.save(before[0].document,before[0].revision),error=>error.status===409);assert.throws(()=>store.saveFormatLibrary({items:[],expectedRevision:2}),error=>error.code==='shared_format_in_use');assert.equal(store.formatLibrary().items.length,1);
 }finally{store.close();}
});
