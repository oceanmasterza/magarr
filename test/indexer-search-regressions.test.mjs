import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {SearchService,issueQueries} from '../src/search.mjs';
import {IndexerSearchPool} from '../src/indexer-search-pool.mjs';
import {MonitorStore,MonitorWorker} from '../src/monitor.mjs';
import {defaultProfile} from '../src/quality.mjs';

// Synthetic fixtures only. No live indexer is contacted.
const issue={id:'137',document:{editionId:'en',number:'137',coverDate:'2024-01',coverLabel:'January 2024',status:'publisher-verified'}};
const metadata={list:kind=>kind==='edition'?[{id:'en',document:{publicationId:'pub',label:'English',language:'en'}}]:kind==='publication'?[{id:'pub',document:{title:'Garden Sample',aliases:[]}}]:[issue]};
const profiles={list:()=>[{document:defaultProfile}]};
const wanted={title:'Garden Sample - January 2024 [ENG / PDF]',size:40000000,seeders:10,guid:'wanted'};
const other=n=>({title:'Unrelated Book '+n+' [ENG / PDF]',size:40000000,seeders:1,guid:'other-'+n});

// A local stand-in for Prowlarr's /api/v1/search: indexer 1 pages, 2 fails, 3 ignores offset.
async function fakeProwlarr(handler){
 const requests=[],server=http.createServer((req,res)=>{const url=new URL(req.url,'http://127.0.0.1');requests.push(url);handler(url,res);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {requests,baseUrl:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>server.close(resolve))};
}
const json=(res,value)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value));};

test('the pool pages a full indexer, keeps other indexers when one fails, and reports each one',async()=>{
 const rows=(id,from,count)=>Array.from({length:count},(_,i)=>({indexerId:id,guid:id+'-'+(from+i),title:'Garden Sample '+(from+i)}));
 const server=await fakeProwlarr((url,res)=>{
  if(url.pathname==='/api/v1/indexerstatus')return json(res,[]);
  const id=Number(url.searchParams.get('indexerIds')),offset=Number(url.searchParams.get('offset')||0);
  if(id===2){res.writeHead(503);return res.end('down');}
  if(id===3)return json(res,rows(3,0,100)); // same page whatever the offset
  return json(res,offset===0?rows(1,0,100):offset===100?rows(1,100,40):[]);
 });
 try{
  const pool=new IndexerSearchPool(),config={baseUrl:server.baseUrl,apiKey:'fixture-key'};
  const found=await pool.search(config,'Garden Sample',[1,2,3],[7010,7000]);
  assert.equal(found.filter(row=>row.indexerId===1).length,140);
  assert.equal(found.filter(row=>row.indexerId===3).length,100);
  assert.equal(found.partialFailure,true);
  const report=Object.fromEntries(found.sources.map(source=>[source.id,source]));
  assert.equal(report[1].status,'responded');assert.equal(report[1].returned,140);assert.equal(report[1].pages,2);
  assert.equal(report[2].status,'error');assert.equal(report[2].code,'http_503');assert.equal(report[2].returned,0);
  assert.equal(report[3].returned,100);
  const first=server.requests.find(url=>url.pathname==='/api/v1/search');
  assert.deepEqual(first.searchParams.getAll('categories'),['7010','7000']);
  assert.equal(JSON.stringify(found.sources).includes('fixture-key'),false);
 }finally{await server.close();}
});

test('the wanted release is kept when it is past the first hundred rows',async()=>{
 const service=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:1,name:'One',category:7010}],search:async()=>[...Array.from({length:250},(_,n)=>({...other(n),indexerId:1})),{...wanted,indexerId:1}]}});
 const result=await service.search({query:'Garden Sample',indexerId:'all'});
 assert.equal(result.items.length,251);assert.equal(result.items[0].eligible,true);assert.equal(result.items[0].issueId,'137');
 assert.ok(service.results.has(result.items[0].id));
});

test('an issue search tries the next wording only when the first found no release of that issue',async()=>{
 assert.deepEqual(issueQueries('Garden Sample 137',{publicationTitle:'Garden Sample',number:'137',coverDate:'2024-01'}),['Garden Sample 137','Garden Sample 2024','Garden Sample January 2024']);
 const asked=[];
 const service=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:1,category:7010}],search:async query=>{asked.push(query);return query==='Garden Sample 2024'?[{...wanted,indexerId:1}]:[{...other(1),indexerId:1}];}}});
 const result=await service.search({query:'Garden Sample 137',issueId:'137',indexerId:'all'},{automatic:true});
 assert.deepEqual(asked,['Garden Sample 137','Garden Sample 2024']);assert.equal(result.queries,2);
 assert.equal(result.items.filter(item=>item.eligible).length,1);
 const direct=[],hit=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:1,category:7010}],search:async query=>{direct.push(query);return [{...wanted,indexerId:1}];}}});
 await hit.search({query:'Garden Sample 137',issueId:'137',indexerId:'all'});assert.deepEqual(direct,['Garden Sample 137']);
});

