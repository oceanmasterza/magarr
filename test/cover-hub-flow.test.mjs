// Cover reading from the app, through the metadata server, to a mock GPU Hub. The real Hub is never called:
// `hub.request` stands in for it and keeps a list of every request it was sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createMetadataServer,ClientStore,CoverJobs,maximumCoverBytes} from '../src/metadata-server.mjs';
import {MetadataClient} from '../src/metadata-client.mjs';
import {readHubCover,gpuProfile} from '../src/gpu-hub.mjs';

const pem=name=>readFileSync(new URL('./fixtures/irc-tls/'+name,import.meta.url),'utf8');
const key=pem('test-only-key.pem'),cert=pem('cert.pem'),hubKey='mock-hub-key-that-must-never-be-shown';
const png=(mark=0,width=1,height=1)=>{const bytes=Buffer.alloc(40);Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(bytes);bytes.writeUInt32BE(width,16);bytes.writeUInt32BE(height,20);bytes[36]=mark;return bytes;};
const done=id=>({id,state:'done',result:{profile:gpuProfile,ocr:'FLOWER MAGAZINE March 2026',description:'A magazine cover',cover:{title:'Flower Magazine',issueLabel:'March 2026',confidence:0.92}}});

// post(count) and poll(count,id) decide each answer; a thrown error is a request that never got one.
function mockHub({post=()=>({status:202}),poll=(count,id)=>({status:200,data:done(id)})}={}){
 const seen=[],hub={seen,posts:()=>seen.filter(line=>line==='POST /v1/images').length,polls:()=>seen.filter(line=>line.startsWith('GET /v1/images/')).length,post,poll};
 hub.request=async(sentKey,route,{method='GET',body}={})=>{
  assert.equal(sentKey,hubKey);seen.push(method+' '+route);
  if(route==='/v1/worker-state')return {status:200,data:{ready:true,vision:true,ocr:true}};if(route==='/v1/image-profiles')return {status:200,data:{project:'Magarr Covers',profiles:[gpuProfile]}};
  if(method==='POST'){const answer=await hub.post(hub.posts(),body);if(answer.status!==202)return answer;const id=String(hub.posts()).padStart(32,'0').replace(/0/g,'a');return {status:202,data:{id,profile:gpuProfile}};}
  return hub.poll(hub.polls(),route.split('/').at(-1));
 };
 return hub;
}

async function start(t,hub,{limits={},waitMs=300000}={}){
 const lines=[],ledger={},sleeps=[];let now=Date.UTC(2026,11,24,10),jobTime=0;
 const save=async change=>change(ledger);
 // The server's clock moves only when the Hub client waits, so five minutes pass at once.
 const identify=bytes=>readHubCover('mock-root',bytes,{request:hub.request,key:hubKey,save,waitMs,now:()=>now,sleep:async ms=>{sleeps.push(ms);now+=ms;}});
 const clients=new ClientStore(),covers=new CoverJobs({identify,clock:()=>jobTime});
 const server=createMetadataServer({key,cert,titles:()=>null,clients,covers,coverStatus:async()=>'ready',limits,log:line=>lines.push(line)});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.closeAllConnections();server.close();clients.close();});
 const app=()=>{const made=new MetadataClient({config:{urls:['https://127.0.0.1:'+server.address().port],certificate:cert},sleep:async()=>{}});t.after(()=>made.close());return made;};
 // The server keeps a failed cover for ten minutes before the same image may be tried again.
 return {app,lines,ledger,sleeps,covers,clients,later:()=>{jobTime+=11*60000;}};
}

test('a cover is sent once, read, and its result goes only to an app that sent the image',async t=>{
 const hub=mockHub({poll:(count,id)=>count<3?{status:200,data:{id,state:count===1?'pending':'running'}}:{status:200,data:done(id)}});
 const {app,ledger,lines}=await start(t,hub),first=app(),second=app();
 const result=await first.identifyCover(png(1),'image/png');
 assert.deepEqual(result,{text:'FLOWER MAGAZINE March 2026',vision:{title:'Flower Magazine',issueLabel:'March 2026',confidence:0.92},codes:[],warnings:[]});
 assert.deepEqual(hub.seen,['GET /v1/image-profiles','GET /v1/worker-state','POST /v1/images','GET /v1/images/'+'a'.repeat(31)+'1','GET /v1/images/'+'a'.repeat(31)+'1','GET /v1/images/'+'a'.repeat(31)+'1']);
 // The same image again, from this app or another one that has the file too: no new request to the Hub.
 await first.identifyCover(png(1),'image/png');assert.deepEqual((await second.identifyCover(png(1),'image/png')).vision.title,'Flower Magazine');assert.equal(hub.posts(),1);
 // An app that never sent an image cannot ask for its result, with its own token or without one.
 const third=app(),token=await third.token(),id=Object.keys(ledger)[0];
 const sha=(await import('node:crypto')).createHash('sha256').update(png(1)).digest('hex');
 assert.equal((await third.request('/v1/covers/'+sha,{headers:{Authorization:'Bearer '+token}})).status,404);
 assert.equal((await third.request('/v1/covers/'+sha)).status,401);
 // Neither the Hub's key nor its job id leaves the server, and nothing was logged.
 const shown=JSON.stringify([result,lines,(await first.request('/v1/covers/'+sha,{headers:{Authorization:'Bearer '+first.identity.token}})).data]);
 assert.equal(shown.includes(hubKey),false);assert.equal(shown.includes(ledger[id].id),false);assert.equal(JSON.stringify(ledger).includes(hubKey),false);assert.deepEqual(lines,[]);
});

