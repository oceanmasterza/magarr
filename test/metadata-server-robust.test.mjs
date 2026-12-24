// The metadata server under bad input, heavy use and a damaged title database file.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createMetadataServer,metadataHandler,ClientStore,CoverJobs,TitleAnswers,TitleSource,fileLog,startProblem,maximumCoverBytes} from '../src/metadata-server.mjs';
import {buildTitleDatabase,TitleDatabase} from '../src/mainstream-database.mjs';

const pem=name=>readFileSync(new URL('./fixtures/irc-tls/'+name,import.meta.url),'utf8');
const key=pem('test-only-key.pem'),cert=pem('cert.pem');
const rows=[{id:'wd:Q1',title:'The Flower Arranger'},{id:'wd:Q2',title:'Flower Magazine'},{id:'wd:Q3',title:'Time'}];
const titles=()=>({info:()=>({titles:rows.length,builtAt:'2026-12-23T00:00:00.000Z'}),search:query=>({available:true,items:rows.filter(row=>row.title.toLowerCase().includes(query.toLowerCase()))})});
const png=(extra=0)=>{const bytes=Buffer.alloc(33+extra);Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(bytes);bytes.writeUInt32BE(1,16);bytes.writeUInt32BE(1,20);if(extra)bytes[33]=extra%251;return bytes;};

async function start(t,{limits={},source=titles,identify=async()=>({text:'x',vision:{}}),log=()=>{},jobs={},coverStatus=async()=>'ready'}={}){
 const clients=new ClientStore(),covers=new CoverJobs({identify,...jobs});
 const server=createMetadataServer({key,cert,titles:source,clients,covers,coverStatus,limits,log});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const port=server.address().port,agent=new https.Agent({keepAlive:true,maxSockets:4});
 t.after(()=>{agent.destroy();server.closeAllConnections();server.close();clients.close();});
 const call=(route,{method='GET',body,headers={},fresh=false}={})=>new Promise(resolve=>{
  const request=https.request({host:'127.0.0.1',port,ca:cert,checkServerIdentity:()=>undefined,agent:fresh?false:agent,path:route,method,headers:{...(body?{'Content-Length':Buffer.byteLength(body)}:{}),...headers}},response=>{
   const chunks=[];response.on('data',chunk=>chunks.push(chunk));
   response.on('end',()=>{let data=null;try{data=JSON.parse(Buffer.concat(chunks).toString());}catch{}resolve({status:response.statusCode,data,headers:response.headers});});
   response.on('error',error=>resolve({error:error.code||error.message}));
  });
  request.setTimeout(8000,()=>request.destroy(Error('timeout')));request.on('error',error=>resolve({error:error.code||error.message}));request.end(body);
 });
 const raw=(bytes,{plain=false,wait=2500}={})=>new Promise(resolve=>{
  const socket=plain?net.connect(port,'127.0.0.1',()=>socket.write(bytes)):tls.connect({host:'127.0.0.1',port,ca:cert,checkServerIdentity:()=>undefined},()=>socket.write(bytes));
  let got='';socket.on('data',chunk=>got+=chunk);
  const timer=setTimeout(()=>{socket.destroy();resolve({open:true,got});},wait);
  socket.on('close',()=>{clearTimeout(timer);resolve({open:false,got});});socket.on('error',()=>{});
 });
 return {server,port,call,raw,clients,covers};
}

