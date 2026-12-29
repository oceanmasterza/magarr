import test from 'node:test';
import assert from 'node:assert/strict';
import {keptAnswer} from '../src/metadata-server.mjs';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createMetadataServer,ClientStore,CoverJobs,TitleAnswers,TITLE_DATABASE_FILE} from '../src/metadata-server.mjs';
import {MetadataClient,validateServerConfig} from '../src/metadata-client.mjs';
import {AddTitleSearch} from '../src/add-title-search.mjs';
import {CoverRecognition} from '../src/cover-recognition.mjs';
import {CoverCheck,compareCover} from '../src/cover-check.mjs';

const pem=name=>readFileSync(new URL('./fixtures/irc-tls/'+name,import.meta.url),'utf8');
const key=pem('test-only-key.pem'),cert=pem('cert.pem'),otherCert=pem('other-cert.pem');
const rows=[{id:'wd:Q1',title:'The Flower Arranger',publisher:'NAFAS',firstYear:1960,aliases:[]},{id:'wd:Q2',title:'Flower Magazine',aliases:['Flower']}];
const titles=()=>({info:()=>({titles:rows.length,builtAt:'2026-12-23T00:00:00.000Z'}),search:query=>({available:true,items:rows.filter(row=>row.title.toLowerCase().includes(query.toLowerCase()))})});
// A 1 x 1 PNG header is enough for the size and type check.
const png=(extra=0)=>{const bytes=Buffer.alloc(33+extra);Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(bytes);bytes.writeUInt32BE(1,16);bytes.writeUInt32BE(1,20);if(extra)bytes[33]=extra;return bytes;};
const spring={text:'THE FLOWER ARRANGER Spring 2026',vision:{title:'The Flower Arranger',issueLabel:'Spring 2026',confidence:0.9},codes:[],warnings:[],hub:{id:'secret-hub-job'}};

async function start(t,{identify=async()=>spring,limits={},coverStatus=async()=>'ready',jobs={}}={}){
 const clients=new ClientStore(),covers=new CoverJobs({identify,...jobs});
 const server=createMetadataServer({key,cert,titles,clients,covers,coverStatus,limits});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='https://127.0.0.1:'+server.address().port;
 t.after(()=>{server.closeAllConnections();server.close();clients.close();});
 const client=(options={})=>{const made=new MetadataClient({config:{urls:[url],certificate:cert},sleep:async()=>{},...options});t.after(()=>made.close());return made;};
 return {url,client,clients,covers};
}

test('an app finds titles through the pinned server and reports what it offers',async t=>{
 const {client}=await start(t),app=client();
 assert.deepEqual(await app.status(),{configured:true,reachable:true,titles:2,covers:'ready'});
 assert.deepEqual((await app.searchTitles('flower')).items.map(row=>row.title),['The Flower Arranger','Flower Magazine']);
 assert.equal((await app.request('/v1/titles?q=x')).status,400);
 const bulk=await app.request('/v1/titles/bulk',{method:'POST',body:Buffer.from(JSON.stringify({queries:['flower','nothing here']}))});
 assert.deepEqual(bulk.data.results.map(row=>row.items.length),[2,0]);
 assert.equal((await app.request('/v1/other')).status,404);
});

test('a server with another certificate is refused, and a missing server fails quietly',async t=>{
 const {url,client}=await start(t);
 const wrong=client({config:{urls:[url],certificate:otherCert}});
 assert.deepEqual(await wrong.status(),{configured:true,reachable:false,reason:'certificate'});assert.equal(wrong.lastState().state,'certificate');
 await assert.rejects(wrong.searchTitles('flower'),{code:'metadata_server_unreachable'});
 assert.deepEqual(await new MetadataClient().status(),{configured:false,reachable:false});
 // The address that answers is used when another in the list does not.
 const either=client({config:{urls:['https://127.0.0.1:1',url],certificate:cert}});
 assert.equal((await either.searchTitles('flower')).items.length,2);
 for(const value of [{},{schemaVersion:1,urls:[]},{schemaVersion:1,urls:['http://a.example']},{schemaVersion:1,urls:['https://user:pass@a.example']}])assert.throws(()=>validateServerConfig(value));
});

