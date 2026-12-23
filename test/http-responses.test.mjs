import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import zlib from 'node:zlib';
import {Readable} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {createApi} from '../src/api.mjs';
import {acceptedEncoding} from '../src/http-responses.mjs';

const token='http-responses-token-'.repeat(3);
async function start(t,options={}){
 const server=createApi({token,settings:{},...options});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
 const port=server.address().port;
 // node:http instead of fetch, which decodes bodies and hides Content-Encoding details.
 const request=(path,headers={},method='GET',body)=>new Promise((resolve,reject)=>{
  const outgoing=http.request({port,path,method,headers:{authorization:'Bearer '+token,...headers}},response=>{
   const parts=[];response.on('data',part=>parts.push(part));response.on('error',reject);
   response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(parts)}));
  });
  outgoing.on('error',reject);outgoing.end(body);
 });
 return {server,port,request};
}
// Sends raw bytes, leaves after the given time unless the server closes first, and returns what arrived.
const raw=(port,text,leaveAfter=2000)=>new Promise(resolve=>{
 const socket=net.connect(port,'127.0.0.1');let received='';
 const timer=setTimeout(()=>socket.destroy(),leaveAfter);
 socket.on('data',data=>{received+=data;});socket.on('error',()=>{});
 socket.on('close',()=>{clearTimeout(timer);resolve(received);});socket.write(text);
});
const until=async condition=>{for(let n=0;n<200&&!condition();n++)await delay(10);assert.ok(condition());};
const authorized=(method,path)=>`${method} ${path} HTTP/1.1\r\nHost: localhost:PORT\r\nAuthorization: Bearer ${token}\r\n`;

test('content coding negotiation honours q=0, wildcards and preferences',()=>{
 for(const [header,expected] of [[undefined,'identity'],['','identity'],['gzip, deflate, br, zstd','br'],['gzip','gzip'],['br;q=0, gzip','gzip'],
  ['br;q=0, gzip;q=0','identity'],['*;q=0','identity'],['*','br'],['br;q=0,*','gzip'],['gzip;q=1.0, br;q=0.5','gzip'],['identity, gzip;q=0.5','identity'],['BR; Q=1','br'],['deflate','identity'],['br;q=nonsense','identity']])
  assert.equal(acceptedEncoding(header),expected,String(header));
});

test('assets revalidate with a tag per coding and keep their security headers',async t=>{
 const {request}=await start(t),plain=await request('/app.js');
 assert.equal(plain.headers['content-encoding'],undefined);assert.equal(plain.headers['cache-control'],'no-cache');assert.equal(plain.headers.vary,'Accept-Encoding');
 const tags=new Set([plain.headers.etag]);
 for(const [coding,decode] of [['br',zlib.brotliDecompressSync],['gzip',zlib.gunzipSync]]){
  const packed=await request('/app.js',{'accept-encoding':coding});
  assert.equal(packed.headers['content-encoding'],coding);assert.ok(packed.body.length<plain.body.length/2);assert.deepEqual(decode(packed.body),plain.body);
  assert.match(packed.headers['content-security-policy'],/script-src 'self'/);assert.equal(packed.headers['x-content-type-options'],'nosniff');
  assert.match(packed.headers.etag,/^"[^"]+"$/);tags.add(packed.headers.etag);
  for(const condition of [packed.headers.etag,'"other", W/'+packed.headers.etag,'*']){
   const same=await request('/app.js',{'accept-encoding':coding,'if-none-match':condition});
   assert.equal(same.status,304);assert.equal(same.body.length,0);assert.equal(same.headers.etag,packed.headers.etag);assert.match(same.headers['content-security-policy'],/script-src 'self'/);
  }
  assert.equal((await request('/app.js',{'if-none-match':packed.headers.etag})).status,200,'a tag of a coding this client did not ask for');
 }
 assert.equal(tags.size,3);assert.equal((await request('/app.js',{'if-none-match':'"stale"'})).status,200);
 const image=await request('/magarr-icon.png',{'accept-encoding':'br'});assert.equal(image.headers['content-encoding'],undefined);assert.equal(image.headers.vary,undefined);
 const head=await request('/app.js',{},'HEAD');assert.equal(head.status,200);assert.equal(head.body.length,0);assert.equal(Number(head.headers['content-length']),plain.body.length);
 assert.equal((await request('/app.js',{},'POST','{}')).status,404);
});

test('the page addresses its scripts by deployment, and only that version is cached without asking',async t=>{
 const {request}=await start(t),page=await request('/');
 assert.equal(page.headers['cache-control'],'no-store');
 const [script]=/\/v-[\w-]+\/app\.js/.exec(page.body),module=script.replace('app.js','calendar.mjs');
 for(const path of [script,module]){const file=await request(path);assert.equal(file.status,200);assert.equal(file.headers['cache-control'],'public, max-age=31536000, immutable');}
 assert.deepEqual((await request(script)).body,(await request('/app.js')).body);
 assert.equal((await request('/v-anotherdeployment/app.js')).headers['cache-control'],'no-cache');
 assert.equal((await request('/v-anotherdeployment/api/v1/status',{authorization:''})).status,401);
});