test('a request that makes no sense gets a plain refusal and the server goes on answering',async t=>{
 const {call,raw}=await start(t);
 const long='a'.repeat(101),bulk=body=>({method:'POST',body});
 const expected=[
  ['/v1/titles',{},400],['/v1/titles?q=x',{},400],['/v1/titles?q=',{},400],['/v1/titles?q=ab%01cd',{},400],['/v1/titles?q='+long,{},400],
  ['/v1/titles?q=%zz%',{},200],['/v1/titles?q=%ff%fe%fd',{},200],['/v1/titles?q='+encodeURIComponent('"; DROP TABLE titles; --'),{},200],
  ['/v1/titles?q=time&limit=-1',{},200],['/v1/titles?q=time&limit=abc',{},200],['/v1/titles?q=time&limit=999999999',{},200],
  ['//v1//titles?q=time',{},404],['/v1/titles?q=time',{method:'PUT'},404],['/v1/clients',{method:'DELETE'},404],['/v1/titles/bulk',{},404],
  ['/v1/titles/bulk',bulk('not json'),400],['/v1/titles/bulk',bulk('[1,2]'),400],['/v1/titles/bulk',bulk('{"queries":[]}'),400],['/v1/titles/bulk',bulk('{"queries":[1,2]}'),400],
  ['/v1/titles/bulk',bulk(JSON.stringify({queries:Array(101).fill('time')})),400],['/v1/titles/bulk',bulk('['.repeat(30000)),400],
  ['/v1/titles/bulk',bulk('{"queries":["time"],"limit":0}'),200],['/v1/titles/bulk',bulk('{"queries":["time"],"limit":999}'),200],
  ['/v1/covers',{method:'POST',body:'x'},401],['/v1/covers',{method:'POST',body:'x',headers:{Authorization:'Bearer '+'A'.repeat(43)}},401],
  ['/v1/covers',{method:'POST',body:'x',headers:{Authorization:'Basic abc'}},401],['/v1/covers/'+'a'.repeat(64),{headers:{Authorization:'Bearer '+'A'.repeat(5000)}},401],
  ['/v1/covers/..%2F..%2Fsecret',{},401],
 ];
 for(const [route,options,status] of expected){const answer=await call(route,options);assert.equal(answer.status,status,route+' '+JSON.stringify(options).slice(0,60));assert.equal(typeof answer.data,'object');}
 // A body over the limit is refused without being read, and that connection is closed.
 const big=await call('/v1/titles/bulk',{method:'POST',body:JSON.stringify({queries:['time'],pad:'x'.repeat(70000)}),fresh:true});
 assert.equal(big.status,413);assert.equal(big.headers.connection,'close');
 const lying=await call('/v1/titles/bulk',{method:'POST',body:'{"queries":["time"]}',headers:{'Content-Length':'99999999'},fresh:true});
 assert.equal(lying.status,413);
 // Bytes that are not HTTP, a header that is too long and plain HTTP on the TLS port each end their own connection.
 for(const bytes of ['GARBAGE NOT HTTP\r\n\r\n','GET /v1/health HTTP/9.9\r\n\r\n','GET /v1/health HTTP/1.1\r\nHost: x\r\nX-Big: '+'a'.repeat(20000)+'\r\n\r\n']){
  const answer=await raw(bytes);assert.equal(answer.open,false);assert.match(answer.got,/^HTTP\/1\.1 400 /);
 }
 assert.equal((await raw('GET /v1/health HTTP/1.1\r\nHost: x\r\n\r\n',{plain:true})).open,false);
 assert.equal((await call('/v1/titles?q=flower')).data.items.length,2);
});

