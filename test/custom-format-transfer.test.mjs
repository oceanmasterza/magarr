import test from 'node:test';
import assert from 'node:assert/strict';
import {ProfileStore} from '../src/profile-store.mjs';
import {exportCustomFormats,importCustomFormats} from '../src/custom-format-transfer.mjs';
const rule={id:'retail',name:'Retail',score:30,mode:'all',conditions:[{type:'title',value:'retail',negate:false}]};
test('format transfer merges by ID, replaces explicitly and preserves other profile settings',()=>{
 const store=new ProfileStore(':memory:');try{
  let record=store.list()[0],original=structuredClone(record.document);
  const input={profileId:original.id,expectedRevision:record.revision,mode:'merge',document:exportCustomFormats({customFormats:[rule]})};
  record=importCustomFormats(store,input);assert.deepEqual(record.document.customFormats,[rule]);assert.deepEqual({...record.document,customFormats:[]},{...original,customFormats:[]});
  assert.throws(()=>importCustomFormats(store,input),/revision/);
  record=importCustomFormats(store,{...input,expectedRevision:record.revision,document:exportCustomFormats({customFormats:[{...rule,score:90}]})});assert.equal(record.document.customFormats.length,1);assert.equal(record.document.customFormats[0].score,90);
  record=importCustomFormats(store,{...input,mode:'replace',expectedRevision:record.revision,document:exportCustomFormats({})});assert.deepEqual(record.document.customFormats,[]);
 }finally{store.close();}
});
test('foreign and malformed formats cannot partially change the profile',()=>{
 const store=new ProfileStore(':memory:');try{const before=store.list();for(const document of [{schemaVersion:1,type:'radarr',formats:[rule]},{schemaVersion:1,type:'magarr-custom-formats',formats:[rule,rule]},{schemaVersion:1,type:'magarr-custom-formats',formats:[{...rule,conditions:[{type:'regex',value:'(a+)+$',negate:false}]}]}])assert.throws(()=>importCustomFormats(store,{profileId:before[0].document.id,expectedRevision:before[0].revision,mode:'merge',document}));assert.deepEqual(store.list(),before);}finally{store.close();}
});