test('each app gets its own token, a cover is read once, and nothing about the Hub is returned',async t=>{
 let reads=0,saved;const {client,url}=await start(t,{identify:async()=>{reads++;return spring;}});
 const app=client({saveIdentity:async value=>{saved=value;}}),result=await app.identifyCover(png(),'image/png');
 assert.equal(result.vision.title,'The Flower Arranger');assert.equal(JSON.stringify(result).includes('secret-hub-job'),false);
 assert.match(saved.token,/^[A-Za-z0-9_-]{43}$/);
 const second=client();await second.identifyCover(png(),'image/png');assert.equal(reads,1);assert.notEqual(second.identity.token,saved.token);
 // Another app cannot read a cover it did not send, and no token means no answer.
 const id=createHash('sha256').update(png(5)).digest('hex');await app.identifyCover(png(5),'image/png');
 assert.equal((await second.request('/v1/covers/'+id,{headers:{Authorization:'Bearer '+second.identity.token}})).status,404);
 assert.equal((await second.request('/v1/covers/'+id)).status,401);
 // A token the server no longer knows is replaced once.
 const stale=client({readIdentity:async()=>({token:'A'.repeat(43)})});assert.equal((await stale.identifyCover(png(),'image/png')).vision.title,'The Flower Arranger');
 assert.ok(url);
});

test('covers are refused when they are not images, over the daily limit, or not switched on',async t=>{
 const {client}=await start(t,{limits:{coversPerClientPerDay:1}}),app=client();
 await assert.rejects(app.identifyCover(Buffer.from('not an image'),'image/png'),{code:'cover_image_invalid'});
 await app.identifyCover(png(1),'image/png');
 await assert.rejects(app.identifyCover(png(2),'image/png'),{code:'cover_daily_limit'});
 await app.identifyCover(png(1),'image/png'); // Already read: costs nothing.
 const off=await start(t,{coverStatus:async()=>'not-configured'});
 await assert.rejects(off.client().identifyCover(png(),'image/png'),{code:'cover_server_not_ready'});
 const broken=await start(t,{identify:async()=>{throw Error('hub detail');}});
 await assert.rejects(broken.client().identifyCover(png(),'image/png'),{code:'cover_check_failed'});
});

test('one address cannot flood the server or register without end',async t=>{
 const {client}=await start(t,{limits:{requestsPerMinute:8,registrationsPerDay:1}}),app=client();
 assert.equal((await app.request('/v1/clients',{method:'POST'})).status,201);
 const refused=await app.request('/v1/clients',{method:'POST'});assert.equal(refused.status,429);assert.ok(refused.retryAfter>0);
 let last;for(let i=0;i<8;i++)last=await app.request('/v1/titles?q=flower');assert.equal(last.status,429);
});

test('the cover queue is bounded and a failed cover can be sent again later',async()=>{
 let now=0,calls=0;const jobs=new CoverJobs({identify:async()=>{calls++;if(calls===1)throw Error('x');return spring;},active:1,waiting:1,clock:()=>now});
 const first=jobs.submit(png(1),'a');jobs.submit(png(2),'a');assert.throws(()=>jobs.submit(png(3),'a'),{status:429});
 await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));
 assert.equal(jobs.get(first.id,'a').state,'error');now=700000;assert.equal(jobs.get(first.id,'a'),null);
 jobs.submit(png(1),'a');await new Promise(resolve=>setImmediate(resolve));assert.equal(jobs.get(first.id,'a').state,'done');
});

