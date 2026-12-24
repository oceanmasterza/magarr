import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {JobStore} from '../src/jobs.mjs';
import {Connect,connectTriggers,deliveryFailure,maximumAttempts,retryDelay} from '../src/connect.mjs';
import {systemHealth} from '../src/system-health.mjs';

// A real receiver on this computer. Deliveries reach it over a socket, so a slow or closed port behaves as it would in use.
async function receiver(handler){
 const requests=[],server=http.createServer((req,res)=>{let body='';req.on('data',chunk=>{body+=chunk;});req.on('end',()=>{const seen={path:req.url,headers:req.headers,body:body?JSON.parse(body):null};requests.push(seen);handler(seen,res);});});
 for(let port=19534;;port++)try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve();});});break;}catch(error){if(port>=19549)throw error;}
 return {requests,port:server.address().port,close:()=>new Promise(resolve=>{server.closeAllConnections?.();server.close(resolve);})};
}
// Sends what would go to https://<host>/<path> to the local receiver instead; the request itself is built by the real code.
const toReceiver=(port,timeoutMs=400)=>({requestFn:http.request,transport:(value,{headers,signal,requestFn})=>new Promise((resolve,reject)=>{
 const target=new URL(value),outgoing=requestFn(new URL('http://127.0.0.1:'+port+target.pathname+target.search),{headers:{...headers,'X-Original-Host':target.host},signal},resolve);
 outgoing.setTimeout(timeoutMs,()=>outgoing.destroy(Error('notification_timeout')));outgoing.on('error',reject);
})});
const hook=(id,extra={})=>({id,name:'Hook '+id,url:'https://'+id+'.hooks.test/private-path-token',enabled:true,events:['imported','failed'],...extra});
const closedPort=async()=>{const probe=http.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));return port;};

test('a delivery reaches a real receiver with the trigger, the title and nothing private',async()=>{
 const jobs=new JobStore(':memory:'),inbox=await receiver((seen,res)=>{res.writeHead(204);res.end();});
 const connect=new Connect({db:jobs.db,instanceName:'Reading room',transportOptions:toReceiver(inbox.port)});
 try{
  await connect.save({expectedRevision:0,items:[hook('a',{events:['downloading','imported']})]});
  jobs.save({id:'job-1',state:'downloading',title:'The Example Weekly 2026-12-19',apiKey:'never-send',import:{source:'C:\\private\\path.pdf'}});
  await connect.tick();jobs.save({id:'job-1',state:'imported',title:'The Example Weekly 2026-12-19'});await connect.tick();
  assert.equal(inbox.requests.length,2);
  const [grab,imported]=inbox.requests;
  assert.equal(grab.path,'/private-path-token');assert.equal(grab.headers['x-original-host'],'a.hooks.test');assert.equal(grab.headers['x-magarr-event'],'downloading');assert.equal(grab.headers['idempotency-key'],'a:1');
  assert.deepEqual(Object.keys(grab.body).sort(),['application','at','event','heading','id','instanceName','schemaVersion','title']);
  assert.equal(grab.body.event,'downloading');assert.equal(grab.body.heading,'Grabbed');assert.equal(grab.body.title,'The Example Weekly 2026-12-19');assert.equal(grab.body.instanceName,'Reading room');
  assert.equal(imported.body.event,'imported');assert.equal(imported.body.heading,'Imported');
  for(const seen of inbox.requests)assert.doesNotMatch(JSON.stringify(seen.body),/never-send|private\\\\path/);
  const state=connect.status();
  assert.doesNotMatch(JSON.stringify(state),/private-path-token/);
  assert.deepEqual(state.deliveries.map(row=>[row.name,row.event,row.status,row.attempts,row.reason]),[['Hook a','imported','sent',1,null],['Hook a','downloading','sent',1,null]]);
 }finally{await connect.stop();await inbox.close();jobs.close();}
});

