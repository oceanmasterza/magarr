import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {SearchService} from '../src/search.mjs';
import {SourcePolicy} from '../src/source-policy.mjs';
import {IndexerSearchPool} from '../src/indexer-search-pool.mjs';
import {NewznabClient,parseNewznab} from '../src/usenet.mjs';
import {loadConnections} from '../src/connections.mjs';
import {validateCandidate} from '../src/release-review.mjs';
import {renderSourcePolicy} from '../web/source-policy.js';
import {defaultProfile} from '../src/quality.mjs';

// Synthetic fixtures only.
const data={publication:[{id:'gw',document:{title:"Gardeners' World",aliases:[]}}],edition:[{id:'uk',document:{publicationId:'gw',label:'UK',language:'en'}}],issue:[{id:'gw-2026-03',document:{editionId:'uk',coverDate:'2026-03',coverLabel:'March 2026',kind:'regular',status:'publisher-verified'}}]};
const metadata={list:kind=>data[kind],get:(kind,id)=>data[kind].find(row=>row.id===id)};
const profiles={list:()=>[{document:defaultProfile}]};
const untagged={title:'Gardeners World - March 2026 (True PDF)',size:40000000,seeders:5,guid:'untagged'};
const rule=(id,patch={})=>({id,rss:true,automaticSearch:true,interactiveSearch:true,priority:25,tagIds:[],...patch});
function fixture(){
 const db=new DatabaseSync(':memory:'),policy=new SourcePolicy({db,metadata,tags:{get:()=>({items:[]})}}),calls=[],direct=[];let now=0;
 const search=new SearchService({metadata,profiles,indexerSettings:policy,clock:()=>now+=6000,indexerId:1,category:7010,
  client:{indexers:async protocol=>protocol==='torrent'?[{id:1,name:'One',category:7010},{id:2,name:'Two',category:7010},{id:3,name:'Three',category:7000}]:[],search:async(query,ids,category)=>{calls.push({ids:[].concat(ids),category});return [].concat(ids).map(id=>({...untagged,indexerId:id,guid:'g'+id}));}},
  usenetClient:{search:async(...args)=>{direct.push(args);return [untagged];}}});
 return {db,policy,search,calls,direct};
}

test('untagged releases wait for review by default and are accepted once the saved setting is on',async()=>{
 const f=fixture();
 try{
  assert.equal(f.policy.settings().assumeUntaggedLanguage,false);
  const before=await f.search.search({query:'Gardeners World',indexerId:1});
  assert.equal(before.items[0].eligible,false);assert.equal(before.items[0].decision,'review');assert.equal(before.items[0].issueId,'gw-2026-03');assert.ok(before.items[0].reasons.includes('language-unverified'));
  assert.equal(f.search.results.get(before.items[0].id).assumeUntaggedLanguage,undefined);
  assert.throws(()=>f.policy.save({expectedRevision:0,items:[],assumeUntaggedLanguage:'yes'}),{status:400,code:'invalid_source_policy'});
  assert.equal(f.policy.save({expectedRevision:0,items:[],assumeUntaggedLanguage:true}).assumeUntaggedLanguage,true);
  // Read at search time: the same service instance, no restart.
  const after=await f.search.search({query:'Gardeners World',indexerId:1});
  assert.equal(after.items[0].eligible,true);assert.equal(after.items[0].issueId,'gw-2026-03');
  const candidate=f.search.results.get(after.items[0].id);
  assert.equal(validateCandidate(candidate,f.search.catalogue(),defaultProfile).issueId,'gw-2026-03');
  assert.equal(validateCandidate(f.search.results.get(before.items[0].id),f.search.catalogue(),defaultProfile).decision,'review');
  // A save that does not mention the setting keeps it; an explicit false turns it off.
  assert.equal(f.policy.save({expectedRevision:1,items:[]}).assumeUntaggedLanguage,true);
  assert.equal(f.policy.save({expectedRevision:2,items:[],assumeUntaggedLanguage:false}).assumeUntaggedLanguage,false);
  assert.equal((await f.search.search({query:'Gardeners World',indexerId:1})).items[0].eligible,false);
 }finally{f.db.close();}
});

test('each indexer is searched with its saved category list, and with its default when none is saved',async()=>{
 const f=fixture();
 try{
  await f.search.search({query:'Gardeners World',indexerId:'all'});
  assert.deepEqual(f.calls,[{ids:[1,2],category:7010},{ids:[3],category:7000}]);
  await f.search.search({query:'Gardeners World',protocol:'usenet'});assert.deepEqual(f.direct,[['Gardeners World']]);
  for(const bad of [[],[7010,7010],['7010'],[0],[1000000],Array.from({length:21},(_,n)=>n+1),'7010'])assert.throws(()=>f.policy.save({expectedRevision:0,items:[rule('prowlarr-2',{categories:bad})]}),{status:400,code:'invalid_source_policy'});
  f.policy.save({expectedRevision:0,items:[rule('prowlarr-2',{categories:[7010,7020]}),rule('newznab',{categories:[7030]})]});
  assert.deepEqual(f.policy.categories('prowlarr-2'),[7010,7020]);assert.equal(f.policy.categories('prowlarr-1'),null);
  f.calls.length=0;f.direct.length=0;
  await f.search.search({query:'Gardeners World',indexerId:'all'});
  assert.deepEqual(f.calls,[{ids:[1],category:7010},{ids:[2],category:[7010,7020]},{ids:[3],category:7000}]);
  f.calls.length=0;await f.search.search({query:'Gardeners World',indexerId:2});assert.deepEqual(f.calls,[{ids:[2],category:[7010,7020]}]);
  await f.search.search({query:'Gardeners World',protocol:'usenet'});assert.deepEqual(f.direct,[['Gardeners World',{categories:[7030]}]]);
 }finally{f.db.close();}
});

