import test from 'node:test';
import assert from 'node:assert/strict';
import {AcquisitionService} from '../src/acquisition.mjs';
import {defaultProfile} from '../src/quality.mjs';
function setup(){
 const candidate={eligible:true,expiresAt:1000,profileId:defaultProfile.id,issueId:'137',release:{title:'The MagPi - Issue 137, January 2024 [ENG / PDF]',size:40000000}};
 const search={clock:()=>0,results:new Map([['result',candidate]]),profiles:{list:()=>[{document:defaultProfile}]},catalogue:()=>[{id:'137',publicationId:'pilot-magpi',edition:'English',language:'en',number:'137',coverDate:'2024-01',status:'publisher-verified'}]};
 let fetched=0;const jobs={all:()=>[{id:'hash',issueId:'137',state:'imported'}]};
 const service=new AcquisitionService({search,jobs,client:{fetchTorrent:async()=>{fetched++;throw new Error('unexpected fetch');}},qbit:{},root:'.'});
 return {service,search,candidate,fetched:()=>fetched};
}
test('reviewed grab reuses an existing acquisition without fetching or submitting another torrent',async()=>{
 const {service,fetched}=setup();assert.deepEqual(await service.submit('result'),{id:'hash',issueId:'137',state:'imported',existing:true});assert.equal(fetched(),0);
});
test('expired and newly invalid metadata cannot be grabbed from stale search results',async()=>{
 const {service,search,candidate,fetched}=setup();candidate.expiresAt=0;await assert.rejects(service.submit('result'),/expired/);
 candidate.expiresAt=1000;search.catalogue=()=>[];await assert.rejects(service.submit('result'),/eligibility/);assert.equal(fetched(),0);assert.equal(service.busy,false);
});
test('changed quality preferences are rechecked before grab',async()=>{
 const {service,search,fetched}=setup();search.profiles.list=()=>[{document:{...defaultProfile,maxBytes:2000000}}];await assert.rejects(service.submit('result'),/eligibility/);assert.equal(fetched(),0);
});
