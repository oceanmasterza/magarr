import test from 'node:test';
import assert from 'node:assert/strict';
import {SearchService} from '../src/search.mjs';
import {defaultProfile} from '../src/quality.mjs';
const issue={id:'137',document:{editionId:'en',number:'137',coverDate:'2024-01',coverLabel:'January 2024',status:'publisher-verified'}};
const metadata={list:kind=>kind==='edition'?[{id:'en',document:{publicationId:'pilot-magpi',label:'English',language:'en'}}]:[issue]};
const profiles={list:()=>[{document:defaultProfile}]};
const release={title:'The MagPi - Issue 137, January 2024 [ENG / PDF]',size:40000000,seeders:10,downloadUrl:'http://private.invalid/?apikey=secret'};

test('display projection retains bounded provider age and peer evidence without private URLs',async()=>{
 const service=new SearchService({metadata,profiles,indexerId:1,client:{search:async()=>[{...release,indexer:'Fixture tracker',leechers:0,publishDate:'Wed, 03 Jan 2024 12:00:00 GMT',guid:'private-guid',infoUrl:'https://private.invalid/secret'},{...release,indexer:'https://private.invalid/secret',leechers:-1,publishDate:'12'}]}});
 const result=await service.search({query:'MagPi'});assert.equal(result.items[0].publishDate,'2024-01-03T12:00:00.000Z');assert.equal(result.items[0].indexerName,'Fixture tracker');assert.equal(result.items[0].leechers,0);assert.equal(result.items[1].publishDate,null);assert.equal(result.items[1].indexerName,null);assert.equal(result.items[1].leechers,null);assert.ok(!JSON.stringify(result).includes('private'));assert.ok(!JSON.stringify(result).includes('secret'));
});
test('combined results retain malformed-result counts and only label all-policy-excluded when every source is excluded',async()=>{
 let time=0;const service=new SearchService({metadata,profiles,indexerId:1,clock:()=>time+=6000,client:{search:async()=>[null,release]},usenetClient:{search:async()=>[null,null,{...release,leechers:99,publishDate:'2024-01-03T12:00:00Z'}]}});
 const result=await service.search({query:'MagPi',protocol:'auto'});assert.equal(result.invalidResults,3);assert.equal(result.sourcePolicyExcluded,false);assert.equal(result.items.find(i=>i.protocol==='usenet').leechers,null);assert.equal(result.items.find(i=>i.protocol==='usenet').seeders,null);
 service.indexerSettings={allows:()=>false,priority:()=>25};const excluded=await service.search({query:'MagPi',protocol:'auto'});assert.equal(excluded.sourcePolicyExcluded,true);assert.deepEqual(excluded.items,[]);
});

test('combined protocol search keeps both sources and uses protocol preference only at equal quality',async()=>{
 let time=0;const service=new SearchService({metadata,profiles,indexerId:1,clock:()=>time+=6000,client:{search:async()=>[{...release,guid:'torrent'}]},usenetClient:{search:async()=>[{...release,guid:'usenet'}]},delayPolicy:{evaluate:()=>({ready:true}),preference:()=> 'usenet'}});
 const result=await service.search({query:'MagPi',protocol:'auto'});assert.equal(result.items.length,2);assert.equal(result.items[0].protocol,'usenet');assert.equal(service.results.get(result.items[0].id).source,'newznab');assert.equal(result.partialFailure,false);
 service.usenetClient.search=async()=>{throw Error('provider failed');};const partial=await service.search({query:'MagPi',protocol:'auto'});assert.equal(partial.partialFailure,true);assert.equal(partial.items[0].protocol,'torrent');assert.equal(service.combinedBusy,false);
 await assert.rejects(service.search({query:'MagPi',protocol:'auto',indexerId:7}),/Invalid combined/);
});
test('RSS uses an empty provider query only through the explicit feed method',async()=>{
 let observed;const search=new SearchService({metadata,profiles,indexerId:1,client:{search:async query=>{observed=query;return [release];}}});await assert.rejects(search.search({query:''}),/Invalid search query/);const result=await search.rss({});assert.equal(observed,'');assert.equal(result.items.length,1);
});
test('all-tracker search preserves source IDs and reports partial provider failures',async()=>{
 const calls=[];const service=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:1,category:7010},{id:2,category:7010},{id:3,category:7000}],search:async(query,ids,category)=>{calls.push({ids,category});if(category===7000)throw Error('private provider failure');return [{...release,indexerId:2},{...release,indexerId:999}];}}});
 const result=await service.search({query:'MagPi',indexerId:'all'});assert.equal(result.partialFailure,true);assert.equal(result.items.length,1);assert.equal(result.items[0].indexerId,2);assert.equal(service.results.get(result.items[0].id).release.indexerId,2);assert.deepEqual(calls,[{ids:[1,2],category:7010},{ids:[3],category:7000}]);
});