test('a receiver that never answers delays neither the other connections nor the download that caused the notification',async()=>{
 const jobs=new JobStore(':memory:'),silent=await receiver(()=>{}),healthy=await receiver((seen,res)=>{res.writeHead(200);res.end('ok');});
 const routes={'slow.hooks.test':silent.port,'good.hooks.test':healthy.port};
 const transport=(value,options)=>toReceiver(routes[new URL(value).host],600).transport(value,options);
 const connect=new Connect({db:jobs.db,transportOptions:{requestFn:http.request,transport}});
 try{
  await connect.save({expectedRevision:0,items:[hook('slow'),hook('good')]});
  const started=Date.now();jobs.save({id:'job-1',state:'imported',title:'Issue 1'});const round=connect.tick();
  // The import is saved while the notification round is still waiting for the silent receiver.
  const savedAt=Date.now();jobs.save({id:'job-2',state:'imported',title:'Issue 2'});assert.ok(Date.now()-savedAt<200,'saving a job waited for a webhook');
  for(let waited=0;healthy.requests.length<1&&waited<550;waited+=10)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(healthy.requests.length,1,'the healthy receiver was not served while the silent one hung');assert.ok(Date.now()-started<550);
  await round;assert.ok(Date.now()-started<3000,'one silent receiver held the round for '+(Date.now()-started)+' ms');
  const rows=connect.status().deliveries;
  assert.deepEqual(rows.find(row=>row.hook_id==='slow'&&row.title==='Issue 1'),{hook_id:'slow',event_id:1,status:'retry',attempts:1,updated_at:rows.find(row=>row.hook_id==='slow').updated_at,next_at:rows.find(row=>row.hook_id==='slow').next_at,reason:'timeout',http_status:null,name:'Hook slow',event:'imported',title:'Issue 1'});
  assert.equal(rows.find(row=>row.hook_id==='good').status,'sent');
  // The next round sends the second issue to both; the first is not tried again before its wait is over.
  await connect.tick();assert.equal(healthy.requests.length,2);assert.deepEqual(silent.requests.map(seen=>seen.body.title),['Issue 1','Issue 2']);
 }finally{await connect.stop();await silent.close();await healthy.close();jobs.close();}
});

test('a closed port is retried with growing waits, shown with its reason, and given up after the last attempt',async()=>{
 const jobs=new JobStore(':memory:'),port=await closedPort();let now=1_800_000_000_000;
 const connect=new Connect({db:jobs.db,clock:()=>now,transportOptions:toReceiver(port)});
 try{
  await connect.save({expectedRevision:0,items:[hook('dead')]});jobs.save({id:'job-1',state:'failed',title:'Issue 1'});
  const waits=[];
  for(let attempt=1;attempt<=maximumAttempts;attempt++){
   await connect.tick();const row=connect.status().deliveries[0];
   assert.equal(row.attempts,attempt);assert.equal(row.reason,'refused');assert.equal(row.status,attempt<maximumAttempts?'retry':'failed');
   if(attempt<maximumAttempts){waits.push((row.next_at-now)/60000);now=row.next_at-1;await connect.tick();assert.equal(connect.status().deliveries[0].attempts,attempt,'retried before the wait was over');now+=1;}
  }
  assert.deepEqual(waits,[1,2,4,8,16,32,60]);assert.equal(retryDelay(20),3600000);
  assert.equal(connect.status().deliveries[0].next_at,null);
  assert.deepEqual(connect.failing(),[{id:'dead',name:'Hook dead',failed:1}]);
  assert.deepEqual(systemHealth({profileCount:1,failingConnections:connect.failing()}).items.map(item=>[item.id,item.severity,item.message,item.target]),[['connections','warning','Notifications unavailable due to failures: Hook dead','#settings/connect']]);
  now+=7200000;await connect.tick();assert.equal(connect.status().deliveries[0].attempts,maximumAttempts);
  now+=86400000;assert.deepEqual(connect.failing(),[]);
 }finally{await connect.stop();jobs.close();}
});