test('searching too fast answers 429 with the seconds to wait, and the health check still answers',async t=>{
 let now=1000000;
 const clients=new ClientStore();t.after(()=>clients.close());
 const handler=metadataHandler({titles,clients,limits:{requestsPerMinute:5,searchesPerMinute:150},clock:()=>now});
 const ask=async(url,{method='GET',address='203.0.113.7',body}={})=>{
  const req=Object.assign(body?(await import('node:stream')).Readable.from([Buffer.from(body)]):(await import('node:stream')).Readable.from([]),{url,method,headers:{},socket:{remoteAddress:address},complete:true});
  let status,headers,text='';await handler(req,{destroyed:false,writeHead:(code,sent)=>{status=code;headers=sent;},end:bytes=>{text=bytes.toString();}});
  return {status,headers,data:JSON.parse(text)};
 };
 for(let index=0;index<5;index++)assert.equal((await ask('/v1/titles?q=time')).status,200);
 const refused=await ask('/v1/titles?q=time');
 assert.equal(refused.status,429);assert.deepEqual(refused.data,{error:'too_many_requests'});assert.equal(refused.headers['Retry-After'],60);
 now+=20000;assert.equal((await ask('/v1/titles?q=time')).headers['Retry-After'],40);
 // "Busy" can still be told from "gone", and another address is not affected.
 assert.equal((await ask('/v1/health')).status,200);
 assert.equal((await ask('/v1/titles?q=time',{address:'203.0.113.8'})).status,200);
 now+=40000;assert.equal((await ask('/v1/titles?q=time')).status,200);
 // A folder of names counts as that many searches: two requests of 100 names are over a limit of 150.
 const names=JSON.stringify({queries:Array(100).fill('time')});
 assert.equal((await ask('/v1/titles/bulk',{method:'POST',body:names,address:'203.0.113.9'})).status,200);
 const second=await ask('/v1/titles/bulk',{method:'POST',body:names,address:'203.0.113.9'});
 assert.equal(second.status,429);assert.ok(second.headers['Retry-After']>0);
 // The counts are for the person who runs the server, and only on the server PC itself.
 assert.equal((await ask('/v1/status')).status,404);
 const status=(await ask('/v1/status',{address:'127.0.0.1'})).data;
 assert.equal(status.status,'ready');assert.equal(status.titles.count,3);assert.ok(status.requests.limited>=3);assert.ok(status.requests.searches>=106);
 assert.equal(JSON.stringify(status).includes('203.0.113'),false);
 // Many addresses do not make the list of counters grow without end.
 for(let index=0;index<22000;index++)await ask('/v1/health',{address:'198.51.'+(index>>8)+'.'+(index&255)});
 assert.ok(handler.counts.requests>22000);assert.ok(handler.rates.windows.size<=20000);
});

test('a search that fails inside the server is logged by route only',async t=>{
 const lines=[];
 const broken=()=>({info:()=>({titles:1,builtAt:'x'}),search:query=>{throw Object.assign(Error('near "'+query+'": syntax error'),{code:'ERR_SQLITE_ERROR'});}});
 const {call}=await start(t,{source:broken,log:line=>lines.push(line)});
 const answer=await call('/v1/titles?q=secret+flower+search');
 assert.equal(answer.status,500);assert.deepEqual(answer.data,{error:'internal_error'});
 assert.deepEqual(lines,['Request failed: GET /v1/titles (ERR_SQLITE_ERROR)']);
 await call('/v1/covers/'+'b'.repeat(64)+'?x=secret',{method:'PATCH'});
 assert.equal(lines.join(' ').includes('secret'),false);assert.equal(lines.join(' ').includes('127.0.0.1'),false);
});

test('one address cannot hold every connection',async t=>{
 const {port,call}=await start(t,{limits:{connectionsPerAddress:5}});
 const sockets=[];let made=0,refused=0;
 await Promise.all(Array.from({length:12},()=>new Promise(resolve=>{
  const socket=tls.connect({host:'127.0.0.1',port,ca:cert,checkServerIdentity:()=>undefined},()=>{made++;resolve();});
  socket.on('error',()=>{refused++;resolve();});sockets.push(socket);
 })));
 assert.equal(made,5);assert.equal(refused,7);
 for(const socket of sockets)socket.destroy();
 await new Promise(resolve=>setTimeout(resolve,200));
 assert.equal((await call('/v1/health',{fresh:true})).status,200);
});