test('batched indexer warnings count malformed and wrong-source rows before filtering without counting result truncation',async()=>{
 const service=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:1,category:7010},{id:2,category:7000},{id:3,category:7020}],search:async(query,ids)=>{if(ids[0]===3)throw Error('unavailable');if(ids[0]===2)return [null,{title:'x'.repeat(2001),indexerId:2},{...release,indexerId:999},{...release,indexerId:2}];return Array.from({length:100},()=>({...release,indexerId:1}));}}});
 const result=await service.search({query:'MagPi',indexerId:'all'});assert.equal(result.invalidResults,3);assert.equal(result.limited,true);assert.equal(result.partialFailure,true);assert.equal(result.items.length,101);assert.equal(result.items.filter(item=>item.indexerId===2).length,1);
});
test('a full malformed batch still reports provider result truncation despite returning no releases',async()=>{
 const service=new SearchService({metadata,profiles,client:{indexers:async()=>[{id:1,category:7010}],search:async()=>Array(101).fill(null)}});const result=await service.search({query:'MagPi',indexerId:'all'});assert.equal(result.invalidResults,101);assert.equal(result.limited,true);assert.deepEqual(result.items,[]);
});
test('large tracker inventories are batched with at most two requests in flight',async()=>{
 let active=0,maximum=0;const searched=[];
 const service=new SearchService({metadata,profiles,client:{indexers:async()=>Array.from({length:51},(_,i)=>({id:i+1,category:7010})),search:async(query,ids)=>{assert.ok(ids.length<=20);searched.push(...ids);maximum=Math.max(maximum,++active);await new Promise(resolve=>setTimeout(resolve,5));active--;return [{...release,indexerId:ids[0]}];}}});
 const result=await service.search({query:'MagPi',indexerId:'all'});assert.equal(maximum,2);assert.equal(new Set(searched).size,51);assert.equal(result.items.length,3);
});
test('malformed provider entries and oversized unused properties cannot fill the release cache',async()=>{
 const service=new SearchService({metadata,profiles,client:{search:async()=>[null,{title:'x'.repeat(2001)},{...release,unused:'x'.repeat(1000000)}]}});
 const result=await service.search({query:'MagPi 137'});assert.equal(result.invalidResults,2);assert.equal(result.items.length,1);assert.equal(result.items[0].eligible,true);assert.equal(service.results.get(result.items[0].id).release.unused,undefined);
});
test('blocklisted results cannot be automatically selected or manually remapped',async()=>{
 const service=new SearchService({metadata,profiles,client:{search:async()=>[release]},blocklist:{has:()=>true}});
 const result=await service.search({query:'MagPi 137'});assert.equal(result.items[0].eligible,false);assert.equal(result.items[0].decision,'rejected');assert.ok(result.items[0].reasons.includes('release-blocklisted'));
 assert.throws(()=>service.review({resultId:result.items[0].id,issueId:'137',confirmed:true,note:'Fixture evidence'}),/blocklisted/);
});

test('explicit tracker selection is validated against enabled inventory and does not change monitor defaults',async()=>{
 let args,time=10000;const service=new SearchService({metadata,profiles,clock:()=>time,client:{indexers:async()=>[{id:51,name:'DocsPedia',category:7010}],search:async(...a)=>{args=a;return [{...release,indexerId:51}];}}});
 const result=await service.search({query:'MagPi',indexerId:51});assert.deepEqual(args.slice(0,3),['MagPi',51,7010]);assert.deepEqual(args[3],{deadlineMs:20000,fallbackCategory:7000});assert.equal(result.items[0].indexerId,51);assert.equal(service.indexerId,null);
 time+=6000;await assert.rejects(service.search({query:'MagPi',indexerId:999}),/not enabled/);
 time+=6000;await assert.rejects(service.search({query:'MagPi',indexerId:'51'}),/Invalid tracker/);
});

test('tracker-specific broad category changes discovery without relaxing eligibility',async()=>{
 let args;const service=new SearchService({metadata,profiles,indexerId:50,category:7000,client:{search:async(...a)=>{args=a;return [{...release,title:'Linux Format - Master Linux Now - Standalone - pdf'}];}}});
 const result=await service.search({query:'Linux Format'});assert.deepEqual(args.slice(0,3),['Linux Format',50,7000]);assert.deepEqual(args[3],{deadlineMs:20000});assert.equal(result.items[0].eligible,false);
});
test('Usenet search uses its own provider and does not infer missing language',async()=>{
 const service=new SearchService({metadata,profiles,client:{search:()=>{throw new Error('wrong provider');}},usenetClient:{search:async()=>[{...release,title:'The.MagPi-Issue.137.[Jan.2024].TruePDF'}]}});
 const result=await service.search({query:'MagPi 137',protocol:'usenet'});assert.equal(result.items[0].protocol,'usenet');assert.equal(result.items[0].eligible,false);assert.ok(result.items[0].reasons.includes('language-unverified'));assert.ok(!JSON.stringify(result).includes('secret'));
});
test('search uses current catalogue and profile while withholding private release links',async()=>{
  let args;const service=new SearchService({metadata,profiles,client:{search:async(...a)=>{args=a;return [release,{...release,title:release.title+' [VIP]'}];}}});
  const result=await service.search({query:'MagPi 137',issueId:'137'});
  assert.deepEqual(args.slice(0,3),['MagPi 137',null,7010]);assert.equal(result.items[0].eligible,true);assert.equal(result.items[1].eligible,false);
  assert.ok(!JSON.stringify(result).includes('secret'));assert.equal(service.results.get(result.items[0].id).release.downloadUrl,release.downloadUrl);
  await assert.rejects(service.search({query:'MagPi'}),/rate_limited/);
});
test('search preserves upstream failure as failure, clears busy state and bounds cached links',async()=>{
  let time=0,fail=true;const service=new SearchService({metadata,profiles,clock:()=>time,client:{search:async()=>{if(fail)throw new Error('secret-url');return [release];}}});
  await assert.rejects(service.search({query:'MagPi'}),error=>error.status===502&&!error.message.includes('secret'));
  fail=false;time=6000;const first=await service.search({query:'MagPi'});time+=900001;await service.search({query:'MagPi'});assert.equal(service.results.has(first.items[0].id),false);
});
