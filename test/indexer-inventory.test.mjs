import test from 'node:test';
import assert from 'node:assert/strict';
import {ProwlarrClient} from '../src/clients.mjs';
test('multi-indexer requests use repeated IDs and retain bounded categories',async()=>{
 let observed;const client=new ProwlarrClient({baseUrl:'http://localhost',apiKey:'fixture'},async url=>{observed=new URL(url);return new Response('[]');});
 await client.search('Example magazine',[3,5],7010);assert.deepEqual(observed.searchParams.getAll('indexerIds'),['3','5']);assert.equal(observed.searchParams.get('categories'),'7010');await assert.rejects(client.search('Example',[3,3]));
});
test('tracker inventory projects no credentials and excludes disabled or non-torrent services',async()=>{
 const rows=[{id:51,name:'DocsPedia',enable:true,protocol:'torrent',fields:[{value:'private-secret'}],capabilities:{categories:[{id:7000,subCategories:[{id:7010}]}]}},{id:50,name:'Books',enable:true,protocol:'torrent',capabilities:{categories:[{id:7000}]}},{id:52,enable:false,protocol:'torrent'},{id:53,enable:true,protocol:'usenet'}];
 const client=new ProwlarrClient({baseUrl:'http://localhost',apiKey:'secret'},async()=>new Response(JSON.stringify(rows)));
 assert.deepEqual(await client.indexers(),[{id:51,name:'DocsPedia',category:7010},{id:50,name:'Books',category:7000}]);
});
