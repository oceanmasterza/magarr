import test from 'node:test';
import assert from 'node:assert/strict';
import {ProfileStore} from '../src/profile-store.mjs';
import {defaultProfile} from '../src/quality.mjs';
test('profile clones can be edited and removed only when unused and unchanged',()=>{
 const store=new ProfileStore(':memory:');try{
  const profile={...defaultProfile,id:'other',name:'Other'};store.save(profile,0);store.save({...profile,name:'Renamed'},1);
  assert.throws(()=>store.remove('other',1),/changed/);assert.throws(()=>store.remove('other',2,{referenced:true}),/in use/);assert.throws(()=>store.remove(defaultProfile.id,1),/required/);
  assert.equal(store.list().length,2);assert.deepEqual(store.remove('other',2),{removed:true});assert.equal(store.list().length,1);
 }finally{store.close();}
});
