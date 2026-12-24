// The app's connection to the metadata server when the server is down, slow, busy or changes address.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import https from 'node:https';
import net from 'node:net';
import {readFileSync} from 'node:fs';
import {MetadataClient} from '../src/metadata-client.mjs';
import {AddTitleSearch} from '../src/add-title-search.mjs';
import {systemHealth} from '../src/system-health.mjs';

const pem=name=>readFileSync(new URL('./fixtures/irc-tls/'+name,import.meta.url),'utf8');
const key=pem('test-only-key.pem'),cert=pem('cert.pem'),otherCert=pem('other-cert.pem'),otherKey=pem('other-test-only-key.pem');
const json=(res,status,data,headers={})=>{const body=JSON.stringify(data);res.writeHead(status,{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),...headers});res.end(body);};
const health=res=>json(res,200,{service:'magarr-metadata',status:'ready',titles:{count:3},covers:'not-configured'});

// A stand-in server: `answer(req,res,count)` decides each reply. Health is answered unless `answer` takes it.
async function server(t,answer,options={}){
 const seen=[],made=https.createServer({key:options.key||key,cert:options.cert||cert},(req,res)=>{
  if(req.url==='/v1/health'&&!options.ownHealth){seen.push('health');return health(res);}
  seen.push(req.method+' '+req.url.split('?')[0]);answer(req,res,seen.filter(line=>line!=='health').length);
 });
 made.listen(0,'127.0.0.1');await once(made,'listening');
 t.after(()=>{made.closeAllConnections();made.close();});
 return {url:'https://127.0.0.1:'+made.address().port,seen,made};
}
const app=(t,urls,options={})=>{const made=new MetadataClient({config:{urls,certificate:cert},sleep:async()=>{},...options});t.after(()=>made.close());return made;};
async function deadAddress(){const probe=net.createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;probe.close();await once(probe,'close');return 'https://127.0.0.1:'+port;}

test('no server: each search fails at once and the app asks again only after half a minute',async t=>{
 let now=1000;const dead=await deadAddress(),client=app(t,[dead],{clock:()=>now});
 await assert.rejects(client.searchTitles('flower'),{code:'metadata_server_unreachable'});
 assert.equal(client.lastState().state,'unreachable');
 // No connection is tried in the next 30 seconds.
 const started=process.hrtime.bigint();for(let index=0;index<50;index++)await assert.rejects(client.searchTitles('flower '+index),{code:'metadata_server_unreachable'});
 assert.ok(Number(process.hrtime.bigint()-started)/1e6<500);
 // The settings check asks at once, whatever the wait.
 assert.deepEqual(await client.status(),{configured:true,reachable:false});
 // When the server is back the next search after the wait finds it.
 const live=await server(t,(req,res)=>json(res,200,{items:[{id:'wd:Q1',title:'Flower Magazine'}]}));
 client.urls=[live.url];now+=31000;
 assert.equal((await client.searchTitles('flower')).items.length,1);assert.equal(client.lastState().state,'ok');
});

test('several addresses: the one that answers is remembered, and another is found when it stops',async t=>{
 const first=await server(t,(req,res)=>json(res,200,{items:[{id:'a',title:'From the first'}]}));
 const second=await server(t,(req,res)=>json(res,200,{items:[{id:'b',title:'From the second'}]}));
 const dead=await deadAddress(),client=app(t,[dead,first.url]);
 assert.equal((await client.searchTitles('one')).items[0].title,'From the first');
 assert.equal((await client.searchTitles('two')).items[0].title,'From the first');
 // One health check found the address; the searches after it went straight there.
 assert.deepEqual(first.seen,['health','GET /v1/titles','GET /v1/titles']);
 // That address goes away in the middle of use (a VPN that dropped). The same search is answered by the other address.
 client.urls=[first.url,second.url];first.made.closeAllConnections();first.made.close();await once(first.made,'close');
 assert.equal((await client.searchTitles('three')).items[0].title,'From the second');
 assert.equal(client.chosen,second.url);
});

test('a connection that is cut in the middle of an answer is tried once more, a slow answer is not',async t=>{
 const cut=await server(t,(req,res,count)=>{if(count===1)return req.socket.destroy();json(res,200,{items:[{id:'a',title:'Second try'}]});});
 const client=app(t,[cut.url]);
 assert.equal((await client.searchTitles('flower')).items[0].title,'Second try');
 assert.deepEqual(cut.seen.filter(line=>line!=='health'),['GET /v1/titles','GET /v1/titles']);
 const slow=await server(t,(req,res)=>setTimeout(()=>json(res,200,{items:[]}),400));
 const patient=app(t,[slow.url]);
 await assert.rejects(patient.searchTitles('flower',{timeout:100}),{code:'metadata_server_unreachable'});
 assert.equal(slow.seen.filter(line=>line!=='health').length,1);
 // Always cut: two tries and no more.
 const never=await server(t,req=>req.socket.destroy()),unlucky=app(t,[never.url]);
 await assert.rejects(unlucky.searchTitles('flower'),{code:'metadata_server_unreachable'});
 assert.equal(never.seen.filter(line=>line!=='health').length,2);
});

