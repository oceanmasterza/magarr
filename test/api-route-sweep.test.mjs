// Calls every address of the API on a real server whose features all fail, so that only the API layer decides what a
// caller sees: no request, however wrong, may end in a crash, a hang, a leaked failure text or an error without a code.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {createApi} from '../src/api.mjs';
import {apiRoutes,allowedMethods} from '../src/api-routes.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';
import {SessionStore} from '../src/sessions.mjs';
import {PasswordAuth} from '../src/password-auth.mjs';
import {ApiToken} from '../src/api-token.mjs';
import {JobStore} from '../src/jobs.mjs';
import {MagazineIdentity} from '../src/magazine-identity.mjs';

const token='route-sweep-token-'.repeat(3),json={'Content-Type':'application/json'};
const features=['metadataServer','coverRecognition','jobs','profiles','search','acquisition','monitors','manualImporter','publisherRefresh','connectionCheck','telegram','connect','rss','importLists','systemLog','libraryScan','delayProfiles','outboundProxy','metadataReconciliation','discoveryProviders','catalogueService','publicationDiscovery','addTitleSearch','publicationIssues','magazineIdentity','magazineMetadata','magazineAdd','magazineAddWorkflow','rootFolders','downloadProgress','taskCommands','acquisitionHistory','libraryReorganize','sourcePolicy','downloadClients','packs','metadataCache','directDownloads','directFeeds','ircDownloads','relayDownloads','opds','uiSettings','covers','updates'];
const secret='C:\\Users\\someone\\secret-folder\\api-key-0123456789';

