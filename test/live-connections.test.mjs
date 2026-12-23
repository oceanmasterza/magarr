import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';
import {mkdtemp,mkdir,copyFile,rm} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {loadConnections,liveConnections,legacyClientConfigs} from '../src/connections.mjs';
import {ProwlarrClient,QbitClient} from '../src/clients.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {createTorrentRouter} from '../src/client-routing.mjs';
import {ConnectionCheck} from '../src/connection-check.mjs';
import {UiSettings} from '../src/ui-settings.mjs';
import {JobStore} from '../src/jobs.mjs';
import {SearchService} from '../src/search.mjs';

// Synthetic values only. Every server listens on 127.0.0.1 and is closed by the test that starts it.
const prowlarrKey='synthetic-prowlarr-key',hash='a'.repeat(40);
async function listen(handler){const requests=[],server=createServer((req,res)=>{const url=new URL(req.url,'http://127.0.0.1');requests.push({method:req.method,path:url.pathname,query:url.searchParams,cookie:req.headers.cookie||''});req.resume();handler(req,res,url);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return {requests,url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();})};}
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
const fakeProwlarr=name=>listen((req,res,url)=>{
 if(req.headers['x-api-key']!==prowlarrKey)return json(res,{error:'unauthorized'},401);
 if(url.pathname==='/api/v1/indexer')return json(res,[{id:7,name,enable:true,protocol:'torrent',capabilities:{categories:[{id:7010}]}}]);
 if(url.pathname==='/api/v1/search')return json(res,[{guid:name+'-1',indexerId:7,title:'Fixture Weekly 2026-01 '+name}]);
 return json(res,[]);
});
const fakeQbit=cookies=>listen((req,res,url)=>{
 if(!cookies.includes(req.headers.cookie))return json(res,'Forbidden',403);
 if(url.pathname==='/api/v2/app/version'){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('v5.0.0');}
 return json(res,[]);
});
// The same wiring scripts/start-server.mjs uses: one live holder, read on every call.
async function application(){
 const root=await mkdtemp(path.join(os.tmpdir(),'magarr-live-connections-')),jobs=new JobStore(':memory:');
 await mkdir(path.join(root,'runtime'));await mkdir(path.join(root,'scripts'));
 for(const name of ['Protect-ConnectionSecrets.ps1','Background-Process.ps1'])await copyFile(new URL('../scripts/'+name,import.meta.url),path.join(root,'scripts',name));
 const connections=liveConnections(await loadConnections(root));
 const client={indexers:async protocol=>new ProwlarrClient(await connections.prowlarr()).indexers(protocol),search:async(...args)=>new ProwlarrClient(await connections.prowlarr()).search(...args)};
 const search=new SearchService({metadata:{},profiles:{},client,indexerId:connections.indexerId,category:connections.category});
 Object.defineProperties(search,{indexerId:{get:()=>connections.indexerId,configurable:true},category:{get:()=>connections.category,configurable:true}});
 const registry=new ClientRegistry({jobs,legacy:await legacyClientConfigs(connections),factories:{qbittorrent:config=>new QbitClient(config)}});
 const settings=new UiSettings(root);settings.downloadClients=registry;settings.connections=connections;
 const save=async(document,credentials={})=>settings.save({kind:'connections',expectedRevision:settings.readNow('connections').revision,document,credentials});
 return {root,jobs,connections,client,search,registry,settings,save,router:createTorrentRouter({registry,jobs}),close:async()=>{jobs.close();assert.ok(root.startsWith(path.join(os.tmpdir(),'magarr-live-connections-')));await rm(root,{recursive:true,force:true});}};
}