test('"too many requests" stops every search until the time the server gave has passed',async t=>{
 let now=50000,limited=true;
 const busy=await server(t,(req,res)=>limited?json(res,429,{error:'too_many_requests'},{'Retry-After':'40'}):json(res,200,req.method==='POST'?{results:[{query:'a',items:[]}]}:{items:[{id:'a',title:'Later'}]}));
 const client=app(t,[busy.url],{clock:()=>now});
 await assert.rejects(client.searchTitles('flower'),{code:'metadata_server_busy',retryAfter:40});
 for(let index=0;index<20;index++)await assert.rejects(client.searchTitles('flower '+index),{code:'metadata_server_busy'});
 await assert.rejects(client.searchMany(['a']),{code:'metadata_server_busy'});
 assert.equal(busy.seen.filter(line=>line!=='health').length,1);
 now+=39000;await assert.rejects(client.searchTitles('flower'),{code:'metadata_server_busy',retryAfter:1});
 now+=1000;limited=false;
 assert.equal((await client.searchTitles('flower')).items[0].title,'Later');
 assert.equal((await client.searchMany(['a'])).length,1);
});

test('an answer is reused for ten minutes, and the same search twice at once is one request',async t=>{
 let now=0;
 const counted=await server(t,(req,res,count)=>setTimeout(()=>json(res,200,{items:[{id:'a',title:'Answer '+count}]}),30));
 const client=app(t,[counted.url],{clock:()=>now});
 const [one,two]=await Promise.all([client.searchTitles('Flower'),client.searchTitles(' flower ')]);
 assert.equal(one,two);assert.equal(counted.seen.filter(line=>line!=='health').length,1);
 now+=599000;assert.equal((await client.searchTitles('flower')).items[0].title,'Answer 1');
 now+=2000;assert.equal((await client.searchTitles('flower')).items[0].title,'Answer 2');
 // Another limit is another answer, a failed search is not kept, and the list does not grow without end.
 assert.equal((await client.searchTitles('flower',{limit:10})).items[0].title,'Answer 3');
 for(let index=0;index<320;index++)client.answers.set('500 filler '+index,{at:now,data:{items:[]}});
 await client.searchTitles('garden');assert.ok(client.answers.size<=300);
});

test('a server that shows another certificate is never sent a search',async t=>{
 const impostor=await server(t,(req,res)=>json(res,200,{items:[{id:'x',title:'From an impostor'}]}),{key:otherKey,cert:otherCert});
 const client=app(t,[impostor.url]);
 await assert.rejects(client.searchTitles('flower'),{code:'metadata_server_unreachable'});
 assert.deepEqual(impostor.seen,[]);assert.equal(client.lastState().state,'certificate');
 assert.deepEqual(await client.status(),{configured:true,reachable:false,reason:'certificate'});
});

test('the token is asked for again when the server no longer knows it',async t=>{
 const tokens=[];let saved=0;
 const forgetful=await server(t,(req,res)=>{
  if(req.url==='/v1/clients'){const token='T'+String(tokens.length).padStart(42,'0');tokens.push(token);return json(res,201,{id:'client-'+tokens.length,token});}
  req.resume();req.on('end',()=>tokens.length&&req.headers.authorization==='Bearer '+tokens.at(-1)?json(res,200,{id:'c'.repeat(64),state:'done',result:{text:'ok',vision:{},codes:[],warnings:[]}}):json(res,401,{error:'unknown_client'}));
 });
 const client=app(t,[forgetful.url],{readIdentity:async()=>({id:'old',token:'O'.repeat(43)}),saveIdentity:async()=>{saved++;}});
 assert.equal((await client.identifyCover(Buffer.from('image'),'image/png')).text,'ok');
 assert.equal(saved,1);assert.equal(tokens.length,1);
 // A server that refuses the new token too is an error, not a loop: one token to start, one more after the refusal.
 const refusing=await server(t,(req,res)=>{if(req.url==='/v1/clients')return json(res,201,{id:'x',token:'N'.repeat(43)});req.resume();req.on('end',()=>json(res,401,{error:'unknown_client'}));});
 await assert.rejects(app(t,[refusing.url]).identifyCover(Buffer.from('image'),'image/png'),{code:'cover_check_failed'});
 assert.equal(refusing.seen.filter(line=>line==='POST /v1/clients').length,2);assert.equal(refusing.seen.filter(line=>line==='POST /v1/covers').length,2);
});