test('covers revalidate instead of downloading again',async t=>{
 const {request}=await start(t,{covers:{get:async()=>Buffer.from([255,216,255,1,2,3])}}),first=await request('/api/v1/covers/pub');
 assert.equal(first.status,200);assert.equal((await request('/api/v1/covers/pub',{'if-none-match':first.headers.etag})).status,304);
 assert.equal((await request('/api/v1/covers/pub',{'if-none-match':first.headers.etag,authorization:''})).status,401);
});

test('large library lists are compressed only across a network and never for other responses',async t=>{
 const items=Array.from({length:2000},(_,index)=>({id:'issue-'+index,document:{coverLabel:'Label '+index}})),secret={token:'s'.repeat(40000)};
 const {request}=await start(t,{metadata:{list:()=>items},plugins:{enabled:()=>true,status:()=>secret}}),remote={'x-forwarded-for':'192.168.1.9','accept-encoding':'gzip, br'};
 const local=await request('/api/v1/issues',{'accept-encoding':'gzip, br'});assert.equal(local.headers['content-encoding'],undefined);
 for(const [coding,decode] of [['br',zlib.brotliDecompressSync],['gzip',zlib.gunzipSync]]){
  const packed=await request('/api/v1/issues',{...remote,'accept-encoding':coding});
  assert.equal(packed.headers['content-encoding'],coding);assert.equal(packed.headers['cache-control'],'no-store');assert.equal(packed.headers.vary,'Accept-Encoding');
  assert.ok(packed.body.length<local.body.length/4);assert.deepEqual(decode(packed.body),local.body);
 }
 assert.equal((await request('/api/v1/issues',{...remote,'accept-encoding':'br;q=0, gzip;q=0'})).headers['content-encoding'],undefined);
 assert.equal((await request('/api/v1/issues?q=nothing-matches',remote)).headers['content-encoding'],undefined,'small');
 const other=await request('/api/v1/plugins',remote);assert.ok(other.body.length>40000);assert.equal(other.headers['content-encoding'],undefined);
});

// Before the fix each of these rejected the request handler, which ends the process.
test('a response that fails to serialize, or fails after its headers, cannot take the server down',async t=>{
 const {request}=await start(t,{plugins:{enabled:()=>true,status:()=>({value:1n})},opds:{catalogue:()=>({})}});
 const failed=await request('/api/v1/plugins');assert.equal(failed.status,500);assert.deepEqual(JSON.parse(failed.body),{error:'internal_error'});
 await assert.rejects(request('/api/v1/opds'));
 assert.equal((await request('/app.js')).status,200);
});

test('a client that leaves during or before a file download releases the file',async t=>{
 const opened=[];let gate=Promise.resolve(),waiting=0;
 const opds={openFile:async()=>{
  waiting++;await gate;let left=4000;const stream=new Readable({read(){this.push(left-->0?Buffer.alloc(65536):null);}});
  opened.push(stream);return {stream,size:4000*65536,mime:'application/pdf',filename:'copy.pdf'};
 }};
 const {port}=await start(t,{opds}),download=(authorized('GET','/api/v1/opds/files/copy')+'\r\n').replace('PORT',port);
 await raw(port,download,150);await until(()=>opened[0]?.destroyed);
 let open;gate=new Promise(resolve=>{open=resolve;});
 await raw(port,download,150);await until(()=>waiting===2);open();await until(()=>opened[1]?.destroyed);
});

test('malformed, oversized and abandoned requests are answered or dropped without harming the next one',async t=>{
 const {port,request}=await start(t,{profiles:{list:()=>[],save:()=>({})}}),upload=length=>(authorized('PUT','/api/v1/profiles')+'Content-Type: application/json\r\nContent-Length: '+length+'\r\n\r\n').replace('PORT',port);
 assert.match(await raw(port,'NOT HTTP\r\n\r\n'),/^HTTP\/1\.1 400 /);
 assert.match(await raw(port,'GET / HTTP/1.1\r\nX: '+'a'.repeat(20000)+'\r\n\r\n'),/^HTTP\/1\.1 431 /);
 assert.match(await raw(port,upload(200000)+'x'.repeat(200000),500),/^HTTP\/1\.1 413 .*body_too_large/s);
 await raw(port,upload(200)+'{',100);
 assert.equal((await request('/app.js')).status,200);
});

test('timeouts allow a slow restore upload and outlast a reverse proxy, but not slow headers',async t=>{
 const {server}=await start(t);
 // 128 MiB, the largest accepted body, at 10 Mbit/s.
 assert.ok(server.requestTimeout>=128*8/10*1000);assert.ok(server.keepAliveTimeout>60000);assert.ok(server.headersTimeout<=10000);
});

test('a busy keep-alive connection does not hold up a shutdown after its answer',async t=>{
 const agent=new http.Agent({keepAlive:true});t.after(()=>agent.destroy());
 const server=createApi({token,settings:{},taskCommands:{run:()=>delay(300,{done:true})}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const answer=new Promise((resolve,reject)=>{const outgoing=http.request({port:server.address().port,agent,method:'POST',path:'/api/v1/tasks/run',headers:{authorization:'Bearer '+token,'content-type':'application/json'}},response=>{let body='';response.on('data',part=>{body+=part;});response.on('end',()=>resolve(body));});outgoing.on('error',reject);outgoing.end('{"id":"rss"}');});
 await delay(100);const started=Date.now();await Promise.all([new Promise(resolve=>server.close(resolve)),answer.then(body=>assert.equal(body,'{"done":true}'))]);
 assert.ok(Date.now()-started<3000);
});