test('searching all Usenet sources includes the direct Newznab indexer and survives a Prowlarr without Usenet indexers',async()=>{
 const service=new SearchService({metadata,profiles,client:{indexers:async()=>[],search:async()=>{throw Error('not used');}},usenetClient:{search:async()=>[wanted]}});
 const result=await service.search({query:'Garden Sample',protocol:'usenet',indexerId:'all'});
 assert.equal(result.items.length,1);assert.equal(result.items[0].indexerId,null);assert.equal(result.partialFailure,false);
 assert.equal(service.results.get(result.items[0].id).source,'newznab');
 assert.deepEqual(result.sources,[{id:null,name:'Newznab',status:'responded',returned:1}]);
 const mixed=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:4,name:'Four',category:7010}],search:async()=>[{...wanted,indexerId:4}]},usenetClient:{search:async()=>{throw Error('Newznab HTTP 500');}}});
 const kept=await mixed.search({query:'Garden Sample',protocol:'usenet',indexerId:'all'});
 assert.equal(kept.items.length,1);assert.equal(kept.items[0].indexerId,4);assert.equal(kept.partialFailure,true);
 assert.equal(kept.sources.find(source=>source.id===null).status,'error');
 const unset=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:4,category:7010}],search:async()=>[{...wanted,indexerId:4}]},usenetClient:{search:()=>{throw Object.assign(Error('Newznab connection is not configured'),{code:'connection_not_configured'});}}});
 assert.equal((await unset.search({query:'Garden Sample',protocol:'usenet',indexerId:'all'})).partialFailure,false);
});

test('a combined search asks torrent and Usenet indexers at the same time',async()=>{
 let active=0,most=0;const slow=rows=>async()=>{most=Math.max(most,++active);await new Promise(resolve=>setTimeout(resolve,20));active--;return rows;};
 const service=new SearchService({metadata,profiles,client:{indexers:async protocol=>[{id:protocol==='torrent'?1:2,category:7010}],search:async(query,ids)=>slow([{...wanted,indexerId:ids[0]}])()},usenetClient:{search:slow([{...wanted,guid:'direct'}])}});
 const started=Date.now(),result=await service.search({query:'Garden Sample',protocol:'auto',indexerId:'all'});
 assert.ok(most>=2);assert.ok(Date.now()-started<2000);
 assert.deepEqual(result.items.map(item=>item.protocol).sort(),['torrent','usenet','usenet']);
 await assert.rejects(service.search({query:'Garden Sample'}),{code:'search_rate_limited'});
});

test('a busy search slot does not count toward disabling a monitor, and a bad selection is a 400',async()=>{
 const store=new MonitorStore(':memory:'),meta={get:()=>({})},profile={list:()=>[{document:{id:'magazine-pdf'}}]};
 try{
  let now=0;const worker=new MonitorWorker({store,metadata:meta,profiles:profile,jobs:{all:()=>[]},clock:()=>now,search:{search:async()=>{throw Object.assign(Error('search_rate_limited'),{status:429,code:'search_rate_limited'});}},acquisition:{submit:async()=>{}}});
  store.configure({issueId:'137',enabled:true,query:'Garden Sample 137'},meta,profile);
  for(let run=0;run<6;run++){await worker.run();now+=60000;}
  const saved=store.get('137');assert.equal(saved.status,'waiting-for-search-slot');assert.equal(saved.failures||0,0);assert.ok(saved.nextSearchAt<Number.MAX_SAFE_INTEGER);
  for(const selection of [undefined,[],['137','137']])assert.throws(()=>store.queueMissingSearches(selection,[]),{status:400,code:'invalid_issue_selection'});
 }finally{store.close();}
});

test('a magnet-only Prowlarr result is searched, kept and handed to the download client as a magnet',async()=>{
 const {ProwlarrClient}=await import('../src/clients.mjs'),{AcquisitionService}=await import('../src/acquisition.mjs');
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),path=await import('node:path');
 const hash='c'.repeat(40),magnetUrl='magnet:?xt=urn:btih:'+hash+'&dn=Garden+Sample';
 const server=await fakeProwlarr((url,res)=>{
  if(url.pathname==='/api/v1/indexer')return json(res,[{id:7,enable:true,protocol:'torrent',name:'Magnet Tracker',capabilities:{categories:[{id:7000,subCategories:[{id:7010}]}]}}]);
  if(url.pathname==='/api/v1/indexerstatus')return json(res,[]);
  if(url.pathname==='/api/v1/search')return json(res,[{indexerId:7,indexer:'Magnet Tracker',guid:'magnet-1',title:wanted.title,size:wanted.size,seeders:4,downloadUrl:null,magnetUrl,infoHash:hash.toUpperCase()}]);
  res.writeHead(404);res.end();
 });
 const root=await mkdtemp(path.join(tmpdir(),'magarr-magnet-search-')),saved=new Map(),submitted=[];
 try{
  const client=new ProwlarrClient({baseUrl:server.baseUrl,apiKey:'fixture-key'});
  const search=new SearchService({metadata,profiles,client});
  const result=await search.search({query:'Garden Sample',indexerId:'all'});
  assert.equal(result.items.length,1);assert.equal(result.items[0].eligible,true);assert.equal(JSON.stringify(result).includes('magnet:'),false);
  const kept=search.results.get(result.items[0].id).release;assert.equal(kept.magnetUrl,magnetUrl);assert.equal(kept.infoHash,hash);assert.equal(kept.downloadUrl,undefined);
  const jobs={all:()=>[...saved.values()],get:id=>saved.get(id)||null,save:job=>saved.set(job.id,structuredClone(job))};
  const qbit={submit:async()=>{throw Error('must not send torrent bytes');},submitMagnet:async(magnet,options)=>{submitted.push({magnet,hash:options.hash});return {existing:false};},get:async()=>({hash,progress:0}),enforceSeedPolicy:async()=>{}};
  const acquisition=new AcquisitionService({search,client,jobs,qbit,root,downloadRoot:path.join(root,'downloads'),libraryRoot:path.join(root,'library')});
  const job=await acquisition.submit(result.items[0].id);
  assert.equal(job.id,hash);assert.equal(job.issueId,'137');assert.equal(job.state,'downloading');
  assert.deepEqual(submitted,[{magnet:magnetUrl,hash}]);
  assert.equal(server.requests.some(url=>url.pathname.endsWith('/download')),false);
 }finally{await server.close();await rm(root,{recursive:true,force:true});}
});