test('server titles join the add search, and the search works without the server',async()=>{
 const online=new AddTitleSearch({titleDatabase:null,metadataServer:{available:()=>true,searchTitles:async()=>({items:rows})}});
 const found=await online.search({query:'flower'});
 assert.deepEqual(found.items.map(item=>item.title).sort(),['Flower Magazine','The Flower Arranger']);
 assert.deepEqual(found.sources.find(row=>row.name==='Magarr server'),{name:'Magarr server',status:'responded',returned:2});
 const local={search:()=>({available:true,items:[{id:'x',title:'Flower Magazine'}]})};
 const offline=await new AddTitleSearch({titleDatabase:local,metadataServer:{available:()=>true,searchTitles:async()=>{throw Object.assign(Error('x'),{code:'metadata_server_unreachable'});}}}).search({query:'flower'});
 assert.equal(offline.items.length,1);assert.ok(offline.failedSources.includes('Magarr server'));
 assert.equal((await new AddTitleSearch({titleDatabase:local,metadataServer:{available:()=>false}}).search({query:'flower'})).sources.some(row=>row.name==='Magarr server'),false);
});

test('a repeated search is answered from memory until the title database is rebuilt',()=>{
 let runs=0;const make=name=>({search:()=>{runs++;return {available:true,items:Array.from({length:60},(_,i)=>({id:'x'+i,title:name+' '+i}))};}});
 let source=make('Flower');const answers=new TitleAnswers({titles:()=>source,maximumBytes:12000});
 const first=answers.find('Flower',500);assert.equal(answers.find('  flower ',500),first);assert.equal(runs,1);assert.ok(first.gzip.length<first.json.length);
 answers.find('flower',10);assert.equal(runs,2);
 source=make('Rose');assert.match(answers.find('flower',500).json.toString(),/Rose 0/);
 for(let i=0;i<30;i++)answers.find('query '+i,500);assert.ok(answers.bytes<=12000&&answers.answers.size<10);
 for(const query of ['x','','a'.repeat(101),'a\u0001b',null])assert.throws(()=>answers.find(query,10),{status:400});
 source=null;assert.throws(()=>answers.find('flower',10),{status:503});
});

test('a folder of names is one request, and an unreachable server is reported as such',async t=>{
 const {client}=await start(t,{limits:{requestsPerMinute:5}}),app=client(),search=new AddTitleSearch({titleDatabase:null,metadataServer:app});
 const many=await search.knownMany([...Array.from({length:150},(_,i)=>'Unknown '+i),'flower','flower','x']);
 assert.equal(many.available,true);assert.equal(many.results.length,153);
 assert.deepEqual(many.results.slice(150).map(row=>row.items.length),[2,2,0]);assert.equal(many.results[151].items[0].source,'Magarr server');
 assert.deepEqual((await search.known('flower')).items.length,2);
 await assert.rejects(search.known('x'),{status:400});await assert.rejects(search.knownMany([]),{status:400});await assert.rejects(search.knownMany(Array(201).fill('flower')),{status:400});
 const away=new AddTitleSearch({titleDatabase:null,metadataServer:client({config:{urls:['https://127.0.0.1:1'],certificate:cert}})});
 assert.deepEqual(await away.known('flower'),{available:false,items:[],source:'Title database'});
 const first=await away.first({query:'flower'});assert.deepEqual(first.items,[]);assert.equal(first.sources[0].status,'failed');
});

test('the first answer needs no other source, and a title from it can be added',async()=>{
 const slow={search:()=>new Promise(()=>{})},search=new AddTitleSearch({titleDatabase:null,publicationDiscovery:slow,magazineIdentity:slow,metadataServer:{available:()=>true,searchTitles:async()=>({items:rows})}});
 const found=await search.first({query:'flower'});
 assert.deepEqual(found.items.map(item=>item.source),['Magarr server','Magarr server']);assert.equal(found.pass,'first');
 assert.equal(search.recall({query:'flower',candidateId:found.items[0].id}).items[0].title,found.items[0].title);
 await assert.rejects(search.first({query:'x'}),{status:400});
});

