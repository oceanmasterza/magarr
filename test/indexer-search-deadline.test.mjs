import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {SearchService} from '../src/search.mjs';
import {SearchStatistics} from '../src/search-statistics.mjs';
import {IndexerSearchPool,backoffSeconds} from '../src/indexer-search-pool.mjs';
import {ProwlarrClient} from '../src/clients.mjs';
import {IndexerRegistry,combinedIndexers} from '../src/indexer-registry.mjs';
import {SourceHealth} from '../src/source-health.mjs';
import {defaultProfile} from '../src/quality.mjs';
import {mockProwlarr} from './fixtures/mock-prowlarr.mjs';

// Local mock servers on 127.0.0.1 only. No live indexer is contacted.
const issue={id:'137',document:{editionId:'en',number:'137',coverDate:'2024-01',coverLabel:'January 2024',status:'publisher-verified'}};
const metadata={list:kind=>kind==='edition'?[{id:'en',document:{publicationId:'pub',label:'English',language:'en'}}]:kind==='publication'?[{id:'pub',document:{title:'Garden Sample',aliases:[]}}]:[issue]};
const profiles={list:()=>[{document:defaultProfile}]};
const release=(id,guid)=>({indexerId:id,guid,title:'Garden Sample - January 2024 [ENG / PDF]',size:40000000,seeders:10});
const three=()=>[{id:1,name:'Fast',delayMs:30},{id:2,name:'Never',mode:'hang'},{id:3,name:'Broken',mode:'error'}];
const config=server=>({baseUrl:server.baseUrl,apiKey:'fixture-key'});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('a search stops waiting at its deadline: the fast indexer is returned, the silent one and the failing one are named',async()=>{
 const server=await mockProwlarr({indexers:three()});
 try{
  const pool=new IndexerSearchPool({timeoutMs:5000}),started=performance.now();
  const rows=await pool.search(config(server),'Garden Sample',[1,2,3],7010,{deadlineMs:400});
  const took=performance.now()-started;
  assert.ok(took>=350&&took<1500,'took '+Math.round(took)+' ms');
  assert.deepEqual(rows.map(row=>row.indexerId),[1]);assert.equal(rows.partialFailure,true);
  const report=Object.fromEntries(rows.sources.map(source=>[source.id,source]));
  assert.deepEqual([report[1].status,report[1].returned],['responded',1]);
  assert.deepEqual([report[2].status,report[2].code,report[2].returned],['timeout','indexer_timeout',0]);
  assert.deepEqual([report[3].status,report[3].code,report[3].returned],['error','http_500',0]);
  assert.equal(JSON.stringify(rows.sources).includes('fixture-key'),false);
  // The silent indexer is still busy with the first search, so the next one does not ask it or wait for it.
  const again=performance.now(),next=await pool.search(config(server),'Garden Sample 2024',[1,2,3],7010,{deadlineMs:400});
  assert.ok(performance.now()-again<300);assert.deepEqual(next.map(row=>row.indexerId),[1]);
  assert.equal(server.searches(2).length,1);assert.equal(server.searches(3).length,1);
  assert.deepEqual(next.sources.map(source=>source.status),['responded','timeout','cooldown']);
 }finally{await server.close();}
});

test('when no indexer answers in time the search fails at the deadline and names each one',async()=>{
 const server=await mockProwlarr({indexers:three().slice(1)});
 try{
  const started=performance.now(),error=await new IndexerSearchPool({timeoutMs:5000}).search(config(server),'Garden Sample',[2,3],7010,{deadlineMs:300}).catch(value=>value);
  assert.ok(performance.now()-started<1200);assert.equal(error.code,'indexer_search_failed');
  assert.deepEqual(error.sources.map(source=>[source.id,source.status]),[[2,'timeout'],[3,'error']]);
 }finally{await server.close();}
});

