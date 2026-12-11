import test from 'node:test';
import assert from 'node:assert/strict';
import {ConnectionCheck} from '../src/connection-check.mjs';
test('connection checks use read-only endpoints and cache results without exposing provider details',async()=>{
 let now=0,calls=0;const connections={prowlarr:async()=>({baseUrl:'http://prowlarr',apiKey:'secret'}),sab:async()=>({baseUrl:'http://sab/api',apiKey:'secret'}),qbit:()=>({request:async route=>{assert.equal(route,'app/version');return 'v5.1.4';}})};
 const service=new ConnectionCheck({connections,clock:()=>now,fetchImpl:async(input,options)=>{calls++;const url=new URL(input);assert.equal(options.redirect,'error');if(url.hostname==='prowlarr'){assert.equal(url.pathname,'/api/v1/health');return Response.json([{message:'secret private URL'}]);}assert.equal(url.searchParams.get('mode'),'version');return Response.json({version:'4.5'});}});
 const [first,second]=await Promise.all([service.check(),service.check()]);assert.deepEqual(first,second);assert.equal(calls,2);assert.equal(first.items[0].status,'reachable-health-notices');assert.ok(!JSON.stringify(first).includes('secret'));await service.check();assert.equal(calls,2);now=30001;await service.check();assert.equal(calls,4);
});
test('one unavailable service does not hide other results or reflect its raw error',async()=>{
 const connections={prowlarr:async()=>{throw new Error('https://private/?apikey=secret');},sab:async()=>({baseUrl:'http://sab/api',apiKey:'secret'}),qbit:()=>({request:async()=> 'v5.1.4'})};
 const report=await new ConnectionCheck({connections,fetchImpl:async()=>Response.json({version:'4'})}).check();assert.equal(report.items[0].status,'connection-failed');assert.equal(report.items[1].status,'reachable');assert.ok(!JSON.stringify(report).includes('apikey'));
});