test('the title database stays out of every installer',async()=>{
 const {fixedInputs,windowsInputs,runtimeNeeds}=await import('../scripts/windows-package-policy.mjs');
 const names=[...fixedInputs,...runtimeNeeds().files,...(process.platform==='win32'?windowsInputs():[])];
 assert.deepEqual(names.filter(name=>/\.sqlite$/.test(name)||name===TITLE_DATABASE_FILE||name==='src/metadata-server.mjs'),[]);
 for(const file of ['scripts/stage-linux-app.sh','.dockerignore'])assert.equal(/title-database|data\/\*|!data\/?\s/.test(readFileSync(new URL('../'+file,import.meta.url),'utf8')),false,file);
});

test('cover reading through the server sends only the image, and an unreachable server is a plain error',async()=>{
 const sent=[],server={available:()=>true,status:async()=>({reachable:true,covers:'ready'}),identifyCover:async(...args)=>{sent.push(args);return structuredClone(spring);}};
 const make=server=>new CoverRecognition({root:'/none',pdfinfo:'/none/pdfinfo',server,manualImporter:{resolveManualSource:async()=>'/private/scan0001.pdf',recognitionEvidence:async()=>({sha256:'a'.repeat(64)})},renderer:async()=>({bytes:png(),mimeType:'image/png'}),settings:{enabled:true,checkImports:true,endpoint:'magarr-server'}});
 const service=make(server),result=await service.recognize({relativePath:'scan0001.pdf'});
 assert.equal(result.publicationTitle,'The Flower Arranger');assert.equal(result.issueLabel,'Spring 2026');assert.deepEqual(sent,[[png(),'image/png']]);
 assert.deepEqual(await service.test(),{ok:true,ready:true});assert.equal(service.status().magarrServer,true);assert.equal(service.checksImports(),true);
 const down=make({available:()=>true,status:async()=>({reachable:false}),identifyCover:async()=>{throw Object.assign(Error('x'),{code:'metadata_server_unreachable'});}});
 await assert.rejects(down.recognize({relativePath:'scan0001.pdf'}),{status:503,code:'metadata_server_unreachable'});
 await assert.rejects(down.test(),{status:503});
});

test('an imported cover confirms the issue, reports a different one, and never guesses',()=>{
 const wanted={titles:['The Flower Arranger'],issue:{coverLabel:'Spring 2026',coverDate:null}};
 const seen=(publicationTitle,rest={})=>compareCover({publicationTitle,confidence:0.9,...rest},wanted).verdict;
 assert.equal(seen('Flower Arranger',{issueLabel:'Spring 2026'}),'confirmed');
 assert.equal(seen('The Flower Arranger',{issueLabel:'Autumn 2025'}),'different');
 assert.equal(seen('Amateur Gardening',{issueLabel:'Spring 2026'}),'different');
 assert.equal(seen('Amateur Gardening',{confidence:0.3}),'unclear');
 assert.equal(seen('The Flower Arranger'),'unclear');assert.equal(seen(''),'unclear');
 const monthly={titles:['Wired'],issue:{coverLabel:'May 2026',coverDate:'2026-05',number:'34'}};
 assert.equal(compareCover({publicationTitle:'Wired',coverDate:'2026-05-12',confidence:0.9},monthly).verdict,'confirmed');
 assert.equal(compareCover({publicationTitle:'Wired',coverDate:'2026-06',confidence:0.9},monthly).verdict,'different');
 assert.equal(compareCover({publicationTitle:'Wired',issueNumber:'34',confidence:0.9},monthly).verdict,'confirmed');
});

test('the check records its result once and leaves the imported job as it was',async()=>{
 const {JobStore}=await import('../src/jobs.mjs').catch(()=>import('../src/job-store.mjs'));
 const jobs=new JobStore(':memory:'),job={id:'j1',state:'imported',issueId:'i1',title:'x',import:{destination:'C:\\library\\a.pdf',sha256:'h'}};jobs.save(job,'imported');
 jobs.save({...job,id:'j2',import:{destination:'C:\\library\\a.epub',sha256:'e'}},'imported');
 const documents={issue:{editionId:'e1',coverLabel:'Spring 2026'},edition:{publicationId:'p1'},publication:{title:'The Flower Arranger'}};
 let reads=0,on=true;const check=new CoverCheck({jobs,metadata:{get:kind=>({document:documents[kind]})},coverRecognition:{checksImports:()=>on,readImported:async()=>{reads++;return {publicationTitle:'The Flower Arranger',issueLabel:'Spring 2026',confidence:0.9};}}});
 on=false;assert.deepEqual(await check.tick(),{checked:0});on=true;
 assert.deepEqual(await check.tick(),{checked:1});assert.deepEqual(await check.tick(),{checked:0});assert.equal(reads,1);
 const saved=jobs.get('j1');assert.equal(saved.state,'imported');assert.deepEqual(saved.import,job.import);assert.equal(saved.coverCheck.verdict,'confirmed');
 assert.match(jobs.history('j1').at(-1).event,/^Cover check: confirmed as The Flower Arranger, Spring 2026/);
 jobs.close();
});