test('a slow indexer finishes in the background and its answer is there for the next search of the same words',async()=>{
 const server=await mockProwlarr({indexers:[{id:1,name:'Fast',delayMs:10},{id:2,name:'Slow',delayMs:500}]});
 try{
  const pool=new IndexerSearchPool({timeoutMs:5000});
  const first=await pool.search(config(server),'Garden Sample',[1,2],7010,{deadlineMs:150});
  assert.deepEqual(first.map(row=>row.indexerId),[1]);assert.equal(first.sources[1].status,'timeout');
  await sleep(600);
  const started=performance.now(),second=await pool.search(config(server),'Garden Sample',[1,2],7010,{deadlineMs:150});
  assert.ok(performance.now()-started<100);
  assert.deepEqual(second.map(row=>row.indexerId).sort(),[1,2]);assert.equal(second.partialFailure,false);
  assert.equal(second.sources[1].cached,true);assert.equal(server.searches(2).length,1);
  // It answered, so it is not treated as failing: other words are asked of it at once.
  const third=await pool.search(config(server),'Garden Sample 2024',[2],7010,{deadlineMs:2000});
  assert.equal(third.sources[0].status,'responded');assert.equal(server.searches(2).length,2);
 }finally{await server.close();}
});

test('an indexer whose last answer took longer than a search waits is given only the short wait the next time',async()=>{
 const server=await mockProwlarr({indexers:[{id:1,name:'Fast',delayMs:10},{id:2,name:'Slow',delayMs:500}]});
 try{
  const pool=new IndexerSearchPool({timeoutMs:5000}),limits={deadlineMs:250,slowDeadlineMs:60};
  let started=performance.now();const first=await pool.search(config(server),'Garden Sample',[1,2],7010,limits);
  assert.ok(performance.now()-started>=200);assert.equal(first.sources[1].status,'timeout');
  await sleep(600);
  // Other words: it is asked again, but the search does not wait the whole time for it.
  started=performance.now();const second=await pool.search(config(server),'Garden Sample 2024',[1,2],7010,limits);
  assert.ok(performance.now()-started<200,'took '+Math.round(performance.now()-started)+' ms');
  assert.deepEqual(second.map(row=>row.indexerId),[1]);assert.deepEqual([second.sources[1].status,second.sources[1].code],['timeout','indexer_timeout']);
  assert.equal(server.searches(2).length,2);
  await sleep(600);
  const third=await pool.search(config(server),'Garden Sample 2024',[1,2],7010,limits);
  assert.deepEqual(third.map(row=>row.indexerId).sort(),[1,2]);assert.equal(third.sources[1].cached,true);
  // A search with no short wait (one chosen indexer) waits for it.
  const patient=await pool.search(config(server),'Garden Sample January',[2],7010,{deadlineMs:2000});
  assert.equal(patient.sources[0].status,'responded');
 }finally{await server.close();}
});

test('an indexer that a search stopped waiting for gives its place in the pool to the next one',async()=>{
 const server=await mockProwlarr({indexers:[{id:1,name:'Never',mode:'hang'},{id:2,name:'Fast',delayMs:10}]});
 try{
  const pool=new IndexerSearchPool({timeoutMs:5000,concurrency:1,health:false});
  const error=await pool.search(config(server),'Garden Sample',[1,2],7010,{deadlineMs:150}).catch(value=>value);
  assert.equal(error.code,'indexer_search_failed');assert.equal(server.searches(2).length,0);
  await sleep(150);
  assert.equal(server.searches(2).length,1);
  const rows=await pool.search(config(server),'Garden Sample',[1,2],7010,{deadlineMs:150});
  assert.deepEqual(rows.map(row=>row.indexerId),[2]);assert.equal(rows.sources[1].cached,true);
 }finally{await server.close();}
});

test('pages that were read before the deadline are kept, and the result is marked as limited',async()=>{
 const page=(from,count)=>Array.from({length:count},(_,n)=>release(1,'row-'+(from+n)));
 let hold=true;
 const server=await mockProwlarr({indexers:[{id:1,name:'Paged',rows:(query,categories,offset)=>offset===0?page(0,100):page(100,20)}]});
 try{
  // The second page is slow: the fetcher delays it without touching the first.
  const slowSecondPage=async(url,options)=>{if(hold&&new URL(url).searchParams.get('offset'))await sleep(600);return fetch(url,options);};
  const pool=new IndexerSearchPool({fetcher:slowSecondPage,timeoutMs:5000,health:false});
  const rows=await pool.search(config(server),'Garden Sample',[1],7010,{deadlineMs:200});
  assert.equal(rows.length,100);assert.equal(rows.limited,true);assert.deepEqual([rows.sources[0].status,rows.sources[0].pages],['responded',1]);
  await sleep(600);hold=false;
  const whole=await pool.search(config(server),'Garden Sample',[1],7010,{deadlineMs:200});
  assert.equal(whole.length,120);assert.equal(whole.limited,false);assert.equal(whole.sources[0].cached,true);
 }finally{await server.close();}
});

