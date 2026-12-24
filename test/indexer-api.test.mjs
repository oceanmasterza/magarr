import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createApi} from '../src/api.mjs';
import {JobStore} from '../src/jobs.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';
import {IndexerRegistry} from '../src/indexer-registry.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {SourceHealth} from '../src/source-health.mjs';

const token='indexer-api-isolated-token'.repeat(3),secret='fixture-secret-zebra';
async function listen(server){await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return 'http://127.0.0.1:'+server.address().port;}

test('the indexer and client API never give a key back, name a failed test without the address, and feed System > Status',async()=>{
 const jobs=new JobStore(':memory:'),metadata=new MetadataStore(':memory:'),clients=new SourceHealth(),indexers=new SourceHealth();
 const remote=http.createServer((req,res)=>{const url=new URL(req.url,'http://x');res.writeHead(200);res.end(url.searchParams.get('t')==='caps'?'<caps/>':'<error code="100" description="Incorrect user credentials"/>');}),origin=await listen(remote);
 const downloadClients=new ClientRegistry({jobs,health:clients,factories:{sabnzbd:()=>({request:async()=>{throw Object.assign(new TypeError('fetch failed'),{cause:Object.assign(Error('connect ECONNREFUSED '+secret),{code:'ECONNREFUSED'})});}})}}),indexerRegistry=new IndexerRegistry({health:indexers});
 const uiSettings={system:async()=>({disks:[]})};
 const server=createApi({jobs,metadata,downloadClients,indexerRegistry,sourceHealth:{clients,indexers},uiSettings,profiles:{list:()=>[{}]},token}),base=await listen(server)+'/api/v1/';
 const call=async(route,options={})=>{const response=await fetch(base+route,{...options,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...options.headers},body:options.body?JSON.stringify(options.body):undefined});const text=await response.text();return {status:response.status,text,json:JSON.parse(text)};};
 try{
  assert.equal((await fetch(base+'indexer-instances')).status,401);
  assert.equal((await fetch(base+'indexer-instances',{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Origin:'https://elsewhere.invalid'},body:'{}'})).status,403);
  assert.deepEqual((await call('indexer-instances')).json,{revision:0,items:[]});
  let health=(await call('health')).json;assert.deepEqual(health.items.map(item=>item.message),['No download client is available.','No indexer is available.']);
  const item={id:'nz',name:'Fixture',type:'newznab',baseUrl:origin,apiKey:secret};
  let answer=await call('indexer-instances',{method:'PUT',body:{expectedRevision:0,items:[item]}});assert.equal(answer.status,200);assert.equal(answer.json.items[0].hasApiKey,true);assert.doesNotMatch(answer.text,/zebra/);
  assert.doesNotMatch((await call('indexer-instances')).text,/zebra/);
  // A failed test: the reason and a short fixed detail, never the key, the address or the words of the indexer.
  for(const body of [{id:'nz'},{item}]){answer=await call('indexer-instances/test',{method:'POST',body});assert.equal(answer.status,502);assert.deepEqual(answer.json,{error:'indexer_test_failed',reason:'unauthorized',detail:'code 100'});}
  answer=await call('indexer-instances/test',{method:'POST',body:{id:'missing'}});assert.deepEqual([answer.status,answer.json.error],[400,'unknown_indexer']);
  answer=await call('indexer-instances',{method:'PUT',body:{expectedRevision:0,items:[]}});assert.deepEqual([answer.status,answer.json.error],[409,'revision_conflict']);
  answer=await call('indexer-instances',{method:'POST',body:{}});assert.equal(answer.status,405);
  // The same for a download client that is typed but not saved.
  const client={id:'sab',name:'Fixture SAB',type:'sabnzbd',baseUrl:'http://127.0.0.1:9',enabled:true,priority:1,tagIds:[],apiKey:secret};
  answer=await call('download-client-instances/test',{method:'POST',body:{item:client}});assert.equal(answer.status,502);assert.deepEqual(answer.json,{error:'download_client_test_failed',reason:'unreachable',detail:'ECONNREFUSED'});assert.equal((await call('download-client-instances')).json.items.length,0);
  // System > Status: named after two failures in a row, gone after the next answer.
  await call('download-client-instances',{method:'PUT',body:{expectedRevision:0,items:[client]}});
  for(let n=0;n<2;n++){clients.failed('client:sab',{reason:'unreachable',detail:'ECONNREFUSED'});indexers.failed('indexer:nz',{reason:'unauthorized',detail:'code 100'});}
  health=await call('health');assert.equal(health.json.status,'error');assert.doesNotMatch(health.text,/zebra|127\.0\.0\.1/);
  assert.deepEqual(health.json.items.map(entry=>entry.message),['Download client Fixture SAB is unavailable. It did not answer. Check the address and port, and that it is running.','Indexer Fixture is unavailable. It refused the username, password or API key.']);
  clients.succeeded('client:sab');indexers.succeeded('indexer:nz');assert.equal((await call('health')).json.status,'healthy');
 }finally{await new Promise(resolve=>{server.closeAllConnections?.();server.close(resolve);});await new Promise(resolve=>{remote.closeAllConnections?.();remote.close(resolve);});jobs.close();metadata.close?.();}
});