test('the Prowlarr request and the direct Newznab request carry the chosen categories',async()=>{
 const requests=[],server=http.createServer((req,res)=>{const url=new URL(req.url,'http://127.0.0.1');requests.push(url);if(url.pathname==='/api'){res.writeHead(200,{'content-type':'application/rss+xml'});return res.end('<rss version="2.0"><channel><title>Fixture</title></channel></rss>');}res.writeHead(200,{'content-type':'application/json'});res.end('[]');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const baseUrl='http://127.0.0.1:'+server.address().port;
 try{
  await new IndexerSearchPool({health:false}).search({baseUrl,apiKey:'fixture-key'},'Gardeners World',[2],[7010,7020]);
  assert.deepEqual(requests.at(-1).searchParams.getAll('categories'),['7010','7020']);
  await new IndexerSearchPool({health:false}).search({baseUrl,apiKey:'fixture-key'},'Gardeners World',[2],7010);
  assert.deepEqual(requests.at(-1).searchParams.getAll('categories'),['7010']);
  const cat=async(config,options)=>{await new NewznabClient({baseUrl,apiKey:'fixture-key',...config},fetch,parseNewznab).search('Gardeners World',options);return requests.at(-1).searchParams.get('cat');};
  assert.equal(await cat({}),'7000,7010,7020');
  assert.equal(await cat({categories:[7010]}),'7010');
  assert.equal(await cat({categories:[7010]},{categories:[7030,7020]}),'7030,7020');
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('the Newznab connection accepts a category list as numbers or comma-separated text and rejects anything else',async()=>{
 const env={MAGARR_FIXTURE_KEY:'fixture-key'},newznab={baseUrl:'http://127.0.0.1:9',apiKeyEnv:'MAGARR_FIXTURE_KEY'},root='Z:\\does-not-exist-magarr-fixture';
 const config=async categories=>(await loadConnections(root,env,{newznab:categories===undefined?newznab:{...newznab,categories}})).newznab().config;
 assert.equal((await config()).categories,undefined);
 assert.deepEqual((await config([7010,7020])).categories,[7010,7020]);
 assert.deepEqual((await config(' 7010, 7020 ')).categories,[7010,7020]);
 for(const bad of ['7010;7020','7010,,7020','magazines',[],[7010,7010],[0],['7010'],7010])await assert.rejects(config(bad),/Invalid Newznab categories/);
});

test('the settings screen explains the untagged-language option and sends categories as numbers',async()=>{
 class Node{constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.textContent='';}append(...n){this.children.push(...n);}setAttribute(k,v){this.attributes[k]=v;}}
 const all=n=>[n,...n.children.flatMap(all)],host=new Node('body'),sent=[];
 await renderSourcePolicy(host,async(route,options)=>{if(options){sent.push(JSON.parse(options.body));return {};}if(route==='source-policy')return {revision:4,assumeUntaggedLanguage:false,items:[rule('prowlarr-2',{categories:[7010,7020]})]};if(route==='tags')return {items:[]};return {items:route.includes('torrent')?[{id:2,name:'Two'}]:[]};},{document:{createElement:tag=>new Node(tag)}});
 const nodes=all(host),find=label=>nodes.find(n=>n.attributes['aria-label']===label),untaggedBox=find('Accept releases that carry no language tag'),form=nodes.find(n=>n.tag==='form'),status=nodes.find(n=>n.attributes.role==='status');
 assert.equal(untaggedBox.checked,false);assert.ok(nodes.some(n=>/off by default because a copy in another language could be downloaded/.test(n.textContent)));
 assert.equal(find('Two categories').value,'7010, 7020');assert.equal(find('Standalone Newznab categories').value,'');
 untaggedBox.checked=true;find('Standalone Newznab categories').value='7010,7030';
 await form.onsubmit({preventDefault(){}});
 assert.equal(sent.length,1);assert.equal(sent[0].assumeUntaggedLanguage,true);assert.equal(sent[0].expectedRevision,4);
 assert.deepEqual(sent[0].items.find(item=>item.id==='prowlarr-2').categories,[7010,7020]);
 assert.deepEqual(sent[0].items.find(item=>item.id==='newznab').categories,[7010,7030]);
 find('Two categories').value='';find('Standalone Newznab categories').value='magazines';
 await form.onsubmit({preventDefault(){}});
 assert.equal(sent.length,1);assert.match(status.textContent,/categories must be numbers separated by commas/);
 find('Standalone Newznab categories').value='';await form.onsubmit({preventDefault(){}});
 assert.equal(sent.length,2);assert.ok(sent[1].items.every(item=>!('categories' in item)));
});
