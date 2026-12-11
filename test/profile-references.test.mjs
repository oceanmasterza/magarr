import test from 'node:test';import assert from 'node:assert/strict';
import {profileReferences} from '../src/profile-references.mjs';
test('disabled monitors, active jobs and suspended add operations retain profile references',()=>{
 const refs=profileReferences('p',{monitors:{list:()=>[{issueId:'i',profileId:'p',enabled:false}],publications:()=>[{editionId:'e',profileId:'p',enabled:false}]},importLists:{status:()=>({items:[{id:'list',profileId:'p',enabled:false}]})},jobs:{all:()=>[{id:'queued',state:'prepared',qualityProfile:{id:'p'}},{id:'attention',state:'attention',qualityProfile:{id:'p'}},{id:'failed',state:'failed',profileId:'p'},{id:'done',state:'imported',qualityProfile:{id:'p'}}]},magazineAddWorkflow:{operations:new Map([['pending',{suspended:true,input:{profileId:'p'}}],['done',{done:true,input:{profileId:'p'}}]])}});
 assert.deepEqual(refs.map(r=>r.id),['i','e','list','queued','attention','failed','pending']);
});
test('absent services, unrelated profiles and immutable completed acquisition snapshots do not block',()=>{assert.deepEqual(profileReferences('p'),[]);assert.deepEqual(profileReferences('p',{jobs:{all:()=>[{id:'other',state:'downloading',profileId:'other'},{id:'completed',state:'imported',qualityProfile:{id:'p'}}]}}),[]);});