test('Add New and bulk import say that the server did not answer, and still list what the app holds',async t=>{
 const dead=await deadAddress(),metadataServer=app(t,[dead]);
 const catalogue={search:()=>[],records:()=>[]};
 const search=new AddTitleSearch({metadataServer,catalogue,readMainstream:async()=>JSON.stringify({schemaVersion:1,titles:[{id:'m1',title:'Flower Magazine',aliases:[]}]}),fetchCatalogue:async()=>({ok:false})});
 const first=await search.first({query:'flower'});
 assert.deepEqual(first.sources.find(source=>source.name==='Magarr server'),{name:'Magarr server',status:'failed',returned:0});
 const known=await search.knownMany(['flower','x']);
 assert.equal(known.available,false);assert.equal(known.results.length,2);
 // The health page says so without asking the server itself.
 const state=metadataServer.lastState();assert.equal(state.state,'unreachable');
 const report=systemHealth({profileCount:1,titleServer:state});
 assert.deepEqual(report.items.map(item=>[item.id,item.severity]),[['title-server','warning']]);
 assert.match(report.items[0].message,/title server is not answering/);
 assert.equal(systemHealth({profileCount:1,titleServer:{configured:true,state:'ok'}}).items.length,0);
 assert.equal(systemHealth({profileCount:1,titleServer:{configured:false,state:'unknown'}}).items.length,0);
 assert.match(systemHealth({profileCount:1,titleServer:{configured:true,state:'certificate'}}).items[0].message,/certificate/);
});

test('a server over its limit is not mistaken for a wrong address, and Add New lists the other sources at once',async t=>{
 let now=0,limited=true;
 // The health check itself is refused, as on a server every app shares from one address.
 const busy=await server(t,(req,res)=>limited?json(res,429,{error:'too_many_requests'},{'Retry-After':'20'}):req.url==='/v1/health'?health(res):json(res,200,{items:[{id:'wd:Q1',title:'Flower Magazine'}]}),{ownHealth:true});
 const dead=await deadAddress(),client=app(t,[busy.url,dead],{clock:()=>now,connectMs:3000});
 const started=process.hrtime.bigint();
 await assert.rejects(client.searchTitles('flower'),{code:'metadata_server_busy',retryAfter:20});
 // No wait for the address that does not answer, and the busy one is kept as the server.
 assert.ok(Number(process.hrtime.bigint()-started)/1e6<1500);assert.equal(client.chosen,busy.url);assert.equal(client.lastState().state,'ok');
 const search=new AddTitleSearch({metadataServer:client,catalogue:{search:()=>[],records:()=>[]},metadata:{list:()=>[{id:'pub-1',document:{title:'Flower Garden Weekly',aliases:[]}}]},readMainstream:async()=>JSON.stringify({schemaVersion:1,titles:[]}),fetchCatalogue:async()=>({ok:false})});
 const first=await search.first({query:'flower'});
 assert.deepEqual(first.sources.find(source=>source.name==='Magarr server'),{name:'Magarr server',status:'failed',returned:0,reason:'busy',retryAfter:20});
 // What the app holds is listed, with the library's own id so it can be opened.
 assert.deepEqual(first.items.map(item=>[item.title,item.inLibrary,item.publicationId]),[['Flower Garden Weekly',true,'pub-1']]);
 assert.deepEqual((await search.search({query:'flower'})).sources.find(source=>source.name==='Magarr server'),{name:'Magarr server',status:'failed',returned:0,reason:'busy',retryAfter:20});
 // After the wait the same search is answered, and that answer is then reused while the server is busy again.
 now+=20000;limited=false;
 assert.equal((await search.first({query:'flower'})).items[0].title,'Flower Magazine');
 limited=true;assert.equal((await search.first({query:'flower'})).items[0].title,'Flower Magazine');
});

test('a slow title server does not hold back the first list',async t=>{
 const slow=await server(t,(req,res)=>setTimeout(()=>json(res,200,{items:[{id:'wd:Q1',title:'Flower Magazine'}]}),500));
 const client=app(t,[slow.url]);
 const search=new AddTitleSearch({metadataServer:client,catalogue:{search:()=>[],records:()=>[]},metadata:{list:()=>[{id:'pub-1',document:{title:'Flower Garden Weekly',aliases:[]}}]},readMainstream:async()=>JSON.stringify({schemaVersion:1,titles:[]}),fetchCatalogue:async()=>({ok:false})});
 search.firstServerMs=100;
 const started=process.hrtime.bigint(),first=await search.first({query:'flower'});
 assert.ok(Number(process.hrtime.bigint()-started)/1e6<450);
 assert.deepEqual(first.sources[0],{name:'Magarr server',status:'pending',returned:0});assert.equal(first.items[0].title,'Flower Garden Weekly');
 // The same question was asked once; its answer serves the next call.
 await new Promise(resolve=>setTimeout(resolve,600));
 assert.deepEqual((await search.first({query:'flower'})).items.map(item=>item.title).sort(),['Flower Garden Weekly','Flower Magazine']);
 assert.equal(slow.seen.filter(line=>line==='GET /v1/titles').length,1);
});
