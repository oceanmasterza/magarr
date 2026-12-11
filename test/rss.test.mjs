import test from 'node:test';
import assert from 'node:assert/strict';
import {MonitorStore} from '../src/monitor.mjs';
import {RssSync} from '../src/rss.mjs';
import {defaultProfile} from '../src/quality.mjs';
test('RSS task outcomes describe this run rather than previous provider state',async()=>{const f=fixture();try{assert.equal((await f.rss.tick()).status,'skipped');f.rss.configure({enabled:true,intervalMinutes:15,expectedRevision:0});f.rss.search.rss=async()=>{throw Error('provider unavailable')};assert.equal((await f.rss.tick()).status,'failed');assert.equal((await f.rss.tick()).status,'skipped');f.rss.request();f.rss.search.rss=async()=>({items:[]});assert.equal((await f.rss.tick()).status,'succeeded');f.rss.request();f.rss.search.rss=async()=>({items:[],partialFailure:true});assert.equal((await f.rss.tick()).status,'failed');}finally{f.monitors.close();}});
function fixture(){const monitors=new MonitorStore(':memory:'),metadata={get:()=>({}),list:()=>[]},profiles={list:()=>[{document:defaultProfile}]},jobs=[],calls=[];monitors.configure({issueId:'137',enabled:true,query:'MagPi 137',indexerId:'all'},metadata,profiles);const rss=new RssSync({monitors,metadata,profiles,jobs:{all:()=>jobs},search:{rss:async options=>{calls.push(options);return {items:[{id:'candidate',issueId:'137',eligible:true,quality:{score:20}},{id:'unknown',issueId:'999',eligible:true,quality:{score:100}}]};}},acquisition:{submit:async(id,options)=>{jobs.push({id,issueId:'137',state:'downloading'});return {id,...options};}},clock:()=>1000});return {monitors,rss,jobs,calls};}
test('RSS is opt-in, uses monitor source selections and never duplicates an active download',async()=>{
 const f=fixture();try{await f.rss.tick();assert.equal(f.calls.length,0);f.rss.configure({enabled:true,intervalMinutes:15,expectedRevision:0});await f.rss.tick();assert.equal(f.calls[0].indexerId,'all');assert.equal(f.jobs.length,1);assert.equal(f.rss.settings().lastSubmitted,1);f.rss.request();await f.rss.tick();assert.equal(f.jobs.length,1);assert.equal(f.rss.settings().lastSubmitted,0);}finally{f.monitors.close();}
});
test('RSS disable during provider lookup prevents submission and completed files are retained',async()=>{
 const f=fixture();try{f.rss.configure({enabled:true,intervalMinutes:15,expectedRevision:0});f.rss.search.rss=async()=>{f.rss.configure({enabled:false,intervalMinutes:15,expectedRevision:1});return {items:[{id:'candidate',issueId:'137',eligible:true,quality:{score:20}}]};};await f.rss.tick();assert.equal(f.jobs.length,0);assert.equal(f.rss.settings().enabled,false);assert.throws(()=>f.rss.request(),error=>error.code==='rss_disabled');
 f.jobs.push({id:'owned',issueId:'137',state:'imported'});f.rss.configure({enabled:true,intervalMinutes:15,expectedRevision:2});f.rss.search.rss=async()=>({items:[{id:'candidate',issueId:'137',eligible:true,quality:{score:100}}]});await f.rss.tick();assert.equal(f.jobs.length,1);
 }finally{f.monitors.close();}
});