// A feature of which every property exists and every call ends the way `how` says.
function feature(how,state){
 const stub=new Proxy(function(){},{get:(_,name)=>['then','toJSON'].includes(name)||typeof name==='symbol'?undefined:stub,apply:()=>state.armed?how():stub,has:()=>true});
 return stub;
}
async function fixture(run,{how=()=>{throw new TypeError('Cannot read '+secret);},settings={},options={}}={}){
 const state={armed:false,stopped:0},metadata=new MetadataStore(':memory:'),sessions=new SessionStore(':memory:');
 const server=createApi({...Object.fromEntries(features.map(name=>[name,feature(how,state)])),metadata,sessions,passwordAuth:new PasswordAuth(),tokenStore:new ApiToken(token),
  plugins:{status:()=>({relay:true,telegram:true}),enabled:()=>true,set:()=>how()},shutdown:()=>{state.stopped++;},restart:()=>{state.stopped++;},settings,token,...options});
 state.armed=true;
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=server.address().port,agent=new http.Agent({keepAlive:true,maxSockets:16});
 const call=(method,path,{headers={},body,auth=true}={})=>new Promise((resolve,reject)=>{
  const started=Date.now(),request=http.request({host:'127.0.0.1',port,method,path,agent,headers:{...(auth?{Authorization:'Bearer '+token}:{}),...headers,...(body===undefined?{}:{'Content-Length':Buffer.byteLength(body)})}},response=>{
   const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('error',reject);
   response.on('end',()=>{const text=Buffer.concat(chunks).toString('utf8');let value;try{value=JSON.parse(text);}catch{}resolve({method,path,status:response.statusCode,headers:response.headers,text,value,ms:Date.now()-started});});
  });
  request.setTimeout(5000,()=>request.destroy(new Error('No answer within 5 seconds: '+method+' '+path)));request.on('error',reject);request.end(body);
 });
 // One raw exchange, for requests no HTTP client would send.
 const raw=(text,{waitMs=3000}={})=>new Promise(resolve=>{
  const socket=net.connect(port,'127.0.0.1'),started=Date.now();let answer='';
  const done=how=>{socket.destroy();resolve({how,ms:Date.now()-started,answer,status:Number(/^HTTP\/1\.1 (\d+)/.exec(answer)?.[1]||0),body:answer.split('\r\n\r\n').slice(1).join('\r\n\r\n')});};
  socket.setTimeout(waitMs,()=>done('timeout'));socket.on('connect',()=>socket.write(text));socket.on('data',chunk=>{answer+=chunk;});socket.on('end',()=>done('closed'));socket.on('error',()=>done('error'));
 });
 try{await run({call,raw,server,state,port,sessions});}finally{agent.destroy();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));metadata.close();sessions.close();}
}
// What every answer of the API has in common, whatever was asked.
function wellFormed(answer){
 const where=answer.method+' '+answer.path.slice(0,90)+' -> '+answer.status+' '+answer.text.slice(0,120);
 assert.ok(answer.ms<2000,'slow: '+where);
 assert.equal(answer.headers['x-content-type-options'],'nosniff',where);
 assert.ok(answer.headers['cache-control'],'no Cache-Control: '+where);
 assert.ok(!answer.text.includes('secret-folder')&&!/\.mjs|node:|\bat [\w.<]+ \(|<html|<!doctype/i.test(answer.text),'leaks: '+where);
 if(answer.status>=400&&answer.method!=='HEAD'){
  assert.match(answer.headers['content-type']||'',/^application\/json; charset=utf-8$/,where);
  assert.equal(answer.headers['cache-control'],'no-store',where);
  assert.ok(typeof answer.value?.error==='string'&&/^[a-z0-9_]{2,60}$/.test(answer.value.error),'no error code: '+where);
 }
 if(answer.status===405)assert.equal(answer.headers.allow,allowedMethods(answer.path.split('?')[0].replace(/^\/magarr(?=\/)/,'')).join(', ')+', OPTIONS',where);
 if(answer.status===401)assert.equal(answer.headers['www-authenticate'],'Bearer',where);
 if(answer.status===500&&answer.method!=='HEAD')assert.deepEqual(answer.value,{error:'internal_error'},where);
 return answer;
}
const open=['/api/v1/auth/options','/api/v1/auth/setup','/api/v1/auth/login','/api/v1/auth/recovery/request','/api/v1/auth/recovery/complete'];
const stops=path=>['/api/v1/shutdown','/api/v1/system/restart'].includes(path);

test('every route answers a wrong, unsigned or malformed request properly while every feature behind it fails',()=>fixture(async({call,state})=>{
 let requests=0;const ask=async(...input)=>{requests++;return wellFormed(await call(...input));};
 for(const route of apiRoutes){
  const path=route.sample,allowed=allowedMethods(path);
  for(const method of ['GET','POST','PUT','PATCH','DELETE']){
   const withBody=method==='GET'?{}:{headers:json,body:'{}'};
   if(!allowed.includes(method)){assert.equal((await ask(method,path,withBody)).status,405,method+' '+path);continue;}
   if(!open.includes(path)){
    assert.equal((await ask(method,path,{...withBody,auth:false})).status,401,method+' '+path);
    assert.equal((await ask(method,path,{...withBody,auth:false,headers:{...withBody.headers,Authorization:'Bearer '+'0'.repeat(64)}})).status,401,method+' '+path);
   }
   if(method==='GET'){
    const got=await ask('GET',path),head=await ask('HEAD',path);
    assert.equal(head.status,got.status,'HEAD '+path);assert.equal(head.text,'','HEAD '+path);
    await ask('GET',path+'?page=abc&pageSize=1e999&limit=-1&after=x&id=..%5C..%5Cx&query=%00&kind=&cursor=%F0%9F%98%80&q='+'A'.repeat(2000));
    continue;
   }
   if(stops(path))continue;
   // A route that reads a body refuses one that is not JSON, not an object, or too large, before the feature is asked.
   const untyped=await ask(method,path,{body:'{}'});
   if(untyped.status===415){
    assert.equal(untyped.value.error,'json_required');
    for(const body of ['','{"a":','null','[]','"text"','1','['.repeat(5000)+']'.repeat(5000),'{"a":'.repeat(100)+'1'+'}'.repeat(100)]){const answer=await ask(method,path,{headers:json,body});assert.equal(answer.status,400,method+' '+path+' '+body.slice(0,12));assert.equal(answer.value.error,'invalid_json');}
    const large=await ask(method,path,{headers:{...json,'Content-Length':String(200*1024*1024)},body:undefined});
    assert.equal(large.status,413,method+' '+path);assert.equal(large.value.error,'body_too_large');
   }
   await ask(method,path,{headers:json,body:'{"id":"x","items":[],"confirmed":true,"expectedRevision":0,"issueIds":["x"],"parentId":"x","jobId":"x","issueId":"x","relativePath":"x"}'});
  }
  const options=await ask('OPTIONS',path);
  assert.equal(options.status,204,'OPTIONS '+path);assert.equal(options.headers.allow,allowed.join(', ')+', OPTIONS');assert.equal(options.text,'');
 }
 assert.equal(state.stopped,0);
 assert.equal((await ask('GET','/api/v1/status')).status,200);
 assert.ok(requests>1500,'requests: '+requests);
}));

test('a feature that fails in an unusual way is answered and takes nothing else down',async()=>{
 const circular={};circular.self=circular;
 const ways={
  'throws null':()=>{throw null;},'throws text':()=>{throw 'failed at '+secret;},'throws a number':()=>{throw 42;},
  'status out of range':()=>{throw Object.assign(Error('x'),{status:1000,code:'odd_status'});},'status as text':()=>{throw Object.assign(Error('x'),{status:'failed'});},
  'success status on a failure':()=>{throw Object.assign(Error('x'),{status:200,code:'odd_status'});},'redirect status on a failure':()=>{throw Object.assign(Error('x'),{status:302,code:'odd_status'});},
  'code that is not text':()=>{throw Object.assign(Error('x'),{status:409,code:{toString(){throw Error('no');}}});},'code with a line break':()=>{throw Object.assign(Error('x'),{status:409,code:'a\r\nSet-Cookie: x=1'});},
  'message that is not text':()=>{throw {message:{},stack:null};},'rejects':()=>Promise.reject(new RangeError('Maximum call stack size exceeded at '+secret)),
  'returns nothing':()=>undefined,'returns a value that cannot be written':()=>circular,'returns a big integer':()=>({count:1n}),
 };
 for(const [name,how] of Object.entries(ways))await fixture(async({call})=>{
  for(const [method,path,options] of [['GET','/api/v1/download-progress',{}],['POST','/api/v1/tasks/run',{headers:json,body:'{"id":"x"}'}],['PUT','/api/v1/connect',{headers:json,body:'{}'}]]){
   const answer=wellFormed(await call(method,path,options));
   if(name==='returns nothing'){assert.equal(answer.status,200,name);assert.deepEqual(answer.value,{},name);}
   else if(name.startsWith('code')){assert.equal(answer.status,409,name);assert.deepEqual(answer.value,{error:'request_failed'},name);}
   else{assert.equal(answer.status,500,name+' '+path);assert.deepEqual(answer.value,{error:'internal_error'},name);}
  }
  assert.equal(wellFormed(await call('GET','/api/v1/status')).status,200,name);
 },{how,options:{systemLog:undefined}});
});

test('a thing that is not there, and a value that is refused, are named in the answer',async()=>{
 const jobs=new JobStore(':memory:'),contacted=[];
 const magazineIdentity=new MagazineIdentity({fetcher:async address=>{contacted.push(address);throw Error('No network in a test');}});
 await fixture(async({call})=>{
  for(const [method,path] of [['GET','/api/v1/jobs/unknown-job/history'],['POST','/api/v1/jobs/unknown-job/retry'],['POST','/api/v1/jobs/unknown-job/fail']]){
   const answer=wellFormed(await call(method,path));assert.equal(answer.status,404,path);assert.deepEqual(answer.value,{error:'job_not_found'},path);
  }
  const unread=wellFormed(await call('POST','/api/v1/notifications/999999/read'));assert.equal(unread.status,404);assert.deepEqual(unread.value,{error:'notification_not_found'});
  assert.equal(wellFormed(await call('POST','/api/v1/notifications/0/read')).status,400);
  const cover=wellFormed(await call('GET','/api/v1/magazine-search/cover/unknown-cover'));assert.equal(cover.status,404);assert.deepEqual(cover.value,{error:'cover_unavailable'});
  // A lookup without its query is a refused request, not a failure of the lookup.
  for(const path of ['/api/v1/metadata-sources/identity','/api/v1/metadata-sources/identity?query=','/api/v1/metadata-sources/identity?other=1']){
   const answer=wellFormed(await call('GET',path));assert.equal(answer.status,400,path);assert.deepEqual(answer.value,{error:'invalid_identity_query'},path);
  }
  assert.deepEqual(contacted,[]);
  // The code callers know stays; the phrase of the module that refused the value comes with it.
  for(const path of ['/api/v1/changes?after=-1','/api/v1/changes?limit=0','/api/v1/changes?after=text','/api/v1/changes?limit=1e9']){
   const answer=wellFormed(await call('GET',path));assert.equal(answer.status,400,path);assert.deepEqual(answer.value,{error:'invalid_metadata',message:'Invalid change cursor'},path);
  }
 },{options:{jobs,magazineIdentity,addTitleSearch:{cover:async()=>null}}});
 // The code stays one a program can compare. A plain phrase of the module that refused goes along as the message; any other text is kept back.
 const refusals=[
  [Object.assign(Error('Recognition queue full'),{status:429}),429,{error:'request_failed',message:'Recognition queue full'}],
  [Object.assign(Error('Tags changed'),{status:409,code:'Tags changed; reload before saving'}),409,{error:'tags_changed_reload_before_saving',message:'Tags changed; reload before saving'}],
  [Object.assign(Error('Cannot open '+secret),{status:400}),400,{error:'request_failed'}],
  [Object.assign(new TypeError('Invalid value'),{status:400}),400,{error:'request_failed'}],
  [Error('Invalid path '+secret),400,{error:'invalid_metadata'}],
  [Error('Invalid delay profile'),400,{error:'invalid_metadata',message:'Invalid delay profile'}],
 ];
 for(const [failure,status,value] of refusals)await fixture(async({call})=>{
  const answer=wellFormed(await call('GET','/api/v1/download-progress'));assert.equal(answer.status,status,failure.message);assert.deepEqual(answer.value,value,failure.message);
 },{how:()=>{throw failure;}});
});
test('one feature that fails leaves the others working',()=>fixture(async({call})=>{
 assert.equal(wellFormed(await call('GET','/api/v1/rss')).status,500);
 assert.deepEqual((await call('GET','/api/v1/tasks')).value,{items:[]});
 assert.equal(wellFormed(await call('GET','/api/v1/publications')).status,200);
 assert.equal(wellFormed(await call('GET','/api/v1/tags')).status,200);
},{options:{taskCommands:{list:()=>({items:[]})}}}));

test('HEAD and OPTIONS behave like the method they describe',()=>fixture(async({call})=>{
 const get=await call('GET','/api/v1/status'),head=wellFormed(await call('HEAD','/api/v1/status'));
 assert.equal(head.status,200);assert.equal(head.text,'');assert.equal(head.headers['content-type'],get.headers['content-type']);assert.equal(head.headers['cache-control'],'no-store');
 assert.equal(wellFormed(await call('HEAD','/api/v1/nothing')).status,404);
 assert.equal(wellFormed(await call('HEAD','/api/v1/status',{auth:false})).status,401);
 assert.equal(wellFormed(await call('HEAD','/api/v1/tasks/run')).status,405);
 assert.equal((await call('HEAD','/')).status,200);
 const options=wellFormed(await call('OPTIONS','/api/v1/tags'));
 assert.equal(options.status,204);assert.equal(options.headers.allow,'GET, HEAD, PUT, OPTIONS');assert.equal(options.headers['access-control-allow-origin'],undefined);
 assert.equal(wellFormed(await call('OPTIONS','/api/v1/nothing')).status,404);
 assert.equal(wellFormed(await call('OPTIONS','/api/v1/tags',{auth:false})).status,401);
 // A page on another site gets no permission from a preflight.
 assert.equal(wellFormed(await call('OPTIONS','/api/v1/tags',{headers:{Origin:'https://other.example','Access-Control-Request-Method':'PUT'}})).status,403);
 for(const method of ['TRACE','CONNECT'].slice(0,1))assert.equal(wellFormed(await call(method,'/api/v1/status')).status,405);
 assert.deepEqual(wellFormed(await call('DELETE','/api/v1/ui-settings')).headers.allow,'GET, HEAD, PUT, OPTIONS');
 assert.equal(wellFormed(await call('POST','/api/v1/status',{headers:json,body:'{}'})).status,405);
 assert.equal(wellFormed(await call('GET','/api/v1/status/')).status,404);
 assert.equal(wellFormed(await call('GET','/api/v3/series')).status,404);
}));

test('a request the HTTP parser or the address parser refuses gets a JSON answer',()=>fixture(async({raw,port})=>{
 const host='Host: 127.0.0.1:'+port+'\r\nAuthorization: Bearer '+token+'\r\nConnection: close\r\n\r\n';
 const parsed=answer=>JSON.parse(answer.body.replace(/^[0-9a-f]+\r\n|\r\n0\r\n\r\n$/g,''));
 for(const target of ['//','http://[/api','*','/api/v1/status%zz?x=%','/api/v1/%00','\\\\server\\share','/../../../windows/win.ini','/api/v1/..%2f..%2fruntime%2fapi-token']){
  const answer=await raw('GET '+target+' HTTP/1.1\r\n'+host);
  assert.ok([400,404].includes(answer.status),target+' -> '+answer.answer.slice(0,80));
  assert.match(answer.answer,/Content-Type: application\/json/);
  assert.ok(['invalid_url','not_found','bad_request'].includes(parsed(answer).error),target);
 }
 assert.equal(parsed(await raw('GET // HTTP/1.1\r\n'+host)).error,'not_found');for(const target of ['http://[/api','*'])assert.equal(parsed(await raw('GET '+target+' HTTP/1.1\r\n'+host)).error,'invalid_url',target);
 assert.equal((await raw('GET http://127.0.0.1:'+port+'/api/v1/status HTTP/1.1\r\n'+host)).status,200);
 assert.equal((await raw('GET /api/v1/tags/../status HTTP/1.1\r\n'+host)).status,200);
 const garbage=await raw('\u0000\u0001 nonsense\r\n\r\n');
 assert.equal(garbage.status,400);assert.deepEqual(JSON.parse(garbage.body),{error:'bad_request'});assert.match(garbage.answer,/Connection: close/);
 const headers=await raw('GET /api/v1/status HTTP/1.1\r\nX-Long: '+'a'.repeat(20000)+'\r\n'+host);
 assert.equal(headers.status,431);assert.deepEqual(JSON.parse(headers.body),{error:'headers_too_large'});
 const method=await raw('BREW /api/v1/status HTTP/1.1\r\n'+host);
 assert.equal(method.status,400);assert.deepEqual(JSON.parse(method.body),{error:'bad_request'});
}));

test('request bodies: media type, size, nesting, a body that stops arriving and a caller that leaves',()=>fixture(async({call,raw,port,server})=>{
 const put=(headers,body)=>call('PUT','/api/v1/tags',{headers,body});
 for(const type of ['application/json','Application/JSON','application/json; charset=utf-8','application/json ; charset=UTF-8',' application/json'])assert.equal((await put({'Content-Type':type},'{"expectedRevision":-1,"items":[]}')).status,409,type);
 for(const type of ['text/plain','application/x-www-form-urlencoded','application/jsonx','application/ld+json','multipart/form-data; boundary=x'])assert.equal(wellFormed(await put({'Content-Type':type},'{}')).value.error,'json_required',type);
 // Too large by its own declaration is refused before a byte is read; too large without one, while it arrives.
 const head='PUT /api/v1/tags HTTP/1.1\r\nHost: 127.0.0.1:'+port+'\r\nAuthorization: Bearer '+token+'\r\nContent-Type: application/json\r\n';
 const declared=await raw(head+'Content-Length: 70000\r\n\r\n{"a":"');
 assert.equal(declared.status,413);assert.match(declared.answer,/Connection: close/);assert.ok(declared.ms<1000);
 const streamed=await raw(head+'Transfer-Encoding: chunked\r\n\r\n'+'1000\r\n'+'a'.repeat(4096)+'\r\n'.repeat(1)+('1000\r\n'+'a'.repeat(4096)+'\r\n').repeat(20));
 assert.equal(streamed.status,413);assert.match(streamed.answer,/body_too_large/);
 assert.equal(wellFormed(await put(json,JSON.stringify({a:'x'.repeat(70000)}))).status,413);
 // A caller still sending megabytes reads its refusal; the connection is not cut under it.
 const upload=JSON.stringify({a:'x'.repeat(5*1024*1024)});
 for(let round=0;round<3;round++){
  assert.equal(wellFormed(await put(json,upload)).value.error,'body_too_large');
  assert.equal(wellFormed(await put({'Content-Type':'text/plain'},upload)).value.error,'json_required');
  assert.equal(wellFormed(await call('PUT','/api/v1/tags',{headers:json,body:upload,auth:false})).value.error,'authentication_required');
  assert.equal(wellFormed(await call('POST','/api/v1/status',{headers:json,body:upload})).value.error,'method_not_allowed');
 }
 assert.equal((await call('GET','/api/v1/status')).status,200);
 // 64 levels are accepted, 65 are not: code that walks a value calls itself once per level.
 const nested=levels=>'{"a":'.repeat(levels-1)+'{}'+'}'.repeat(levels-1);
 assert.notEqual((await put(json,nested(64))).value.error,'invalid_json');
 assert.equal(wellFormed(await put(json,nested(65))).value.error,'invalid_json');
 assert.equal(wellFormed(await put(json,'{"a":'.repeat(9000)+'1'+'}'.repeat(9000))).value.error,'invalid_json');
 assert.equal(({}).polluted,undefined);
 await put(json,'{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"expectedRevision":0,"items":[]}');
 assert.equal(({}).polluted,undefined);
 // A body that stops arriving is answered with 408 and the connection ends; nothing waits for it for ever.
 server.bodyTimeoutMs=200;
 const stalled=await raw(head+'Content-Length: 50\r\n\r\n{"a":',{waitMs:4000});
 assert.equal(stalled.how,'closed');assert.equal(stalled.status,408);assert.match(stalled.answer,/"error":"body_timeout"/);assert.match(stalled.answer,/Connection: close/);assert.ok(stalled.ms<2000,String(stalled.ms));
 // A caller that leaves in the middle of its body is not an error of this server.
 const socket=net.connect(port,'127.0.0.1');await new Promise(resolve=>socket.on('connect',resolve));
 socket.write(head+'Content-Length: 50\r\n\r\n{"a":');await new Promise(resolve=>setTimeout(resolve,50));socket.destroy();await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal((await call('GET','/api/v1/status')).status,200);
}));

test('a caller that leaves mid-request is logged as debug, a failure of a feature as an error',async()=>{
 const logged=[],systemLog={record:(level,event,detail)=>{if(event==='api-error')logged.push(level+' '+detail.status);}};
 await fixture(async({call,port,server})=>{
  server.bodyTimeoutMs=5000;
  const socket=net.connect(port,'127.0.0.1');await new Promise(resolve=>socket.on('connect',resolve));
  socket.write('PUT /api/v1/tags HTTP/1.1\r\nHost: 127.0.0.1:'+port+'\r\nAuthorization: Bearer '+token+'\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{"a":');
  await new Promise(resolve=>setTimeout(resolve,50));socket.destroy();await new Promise(resolve=>setTimeout(resolve,100));
  assert.deepEqual(logged,['debug 500']);
  await call('GET','/api/v1/rss');await call('GET','/api/v1/nothing');
  assert.deepEqual(logged,['debug 500','error 500','debug 404']);
 },{options:{systemLog}});
});

test('under a URL base every answer keeps its shape and nothing is served outside the base',()=>fixture(async({call})=>{
 assert.equal(wellFormed(await call('GET','/magarr/api/v1/status')).status,200);
 const outside=wellFormed(await call('GET','/api/v1/status'));assert.equal(outside.status,404);assert.deepEqual(outside.value,{error:'not_found'});
 assert.equal(wellFormed(await call('GET','/magarrx/api/v1/status')).status,404);
 for(const path of ['/','/magarr']){const moved=await call('GET',path);assert.equal(moved.status,308);assert.equal(moved.headers.location,'/magarr/');assert.equal(moved.headers['cache-control'],'no-store');}
 assert.equal((await call('GET','/magarr/')).status,200);
 const wrong=wellFormed(await call('DELETE','/magarr/api/v1/status'));assert.equal(wrong.status,405);assert.equal(wrong.headers.allow,'GET, HEAD, OPTIONS');
 const options=await call('OPTIONS','/magarr/api/v1/tags');assert.equal(options.status,204);assert.equal(options.headers.allow,'GET, HEAD, PUT, OPTIONS');
 assert.equal(wellFormed(await call('HEAD','/magarr/api/v1/status')).status,200);
 assert.equal(wellFormed(await call('GET','/magarr/api/v1/status',{auth:false})).status,401);
 assert.equal(wellFormed(await call('GET','/magarr/api/v1/nothing')).status,404);
},{settings:{urlBase:'/magarr'}}));

test('the same requests many times at once are all answered',()=>fixture(async({call})=>{
 const batch=[];
 for(let index=0;index<40;index++)batch.push(call('GET','/api/v1/publications'),call('PUT','/api/v1/tags',{headers:json,body:'{"expectedRevision":0,"items":[]}'}),call('GET','/api/v1/rss'),call('POST','/api/v1/publications',{headers:json,body:'{"a":'}),call('GET','/api/v1/nothing'),call('DELETE','/api/v1/status'));
 const answers=(await Promise.all(batch)).map(wellFormed);
 const count=status=>answers.filter(answer=>answer.status===status).length;
 assert.equal(count(500),40);assert.equal(count(400),40);assert.equal(count(404),40);assert.equal(count(405),40);
 // Exactly one of the identical saves wins; the others are told the revision moved on.
 assert.equal(answers.filter(answer=>answer.path==='/api/v1/tags'&&answer.status===200).length,1);
 assert.equal(count(409),39);assert.equal(count(200),41);
}));