test('an indexer that keeps failing is left alone for longer each time, and a success takes one step back',async()=>{
 assert.deepEqual(backoffSeconds,[0,60,300,900,1800,3600,10800,21600,43200,86400]);
 let now=1000000,down=true,asked=0;
 const fetcher=async url=>{if(String(url).includes('/indexerstatus'))return new Response('[]');asked++;return down?new Response('down',{status:503}):new Response(JSON.stringify([release(7,'g-'+asked)]));};
 const pool=new IndexerSearchPool({fetcher,clock:()=>now,health:false}),account={baseUrl:'http://prowlarr.invalid',apiKey:'fixture-key'};
 const ask=query=>pool.search(account,query,[7],7010).then(rows=>rows.sources[0],error=>error.sources[0]);
 let report=await ask('a');assert.deepEqual([report.status,report.code],['error','http_503']);
 report=await ask('b');assert.deepEqual([report.status,report.retryAt,asked],['cooldown',now+60000,1]);
 now+=60001;report=await ask('c');assert.equal(report.status,'error');assert.equal(asked,2);
 report=await ask('d');assert.deepEqual([report.status,report.retryAt],['cooldown',now+300000]);
 now+=300001;await ask('e');report=await ask('f');assert.deepEqual([report.status,report.retryAt],['cooldown',now+900000]);
 // Back up: it is asked again, and the next failure waits one step less than before.
 now+=900001;down=false;report=await ask('g');assert.deepEqual([report.status,report.returned],['responded',1]);
 down=true;report=await ask('h');assert.equal(report.status,'error');
 report=await ask('i');assert.deepEqual([report.status,report.retryAt],['cooldown',now+900000]);
});

test('an indexer with nothing in the magazine category is asked once for all books',async()=>{
 const filedUnderBooks=(query,categories)=>categories.includes(7000)?[release(1,'books-1')]:[];
 const server=await mockProwlarr({indexers:[{id:1,name:'Books only',rows:filedUnderBooks},{id:2,name:'Magazines'}]});
 try{
  const pool=new IndexerSearchPool({health:false});
  const narrow=await pool.search(config(server),'Garden Sample',[1,2],7010);
  assert.deepEqual(narrow.map(row=>row.indexerId),[2]);
  const wide=await pool.search(config(server),'Garden Sample',[1,2],7010,{fallbackCategory:7000});
  assert.deepEqual(wide.map(row=>row.indexerId).sort(),[1,2]);
  const report=Object.fromEntries(wide.sources.map(source=>[source.id,source]));
  assert.equal(report[1].widened,true);assert.equal(report[2].widened,undefined);
  // The indexer that had magazines is not asked a second time. The other is asked for 7010, then for 7000.
  assert.deepEqual(server.searches(1).slice(-2).map(url=>url.searchParams.getAll('categories')),[['7010'],['7000']]);
  assert.equal(server.searches(2).length,2);
  // The newest-releases read (no words) is never widened.
  const before=server.searches(1).length;await pool.search(config(server),'',[1],7010,{fallbackCategory:7000});
  assert.equal(server.searches(1).length,before+1);
 }finally{await server.close();}
});