test('a busy Hub is asked again after the time it gave; a refused image is not sent twice',async t=>{
 const hub=mockHub({post:count=>count<3?{status:429,retryAfter:'7'}:{status:202}});
 const {app,sleeps}=await start(t,hub);
 assert.equal((await app().identifyCover(png(2),'image/png')).vision.title,'Flower Magazine');
 // Two refusals, each waited out for the seven seconds the Hub asked for, then the one accepted POST.
 assert.equal(hub.posts(),3);assert.deepEqual(sleeps.slice(0,2),[7000,7000]);
});

test('a Hub job that fails is reported as a failure and is not started again by itself',async t=>{
 const hub=mockHub({poll:(count,id)=>({status:200,data:{id,state:'error'}})});
 const {app,ledger}=await start(t,hub),client=app();
 await assert.rejects(client.identifyCover(png(3),'image/png'),{code:'cover_check_failed'});
 await assert.rejects(client.identifyCover(png(3),'image/png'),{code:'cover_check_failed'});
 assert.equal(hub.posts(),1);assert.equal(Object.values(ledger)[0].state,'error');
});

test('a POST that gets no answer is never sent a second time',async t=>{
 const hub=mockHub({post:()=>{throw Error('GPU Hub HTTPS request failed or timed out');}});
 const {app,ledger,later}=await start(t,hub),client=app();
 await assert.rejects(client.identifyCover(png(4),'image/png'),{code:'cover_check_failed'});
 assert.equal(Object.values(ledger)[0].state,'ambiguous');
 // Ten minutes on the server lets the image be tried again; the Hub client still refuses to POST.
 later();await assert.rejects(client.identifyCover(png(4),'image/png'),{code:'cover_check_failed'});
 later();await assert.rejects(app().identifyCover(png(4),'image/png'),{code:'cover_check_failed'});
 assert.equal(hub.posts(),1);
});

test('a cover still being read after five minutes keeps its job, and the next try only asks for the result',async t=>{
 let ready=false;
 const hub=mockHub({poll:(count,id)=>ready?{status:200,data:done(id)}:{status:200,data:{id,state:'running'}}});
 const {app,ledger,later}=await start(t,hub),client=app();
 await assert.rejects(client.identifyCover(png(5),'image/png'),{code:'cover_still_running'});
 const saved=Object.values(ledger)[0];assert.equal(saved.state,'pending');assert.match(saved.id,/^[a-f0-9]{32}$/);
 // Asked again at once, the app is told the same without the Hub being asked.
 const polls=hub.polls();await assert.rejects(client.identifyCover(png(5),'image/png'),{code:'cover_still_running'});assert.equal(hub.polls(),polls);
 ready=true;later();
 assert.equal((await client.identifyCover(png(5),'image/png')).vision.title,'Flower Magazine');
 assert.equal(hub.posts(),1);assert.equal(Object.values(ledger)[0].state,'done');
});

test('an image that is too large, too many pixels or not an image never reaches the Hub',async t=>{
 const hub=mockHub(),{app}=await start(t,hub),client=app();
 // Over 10 MiB is stopped in the app: the server would close the connection without reading it.
 await assert.rejects(client.identifyCover(Buffer.alloc(maximumCoverBytes+1),'image/png'),{code:'cover_image_invalid'});assert.equal(client.lastState().state,'unknown');
 await assert.rejects(client.identifyCover(png(6,6000,4001),'image/png'),{code:'cover_image_invalid'});
 await assert.rejects(client.identifyCover(Buffer.from('%PDF-1.7 not an image'),'image/png'),{code:'cover_image_invalid'});
 assert.equal((await client.identifyCover(png(6,6000,4000),'image/png')).vision.title,'Flower Magazine');
 assert.deepEqual(hub.seen.filter(line=>line.startsWith('POST')).length,1);
});

test('each app has its own number of covers a day, and all apps together have one',async t=>{
 const hub=mockHub(),{app,clients}=await start(t,hub,{limits:{coversPerClientPerDay:2,coversPerDay:3}}),first=app(),second=app();
 await first.identifyCover(png(10),'image/png');await first.identifyCover(png(11),'image/png');
 // The third new cover is refused at once, not waited on; one already read is still answered.
 const started=process.hrtime.bigint();
 await assert.rejects(first.identifyCover(png(12),'image/png'),{code:'cover_daily_limit'});
 assert.ok(Number(process.hrtime.bigint()-started)/1e6<2000);
 assert.equal((await first.identifyCover(png(10),'image/png')).vision.title,'Flower Magazine');
 // Another app has its own count, up to the total for the day.
 await second.identifyCover(png(13),'image/png');
 await assert.rejects(second.identifyCover(png(14),'image/png'),{code:'cover_daily_limit'});
 assert.equal(hub.posts(),3);assert.equal(clients.covers(Date.now()),3);
});