test('a saved Prowlarr connection serves the next indexer listing, search and connection check without a restart',async()=>{
 const app=await application(),first=await fakeProwlarr('first'),second=await fakeProwlarr('second');
 try{
  const localOnly=(input,options)=>{assert.equal(new URL(input).hostname,'127.0.0.1');return fetch(input,options);},check=new ConnectionCheck({connections:app.connections,fetchImpl:localOnly});
  await assert.rejects(app.search.indexers('torrent'));assert.equal((await check.check()).items[0].status,'connection-failed');assert.equal(first.requests.length,0);
  const saved=await app.save({prowlarr:{baseUrl:first.url,indexerId:7,category:7020}},{prowlarr:{apiKey:prowlarrKey}});
  assert.equal(saved.restartRequired,false);assert.doesNotMatch(JSON.stringify(saved),new RegExp(prowlarrKey));
  assert.deepEqual(await app.search.indexers('torrent'),{items:[{id:7,name:'first',category:7010}],defaultId:7});assert.equal(app.search.category,7020);
  const rows=await app.client.search('Fixture Weekly',[app.search.indexerId],app.search.category);assert.equal(rows[0].title,'Fixture Weekly 2026-01 first');
  const searched=first.requests.find(request=>request.path==='/api/v1/search');assert.equal(searched.query.get('indexerIds'),'7');assert.equal(searched.query.get('categories'),'7020');
  // The 30 second check cache does not hide the new connection.
  assert.equal((await check.check()).items[0].status,'reachable');
  // A second save moves the next call to the new address.
  const before=first.requests.length;await app.save({prowlarr:{...saved.document.prowlarr,baseUrl:second.url}});
  assert.equal((await app.search.indexers('torrent')).items[0].name,'second');assert.equal(first.requests.length,before);
 }finally{await first.close();await second.close();await app.close();}
});

test('a saved qBittorrent connection is selectable, testable and routed without a restart',async()=>{
 const app=await application(),qbit=await fakeQbit(['SID=synthetic-one']);
 try{
  assert.throws(()=>app.registry.select({protocol:'torrent'}),/no_matching_download_client/);
  const saved=await app.save({qbittorrent:{baseUrl:qbit.url}},{qbittorrent:{cookie:'SID=synthetic-one'}});
  assert.equal(saved.restartRequired,false);assert.equal(app.registry.status().items[0].restartRequired,false);
  assert.equal(app.registry.select({protocol:'torrent'}).id,'legacy-qbittorrent');
  assert.deepEqual(await app.registry.test('legacy-qbittorrent'),{id:'legacy-qbittorrent',ok:true});
  app.jobs.save(app.registry.pin({id:hash,protocol:'torrent',state:'downloading'}));
  assert.deepEqual(await app.router.request('torrents/info',{hashes:hash}),[]);
  assert.deepEqual(qbit.requests.map(request=>request.method+' '+request.path),['GET /api/v2/app/version','GET /api/v2/torrents/info']);
  assert.equal(app.registry.busy,false);
 }finally{await qbit.close();await app.close();}
});

test('a job in flight keeps its download client when connections are saved',async()=>{
 const app=await application(),bound=await fakeQbit(['SID=synthetic-one','SID=synthetic-two']),other=await fakeQbit(['SID=synthetic-one']),prowlarr=await fakeProwlarr('first');
 try{
  let saved=await app.save({qbittorrent:{baseUrl:bound.url}},{qbittorrent:{cookie:'SID=synthetic-one'}});
  app.jobs.save(app.registry.pin({id:hash,protocol:'torrent',state:'downloading'}));const job=structuredClone(app.jobs.get(hash));assert.equal(job.downloadClientId,'legacy-qbittorrent');
  // Another address is refused while the job is bound, and nothing is applied.
  await assert.rejects(app.save({qbittorrent:{...saved.document.qbittorrent,baseUrl:other.url}}),{code:'client_in_use'});
  assert.equal(app.registry.forJob(app.jobs.get(hash)).baseUrl,bound.url);assert.equal(app.connections.qbit().baseUrl,bound.url);
  // Saving an indexer leaves the job on its client.
  saved=await app.save({...saved.document,prowlarr:{baseUrl:prowlarr.url,indexerId:7}},{prowlarr:{apiKey:prowlarrKey}});
  assert.equal(app.registry.forJob(app.jobs.get(hash)).baseUrl,bound.url);await app.router.request('torrents/info',{hashes:hash});
  // New credentials for the same client reach the job's next request.
  await app.save(saved.document,{qbittorrent:{cookie:'SID=synthetic-two'}});
  assert.equal(app.registry.forJob(app.jobs.get(hash)).baseUrl,bound.url);await app.router.request('torrents/info',{hashes:hash});
  assert.equal(bound.requests.at(-1).cookie,'SID=synthetic-two');
  // The job was not resubmitted or removed, and the other client was never called.
  assert.deepEqual(bound.requests.map(request=>request.method+' '+request.path),['GET /api/v2/torrents/info','GET /api/v2/torrents/info']);
  assert.equal(other.requests.length,0);assert.deepEqual(app.jobs.get(hash),job);
 }finally{await bound.close();await other.close();await prowlarr.close();await app.close();}
});

