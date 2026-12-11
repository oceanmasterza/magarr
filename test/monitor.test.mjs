import test from 'node:test';
import assert from 'node:assert/strict';
import {MonitorStore,MonitorWorker} from '../src/monitor.mjs';
import {defaultProfile} from '../src/quality.mjs';
function setup(){const store=new MonitorStore(':memory:');const metadata={get:()=>({})},profiles={list:()=>[{document:{id:'magazine-pdf'}}]};let searches=0,submits=0;const worker=new MonitorWorker({store,metadata,profiles,jobs:{all:()=>[]},clock:()=>0,search:{search:async()=>{searches++;return {items:[{id:'release',issueId:'137',eligible:true,quality:{format:'pdf',score:30,eligible:true,review:false}}]};}},acquisition:{submit:async()=>{submits++;}}});return {store,worker,enable:()=>store.configure({issueId:'137',enabled:true,query:'MagPi 137'},metadata,profiles),counts:()=>({searches,submits})};}
test('bulk search queues only enabled missing issues and leaves imported or active acquisitions alone',()=>{
 const f=setup();try{f.enable();const before=f.store.get('137');f.store.save({...before,nextSearchAt:900000,status:'waiting'});
 assert.deepEqual(f.store.queueMissingSearches(['137'],[{issueId:'137',state:'imported'}]).queued,[]);assert.equal(f.store.get('137').nextSearchAt,900000);
 assert.deepEqual(f.store.queueMissingSearches(['137','unknown'],[]).queued,['137']);assert.equal(f.store.get('137').nextSearchAt,0);assert.equal(f.store.get('137').revision,before.revision+1);assert.deepEqual(f.counts(),{searches:0,submits:0});
 f.store.save({...f.store.get('137'),enabled:false});assert.deepEqual(f.store.queueMissingSearches(['137'],[]).queued,[]);assert.throws(()=>f.store.queueMissingSearches(['137','137'],[]));
 }finally{f.store.close();}
});
test('monitoring is opt-in and submits only eligible results for the selected issue',async()=>{
 const f=setup();try{await f.worker.tick();assert.equal(f.counts().searches,0);f.enable();await f.worker.tick();assert.deepEqual(f.counts(),{searches:1,submits:1});assert.equal(f.store.get('137').status,'submitted');await f.worker.tick();assert.equal(f.counts().searches,1);}finally{f.store.close();}
});
test('monitor search uses the explicitly configured tracker selection',async()=>{
 const f=setup();try{f.enable();f.store.configure({...f.store.get('137'),indexerId:'all'},f.worker.metadata,f.worker.profiles);let selected;f.worker.search.search=async input=>{selected=input.indexerId;return {items:[]};};await f.worker.tick();assert.equal(selected,'all');}finally{f.store.close();}
});
test('existing acquisitions skip searches without changing any torrent',async()=>{
 const f=setup();try{f.enable();f.worker.jobs.all=()=>[{issueId:'137',state:'imported'}];await f.worker.tick();assert.deepEqual(f.counts(),{searches:0,submits:0});}finally{f.store.close();}
});

test('upgrade monitors stop at maximum attainable score and resume after preferences expand',async()=>{
 const f=setup();let profile={...defaultProfile,preferredTerms:['TruePDF','truepdf','retail'],upgradeCutoff:100};
 try{
  f.worker.profiles.list=()=>[{document:profile}];f.enable();
  f.worker.jobs.all=()=>[{issueId:'137',state:'imported',title:'MagPi 137 TruePDF Retail',import:{sha256:'verified',size:40000000}}];
  await f.worker.tick();assert.deepEqual(f.counts(),{searches:0,submits:0});assert.equal(profile.upgradeCutoff,100);
  profile={...profile,preferredTerms:[...profile.preferredTerms,'repack']};
  f.worker.clock=()=>f.store.get('137').nextSearchAt;
  await f.worker.tick();assert.deepEqual(f.counts(),{searches:1,submits:1});
 }finally{f.store.close();}
});

test('zero-preference upgrade monitoring does not repeatedly search a completed issue',async()=>{
 const f=setup();try{f.worker.profiles.list=()=>[{document:{...defaultProfile,preferredTerms:[]}}];f.enable();f.worker.jobs.all=()=>[{issueId:'137',state:'imported',title:'MagPi 137 PDF',import:{sha256:'verified',size:40000000}}];await f.worker.tick();assert.deepEqual(f.counts(),{searches:0,submits:0});}finally{f.store.close();}
});
test('disabling a monitor during search prevents submission',async()=>{
 const f=setup();try{f.enable();f.worker.search.search=async()=>{const item=f.store.get('137');f.store.save({...item,enabled:false,revision:2});return {items:[{id:'release',issueId:'137',eligible:true}]};};await f.worker.tick();assert.equal(f.counts().submits,0);assert.equal(f.store.get('137').enabled,false);}finally{f.store.close();}
});
test('monitor failures have bounded retries and preserve an attention state',async()=>{
 const f=setup();let now=0;try{f.enable();f.worker.clock=()=>now;f.worker.search.search=async()=>{throw new Error('outage');};for(let i=0;i<5;i++){await f.worker.tick();now=f.store.get('137').nextSearchAt;}assert.equal(f.store.get('137').status,'attention');assert.equal(f.store.get('137').failures,5);}finally{f.store.close();}
});
test('monitor passes the explicitly selected Usenet source and profile to search',async()=>{
 const f=setup();try{f.enable();f.store.save({...f.store.get('137'),protocol:'usenet'});let options;f.worker.search.search=async input=>{options=input;return {items:[]};};await f.worker.tick();assert.equal(options.protocol,'usenet');assert.equal(options.profileId,'magazine-pdf');}finally{f.store.close();}
});
test('stale issue monitor edits cannot undo a newer opt-out or change its source',()=>{
 const f=setup();try{f.enable();const first=f.store.get('137');f.store.configure({...first,enabled:false,expectedRevision:first.revision},f.worker.metadata,f.worker.profiles);
 assert.throws(()=>f.store.configure({...first,enabled:true,protocol:'usenet',expectedRevision:first.revision},f.worker.metadata,f.worker.profiles),error=>error.status===409);
 assert.equal(f.store.get('137').enabled,false);assert.equal(f.store.get('137').protocol,'torrent');assert.equal(f.store.get('137').revision,2);
 }finally{f.store.close();}
});