test('a search of every indexer returns at the deadline, names the two that failed and counts each one in the statistics',async()=>{
 const server=await mockProwlarr({indexers:three()}),db=new DatabaseSync(':memory:');
 try{
  // A fetcher of its own, so this search does not share a pool with another test.
  const prowlarr=new ProwlarrClient(config(server),(url,options)=>fetch(url,options)),client=combinedIndexers({prowlarr,registry:new IndexerRegistry()});
  const statistics=new SearchStatistics(db);
  const service=new SearchService({metadata,profiles,client,statistics,indexerSettings:{allows:()=>true,priority:()=>25},deadlines:{interactive:{round:500,total:1500}}});
  const started=performance.now(),result=await service.search({query:'Garden Sample'});
  const took=performance.now()-started;
  assert.ok(took<1500,'took '+Math.round(took)+' ms');
  assert.equal(result.items.length,1);assert.equal(result.items[0].eligible,true);assert.equal(result.items[0].indexerId,1);assert.equal(result.partialFailure,true);
  assert.deepEqual(result.sources.map(source=>[source.name,source.status,source.code]),[['Fast','responded',undefined],['Never','timeout','indexer_timeout'],['Broken','error','http_500']]);
  const rows=Object.fromEntries(statistics.list().map(row=>[row.source,row]));
  assert.deepEqual([rows['torrent:default'].searches,rows['torrent:default'].failures,rows['torrent:default'].results],[1,0,1]);
  assert.deepEqual([rows['torrent:1'].name,rows['torrent:1'].searches,rows['torrent:1'].failures,rows['torrent:1'].results],['Fast',1,0,1]);
  assert.deepEqual([rows['torrent:2'].name,rows['torrent:2'].searches,rows['torrent:2'].failures],['Never',1,1]);
  assert.deepEqual([rows['torrent:3'].name,rows['torrent:3'].searches,rows['torrent:3'].failures],['Broken',1,1]);
  assert.ok(rows['torrent:2'].averageDurationMs>=400&&rows['torrent:2'].averageDurationMs<=600);
 }finally{db.close();await server.close();}
});

test('the default magazine category is widened to books, and categories chosen for an indexer are not',async()=>{
 const asked=[];
 const client={indexers:async()=>[{id:1,name:'Default',category:7010},{id:2,name:'Chosen',category:7010},{id:3,name:'Books',category:7000}],search:async(query,ids,category,options)=>{asked.push({ids:[].concat(ids),category,options});return [].concat(ids).map(id=>release(id,'g-'+id));}};
 const policy={allows:()=>true,priority:()=>25,categories:id=>id==='prowlarr-2'?[7010]:null};
 let time=0;const service=new SearchService({metadata,profiles,client,indexerSettings:policy,clock:()=>time+=6000});
 await service.search({query:'Garden Sample'});
 assert.deepEqual(asked,[{ids:[1],category:7010,options:{deadlineMs:10000,slowDeadlineMs:2500,fallbackCategory:7000}},{ids:[2],category:[7010],options:{deadlineMs:10000,slowDeadlineMs:2500}},{ids:[3],category:7000,options:{deadlineMs:10000,slowDeadlineMs:2500}}]);
 // One chosen indexer has nothing else to show, so it is given longer. A search nobody waits for is given longer too.
 asked.length=0;await service.search({query:'Garden Sample',indexerId:1});assert.deepEqual(asked[0].options,{deadlineMs:20000,fallbackCategory:7000});
 asked.length=0;await service.search({query:'Garden Sample'},{automatic:true});assert.equal(asked[0].options.deadlineMs,20000);
});

test('another wording is not asked once the time for the whole search is used up',async()=>{
 const asked=[];
 const client={indexers:async()=>[{id:1,category:7010},{id:2,category:7010}],search:async query=>{asked.push(query);await sleep(480);return [{indexerId:1,guid:'other',title:'Unrelated Book [ENG / PDF]',size:40000000,seeders:1}];}};
 const service=new SearchService({metadata,profiles,client,deadlines:{interactive:{round:400,total:1000}}});
 const result=await service.search({query:'Garden Sample 137',issueId:'137',indexerId:'all'});
 assert.deepEqual(asked,['Garden Sample 137','Garden Sample 2024']);assert.equal(result.queries,2);
});