test('a save returns at once while a call to the old Prowlarr address is still waiting for an answer',async()=>{
 const sockets=new Set(),hung=await listen(req=>{sockets.add(req.socket);}),next=await fakeProwlarr('second'),app=await application(),unhandled=[],note=reason=>unhandled.push(reason);
 process.on('unhandledRejection',note);
 try{
  const saved=await app.save({prowlarr:{baseUrl:hung.url,indexerId:7}},{prowlarr:{apiKey:prowlarrKey}});
  // An inventory call and a search are accepted by the old address and never answered.
  const waiting=[app.search.indexers('torrent'),app.client.search('Fixture Weekly',[7],7010)];
  while(hung.requests.length<2)await new Promise(resolve=>setTimeout(resolve,10));
  const started=performance.now();await app.save({prowlarr:{...saved.document.prowlarr,baseUrl:next.url}});const elapsed=performance.now()-started;
  assert.ok(elapsed<1000,'save took '+Math.round(elapsed)+' ms');
  assert.equal((await app.search.indexers('torrent')).items[0].name,'second');
  // The old calls are left to their own timeouts; closing the old server here only ends the test sooner.
  for(const socket of sockets)socket.destroy();await hung.close();
  assert.deepEqual((await Promise.allSettled(waiting)).map(result=>result.status),['rejected','rejected']);
  await new Promise(resolve=>setTimeout(resolve,50));assert.deepEqual(unhandled,[]);
 }finally{process.off('unhandledRejection',note);for(const socket of sockets)socket.destroy();await hung.close().catch(()=>{});await next.close();await app.close();}
});

test('a save does not wait for busy worker threads (slow DNS lookups after a magazine is added)',async()=>{
 const {pbkdf2}=await import('node:crypto'),app=await application();
 try{
  const saved=await app.save({prowlarr:{baseUrl:'http://127.0.0.1:9',indexerId:7}},{prowlarr:{apiKey:prowlarrKey}});
  // Fill the libuv thread pool, as stalled getaddrinfo calls do. Promise file calls queue behind this work.
  let finished=0;const work=Array.from({length:8},()=>new Promise((resolve,reject)=>pbkdf2('synthetic','salt',4000000,32,'sha512',error=>{finished++;error?reject(error):resolve();})));
  await new Promise(resolve=>setTimeout(resolve,50));
  const started=performance.now(),result=await app.save({prowlarr:{...saved.document.prowlarr,baseUrl:'http://127.0.0.1:10'}}),elapsed=performance.now()-started,done=finished;
  await Promise.all(work);
  assert.equal(done,0,'save waited for worker threads ('+Math.round(elapsed)+' ms)');assert.equal(result.restartRequired,false);
  assert.equal((await app.connections.prowlarr()).baseUrl,'http://127.0.0.1:10');
 }finally{await app.close();}
});