test('images arrive a few at a time, and one app cannot fill the cover queue',async t=>{
 let release;const held=new Promise(resolve=>{release=resolve;});
 const {call,port}=await start(t,{identify:()=>held,limits:{uploadsPerClient:1,coversWaitingPerClient:2},jobs:{active:1,waitingPerClient:2}});
 const token=(await call('/v1/clients',{method:'POST'})).data.token,auth={Authorization:'Bearer '+token,'Content-Type':'image/png'};
 // A second upload while the first is still arriving is told to come back.
 const slow=https.request({host:'127.0.0.1',port,ca:cert,checkServerIdentity:()=>undefined,agent:false,path:'/v1/covers',method:'POST',headers:{...auth,'Content-Length':40}});
 slow.on('error',()=>{});slow.write(png().subarray(0,10));
 await new Promise(resolve=>setTimeout(resolve,150));
 const second=await call('/v1/covers',{method:'POST',body:png(1),headers:auth,fresh:true});
 assert.equal(second.status,429);assert.deepEqual(second.data,{error:'too_many_uploads'});assert.equal(second.headers['retry-after'],'5');
 slow.destroy();await new Promise(resolve=>setTimeout(resolve,150));
 // One cover is being read, two wait; the next one from the same app is refused, and nothing is lost.
 for(const extra of [2,3,4])assert.equal((await call('/v1/covers',{method:'POST',body:png(extra),headers:auth})).status,202);
 const full=await call('/v1/covers',{method:'POST',body:png(5),headers:auth});
 assert.equal(full.status,429);assert.deepEqual(full.data,{error:'cover_queue_full'});
 // Another app still gets its turn.
 const other={Authorization:'Bearer '+(await call('/v1/clients',{method:'POST'})).data.token};
 assert.equal((await call('/v1/covers',{method:'POST',body:png(6),headers:other})).status,202);
 // An image over 10 MiB is refused before it is read.
 const large=await call('/v1/covers',{method:'POST',body:'x',headers:{...auth,'Content-Length':String(maximumCoverBytes+1)},fresh:true});
 assert.equal(large.status,413);
 release({text:'done',vision:{}});
});

test('answers kept in memory stay within their size and number',()=>{
 let searches=0;
 const source={search:query=>{searches++;return {available:true,items:[{id:'x',title:query+' '+'y'.repeat(3000)}]};}};
 const few=new TitleAnswers({titles:()=>source,maximumAnswers:50});
 for(let index=0;index<500;index++)few.find('title '+index,10);
 assert.equal(few.answers.size,50);
 const small=new TitleAnswers({titles:()=>source,maximumBytes:40000});
 for(let index=0;index<500;index++)small.find('title '+index,10);
 assert.ok(small.bytes<=40000);assert.ok(small.answers.size<20);
 // The newest answers are the ones kept.
 searches=0;small.find('title 499',10);assert.equal(searches,0);small.find('title 0',10);assert.equal(searches,1);
 assert.equal(small.hits,1);
});