test('direct Newznab asks for books, magazines and ebooks, pages a full answer and keeps configured categories',async()=>{
 const {NewznabClient,parseNewznab}=await import('../src/usenet.mjs');
 const item=n=>`<item><title>Garden Sample - Issue ${n} [ENG / PDF]</title><guid isPermaLink="false">nzb-${n}</guid><pubDate>Mon, 01 Jan 2024 12:00:00 GMT</pubDate><enclosure url="http://127.0.0.1/get/${n}?a=1&amp;b=2" length="40000000" type="application/x-nzb"/></item>`;
 const feed=items=>'<?xml version="1.0"?><rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/"><channel><title>Fixture</title>'+items.join('')+'</channel></rss>';
 const page=(from,count)=>feed(Array.from({length:count},(_,i)=>item(from+i)));
 const server=await fakeProwlarr((url,res)=>{
  res.writeHead(200,{'content-type':'application/rss+xml'});
  if(url.searchParams.get('q')==='broken')return res.end('<error code="100" description="Incorrect user credentials"/>');
  const offset=Number(url.searchParams.get('offset')||0);
  if(url.searchParams.get('q')==='repeat')return res.end(page(0,100)); // ignores offset
  res.end(offset===0?page(0,100):offset===100?page(100,30):feed([]));
 });
 try{
  const client=new NewznabClient({baseUrl:server.baseUrl,apiKey:'fixture-key'},fetch,parseNewznab);
  const rows=await client.search('Garden Sample');
  assert.equal(rows.length,130);assert.equal(rows.limited,false);assert.equal(rows[0].downloadUrl,'http://127.0.0.1/get/0?a=1&b=2');assert.equal(rows[129].guid,'nzb-129');
  assert.deepEqual(server.requests.map(url=>[url.searchParams.get('cat'),url.searchParams.get('offset')]),[['7000,7010,7020',null],['7000,7010,7020','100']]);
  assert.equal((await client.search('repeat')).length,100);
  await assert.rejects(client.search('broken'),/Newznab API error 100/);
  server.requests.length=0;
  await new NewznabClient({baseUrl:server.baseUrl,apiKey:'fixture-key',categories:[7010,7030]},fetch,parseNewznab).search('');
  assert.deepEqual(server.requests.map(url=>[url.searchParams.get('cat'),url.searchParams.get('offset')]),[['7010,7030',null]]);
  const service=new SearchService({metadata,profiles,client:{search:async()=>{throw Error('not used');}},usenetClient:client});
  const result=await service.search({query:'Garden Sample',protocol:'usenet'});
  assert.equal(result.items.length,130);assert.equal(result.limited,false);
 }finally{await server.close();}
});

test('more results than the limits: 3,000 are evaluated, the best 500 returned, and a match past row 100 is kept',async()=>{
 const rows=Array.from({length:3200},(_,n)=>({...other(n),indexerId:1}));
 rows[150]={...wanted,indexerId:1,guid:'wanted-at-150'};    // past the old 100-row cut
 rows[3100]={...wanted,indexerId:1,guid:'wanted-at-3100'};  // past the evaluation limit
 const service=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:1,name:'One',category:7010}],search:async()=>rows}});
 const result=await service.search({query:'Garden Sample',indexerId:'all'});
 assert.equal(result.items.length,500);assert.equal(result.limited,true);
 assert.equal(result.items[0].eligible,true);assert.equal(result.items[0].issueId,'137');
 assert.equal(service.results.get(result.items[0].id).release.guid,'wanted-at-150');
 assert.equal(result.items.filter(item=>item.eligible).length,1);
 const remembered=[...service.results.values()];
 assert.equal(remembered.length,500);assert.equal(remembered.some(entry=>entry.release.guid==='wanted-at-3100'),false);
 assert.ok(result.items.every(item=>service.results.has(item.id)));
});
