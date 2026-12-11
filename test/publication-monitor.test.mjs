import test from 'node:test';
import assert from 'node:assert/strict';
import {MonitorStore,MonitorWorker} from '../src/monitor.mjs';
function setup(){
 const store=new MonitorStore(':memory:'),issues=[{id:'137',document:{editionId:'english',number:'137',kind:'regular',status:'publisher-verified'}}];
 const metadata={get:(kind,id)=>kind==='edition'&&id==='english'?{id}:issues.find(i=>i.id===id),list:()=>issues},profiles={list:()=>[{document:{id:'magazine-pdf'}}]};
 const configure=patch=>store.configurePublication({editionId:'english',enabled:true,query:'MagPi',...patch},metadata,profiles);
 return {store,issues,metadata,profiles,configure};
}
test('future publication monitoring enrolls only newly catalogued verified issues in the selected edition',()=>{
 const f=setup();try{f.configure({});f.store.reconcilePublications(f.metadata,f.profiles);assert.equal(f.store.list().length,0);
 f.issues.push({id:'138',document:{...f.issues[0].document,number:'138'}},{id:'unknown',document:{...f.issues[0].document,status:'unverified'}},{id:'foreign',document:{...f.issues[0].document,editionId:'french'}});
 f.store.reconcilePublications(f.metadata,f.profiles);assert.deepEqual(f.store.list().map(m=>m.issueId),['138']);assert.equal(f.store.get('138').query,'MagPi 138');
 f.store.reconcilePublications(f.metadata,f.profiles);assert.equal(f.store.get('138').revision,1);
 }finally{f.store.close();}
});
test('publication edits propagate but explicit issue opt-outs survive; stale saves fail',()=>{
 const f=setup();try{f.configure({mode:'all'});f.store.reconcilePublications(f.metadata,f.profiles);
 f.configure({mode:'all',protocol:'usenet',expectedRevision:1});f.store.reconcilePublications(f.metadata,f.profiles);assert.equal(f.store.get('137').protocol,'usenet');
 f.store.configure({issueId:'137',enabled:false,query:'MagPi 137'},f.metadata,f.profiles);
 f.configure({mode:'all'});f.store.reconcilePublications(f.metadata,f.profiles);assert.equal(f.store.get('137').enabled,false);
 assert.throws(()=>f.configure({expectedRevision:1}),e=>e.status===409);
 }finally{f.store.close();}
});
test('disabling a publication while its inherited issue is searching prevents a grab',async()=>{
 const f=setup();try{f.configure({mode:'all'});let submits=0;
 const worker=new MonitorWorker({...f,jobs:{all:()=>[]},search:{search:async()=>{f.configure({mode:'all',enabled:false});return {items:[{id:'release',issueId:'137',eligible:true}]};}},acquisition:{submit:async()=>submits++},clock:()=>0});
 await worker.tick();assert.equal(submits,0);assert.equal(f.store.isEnabled(f.store.get('137')),false);
 }finally{f.store.close();}
});