test('Test tells the real reason, for a saved connection and for one still being edited',async()=>{
 const jobs=new JobStore(':memory:');let status=500,now=0;const inbox=await receiver((seen,res)=>{res.writeHead(status);res.end('provider says: bad token secret-body');});
 const connect=new Connect({db:jobs.db,clock:()=>now,tags:{get:()=>({items:[]})},transportOptions:toReceiver(inbox.port,300)});
 try{
  await connect.save({expectedRevision:0,items:[hook('a',{provider:'gotify',url:'https://push.hooks.test/base',token:'saved-gotify-token'})]});
  assert.deepEqual(await connect.test({id:'a'}),{passed:false,error:'webhook_delivery_failed',reason:'http_status',status:500});
  now+=2001;status=401;assert.deepEqual(await connect.test('a'),{passed:false,error:'webhook_delivery_failed',reason:'http_status',status:401});
  now+=2001;status=204;assert.deepEqual(await connect.test({id:'a'}),{passed:true});
  assert.equal(inbox.requests.at(-1).body.title,'Magarr: Test');assert.equal(inbox.requests.at(-1).path,'/base/message');
  // The connection in the window: a changed address is used, a blank token means the saved one, nothing is saved.
  now+=2001;const edited={...connect.status().items[0],url:'https://other.hooks.test/second'};
  assert.deepEqual(await connect.test({item:edited}),{passed:true});assert.equal(inbox.requests.at(-1).path,'/second/message');assert.equal(inbox.requests.at(-1).headers['x-gotify-key'],'saved-gotify-token');
  assert.equal(connect.status().revision,1);assert.equal(connect.status().items[0].endpointHost,'push.hooks.test');
  now+=2001;assert.deepEqual(await connect.test({item:{id:'new-one',name:'New',provider:'webhook',url:'https://new.hooks.test/x',enabled:false,events:['imported'],tagIds:[]}}),{passed:true});
  // A draft that cannot be saved is refused before anything is sent, and does not use up the wait between tests.
  now+=2001;const sent=inbox.requests.length;
  await assert.rejects(connect.test({item:{...edited,url:'http://plain.hooks.test'}}),{status:400,code:'invalid_connect_url'});
  await assert.rejects(connect.test({item:{...edited,name:' '}}),{status:400,code:'invalid_connect_name'});
  await assert.rejects(connect.test({item:{...edited,events:[]}}),{status:400,code:'invalid_connect_events'});
  await assert.rejects(connect.test({item:{...edited,clearToken:true}}),{status:400,code:'invalid_connect_provider'});
  await assert.rejects(connect.test({id:'missing'}),{status:400});await assert.rejects(connect.test(undefined),{status:400});await assert.rejects(connect.test({item:'text'}),{status:400});
  assert.equal(inbox.requests.length,sent);
  assert.deepEqual(await connect.test({id:'a'}),{passed:true});
  await assert.rejects(connect.test({id:'a'}),{status:429,code:'webhook_test_rate_limited'});
 }finally{await connect.stop();await inbox.close();jobs.close();}
});

test('the built-in transport names a blocked address and an unknown host without contacting anything',async()=>{
 const jobs=new JobStore(':memory:');let now=0;const connect=new Connect({db:jobs.db,clock:()=>now});
 try{
  await connect.save({expectedRevision:0,items:[hook('lan',{url:'https://10.11.12.13/hook'}),hook('loop',{url:'https://127.0.0.1:19534/hook',allowPrivateNetwork:true})]});
  assert.deepEqual(await connect.test({id:'lan'}),{passed:false,error:'webhook_delivery_failed',reason:'address_blocked'});
  now+=2001;assert.deepEqual(await connect.test({id:'loop'}),{passed:false,error:'webhook_delivery_failed',reason:'address_blocked'});
 }finally{await connect.stop();jobs.close();}
 for(const [error,expected] of [[Object.assign(Error('x'),{code:'ENOTFOUND'}),{reason:'dns'}],[Object.assign(Error('x'),{code:'ECONNREFUSED'}),{reason:'refused'}],[Object.assign(Error('x'),{code:'CERT_HAS_EXPIRED'}),{reason:'tls'}],[Object.assign(Error('x'),{code:'DEPTH_ZERO_SELF_SIGNED_CERT'}),{reason:'tls'}],[Error('notification_redirect_blocked'),{reason:'redirect'}],[Error('notification_payload_too_large'),{reason:'payload_too_large'}],[Object.assign(Error('fetch failed'),{cause:Object.assign(Error('y'),{code:'ECONNRESET'})}),{reason:'connection_lost'}],[Object.assign(Error('The operation timed out'),{name:'TimeoutError'}),{reason:'timeout'}],[Object.assign(Error('notification_delivery_failed'),{statusCode:503}),{reason:'http_status',status:503}],[Error('https://user:secret@host/path failed'),{reason:'failed'}],[null,{reason:'failed'}]])
  assert.deepEqual(deliveryFailure(error),expected);
});

