import test from 'node:test';
import assert from 'node:assert/strict';
import {SearchService} from '../src/search.mjs';
import {SourceSearch} from '../src/source-search.mjs';
import {RssSync} from '../src/rss.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {renderReleaseResults} from '../web/release-results.js';
import {defaultProfile} from '../src/quality.mjs';

const metadata={list:kind=>kind==='edition'?[{id:'en',document:{publicationId:'pilot-magpi',label:'English',language:'en'}}]:kind==='issue'?[{id:'137',document:{editionId:'en',number:'137',coverDate:'2024-01',status:'publisher-verified'}}]:[]};
const profiles={list:()=>[{document:defaultProfile}],get:()=>({})};
const release={title:'The MagPi - Issue 137, January 2024 [ENG / PDF]',size:40000000,seeders:10,indexerId:1,guid:'g1'};
const unconfigured=()=>{throw Object.assign(Error('connection is not configured'),{code:'connection_not_configured'});};
const noProwlarr={indexers:async()=>unconfigured(),search:async()=>unconfigured()};
const noNewznab={search:async()=>unconfigured()};
const prowlarr={indexers:async protocol=>protocol==='torrent'?[{id:1,name:'Tracker',category:7010}]:[],search:async()=>[release]};
const service=options=>{let time=0;return new SearchService({metadata,profiles,clock:()=>time+=6000,indexerSettings:{allows:()=>true,priority:()=>25},...options});};

test('a search with no indexer configured says so instead of failing as a provider error',async()=>{
 const search=service({client:noProwlarr,usenetClient:noNewznab});
 for(const input of [{protocol:'torrent'},{protocol:'torrent',indexerId:'all'},{protocol:'usenet'},{protocol:'usenet',indexerId:'all'},{protocol:'auto'},{protocol:'auto',indexerId:'all'}])
  await assert.rejects(search.search({query:'MagPi',...input}),error=>error.code==='connection_not_configured'&&error.status===409,JSON.stringify(input));
 await assert.rejects(search.indexers('torrent'),error=>error.code==='connection_not_configured');
});
test('a combined search with only one kind of indexer configured reports no failure',async()=>{
 for(const indexerId of [null,'all']){
  const newznabOnly=await service({client:noProwlarr,usenetClient:{search:async()=>[release]}}).search({query:'MagPi',protocol:'auto',indexerId});
  assert.equal(newznabOnly.items.length,1);assert.equal(newznabOnly.partialFailure,false);assert.equal(newznabOnly.sourcePolicyExcluded,false);
  const prowlarrOnly=await service({client:prowlarr,usenetClient:noNewznab}).search({query:'MagPi',protocol:'auto',indexerId});
  assert.equal(prowlarrOnly.items.length,1);assert.equal(prowlarrOnly.partialFailure,false);assert.equal(prowlarrOnly.sourcePolicyExcluded,false);
 }
});
test('a failed Prowlarr inventory is reported even when the direct Newznab indexer answers',async()=>{
 const client={indexers:async()=>{throw Error('private url');},search:async()=>[]};
 const result=await service({client,usenetClient:{search:async()=>[release]}}).search({query:'MagPi',protocol:'usenet',indexerId:'all'});
 assert.equal(result.items.length,1);assert.equal(result.partialFailure,true);
 assert.deepEqual(result.sources.filter(source=>source.status!=='responded').map(source=>[source.name,source.code]),[['Prowlarr','indexer_inventory_failed']]);
 assert.ok(!JSON.stringify(result).includes('private url'));
});
test('a total failure keeps the status of each indexer',async()=>{
 const search=service({client:noProwlarr,usenetClient:{search:async()=>{throw Error('down');}}});
 await assert.rejects(search.search({query:'MagPi',protocol:'auto',indexerId:'all'}),error=>error.code==='indexer_search_failed'&&error.sources.some(source=>source.name==='Newznab'&&source.status==='error'));
});
test('a magnet-only release keeps its magnet link for the download client',async()=>{
 const magnetUrl='magnet:?xt=urn:btih:'+'a'.repeat(40);
 const search=service({client:{...prowlarr,search:async()=>[{...release,magnetUrl}]},usenetClient:noNewznab});
 const result=await search.search({query:'MagPi',indexerId:'all'});
 assert.equal(search.results.get(result.items[0].id).release.magnetUrl,magnetUrl);assert.ok(!JSON.stringify(result).includes('magnet:'));
});
test('title discovery does not call Prowlarr unconfigured when one of its protocols was searched',async()=>{
 const client={indexers:async protocol=>protocol==='usenet'?[{id:2,category:7010}]:[],search:async()=>[]};
 const found=await service({client,usenetClient:noNewznab}).discoverReleases('flower');
 assert.deepEqual(found.skipped,['Newznab']);
 assert.deepEqual((await service({client:noProwlarr,usenetClient:noNewznab}).discoverReleases('flower')).skipped.sort(),['Newznab','Prowlarr']);
});
test('all-source search marks unconfigured indexers as not configured and survives a Telegram status failure',async()=>{
 const sources=new SourceSearch({fetcher:async()=>new Response(''),telegram:{status:async()=>{throw Error('bridge down');}},search:service({client:noProwlarr,usenetClient:noNewznab})});
 const result=await sources.run({query:'flower'});
 assert.equal(result.sources.find(source=>source.name==='Torrent / Usenet indexers').status,'not-configured');
 assert.equal(result.sources.find(source=>source.name==='Telegram indexed channels').status,'error');
 assert.equal(result.sources.find(source=>source.name==='XDCC.eu').status,'responded');
});
test('RSS moves past a failing source and past a release that cannot be submitted',async()=>{
 const monitors=new MonitorStore(':memory:'),submitted=[];
 try{
  for(const [issueId,protocol] of [['137','torrent'],['138','usenet']])monitors.configure({issueId,enabled:true,query:'MagPi '+issueId,protocol},{get:()=>({})},profiles);
  const asked=[];let fail=true;
  const rss=new RssSync({monitors,metadata:{get:()=>({}),list:()=>[]},profiles,jobs:{all:()=>[]},clock:()=>1000,search:{rss:async options=>{asked.push(options.protocol);if(fail)throw Error('down');return {items:options.issueIds.flatMap(issueId=>[{id:'broken',issueId,eligible:true},{id:'good',issueId,eligible:true}])};}},acquisition:{submit:async id=>{if(id==='broken')throw Error('torrent fetch failed');submitted.push(id);return {};}}});
  rss.configure({enabled:true,intervalMinutes:15,expectedRevision:0});assert.equal((await rss.tick()).status,'failed');
  fail=false;rss.request();assert.equal((await rss.tick()).status,'failed');
  assert.equal(new Set(asked).size,2);assert.deepEqual(submitted,['good']);assert.equal(rss.settings().lastSubmitted,1);
 }finally{monitors.close();}
});
test('interactive results name the indexers that did not answer',()=>{
 class Node{constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.textContent='';this.value='';}append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=nodes;}setAttribute(k,v){this.attributes[k]=v;}}
 const all=node=>[node,...node.children.flatMap(all)],host=new Node('div');
 renderReleaseResults(host,{items:[],partialFailure:true,sources:[{id:1,name:'Good',status:'responded'},{id:2,name:'Slow',status:'timeout',code:'indexer_timeout'}]},{document:{createElement:tag=>new Node(tag)}});
 const text=all(host).map(node=>node.textContent);assert.ok(text.includes('Slow: timeout (indexer_timeout)'));assert.ok(!text.some(line=>line.startsWith('Good:')));
});