test('an indexer of Magarr itself that never answers is given up at the deadline and named',async()=>{
 const feed='<?xml version="1.0"?><rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel><title>Fixture</title><item><title>Garden Sample - January 2024 [ENG / PDF]</title><guid>own-1</guid><link>http://127.0.0.1/get/1</link><torznab:attr name="seeders" value="5"/><torznab:attr name="size" value="40000000"/></item></channel></rss>';
 const sockets=new Set(),serve=handler=>new Promise(resolve=>{const server=http.createServer(handler);server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});server.listen(0,'127.0.0.1',()=>resolve(server));});
 const fast=await serve((req,res)=>{res.writeHead(200,{'content-type':'application/rss+xml'});res.end(feed);}),silent=await serve(()=>{});
 try{
  const health=new SourceHealth(),registry=new IndexerRegistry({health});
  const item=(id,server)=>({id,name:id,type:'torznab',baseUrl:'http://127.0.0.1:'+server.address().port,apiKey:'fixture-key'});
  await registry.save({expectedRevision:0,items:[item('quick',fast),item('silent',silent)]});
  const [quick,quiet]=registry.status().items.map(entry=>entry.number);
  const client=combinedIndexers({prowlarr:{indexers:async()=>[],search:async()=>{throw Error('not used');}},registry,health});
  const started=performance.now(),rows=await client.search('Garden Sample',[quick,quiet],[7000,7010],{deadlineMs:300});
  assert.ok(performance.now()-started<1500);
  assert.deepEqual(rows.map(row=>row.indexerId),[quick]);assert.equal(rows.partialFailure,true);
  assert.deepEqual(rows.sources.map(source=>[source.id,source.status,source.code]).sort(),[[quick,'responded',undefined],[quiet,'timeout','indexer_timeout']]);
  // It counts as a failure, so the next search does not wait for it at all.
  const again=performance.now(),next=await client.search('Garden Sample 2024',[quick,quiet],[7000,7010],{deadlineMs:300});
  assert.ok(performance.now()-again<250);assert.equal(next.sources.find(source=>source.id===quiet).status,'cooldown');
 }finally{for(const socket of sockets)socket.destroy();await Promise.all([fast,silent].map(server=>new Promise(resolve=>server.close(resolve))));}
});

test('a source that does not keep to the deadline cannot hold a search: it is named as timed out',async()=>{
 const never=()=>new Promise(()=>{});
 const service=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:4,name:'Four',category:7010}],search:async()=>[release(4,'four-1')]},usenetClient:{search:never},deadlines:{interactive:{round:200,total:400}}});
 const started=performance.now(),result=await service.search({query:'Garden Sample',protocol:'usenet',indexerId:'all'});
 assert.ok(performance.now()-started<2500);
 assert.deepEqual(result.items.map(item=>item.indexerId),[4]);assert.equal(result.partialFailure,true);
 assert.deepEqual(result.sources.find(source=>source.id===null),{id:null,name:'Newznab',status:'timeout',code:'indexer_timeout',returned:0});
});

test('over HTTP: POST /api/v1/search answers at the deadline, and GET /api/v1/search-statistics lists each indexer by name',async()=>{
 const {createApi}=await import('../src/api.mjs'),{SessionStore}=await import('../src/sessions.mjs');
 const prowlarr=await mockProwlarr({indexers:three()}),db=new DatabaseSync(':memory:'),sessions=new SessionStore(':memory:'),token='synthetic-search-deadline-token-'.repeat(2);
 const client=combinedIndexers({prowlarr:new ProwlarrClient(config(prowlarr),(url,options)=>fetch(url,options)),registry:new IndexerRegistry()});
 const search=new SearchService({metadata,profiles,client,statistics:new SearchStatistics(db),indexerSettings:{allows:()=>true,priority:()=>25},deadlines:{interactive:{round:500,total:1500}}});
 const server=createApi({token,sessions,search,profiles,metadata});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 try{
  const started=performance.now(),response=await fetch(base+'/api/v1/search',{method:'POST',headers,body:JSON.stringify({query:'Garden Sample',protocol:'torrent',indexerId:null})});
  assert.equal(response.status,200);const data=await response.json();
  assert.ok(performance.now()-started<1500);
  assert.equal(data.items.length,1);assert.equal(data.partialFailure,true);
  assert.deepEqual(data.sources.filter(source=>source.status!=='responded').map(source=>[source.name,source.status,source.code]),[['Never','timeout','indexer_timeout'],['Broken','error','http_500']]);
  assert.equal(JSON.stringify(data).includes('fixture-key'),false);
  const listed=await (await fetch(base+'/api/v1/search-statistics',{headers})).json();
  assert.deepEqual(listed.items.map(row=>[row.source,row.name,row.searches,row.failures]),[['torrent:1','Fast',1,0],['torrent:2','Never',1,1],['torrent:3','Broken',1,1],['torrent:default',null,1,0]]);
 }finally{await new Promise(resolve=>server.close(resolve));sessions.close();db.close();await prowlarr.close();}
});