test('many notifications at once are sent in rounds, in order, and each only once',async()=>{
 const jobs=new JobStore(':memory:'),inbox=await receiver((seen,res)=>{res.writeHead(204);res.end();});
 const connect=new Connect({db:jobs.db,transportOptions:toReceiver(inbox.port)});
 try{
  await connect.save({expectedRevision:0,items:[hook('a')]});
  for(let index=1;index<=60;index++)jobs.save({id:'job-'+index,state:'imported',title:'Issue '+index});
  await connect.tick();assert.equal(inbox.requests.length,25);await connect.tick();assert.equal(inbox.requests.length,50);await connect.tick();await connect.tick();assert.equal(inbox.requests.length,60);
  assert.deepEqual(inbox.requests.map(seen=>seen.body.title),Array.from({length:60},(_,index)=>'Issue '+(index+1)));
  assert.equal(new Set(inbox.requests.map(seen=>seen.headers['idempotency-key'])).size,60);
 }finally{await connect.stop();await inbox.close();jobs.close();}
});

test('saving one connection leaves what is waiting for the others; a changed one starts afresh',async()=>{
 const jobs=new JobStore(':memory:');let now=1_800_000_000_000,up=false;const inbox=await receiver((seen,res)=>{res.writeHead(up?204:503);res.end();});
 const connect=new Connect({db:jobs.db,clock:()=>now,transportOptions:toReceiver(inbox.port)});
 try{
  await connect.save({expectedRevision:0,items:[hook('kept'),hook('changed')]});
  jobs.save({id:'job-1',state:'imported',title:'Issue 1'});await connect.tick();
  assert.deepEqual(connect.status().deliveries.map(row=>[row.hook_id,row.status,row.http_status]).sort(),[['changed','retry',503],['kept','retry',503]]);
  // An event that was not picked up yet, then a save: add a third connection, rename the first, repoint the second.
  jobs.save({id:'job-2',state:'imported',title:'Issue 2'});
  const items=connect.status().items;
  await connect.save({expectedRevision:1,items:[{...items[0],name:'Renamed'},{...items[1],url:'https://elsewhere.hooks.test/new'},hook('added')]});
  up=true;now+=3600000;inbox.requests.length=0;await connect.tick();
  const got=inbox.requests.map(seen=>seen.headers['x-original-host']+' '+seen.body.title).sort();
  assert.deepEqual(got,['kept.hooks.test Issue 1','kept.hooks.test Issue 2']);
  assert.deepEqual(connect.status().deliveries.filter(row=>row.hook_id==='changed').map(row=>row.status),['cancelled']);
  jobs.save({id:'job-3',state:'imported',title:'Issue 3'});inbox.requests.length=0;await connect.tick();
  assert.deepEqual(inbox.requests.map(seen=>seen.headers['x-original-host']).sort(),['added.hooks.test','elsewhere.hooks.test','kept.hooks.test']);
  // A removed connection takes its queue with it.
  up=false;jobs.save({id:'job-4',state:'imported',title:'Issue 4'});now+=1;await connect.tick();
  await connect.save({expectedRevision:2,items:connect.status().items.filter(item=>item.id!=='added')});
  assert.equal(connect.status().deliveries.find(row=>row.hook_id==='added'&&row.title==='Issue 4').status,'cancelled');
 }finally{await connect.stop();await inbox.close();jobs.close();}
});

