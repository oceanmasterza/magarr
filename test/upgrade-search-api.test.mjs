import test from 'node:test';
import assert from 'node:assert/strict';
import {createApi} from '../src/api.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {SessionStore} from '../src/sessions.mjs';
import {defaultProfile} from '../src/quality.mjs';

test('upgrade-search HTTP route authenticates, checks Origin and queues against persisted jobs',async()=>{
 const monitors=new MonitorStore(':memory:'),sessions=new SessionStore(':memory:'),token='synthetic-upgrade-search-token-'.repeat(2),profile={...defaultProfile,formats:['epub','pdf'],formatOrder:['epub','pdf'],formatCutoff:'pdf',preferredTerms:[],upgradeCutoff:0},profiles={list:()=>[{document:profile}]},metadata={get:()=>({})};
 const records=['below','met','unknown','active'].map(issueId=>({issueId,state:'imported',title:'Magazine '+(issueId==='met'?'PDF':'EPUB'),import:{format:issueId==='met'?'pdf':'epub',size:40000000,sha256:'fixture-hash'}}));delete records[2].import.format;records.push({issueId:'active',state:'downloading'});
 for(const issueId of ['below','met','unknown','active'])monitors.configure({issueId,query:'Magazine',enabled:true},metadata,profiles);
 const jobs={all:()=>records},server=createApi({token,monitors,sessions,jobs,profiles,metadata});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const post=(headers,issueIds=['below','met','unknown','active'])=>fetch(base+'/api/v1/monitors/search-upgrades',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({issueIds})});
 try{
  assert.equal((await post({})).status,401);
  const login=await fetch(base+'/api/v1/session',{method:'POST',headers:{Authorization:'Bearer '+token}}),cookie=login.headers.get('set-cookie').split(';')[0];
  assert.equal((await post({Cookie:cookie})).status,403);assert.equal((await post({Cookie:cookie,Origin:'https://evil.invalid'})).status,403);assert.equal(monitors.get('below').status,'waiting');
  const response=await post({Cookie:cookie,Origin:base});assert.equal(response.status,200);assert.deepEqual(await response.json(),{queued:['below'],skipped:['met','unknown','active'],intervalSeconds:30});assert.equal(monitors.get('below').status,'upgrade-search-queued');assert.equal(records[0].state,'imported');
  assert.equal((await post({Authorization:'Bearer '+token},['below','below'])).status,400);
 }finally{await new Promise(r=>server.close(r));sessions.close();monitors.close();}
});