test('a new or outdated installation uses the Magarr server, and a saved choice is kept',async()=>{
 const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),path=await import('node:path');
 const root=await mkdtemp(path.join(tmpdir(),'magarr-cover-settings-')),directory=path.join(root,'runtime','connection-secrets');
 try{
  await mkdir(directory,{recursive:true});
  const load=async(record,available=true)=>{const file=path.join(directory,'cover-recognition.json');if(record)await writeFile(file,JSON.stringify(record));else await rm(file,{force:true});return (await CoverRecognition.fromRoot({root,server:{available:()=>available}})).status();};
  const fresh=await load(null);assert.equal(fresh.endpoint,'magarr-server');assert.equal(fresh.enabled&&fresh.checkImports&&fresh.automaticFallback,true);
  assert.equal((await load(null,false)).enabled,false);
  assert.equal((await load({enabled:true,endpoint:'https://10.0.0.5:11440',revision:4})).endpoint,'magarr-server');
  const kept=await load({enabled:false,endpoint:'https://covers.example',revision:2});assert.equal(kept.endpoint,'https://covers.example');assert.equal(kept.enabled,false);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('a misspelt search lists close matches above titles a shop only calls related',async()=>{
 const close=[{id:'g',title:"Gardeners' World",match:'fuzzy'}],related=[{id:'p',title:'Aquila',source:'Pocketmags',relevance:'related'}];
 const shop={search:async()=>({items:related})},server={available:()=>true,searchTitles:async()=>({items:close})},database={search:()=>({available:true,items:close})};
 for(const from of [{metadataServer:server,titleDatabase:null},{titleDatabase:database}]){
  const found=await new AddTitleSearch({...from,publicationDiscovery:shop}).search({query:'gardners world'});
  assert.deepEqual(found.items.map(item=>item.title),["Gardeners' World",'Aquila']);
 }
});

test('a slow check is answered from the last known state and refreshed in the background',async()=>{
 let now=0,calls=0,release;
 const status=keptAnswer(()=>{calls++;return new Promise(resolve=>{release=()=>resolve('state '+calls);});},{maximumAgeMs:60000,clock:()=>now});
 const first=status(),second=status();
 assert.ok(first instanceof Promise&&second instanceof Promise,'callers before the first answer wait for it');
 await new Promise(setImmediate);assert.equal(calls,1);release();
 assert.deepEqual(await Promise.all([first,second]),['state 1','state 1']);
 now=59000;assert.equal(status(),'state 1');assert.equal(calls,1);
 now=61000;
 assert.equal(status(),'state 1','an old state is still given at once');
 await new Promise(setImmediate);assert.equal(calls,2);
 assert.equal(status(),'state 1','while the new check runs');
 release();await new Promise(setImmediate);await new Promise(setImmediate);
 assert.equal(status(),'state 2');
});

test('a check that fails keeps the last known state',async()=>{
 let now=0,fail=false;
 const status=keptAnswer(async()=>{if(fail)throw Error('down');return 'ready';},{maximumAgeMs:1000,clock:()=>now});
 assert.equal(await status(),'ready');
 fail=true;now=2000;assert.equal(status(),'ready');
 await new Promise(setImmediate);await new Promise(setImmediate);
 assert.equal(status(),'ready');
});