test('an upgrade has its own trigger, and older connections keep being told about upgrades',async()=>{
 const jobs=new JobStore(':memory:'),inbox=await receiver((seen,res)=>{res.writeHead(204);res.end();});
 const connect=new Connect({db:jobs.db,transportOptions:toReceiver(inbox.port)});
 try{
  await connect.save({expectedRevision:0,items:[hook('imports',{events:['imported']}),hook('upgrades',{events:['upgraded']})]});
  jobs.save({id:'first',state:'imported',title:'First copy'});jobs.save({id:'better',state:'imported',title:'Better copy',upgrade:{from:'first'}});await connect.tick();
  assert.deepEqual(inbox.requests.map(seen=>[seen.headers['x-original-host'],seen.body.event,seen.body.heading,seen.body.title]).sort(),[['imports.hooks.test','imported','Imported','First copy'],['upgrades.hooks.test','upgraded','Upgraded','Better copy']]);
  assert.deepEqual(connect.status().triggers.map(trigger=>trigger.label),['On Grab','On Import','On Upgrade','On Download Failure','On Manual Interaction Required','On Import Review Required','On Health Issue','On Health Restored','On Application Update']);
  assert.deepEqual(connect.status().events,connectTriggers.map(trigger=>trigger.id));
 }finally{await connect.stop();await inbox.close();jobs.close();}
 const older=new JobStore(':memory:');
 try{const reopened=new Connect({db:older.db,record:{revision:4,items:[hook('old',{events:['imported','failed'],startAfter:0}),hook('grabs',{events:['downloading']})]}});
  assert.deepEqual(reopened.status().items.map(item=>item.events),[['imported','failed','upgraded'],['downloading']]);
 }finally{older.close();}
});

test('health issues, their end and an update are told once each, whatever tags a connection has',async()=>{
 const jobs=new JobStore(':memory:'),inbox=await receiver((seen,res)=>{res.writeHead(204);res.end();});let now=1_800_000_000_000,items=[{id:'root:1',severity:'error',message:'Library is unavailable.'}];
 const options={db:jobs.db,clock:()=>now,tags:{get:()=>({items:[{id:'tag-news',publicationIds:[]}]})},metadata:{get:()=>null},health:async()=>({items}),transportOptions:toReceiver(inbox.port)};
 const connect=new Connect({...options,version:'0.1.0'});
 try{
  connect.start();
  await connect.save({expectedRevision:0,items:[hook('ops',{events:['health-issue','health-restored','application-update'],tagIds:['tag-news']}),hook('reader',{events:['imported']})]});
  // The first look records what is there and tells nobody.
  now+=60000;await connect.tick();assert.equal(inbox.requests.length,0);
  items=[...items,{id:'acquisitions',severity:'warning',message:'2 acquisitions require attention.'},{id:'note',severity:'info',message:'Not a problem.'}];
  now+=60000;await connect.tick();assert.equal(inbox.requests.length,0,'health was read again before five minutes had passed');
  now+=300000;await connect.tick();
  assert.deepEqual(inbox.requests.map(seen=>[seen.headers['x-original-host'],seen.body.event,seen.body.heading,seen.body.title]),[['ops.hooks.test','health-issue','Health issue','2 acquisitions require attention.']]);
  // The same problem with another count is still the same problem.
  items=[items[0],{id:'acquisitions',severity:'warning',message:'3 acquisitions require attention.'}];now+=300000;await connect.tick();assert.equal(inbox.requests.length,1);
  items=[items[1]];now+=300000;await connect.tick();
  assert.deepEqual(inbox.requests.slice(1).map(seen=>[seen.body.event,seen.body.title]),[['health-restored','Library is unavailable.']]);
  // A health check that fails says nothing about the problems.
  options.health=async()=>{throw Error('unavailable');};connect.health=options.health;now+=300000;await connect.tick();assert.equal(inbox.requests.length,2);
 }finally{await connect.stop();}
 // The next start runs a newer version.
 const updated=new Connect({...options,record:connect.record,version:'0.2.0',health:null});
 try{updated.start();await updated.tick();
  assert.deepEqual(inbox.requests.slice(2).map(seen=>[seen.body.event,seen.body.heading,seen.body.title]),[['application-update','Application updated','Magarr was updated from 0.1.0 to 0.2.0.']]);
  await updated.stop();updated.start();await updated.tick();assert.equal(inbox.requests.length,3);
 }finally{await updated.stop();await inbox.close();jobs.close();}
});

