import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {IndexerRegistry,parseFeed,combinedIndexers,indexerSettings,firstIndexerNumber} from '../src/indexer-registry.mjs';
import {SourceHealth} from '../src/source-health.mjs';
import {SourcePolicy} from '../src/source-policy.mjs';
import {SearchService} from '../src/search.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {sourceEligibility,indexerPolicy} from '../src/indexer-policy.mjs';
import {defaultProfile} from '../src/quality.mjs';
import {DatabaseSync} from 'node:sqlite';

async function serve(handler,tls=null){
 const listener=(req,res)=>{const chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',()=>handler(req,res,new URL(req.url,'http://x')));};
 const server=tls?https.createServer(tls,listener):http.createServer(listener),sockets=new Set();server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {origin:(tls?'https':'http')+'://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>{for(const socket of sockets)socket.destroy();server.close(resolve);})};
}
const item=(title,guid,url,size,extra='')=>`<item><title>${title}</title><guid isPermaLink="false">${guid}</guid><pubDate>Mon, 02 Mar 2026 10:00:00 +0000</pubDate><enclosure url="${url}" length="${size}" type="application/x-nzb"/>${extra}</item>`;
const feed=items=>`<?xml version="1.0"?><rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel><title>fixture</title>${items.join('')}</channel></rss>`;
const caps='<?xml version="1.0"?><caps><server title="fixture"/><searching><search available="yes" supportedParams="q"/></searching></caps>';
const key='fixture-indexer-key';
// A small indexer: caps without a key, search with it, a mode that changes how it misbehaves.
async function indexer(state={}){
 state.calls=[];state.releases??=[];
 const server=await serve((req,res,url)=>{
  const query=url.searchParams;state.calls.push(url.pathname+'?'+[...query.keys()].sort().join('&'));
  if(state.mode==='hang')return;
  if(state.mode==='drop')return req.socket.destroy();
  if(state.mode==='redirect'){res.writeHead(302,{Location:'http://127.0.0.1:9/elsewhere'});return res.end();}
  if(state.mode==='html'){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<html><body>Sign in</body></html>');}
  if(state.mode==='huge'){res.writeHead(200);const chunk=Buffer.alloc(1048576,97);let sent=0;const pump=()=>{while(sent<40){sent++;if(!res.write(chunk))return res.once('drain',pump);}res.end();};res.on('error',()=>{});return pump();}
  if(state.mode==='down'){res.writeHead(503);return res.end('maintenance');}
  if(url.pathname==='/api'&&query.get('t')==='caps'){res.writeHead(200);return res.end(caps);}
  if(url.pathname==='/api'&&query.get('t')==='search'){
   if(query.get('apikey')!==key){res.writeHead(200);return res.end('<?xml version="1.0"?><error code="100" description="Incorrect user credentials"/>');}
   if(state.mode==='limit'){res.writeHead(200);return res.end('<?xml version="1.0"?><error code="429" description="Request limit reached"/>');}
   const words=(query.get('q')||'').toLowerCase().split(/\s+/).filter(Boolean),offset=Number(query.get('offset')||0),limit=Number(query.get('limit')||100);
   res.writeHead(200);return res.end(feed(state.releases.filter(release=>words.every(word=>release.toLowerCase().includes(word))).slice(offset,offset+limit)));
  }
  if(url.pathname==='/get'){res.writeHead(200);return res.end(state.payload??'<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"><file/></nzb>');}
  if(url.pathname==='/magnet'){res.writeHead(302,{Location:'magnet:?xt=urn:btih:'+'e'.repeat(40)});return res.end();}
  res.writeHead(404);res.end();
 });
 return Object.assign(state,{origin:server.origin,close:server.close});
}
const newznab=(origin,extra={})=>({id:'nz',name:'Fixture Newznab',type:'newznab',baseUrl:origin,apiKey:key,...extra});

test('a Newznab and a Torznab answer are read: title, link, size, date, seeders, infohash and magnet',()=>{
 const rows=parseFeed(feed([
  item('Gardeners &amp; World - March 2026 (True PDF)','g-1','https://indexer.invalid/get?id=1&amp;k=v',1234,'<newznab:attr name="size" value="5000000"/>'),
  item('Size on the enclosure only','g-0','https://indexer.invalid/get?id=0',4321),
  item('<![CDATA[Wired UK - April 2026]]>','g-2','https://tracker.invalid/dl/2.torrent',10,'<torznab:attr value="42" name="seeders"/><torznab:attr name="peers" value="50"/><torznab:attr name="infohash" value="ABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD"/><torznab:attr name="size" value="7000000"/>'),
  item('Magnet only','g-3','magnet:?xt=urn:btih:'+'a'.repeat(40)+'&amp;dn=x',0,'<torznab:attr name="seeders" value="0"/>'),
  '<item><guid>no-title</guid></item>'
 ]));
 assert.equal(rows.length,4);assert.equal(rows.splice(1,1)[0].size,4321);
 assert.deepEqual(rows[0],{title:'Gardeners & World - March 2026 (True PDF)',guid:'g-1',size:5000000,publishDate:'Mon, 02 Mar 2026 10:00:00 +0000',seeders:null,leechers:null,downloadUrl:'https://indexer.invalid/get?id=1&k=v'});
 assert.equal(rows[1].title,'Wired UK - April 2026');assert.equal(rows[1].seeders,42);assert.equal(rows[1].leechers,8);assert.equal(rows[1].infoHash,'abcdefabcdefabcdefabcdefabcdefabcdefabcd');assert.equal(rows[1].size,7000000);
 assert.equal(rows[2].downloadUrl,undefined);assert.match(rows[2].magnetUrl,/^magnet:\?xt=urn:btih:a{40}&dn=x$/);assert.equal(rows[2].size,null);
 assert.throws(()=>parseFeed('<error code="100" description="bad key"/>'),error=>error.reason==='unauthorized'&&error.detail==='code 100');
 assert.throws(()=>parseFeed('<error code="429" description="limit"/>'),error=>error.reason==='limit_reached');
 assert.throws(()=>parseFeed('<html>login</html>'),error=>error.reason==='unexpected_response');
 assert.deepEqual(parseFeed('<rss><channel><item><title>cut off'),[]);
});

test('indexers are saved with checked values, the API key is never given back, and a number is never used twice',async()=>{
 const saved=[],registry=new IndexerRegistry({persist:async record=>{saved.push(record);}});
 let state=await registry.save({expectedRevision:0,items:[newznab('https://indexer.invalid/'),{id:'tz',name:'Fixture Torznab',type:'torznab',baseUrl:'http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab',apiPath:'/api',apiKey:key,categories:[7010],priority:10,minimumSeeders:3,enableRss:false}]});
 assert.deepEqual(state.items.map(entry=>[entry.id,entry.number,entry.protocol,entry.hasApiKey,entry.priority,entry.minimumSeeders,entry.enableRss]),[['nz',firstIndexerNumber,'usenet',true,25,0,true],['tz',firstIndexerNumber+1,'torrent',true,10,3,false]]);
 assert.equal(state.items[0].baseUrl,'https://indexer.invalid');assert.deepEqual(state.items[0].categories,[7000,7010,7020]);
 assert.doesNotMatch(JSON.stringify(state),new RegExp(key));assert.equal(saved.at(-1).items[0].apiKey,key);
 // A blank key keeps the saved one; an explicit clear removes it.
 const {apiKey,...blank}=newznab('https://indexer.invalid');state=await registry.save({expectedRevision:state.revision,items:[blank]});assert.equal(saved.at(-1).items[0].apiKey,key);
 state=await registry.save({expectedRevision:state.revision,items:[{...blank,clearApiKey:true},{id:'new',name:'Another',type:'newznab',baseUrl:'https://other.invalid'}]});
 assert.equal(state.items[0].hasApiKey,false);assert.equal(state.items[1].number,firstIndexerNumber+2,'the number of the deleted Torznab indexer is not given out again');
 await assert.rejects(registry.save({expectedRevision:0,items:[]}),error=>error.status===409&&error.code==='revision_conflict');
 const bad=async(change,code)=>assert.rejects(registry.save({expectedRevision:state.revision,items:[{...newznab('https://indexer.invalid'),...change}]}),error=>error.status===400&&error.code===code,JSON.stringify(change));
 await bad({baseUrl:'ftp://indexer.invalid'},'invalid_indexer_url');await bad({baseUrl:'https://user:pw@indexer.invalid'},'invalid_indexer_url');await bad({baseUrl:'https://indexer.invalid/api?apikey=x'},'invalid_indexer_url');
 await bad({apiPath:'/../x'},'invalid_indexer_api_path');await bad({categories:[]},'invalid_indexer_categories');await bad({categories:['7010']},'invalid_indexer_categories');
 await bad({priority:0},'invalid_indexer_priority');await bad({priority:51},'invalid_indexer_priority');await bad({minimumSeeders:5},'invalid_indexer_minimum_seeders');
 await bad({type:'torznab'},'invalid_indexer_type');await bad({name:' '},'invalid_indexer_name');await bad({apiKey:'line\nbreak'},'invalid_indexer_credentials');await bad({enableRss:'yes'},'invalid_indexer');
 await bad({downloadClientId:'missing'},'invalid_indexer_download_client');
});

test('Test names what is wrong: key, limit, wrong address, web page, redirect, no answer, bad certificate',async()=>{
 const state=await indexer({releases:[item('Wired - March 2026','g','http://x/get?id=1',5)]});
 try{
  const registry=new IndexerRegistry({timeoutMs:15000}),impatient=new IndexerRegistry({timeoutMs:400}),attempt=(change,using=registry)=>using.test({item:{...newznab(state.origin),...change}}).then(value=>value,error=>({status:error.status,code:error.code,reason:error.reason,detail:error.detail,text:String(error.message)+JSON.stringify(error)}));
  assert.deepEqual(await attempt({}),{id:'nz',ok:true});
  const wrong=await attempt({apiKey:'not-the-key-zebra'});assert.deepEqual([wrong.status,wrong.code,wrong.reason,wrong.detail],[502,'indexer_test_failed','unauthorized','code 100']);assert.doesNotMatch(wrong.text,/zebra|127\.0\.0\.1/);
  state.mode='limit';assert.equal((await attempt({})).reason,'limit_reached');
  state.mode='down';assert.deepEqual([(await attempt({})).reason,(await attempt({})).detail],['unreachable','HTTP 503']);
  state.mode='html';assert.equal((await attempt({})).reason,'unexpected_response');
  state.mode='redirect';assert.equal((await attempt({})).reason,'redirect');
  state.mode='drop';assert.equal((await attempt({})).reason,'unreachable');
  state.mode='huge';assert.equal((await attempt({})).reason,'unexpected_response');
  state.mode='hang';const started=Date.now(),slow=await attempt({},impatient);assert.deepEqual([slow.reason,slow.detail],['unreachable','timeout']);assert.ok(Date.now()-started<5000);
  state.mode='';assert.equal((await attempt({apiPath:'/nothing'})).reason,'not_found');
  await assert.rejects(registry.test('unknown'),error=>error.status===400&&error.code==='unknown_indexer');
  await assert.rejects(registry.test({item:{...newznab('not a url')}}),error=>error.status===400&&error.code==='invalid_indexer_url');
 }finally{await state.close();}
 const secure=await serve((req,res)=>{res.writeHead(200);res.end(caps);},{key:readFileSync(new URL('./fixtures/irc-tls/test-only-key.pem',import.meta.url)),cert:readFileSync(new URL('./fixtures/irc-tls/cert.pem',import.meta.url))});
 try{const error=await new IndexerRegistry().test({item:newznab(secure.origin)}).catch(value=>value);assert.equal(error.reason,'tls');}finally{await secure.close();}
});

test('a search reads every page, an indexer that fails is left alone for a while, and it is searched again when it is back',async()=>{
 const releases=[];for(let n=0;n<230;n++)releases.push(item('Wired - Issue '+n,'guid-'+n,'http://x/get?id='+n,1000+n));
 const state=await indexer({releases});let now=1000;const health=new SourceHealth({clock:()=>now,waitSeconds:[0,60,300]});
 try{
  const registry=new IndexerRegistry({health,clock:()=>now});await registry.save({expectedRevision:0,items:[newznab(state.origin)]});const number=registry.status().items[0].number;
  let result=await registry.search(number,'Wired',[7010]);
  assert.equal(result.status,'responded');assert.equal(result.items.length,230);assert.equal(result.pages,3);assert.equal(result.limited,false);assert.equal(result.items[0].indexerId,number);assert.equal(result.items[0].indexerName,'Fixture Newznab');
  // The RSS sync (no query) reads one page of the newest releases.
  result=await registry.search(number,'',undefined);assert.equal(result.items.length,100);assert.equal(result.pages,1);
  state.mode='down';state.calls.length=0;result=await registry.search(number,'Wired');
  assert.deepEqual([result.status,result.code,result.items.length],['error','indexer_unreachable',0]);assert.equal(health.get('indexer:nz').failures,1);
  // While Magarr waits, the indexer is not asked at all.
  result=await registry.search(number,'Wired');assert.equal(result.status,'cooldown');assert.equal(result.retryAt,now+60000);assert.equal(state.calls.length,1);
  now+=60001;state.mode='';result=await registry.search(number,'Wired');assert.equal(result.status,'responded');assert.equal(health.get('indexer:nz'),null);
  // A page that fails after the first keeps the pages already read.
  let page=0;const failing=new IndexerRegistry({record:registry.record,fetcher:async(url,options)=>{if(++page===2)throw new TypeError('fetch failed');return fetch(url,options);}});
  result=await failing.search(number,'Wired');assert.deepEqual([result.status,result.items.length,result.limited],['responded',100,true]);
 }finally{await state.close();}
});

test('one search covers Prowlarr and the indexers of Magarr itself, and either may fail without losing the other',async()=>{
 const state=await indexer({releases:[item('Wired - March 2026 (True PDF)','own-1','http://x/get?id=1',5000000)]});
 try{
  const health=new SourceHealth(),registry=new IndexerRegistry({health});await registry.save({expectedRevision:0,items:[newznab(state.origin)]});const number=registry.status().items[0].number;
  let prowlarrUp=true;const asked=[];
  const prowlarr={indexers:async protocol=>{if(!prowlarrUp)throw new TypeError('fetch failed');return protocol==='usenet'?[{id:3,name:'Synced',category:7010}]:[];},search:async(query,ids)=>{asked.push(ids);if(!prowlarrUp)throw Object.assign(Error('indexer_search_failed'),{code:'indexer_search_failed',sources:[{id:3,status:'error',code:'indexer_unavailable',returned:0}]});const rows=[{title:'Wired - April 2026',guid:'p-1',indexerId:3,size:1}];rows.sources=[{id:3,status:'responded',returned:1}];return rows;},fetchTorrent:async()=>'prowlarr torrent',getNzb:async()=>'prowlarr nzb'};
  const client=combinedIndexers({prowlarr,registry,health});
  assert.deepEqual((await client.indexers('usenet')).map(entry=>entry.id),[3,number]);assert.deepEqual(await client.indexers('torrent'),[]);
  let rows=await client.search('Wired',[3,number],7010);
  assert.deepEqual(rows.map(row=>row.indexerId).sort(),[3,number]);assert.deepEqual(asked,[[3]]);assert.equal(rows.partialFailure,false);assert.deepEqual(rows.sources.map(source=>[source.id,source.status]).sort(),[[3,'responded'],[number,'responded']]);
  // Prowlarr down: the own indexer still answers, and Prowlarr is named as failed.
  prowlarrUp=false;rows=await client.search('Wired',[3,number],7010);assert.deepEqual(rows.map(row=>row.indexerId),[number]);assert.equal(rows.partialFailure,true);
  assert.deepEqual((await client.indexers('usenet')).map(entry=>entry.id),[number]);assert.equal(health.get('indexer:prowlarr').failures,1);
  // The own indexer down too: the search fails as a whole and says which sources failed.
  state.mode='down';const error=await client.search('Wired',[3,number],7010).catch(value=>value);assert.equal(error.code,'indexer_search_failed');assert.equal(error.sources.length,2);
  prowlarrUp=true;state.mode='';await client.indexers('usenet');assert.equal(health.get('indexer:prowlarr'),null);
  // A grab goes to whoever listed the release.
  assert.equal(await client.getNzb({indexerId:3,downloadUrl:'http://x'}),'prowlarr nzb');assert.match((await client.getNzb({indexerId:number,downloadUrl:state.origin+'/get?id=1'})).toString(),/<nzb/);
  assert.equal(await client.fetchTorrent({indexerId:3}),'prowlarr torrent');
 }finally{await state.close();}
});

test('a grab is only fetched from the indexer itself; a magnet link or a redirect to one is passed on',async()=>{
 const state=await indexer({payload:'d4:infod4:name1:xee'});
 try{
  const registry=new IndexerRegistry();await registry.save({expectedRevision:0,items:[newznab(state.origin),{id:'tz',name:'Torznab',type:'torznab',baseUrl:state.origin,apiKey:key}]});
  const [usenet,torrent]=registry.status().items.map(entry=>entry.number);
  assert.equal((await registry.fetchTorrent({indexerId:torrent,downloadUrl:state.origin+'/get?id=1'})).toString(),'d4:infod4:name1:xee');
  assert.equal((await registry.fetchTorrent({indexerId:torrent,magnetUrl:'magnet:?xt=urn:btih:'+'f'.repeat(40)})).infoHash,'f'.repeat(40));
  assert.equal((await registry.fetchTorrent({indexerId:torrent,downloadUrl:state.origin+'/magnet'})).infoHash,'e'.repeat(40));
  await assert.rejects(registry.fetchTorrent({indexerId:torrent,downloadUrl:'http://127.0.0.1:9/elsewhere'}),/Untrusted/);
  await assert.rejects(registry.fetchTorrent({indexerId:usenet,downloadUrl:state.origin+'/get'}),/Untrusted/);
  await assert.rejects(registry.getNzb({indexerId:usenet,downloadUrl:'http://user:pw@'+state.origin.slice(7)+'/get'}),/Untrusted/);
  await assert.rejects(registry.getNzb({indexerId:usenet,downloadUrl:state.origin+'/get'}),/Invalid NZB/);
  state.payload='<nzb><file/></nzb>';assert.match((await registry.getNzb({indexerId:usenet,downloadUrl:state.origin+'/get'})).toString(),/<nzb>/);
 }finally{await state.close();}
});

test('the Newznab connection of an older build becomes an indexer once, with its key and search settings',async()=>{
 const saved=[],registry=new IndexerRegistry({persist:async record=>{saved.push(structuredClone(record));}});
 assert.equal(await registry.adoptLegacy({baseUrl:'https://indexer.invalid',apiKey:key,apiPath:'/api/v1',categories:[7010]},{rss:false,automaticSearch:true,interactiveSearch:true,priority:5,tagIds:['t1'],categories:[7020]}),true);
 const entry=registry.status().items[0];
 assert.deepEqual([entry.id,entry.name,entry.type,entry.apiPath,entry.enableRss,entry.enableAutomaticSearch,entry.priority,entry.hasApiKey],['legacy-newznab','Newznab','newznab','/api/v1',false,true,5,true]);assert.deepEqual(entry.categories,[7020]);assert.deepEqual(entry.tagIds,['t1']);
 assert.equal(await registry.adoptLegacy({baseUrl:'https://indexer.invalid',apiKey:key}),false);assert.equal(saved.length,1);
 // Deleted by the user: it stays deleted.
 await registry.save({expectedRevision:registry.status().revision,items:[]});assert.equal(await registry.adoptLegacy({baseUrl:'https://indexer.invalid',apiKey:key}),false);assert.equal(registry.status().items.length,0);
 assert.equal(await new IndexerRegistry().adoptLegacy(undefined),false);
});

const metadata={get:(kind,id)=>kind==='issue'&&id==='137'?{id,document:{editionId:'en'}}:kind==='edition'?{id,document:{publicationId:'wired'}}:null,list:kind=>kind==='publication'?[{id:'wired',document:{title:'Wired'}}]:kind==='edition'?[{id:'en',document:{publicationId:'wired',label:'English',language:'en'}}]:[{id:'137',document:{editionId:'en',number:'137',coverDate:'2026-03',coverLabel:'March 2026',status:'publisher-verified'}}]};
function searchWith(registry,{prowlarr={indexers:async()=>{throw Object.assign(Error('Prowlarr connection is not configured'),{code:'connection_not_configured'});},search:async()=>[]},tags=[],clients=null}={}){
 const policy=new SourcePolicy({db:new DatabaseSync(':memory:'),metadata,tags:{get:()=>({items:tags})}});
 const search=new SearchService({metadata,profiles:{list:()=>[{document:defaultProfile}]},client:combinedIndexers({prowlarr,registry}),indexerSettings:indexerSettings({registry,policy}),assumeUntaggedLanguage:true});
 search.ownIndexers=protocol=>registry.list(protocol);return {search,policy};
}
const torrentItem=(title,guid,seeders,size=40000000)=>item(title,guid,'http://x/get?id='+guid,size,`<torznab:attr name="seeders" value="${seeders}"/><torznab:attr name="peers" value="${seeders+1}"/><torznab:attr name="size" value="${size}"/>`);

test('searches use the indexers set up in Magarr: their switches, tags, priority, categories and minimum seeders',async()=>{
 const state=await indexer({releases:[torrentItem('Wired - Issue 137, March 2026 [ENG / PDF]','seeded',9),torrentItem('Wired - Issue 137, March 2026 [ENG / PDF] v2','unseeded',1,40000001)]});
 try{
  const registry=new IndexerRegistry({tags:{get:()=>({items:[{id:'tag-wired',label:'Wired',publicationIds:['wired']},{id:'tag-other',label:'Other',publicationIds:['other']}]})}});
  const base={id:'tz',name:'Fixture Torznab',type:'torznab',baseUrl:state.origin,apiKey:key,minimumSeeders:5,categories:[7010,7020],priority:3};
  await registry.save({expectedRevision:0,items:[base]});const number=registry.status().items[0].number;
  let {search}=searchWith(registry,{tags:[{id:'tag-wired',publicationIds:['wired']},{id:'tag-other',publicationIds:['other']}]});
  let result=await search.search({query:'Wired',protocol:'torrent',issueId:'137'});
  assert.match(state.calls.at(-1),/cat/);assert.deepEqual(result.sources.map(source=>[source.id,source.name,source.status]),[[number,'Fixture Torznab','responded']]);
  const [good,low]=result.items;assert.equal(good.eligible,true);assert.equal(good.indexerId,number);assert.equal(good.indexerName,'Fixture Torznab');assert.equal(good.sourcePriority,3);assert.equal(good.seeders,9);
  assert.equal(low.eligible,false);assert.ok(low.reasons.includes('below-minimum-seeders'));
  assert.equal(search.results.get(good.id).source,'prowlarr');assert.equal(search.sourcePermitted(search.results.get(good.id)),true);
  // Interactive search switched off: the indexer is not asked for a manual search, but still for an automatic one.
  search.lastSearch=-Infinity;await registry.save({expectedRevision:registry.status().revision,items:[{...base,apiKey:undefined,enableInteractiveSearch:false}]});state.calls.length=0;
  result=await search.search({query:'Wired',protocol:'torrent',issueId:'137'});assert.equal(result.sourcePolicyExcluded,true);assert.equal(state.calls.length,0);
  search.lastSearch=-Infinity;result=await search.search({query:'Wired',protocol:'torrent',issueId:'137'},{automatic:true});assert.equal(result.items.filter(entry=>entry.eligible).length,1);
  // A tag limits the indexer to the magazines that carry it.
  search.lastSearch=-Infinity;await registry.save({expectedRevision:registry.status().revision,items:[{...base,apiKey:undefined,tagIds:['tag-other']}]});
  result=await search.search({query:'Wired',protocol:'torrent',issueId:'137'});assert.equal(result.sourcePolicyExcluded,true);
  search.lastSearch=-Infinity;await registry.save({expectedRevision:registry.status().revision,items:[{...base,apiKey:undefined,tagIds:['tag-wired']}]});
  result=await search.search({query:'Wired',protocol:'torrent',issueId:'137'});assert.equal(result.items[0].eligible,true);
 }finally{await state.close();}
});

test('a Usenet search with no indexer named asks the Newznab indexers of Magarr, and says so when there is none',async()=>{
 const state=await indexer({releases:[item('Wired - Issue 137, March 2026 [ENG / PDF]','n-1','http://x/get?id=1',40000000)]});
 try{
  const registry=new IndexerRegistry();let {search}=searchWith(registry);
  await assert.rejects(search.search({query:'Wired',protocol:'usenet'}),error=>error.status===409&&error.code==='connection_not_configured');
  await registry.save({expectedRevision:0,items:[newznab(state.origin)]});search.lastSearch=-Infinity;
  const result=await search.search({query:'Wired',protocol:'usenet',issueId:'137'});
  assert.equal(result.items.length,1);assert.equal(result.items[0].eligible,true);assert.equal(result.items[0].indexerName,'Fixture Newznab');assert.equal(result.items[0].indexerId,registry.status().items[0].number);
  // The default Prowlarr tracker is still searched beside a Torznab indexer of Magarr.
  await registry.save({expectedRevision:registry.status().revision,items:[{...newznab(state.origin),apiKey:undefined},{id:'tz',name:'Torznab',type:'torznab',baseUrl:state.origin,apiKey:key,minimumSeeders:0}]});
  const asked=[];({search}=searchWith(registry,{prowlarr:{indexers:async()=>[{id:4,name:'Default tracker',category:7010},{id:5,name:'Not chosen',category:7010}],search:async(query,ids)=>{asked.push(ids);return [];}}}));search.indexerId=4;
  const both=await search.search({query:'Wired',protocol:'torrent',issueId:'137'});assert.deepEqual(asked,[[4]]);assert.ok(both.sources.some(source=>source.name==='Torznab'&&source.status==='responded'));
 }finally{await state.close();}
});

test('the maximum size applies to both protocols, and 0 means no limit',()=>{
 assert.deepEqual(indexerPolicy({}),{usenetMinimumAgeMinutes:0,usenetRetentionDays:0,maximumSizeMiB:0});
 assert.throws(()=>indexerPolicy({maximumSizeMiB:-1}),/maximum release size/);assert.throws(()=>indexerPolicy({maximumSizeMiB:1.5}),/maximum release size/);
 const big={title:'x',size:300*1048576+1},small={title:'x',size:300*1048576};
 for(const protocol of ['torrent','usenet']){assert.deepEqual(sourceEligibility(big,protocol,{maximumSizeMiB:300}),{eligible:false,reasons:['above-maximum-size']});assert.equal(sourceEligibility(small,protocol,{maximumSizeMiB:300}).eligible,true);assert.equal(sourceEligibility(big,protocol,{}).eligible,true);}
 assert.equal(sourceEligibility({title:'x',size:null},'torrent',{maximumSizeMiB:1}).eligible,true,'an unknown size is checked when the file list is known');
});

test('the download client chosen on an indexer receives its releases while it is enabled',()=>{
 const registry=new ClientRegistry({jobs:{all:()=>[]},record:{revision:0,legacyOverrides:[],items:[{id:'first',name:'First',kind:'qbittorrent',baseUrl:'http://a',enabled:true,priority:1,tags:[]},{id:'second',name:'Second',kind:'transmission',baseUrl:'http://b',enabled:true,priority:50,tags:[]},{id:'sab',name:'SAB',kind:'sabnzbd',baseUrl:'http://c',enabled:true,priority:1,tags:[]},{id:'off',name:'Off',kind:'deluge',baseUrl:'http://d',enabled:false,priority:1,tags:[]}]}});
 const job={id:'a'.repeat(40),protocol:'torrent',state:'prepared'};
 assert.equal(registry.pin(job).downloadClientId,'first');assert.equal(registry.pin(job,{clientId:'second'}).downloadClientId,'second');
 // A client that is switched off, gone, or of the other protocol falls back to the usual choice.
 for(const clientId of ['off','missing','sab',null,7])assert.equal(registry.pin(job,{clientId}).downloadClientId,'first');
 assert.equal(registry.pin({...job,downloadClientId:'second'},{clientId:'first'}).downloadClientId,'second','a job keeps the client it already has');
 const indexers=new IndexerRegistry({clients:registry});
 assert.equal(indexers.normalize({id:'tz',name:'T',type:'torznab',baseUrl:'http://x',downloadClientId:'second'}).downloadClientId,'second');
 assert.throws(()=>indexers.normalize({id:'tz',name:'T',type:'torznab',baseUrl:'http://x',downloadClientId:'sab'}),error=>error.code==='invalid_indexer_download_client');
 const settings=indexerSettings({registry:Object.assign(indexers,{record:{revision:1,items:[indexers.normalize({id:'tz',name:'T',type:'torznab',baseUrl:'http://x',downloadClientId:'second'})].map(entry=>({...entry,number:firstIndexerNumber}))}}),policy:{minimumSeeders:()=>0}});
 assert.equal(settings.downloadClientId('prowlarr-'+firstIndexerNumber),'second');assert.equal(settings.downloadClientId('prowlarr-3'),null);
});
