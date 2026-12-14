import test from 'node:test';
import assert from 'node:assert/strict';
import {fixtureRequests,magazineFixture} from './app-fixture.mjs';
import {defaultProfile} from '../src/quality.mjs';

test('Wanted API resolves parent selection and child overrides against a single catalogue snapshot',async()=>{
 const {request}=magazineFixture();
 const response=await request('/app/api/v1/backlog');
 assert.equal(response.status,200);
 const {items}=JSON.parse(response.body);
 assert.equal(items[0].verifiedCopies,2);
 assert.equal(items[0].distinctContents,1);
 assert.equal(items[1].status,'in-progress');
 assert.equal(items[2].monitored,true);
 assert.equal(items[3].monitored,true);
 assert.equal(items[6].monitored,false);
 assert.equal(items[9].monitored,false);
 assert.equal(items[12].monitored,false);
});

test('all modules imported by the web entry point are served under the configured base',async()=>{
 const {request}=magazineFixture();
 const pending=new Set(['/app/app.js']);
 for(const path of pending){
  const response=await request(path);
  assert.equal(response.status,200,path);
  assert.match(response.headers['Content-Type'],/^text\/javascript/);
  for(const [,specifier] of String(response.body).matchAll(/\bfrom\s*['"](\.\/[^'"]+)['"]/g)){
   pending.add(new URL(specifier,'https://fixture.invalid'+path).pathname);
  }
 }
 assert.ok(pending.has('/app/wanted-issues.js'));
});

test('cutoff groups copies before grading and reads profiles and parent settings once',async()=>{
 let profiles=0,parents=0;
 const profile={...defaultProfile,upgradeCutoff:10};
 const job=(issueId,title)=>({issueId,title,state:'imported',qualityProfile:profile,
  import:{sha256:'a'.repeat(64),size:5000000}});
 const request=fixtureRequests({
  metadata:{get:()=>null},
  profiles:{list:()=>{profiles++;return [{document:profile}];}},
  monitors:{publications:()=>{parents++;return [];}},
  jobs:{all:()=>[job('met','Magazine PDF'),job('met','Magazine truepdf'),job('unmet','Magazine PDF'),job('unknown','Magazine')]}
 });
 const result=await request('/api/v1/cutoff-unmet');
 assert.equal(result.status,200);
 assert.deepEqual(JSON.parse(result.body).items.map(i=>[i.issueId,i.score,i.status]),
  [['unmet',0,'Cutoff unmet'],['unknown',null,'Review required']]);
 assert.equal(profiles,1);
 assert.equal(parents,1);
});
