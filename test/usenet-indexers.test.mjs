import test from 'node:test';
import assert from 'node:assert/strict';
import {SearchService} from '../src/search.mjs';
import {ProwlarrClient} from '../src/clients.mjs';
import {defaultProfile} from '../src/quality.mjs';
const release={title:'The MagPi - Issue 137, January 2024 [ENG / PDF]',size:40000000,guid:'fixture-guid'};
const metadata={list:kind=>kind==='edition'?[{id:'en',document:{publicationId:'pilot-magpi',label:'English',language:'en'}}]:[{id:'137',document:{editionId:'en',number:'137',coverDate:'2024-01',coverLabel:'January 2024',status:'publisher-verified'}}]};
test('Usenet multi-indexer searches use protocol-specific Prowlarr inventory and preserve acquisition source',async()=>{
 let inventoryProtocol;const search=new SearchService({metadata,profiles:{list:()=>[{document:defaultProfile}]},client:{indexers:async protocol=>{inventoryProtocol=protocol;return [{id:3,name:'Usenet fixture',category:7010},{id:4,name:'Second',category:7010}];},search:async(query,ids)=>{assert.deepEqual(ids,[3,4]);return [{...release,indexerId:4}];}}});
 const result=await search.search({query:'MagPi',protocol:'usenet',indexerId:'all'});assert.equal(inventoryProtocol,'usenet');assert.equal(result.items[0].indexerId,4);assert.equal(result.items[0].eligible,true);assert.equal(search.results.get(result.items[0].id).source,'prowlarr');
});
test('direct Newznab retains its source while a single Usenet indexer bypasses it',async()=>{
 for(const indexerId of [null,3]){let direct=0;const search=new SearchService({metadata,profiles:{list:()=>[{document:defaultProfile}]},usenetClient:{search:async()=>{direct++;return [release];}},client:{indexers:async()=>[{id:3,category:7010}],search:async()=>[release]}});const result=await search.search({query:'MagPi',protocol:'usenet',indexerId});assert.equal(direct,indexerId===null?1:0);assert.equal(search.results.get(result.items[0].id).source,indexerId===null?'newznab':'prowlarr');}
});
test('Prowlarr NZB retrieval confines credentials to its own source endpoint',async()=>{
 let calls=0;const client=new ProwlarrClient({baseUrl:'https://manager.invalid',apiKey:'fixture-key'},async(url,options)=>{calls++;assert.equal(options.redirect,'error');assert.equal(options.headers['X-Api-Key'],'fixture-key');return new Response('<nzb/>');});
 assert.equal((await client.getNzb({indexerId:3,downloadUrl:'https://manager.invalid/3/download?opaque=fixture'})).toString(),'<nzb/>');
 for(const downloadUrl of ['https://other.invalid/3/download','https://manager.invalid/4/download','https://user:password@manager.invalid/3/download'])await assert.rejects(client.getNzb({indexerId:3,downloadUrl}),/Untrusted/);assert.equal(calls,1);
});