function smallDatabase(file,names){
 const ingest=new DatabaseSync(':memory:');
 ingest.exec('CREATE TABLE ingest_titles (id TEXT PRIMARY KEY, title TEXT, aliases_json TEXT, publisher TEXT, issn TEXT, issn_l TEXT, language TEXT, country TEXT, frequency TEXT, start_year INTEGER, cover_end TEXT, identifiers_json TEXT)');
 names.forEach((title,index)=>ingest.prepare('INSERT INTO ingest_titles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run('wd:Q'+(index+1),title,null,null,null,null,null,null,null,null,null,JSON.stringify({sitelinks:10})));
 buildTitleDatabase(ingest,file,{builtAt:'2026-12-0'+(names.length%9+1)+'T00:00:00.000Z'}).db?.close();ingest.close();
}

test('a rebuilt title database is loaded, and a damaged one is refused while the old titles stay in use',async t=>{
 const folder=mkdtempSync(path.join(os.tmpdir(),'magarr-title-source-'));t.after(()=>rmSync(folder,{recursive:true,force:true}));
 const file=path.join(folder,'titles.sqlite'),lines=[];
 smallDatabase(file,['Garden Life','Flower Garden','Time']);
 const source=new TitleSource({file,open:bytes=>TitleDatabase.inMemory(bytes),log:line=>lines.push(line)});
 t.after(()=>source.close());
 assert.equal(await source.refresh(),true);assert.equal(await source.refresh(),false);
 const first=source.titles();assert.equal(first.search('garden').items.length,2);
 assert.match(lines[0],/^Titles loaded: 3 /);
 // A file with other bytes: not a database at all.
 const good=readFileSync(file);
 writeFileSync(file,'this is not a database, only text of another length');
 assert.equal(await source.refresh(),false);assert.equal(source.titles(),first);assert.equal(first.search('garden').items.length,2);
 assert.match(lines[1],/could not be loaded .*the titles already loaded stay in use\.$/);assert.ok(source.status().titlesProblem);
 // The same bad file is not read, or reported, again every minute.
 assert.equal(await source.refresh(),false);assert.equal(lines.length,2);
 // A database cut short, and one with its pages overwritten.
 writeFileSync(file,good.subarray(0,Math.floor(good.length/2)));
 assert.equal(await source.refresh(),false);assert.equal(source.titles(),first);
 const damaged=Buffer.from(good);damaged.fill(0x5a,4096*2,damaged.length-4096);writeFileSync(file,damaged);
 assert.equal(await source.refresh(),false);assert.equal(source.titles(),first);assert.equal(lines.length,4);
 // A valid SQLite file that is not a title database.
 rmSync(file);const other=new DatabaseSync(file);other.exec('CREATE TABLE notes(text TEXT);INSERT INTO notes VALUES(\'x\')');other.close();
 assert.equal(await source.refresh(),false);assert.equal(source.titles(),first);
 // Searches went on through all of it; a good file is then picked up and the old one is closed.
 assert.equal(first.search('flower').items[0].title,'Flower Garden');
 rmSync(file);smallDatabase(file,['Garden Life','Flower Garden','Time','Garden Answers']);
 assert.equal(await source.refresh(),true);
 assert.notEqual(source.titles(),first);assert.equal(source.titles().search('garden').items.length,3);assert.equal(source.status().titlesProblem,null);
 // A file that goes missing leaves the loaded titles in use; the caller is told.
 rmSync(file);await assert.rejects(source.refresh(),{code:'ENOENT'});assert.equal(source.titles().search('garden').items.length,3);
 // With nothing loaded yet, a bad file stops the start with a sentence that says why.
 writeFileSync(file,'not a database');
 await assert.rejects(new TitleSource({file,open:bytes=>TitleDatabase.inMemory(bytes)}).refresh(),/^Error: The title database cannot be read: /);
});

test('the log file keeps its size, and a failed start says what to do',t=>{
 const folder=mkdtempSync(path.join(os.tmpdir(),'magarr-server-log-'));t.after(()=>rmSync(folder,{recursive:true,force:true}));
 const file=path.join(folder,'server.log'),log=fileLog(file,{maximumBytes:2000,clock:()=>Date.UTC(2026,11,24)});
 for(let index=0;index<200;index++)log('Line '+index+'\nwith a second line');
 assert.ok(readFileSync(file).length<=2000);assert.ok(existsSync(file+'.1'));assert.ok(readFileSync(file+'.1').length<=2000);
 assert.match(readFileSync(file,'utf8').split('\n')[0],/^2026-12-24T00:00:00\.000Z Line \d+ with a second line$/);
 // A folder that cannot be written does not stop the server.
 assert.doesNotThrow(()=>fileLog(path.join(folder,'missing','server.log'))('x'));
 assert.match(startProblem(Object.assign(Error('x'),{code:'ENOENT'}),'settings'),/Setup-MetadataServer\.ps1/);
 assert.match(startProblem(new SyntaxError('Unexpected token'),'settings'),/not valid JSON/);
 assert.match(startProblem(Object.assign(Error('x'),{code:'EADDRINUSE'}),'listen'),/already in use/);
 assert.match(startProblem(Object.assign(Error('x'),{code:'EADDRNOTAVAIL'}),'listen'),/bindAddress/);
 assert.match(startProblem(Object.assign(Error('x'),{code:'ENOENT',path:'titles.sqlite'}),'titles'),/missing: titles\.sqlite/);
 assert.match(startProblem(Object.assign(Error('x'),{code:'ENOENT'}),'certificate'),/Setup-MetadataServer\.ps1 again/);
});