test('finished deliveries and old events are removed after thirty days; waiting ones stay',async()=>{
 const jobs=new JobStore(':memory:');let now=1_800_000_000_000,fail=false;const connect=new Connect({db:jobs.db,clock:()=>now,fetcher:async()=>new Response(null,{status:fail?500:204})});
 try{
  await connect.save({expectedRevision:0,items:[hook('a')]});jobs.save({id:'job-1',state:'imported',title:'Old'});await connect.tick();
  fail=true;jobs.save({id:'job-2',state:'imported',title:'Waiting'});now+=1000;await connect.tick();connect.note('health-issue','Old event');
  assert.equal(connect.status().deliveries.length,2);
  now+=31*86400000;fail=false;connect.record.items[0].enabled=false;await connect.tick();
  assert.deepEqual(connect.status().deliveries.map(row=>[row.title,row.status]),[['Waiting','retry']]);
 }finally{await connect.stop();jobs.close();}
});

test('refused connection settings are named and nothing is saved',async()=>{
 const jobs=new JobStore(':memory:');let persisted=0;const connect=new Connect({db:jobs.db,persist:async()=>{persisted++;},tags:{get:()=>({items:[{id:'tag-a',publicationIds:[]}]})}});
 try{
  const base=hook('a');
  for(const [item,code] of [[{...base,name:''},'invalid_connect_name'],[{...base,name:'x'.repeat(101)},'invalid_connect_name'],[{...base,name:5},'invalid_connect_name'],[{...base,events:[]},'invalid_connect_events'],[{...base,events:['nope']},'invalid_connect_events'],[{...base,events:'imported'},'invalid_connect_events'],[{...base,url:'http://plain.test'},'invalid_connect_url'],[{...base,url:''},'invalid_connect_url'],[{...base,url:'https://u:p@host.test'},'invalid_connect_url'],[{...base,url:'javascript:alert(1)'},'invalid_connect_url'],[{...base,url:'https://'+'a'.repeat(2050)+'.test'},'invalid_connect_url'],[{...base,tagIds:['tag-missing']},'invalid_connect_tags'],[{...base,tagIds:[{}]},'invalid_connect_tags'],[{...base,provider:'pager'},'invalid_connect_provider'],[{...base,provider:'gotify'},'invalid_connect_provider'],[{...base,provider:'ntfy',topic:'../x'},'invalid_connect_provider'],[{...base,enabled:'yes'},'invalid_connect_settings'],[{...base,id:'bad id'},'invalid_connect_settings'],[{...base,extra:1},'invalid_connect_settings'],['text','invalid_connect_settings'],[null,'invalid_connect_settings']])
   await assert.rejects(connect.save({expectedRevision:0,items:[item]}),error=>{assert.equal(error.status,400);assert.equal(error.code,code,JSON.stringify(item)?.slice(0,80));return true;});
  await assert.rejects(connect.save({expectedRevision:0,items:Array.from({length:11},(_,index)=>hook('h'+index))}),{status:400,code:'connect_limit'});
  await assert.rejects(connect.save({expectedRevision:0,items:[base,base]}),{status:400,code:'invalid_connect_settings'});
  for(const input of [undefined,null,[],'text',{expectedRevision:0},{expectedRevision:0,items:'x'}])await assert.rejects(connect.save(input),{status:400});
  await assert.rejects(connect.save({expectedRevision:9,items:[base]}),{status:409,code:'revision_conflict'});
  assert.equal(persisted,0);assert.equal(connect.status().items.length,0);
 }finally{jobs.close();}
});
