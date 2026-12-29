// The scheduled check of download clients, indexers and Prowlarr. Everything it talks to is a fake HTTP
// server on 127.0.0.1 (ten ports that Windows hands out as free), or a port nothing listens on.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {ConnectionChecks,checkIntervalMs} from '../src/connection-checks.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {IndexerRegistry} from '../src/indexer-registry.mjs';
import {SourceHealth} from '../src/source-health.mjs';
import {systemHealth,failingSources} from '../src/system-health.mjs';
import {TaskCommands} from '../src/task-commands.mjs';
import {QbitClient} from '../src/clients.mjs';
import {SabClient} from '../src/usenet.mjs';

const minute=60000,hour=60*minute,start=1000*hour;
// Free ports chosen by the system: a fixed number can already be taken by another test that runs beside this one.
const freePort=()=>new Promise((resolve,reject)=>{const probe=http.createServer();probe.once('error',reject);probe.listen(0,'127.0.0.1',()=>{const {port}=probe.address();probe.close(()=>resolve(port));});});
const P=[];while(P.length<10){const port=await freePort();if(!P.includes(port))P.push(port);}
const listen=(port,handler)=>new Promise((resolve,reject)=>{const server=http.createServer(handler);server.once('error',reject);server.listen(port,'127.0.0.1',()=>resolve(server));});
const close=server=>new Promise(resolve=>{server.closeAllConnections?.();server.close(resolve);});
const factories={qbittorrent:config=>new QbitClient(config),sabnzbd:config=>new SabClient(config)};
const client=(id,name,port,extra={})=>({id,name,type:'qbittorrent',baseUrl:'http://127.0.0.1:'+port,enabled:true,priority:1,tagIds:[],...extra});
const feed='<?xml version="1.0"?><rss version="2.0"><channel><title>mock</title></channel></rss>';
const report=({clients,health,indexers})=>systemHealth({profileCount:1,clients:clients?.status().items||[],failingClients:failingSources({health:health.clients,prefix:'client:',names:Object.fromEntries((clients?.status().items||[]).map(item=>[item.id,item.name]))}),failingIndexers:failingSources({health:health.indexers,prefix:'indexer:',names:{...indexers?.names(),prowlarr:'Prowlarr'}})});
// Stub registries for the timing tests: what is asked, and when, without any network.
function stubs({clients=[],indexers=[],answer=()=>({ok:true})}){
 const asked=[],health={clients:new SourceHealth({clock:()=>stubs.now}),indexers:new SourceHealth({clock:()=>stubs.now,waitSeconds:[0,60,300,900,1800,3600]})};
 const record=(store,prefix)=>async id=>{asked.push(prefix+id+'@'+Math.round((stubs.now-start)/minute));const result=await answer(prefix+id);if(result.ok)store.succeeded(prefix+id);else store.failed(prefix+id,result);return {id,...result};};
 const downloadClients={revision:1,status(){return {revision:this.revision,items:clients};},check:record(health.clients,'client:')};
 const indexerRegistry={revision:1,status(){return {revision:this.revision,items:indexers};},check:record(health.indexers,'indexer:')};
 return {asked,health,downloadClients,indexerRegistry};
}
// Runs the timer as start() does, once a minute, for the given time.
async function run(checks,minutes){for(let n=0;n<minutes;n++){if(checks.anyDue())await checks.tick({due:true});stubs.now+=minute;}}

test('a download client that is not running is named after two checks in a row, and the message goes when it answers',async()=>{
 let now=1_000_000;const health={clients:new SourceHealth({clock:()=>now}),indexers:new SourceHealth({clock:()=>now})};
 const clients=new ClientRegistry({jobs:{all:()=>[]},health:health.clients,factories});
 await clients.save({expectedRevision:0,items:[client('qb','qBittorrent',P[0]),client('off','Switched off',P[1],{enabled:false})]});
 const checks=new ConnectionChecks({downloadClients:clients,health,clock:()=>now,timeoutMs:{client:3000}});
 // Nothing is downloading and nothing listens on the port: only the scheduled check can notice.
 assert.deepEqual(await checks.tick({due:true}),{checked:1,failed:1});
 assert.equal(report({clients,health}).status,'healthy','one failed check is not shown');
 assert.equal(checks.anyDue(),false);now+=minute;assert.equal(checks.anyDue(),true,'a failure is asked again a minute later');
 assert.deepEqual(await checks.tick({due:true}),{checked:1,failed:1});
 const down=report({clients,health});
 assert.deepEqual(down.items.map(item=>[item.id,item.severity,item.message,item.target]),[['client:qb','error','Download client qBittorrent is unavailable. It did not answer. Check the address and port, and that it is running.','#settings/clients']]);
 assert.equal(health.clients.get('client:off'),null,'a client that is switched off is not asked');
 // The client is started.
 const server=await listen(P[0],(req,res)=>{res.end(req.url.startsWith('/api/v2/app/version')?'v5.0.4':'');});
 try{
  now+=minute;assert.equal(checks.anyDue(),false,'while it is down it is asked every five minutes');
  now+=4*minute;assert.deepEqual(await checks.tick({due:true}),{checked:1,failed:0});
  assert.equal(report({clients,health}).status,'healthy');assert.equal(health.clients.list().length,0);
 }finally{await close(server);}
});

test('a client that does not answer in time is a failed check, and the other checks are not held up',async()=>{
 const open=[];const slow=await listen(P[2],(req,res)=>{open.push(res);}),fast=await listen(P[3],(req,res)=>{res.end('v5.0.4');});
 try{
  const health={clients:new SourceHealth(),indexers:new SourceHealth()};
  const clients=new ClientRegistry({jobs:{all:()=>[]},health:health.clients,factories});
  await clients.save({expectedRevision:0,items:[client('slow','Slow',P[2]),client('fast','Fast',P[3])]});
  const checks=new ConnectionChecks({downloadClients:clients,health,timeoutMs:{client:300}});
  const started=Date.now(),result=await checks.tick();
  assert.deepEqual(result,{checked:2,failed:1});assert.ok(Date.now()-started<2500,'took '+(Date.now()-started)+' ms');
  assert.deepEqual([health.clients.get('client:slow').reason,health.clients.get('client:slow').detail],['unreachable','timeout']);assert.equal(health.clients.get('client:fast'),null);
  assert.ok(health.clients.answeredAt('client:fast')>=started);
 }finally{for(const res of open)res.destroy();await close(slow);await close(fast);}
});

test('a refused password is tried once per check and then an hour, three, six, twelve and twenty-four hours apart',async()=>{
 let logins=0;const server=await listen(P[4],(req,res)=>{if(req.url.startsWith('/api/v2/auth/login')){logins++;res.end('Fails.');}else{res.statusCode=403;res.end();}});
 try{
  let now=50_000_000;const health={clients:new SourceHealth({clock:()=>now}),indexers:new SourceHealth({clock:()=>now})};
  const clients=new ClientRegistry({jobs:{all:()=>[]},health:health.clients,factories});
  await clients.save({expectedRevision:0,items:[client('qb','qBittorrent',P[4],{username:'admin',password:'wrong-for-this-test'})]});
  const checks=new ConnectionChecks({downloadClients:clients,health,clock:()=>now});
  const at=[];
  for(let n=0;n<72*60;n++){if(checks.anyDue()){const before=logins;await checks.tick({due:true});assert.equal(logins,before+1,'one sign-in per check');at.push(n);}now+=minute;}
  assert.deepEqual(at,[0,1,61,241,601,1321,2761,4201],'minutes after the start');
  assert.equal(report({clients,health}).items[0].message,'Download client qBittorrent is unavailable. It refused the username, password or API key.');
  // Saving the client's settings asks it again at once, back-off or not.
  const saved=clients.status();await clients.save({expectedRevision:saved.revision,items:[client('qb','qBittorrent',P[4],{username:'admin',password:'another-wrong-one'})]});
  assert.equal(checks.anyDue(),true);await checks.tick({due:true});assert.equal(logins,at.length+1);assert.equal(checks.anyDue(),false);
 }finally{await close(server);}
});

test('an indexer and Prowlarr that stop answering are named, with the reason, and cleared by the next answer',async()=>{
 let up=false,limit=false,hits=0;
 const indexer=await listen(P[5],(req,res)=>{hits++;if(!up){res.statusCode=503;return res.end();}if(limit){res.setHeader('Content-Type','application/xml');return res.end('<?xml version="1.0"?><error code="500" description="Request limit reached"/>');}res.setHeader('Content-Type','application/xml');res.end(req.url.includes('t=caps')?'<?xml version="1.0"?><caps><server title="mock"/></caps>':feed);});
 const prowlarr=await listen(P[6],(req,res)=>{if(!up){req.socket.destroy();return;}res.setHeader('Content-Type','application/json');res.end(req.headers['x-api-key']==='prowlarr-test-key'?'[]':'{}');});
 try{
  let now=9_000_000;const health={clients:new SourceHealth({clock:()=>now}),indexers:new SourceHealth({clock:()=>now,waitSeconds:[0,60,300,900,1800,3600]})};
  const indexers=new IndexerRegistry({health:health.indexers,clock:()=>now});
  indexers.prowlarrConfig=()=>({baseUrl:'http://127.0.0.1:'+P[6],apiKey:'prowlarr-test-key'});
  await indexers.save({expectedRevision:0,items:[{id:'nz',name:'My indexer',type:'newznab',baseUrl:'http://127.0.0.1:'+P[5],apiKey:'k'},{id:'unused',name:'Unused',type:'newznab',baseUrl:'http://127.0.0.1:'+P[7],enableRss:false,enableAutomaticSearch:false,enableInteractiveSearch:false}]});
  let prowlarrSaved=true;const checks=new ConnectionChecks({indexerRegistry:indexers,health,prowlarrConfigured:()=>prowlarrSaved,clock:()=>now});
  assert.deepEqual(checks.sources().map(source=>source.key),['indexer:nz','indexer:prowlarr'],'an indexer with RSS and both searches off is not asked');
  assert.deepEqual(await checks.tick({due:true}),{checked:2,failed:2});assert.equal(report({health,indexers}).status,'healthy');
  now+=minute;assert.deepEqual(await checks.tick({due:true}),{checked:2,failed:2});
  assert.deepEqual(report({health,indexers}).items.map(item=>item.message),['Indexer My indexer is unavailable. It did not answer. Check the address and port, and that it is running.','Indexer Prowlarr is unavailable. It did not answer. Check the address and port, and that it is running.']);
  // Prowlarr is a local program: asked again after five minutes. The indexer is left alone for half an hour.
  up=true;now+=5*minute;assert.deepEqual(await checks.tick({due:true}),{checked:1,failed:0});
  assert.deepEqual(report({health,indexers}).items.map(item=>item.id),['indexer:nz']);
  now+=25*minute;assert.deepEqual(await checks.tick({due:true}),{checked:2,failed:0},'the indexer, and Prowlarr again after its 15 minutes');assert.equal(report({health,indexers}).status,'healthy');
  // Answering, it is asked every six hours and not in between.
  const before=hits;now+=6*hour-minute;assert.equal(checks.sources().filter(source=>source.kind==='indexer'&&checks.dueAt(source)<=now).length,0);
  now+=minute;await checks.tick({due:true});assert.equal(hits,before+2,'one capabilities request and one search of a single release');
  // A used-up request limit is a reason of its own.
  limit=true;assert.equal((await indexers.check('nz')).reason,'limit_reached');
  // Without a saved Prowlarr connection it is not asked.
  prowlarrSaved=false;assert.deepEqual(checks.sources().map(source=>source.key),['indexer:nz']);
 }finally{await close(indexer);await close(prowlarr);}
});

test('what answers is asked every 15 minutes (a client, Prowlarr) or 6 hours (an indexer), and an answer to a poll or search counts',async()=>{
 stubs.now=start;const world=stubs({clients:[{id:'qb',enabled:true},{id:'paused',enabled:false},{id:'pending',enabled:true,restartRequired:true}],indexers:[{id:'nz',enableRss:true}]});
 const checks=new ConnectionChecks({...world,prowlarrConfigured:()=>true,clock:()=>stubs.now});
 assert.equal(checks.nextDueAt(),start,'due at the start');
 await run(checks,6*60+1);
 const count=key=>world.asked.filter(entry=>entry.startsWith(key+'@')).length;
 assert.equal(count('client:qb'),25);assert.equal(count('indexer:prowlarr'),25);assert.equal(count('indexer:nz'),2);assert.equal(count('client:paused')+count('client:pending'),0);
 assert.deepEqual(world.asked.filter(entry=>entry.startsWith('client:qb@')).slice(0,3),['client:qb@0','client:qb@15','client:qb@30']);
 // A download being followed gets an answer from the client every 30 seconds: the check has nothing to add.
 world.asked.length=0;for(let n=0;n<60;n++){world.health.clients.succeeded('client:qb');world.health.indexers.succeeded('indexer:nz');if(checks.anyDue())await checks.tick({due:true});stubs.now+=minute;}
 assert.equal(count('client:qb'),0);assert.equal(count('indexer:nz'),0);assert.equal(count('indexer:prowlarr'),4);
 assert.equal(checks.nextDueAt(),Math.min(...checks.sources().map(source=>checks.dueAt(source))));
 // Run by hand from System > Tasks: everything is asked now.
 world.asked.length=0;assert.deepEqual(await checks.tick(),{checked:3,failed:0});assert.equal(world.asked.length,3);
 assert.equal(checkIntervalMs.client,15*minute);assert.equal(checkIntervalMs.indexer,6*hour);
});

test('what keeps failing: a client is asked again after 1 minute and then every 5, an indexer every 30, and a used-up limit backs off',async()=>{
 stubs.now=start;let reason={'client:qb':'unreachable','indexer:nz':'unreachable','indexer:capped':'limit_reached'};
 const world=stubs({clients:[{id:'qb',enabled:true}],indexers:[{id:'nz',enableRss:true},{id:'capped',enableAutomaticSearch:true}],answer:key=>reason[key]?{ok:false,reason:reason[key],detail:''}:{ok:true}});
 const checks=new ConnectionChecks({...world,clock:()=>stubs.now});
 await run(checks,182);
 const times=key=>world.asked.filter(entry=>entry.startsWith(key+'@')).map(entry=>Number(entry.split('@')[1]));
 assert.deepEqual(times('client:qb').slice(0,5),[0,1,6,11,16]);assert.equal(times('client:qb').length,38);
 // A search of an indexer that keeps failing waits up to an hour before it asks again, and so does the check.
 assert.deepEqual(times('indexer:nz'),[0,1,31,61,91,151]);
 assert.deepEqual(times('indexer:capped'),[0,1,61]);
 // It answers again: back to the ordinary interval, and a later failure starts with the one-minute check again.
 reason={};await run(checks,10);assert.equal(world.health.clients.list().length,0);
 const from=times('client:qb').at(-1);reason={'client:qb':'unreachable'};world.asked.length=0;await run(checks,30);
 assert.deepEqual(times('client:qb').slice(0,3),[from+15,from+16,from+21]);
});

test('a failure seen by a poll is confirmed by a check, and reading System > Status asks a local program again at most once a minute',async()=>{
 stubs.now=start;let down=false;const world=stubs({clients:[{id:'qb',enabled:true}],indexers:[{id:'nz',enableRss:true}],answer:()=>down?{ok:false,reason:'unreachable',detail:'ECONNREFUSED'}:{ok:true}});
 const checks=new ConnectionChecks({...world,prowlarrConfigured:()=>true,clock:()=>stubs.now});
 await checks.tick({due:true});world.asked.length=0;assert.equal(checks.nudge(),0,'nothing is failing');
 // A poll of a running download fails once: the check does not wait out its 15 minutes.
 down=true;stubs.now+=2*minute;world.health.clients.failed('client:qb',{reason:'unreachable'});
 assert.equal(checks.anyDue(),false);stubs.now+=minute;assert.equal(checks.anyDue(),true);await checks.tick({due:true});
 assert.deepEqual(world.asked,['client:qb@3']);assert.equal(world.health.clients.get('client:qb').failures,2);
 // The health page is read every 15 seconds by an open browser tab.
 world.health.indexers.failed('indexer:nz',{reason:'unreachable'});world.health.indexers.failed('indexer:prowlarr',{reason:'unauthorized'});
 world.asked.length=0;stubs.now+=minute;
 assert.equal(checks.nudge(),1,'the client only: not the indexer, not a refused key');assert.equal(checks.nudge(),0);stubs.now+=15000;assert.equal(checks.nudge(),0);
 await Promise.all([...checks.running.values()]);assert.deepEqual(world.asked,['client:qb@4']);
 down=false;stubs.now+=45000;assert.equal(checks.nudge(),1);await Promise.all([...checks.running.values()]);
 assert.equal(world.health.clients.get('client:qb'),null,'started again: cleared within a minute of looking');
 checks.stop();stubs.now+=minute;world.health.clients.failed('client:qb',{reason:'unreachable'});assert.equal(checks.nudge(),0,'nothing is asked after the stop');
});

test('a check that is still running is shared, and a check that could not be made is not counted as a failure',async()=>{
 stubs.now=start;let release,calls=0;const gate=new Promise(resolve=>{release=resolve;});
 const health={clients:new SourceHealth({clock:()=>stubs.now}),indexers:new SourceHealth({clock:()=>stubs.now})};
 const downloadClients={status:()=>({revision:1,items:[{id:'qb',enabled:true},{id:'odd',enabled:true}]}),check:async id=>{calls++;if(id==='odd')throw Object.assign(Error('restart_required'),{status:409,code:'restart_required'});await gate;health.clients.succeeded('client:qb');return {id,ok:true};}};
 const checks=new ConnectionChecks({downloadClients,health,clock:()=>stubs.now});
 const first=checks.tick({due:true}),second=checks.tick();await Promise.resolve();release();
 assert.deepEqual(await first,{checked:2,failed:0});assert.deepEqual(await second,{checked:2,failed:0});assert.equal(calls,2,'each client was asked once');
 assert.equal(health.clients.list().length,0);assert.equal(checks.running.size,0);
});

test('the check is a scheduled task: listed with its interval and next run, and run by hand from System > Tasks',async()=>{
 stubs.now=start;const world=stubs({clients:[{id:'qb',enabled:true}]}),db=new DatabaseSync(':memory:');
 try{
  const checks=new ConnectionChecks({...world,clock:()=>stubs.now}),tasks=new TaskCommands({db,clock:()=>stubs.now});
  tasks.instrument(checks,'tick',{id:'connection-check',name:'Check download clients and indexers',intervalSeconds:checkIntervalMs.client/1000,enabled:()=>checks.sources().length>0,nextRunAt:()=>checks.nextDueAt(),resultStatus:result=>result?.checked?'succeeded':'skipped'});
  await run(checks,1);
  let row=tasks.list().items.find(item=>item.id==='connection-check');
  assert.deepEqual([row.name,row.state,row.enabled,row.intervalSeconds,row.nextRunAt],['Check download clients and indexers','succeeded',true,900,start+15*minute]);
  assert.equal(tasks.list().runs.length,1);assert.equal(tasks.list().runs[0].trigger,'scheduled');
  // Between checks the timer does not start the task, so the list does not fill with runs that did nothing.
  await run(checks,10);assert.equal(tasks.list().runs.length,1);
  row=await tasks.run('connection-check');assert.equal(row.state,'succeeded');assert.equal(tasks.list().runs[0].trigger,'manual');assert.equal(world.asked.length,2);
 }finally{db.close();}
 // No client and no indexer: nothing to check, and the task says so.
 const idle=new ConnectionChecks({...stubs({}),clock:()=>stubs.now});assert.equal(idle.sources().length,0);assert.equal(idle.nextDueAt(),null);assert.deepEqual(await idle.tick(),{checked:0,failed:0});
 // The running app registers it, starts it, stops it and lets the health page ask.
 const server=await readFile(new URL('../scripts/start-server.mjs',import.meta.url),'utf8'),api=await readFile(new URL('../src/api.mjs',import.meta.url),'utf8');
 assert.match(server,/taskCommands\.instrument\(connectionChecks,'tick',\{id:'connection-check',name:'Check download clients and indexers'/);
 assert.match(server,/\['connection checks',\(\)=>connectionChecks\.start\(\)\]/);assert.match(server,/\['connection checks',\(\)=>connectionChecks\.stop\(\)\]/);
 assert.match(api,/url\.pathname==='\/api\/v1\/health'&&uiSettings\)\{connectionChecks\?\.nudge\(\);/);
});

test('over HTTP: the task is listed and run from System > Tasks, the health page names the client that is down, never waits for a check, and clears it once the client runs',async()=>{
 const {createApi}=await import('../src/api.mjs');
 let now=start;const health={clients:new SourceHealth({clock:()=>now}),indexers:new SourceHealth({clock:()=>now})},db=new DatabaseSync(':memory:');
 const clients=new ClientRegistry({jobs:{all:()=>[]},health:health.clients,factories});
 await clients.save({expectedRevision:0,items:[client('qb','qBittorrent',P[8]),client('other','Second client',P[9])]});
 const checks=new ConnectionChecks({downloadClients:clients,health,clock:()=>now,timeoutMs:{client:4000}}),tasks=new TaskCommands({db,clock:()=>now});
 tasks.instrument(checks,'tick',{id:'connection-check',name:'Check download clients and indexers',intervalSeconds:checkIntervalMs.client/1000,enabled:()=>checks.sources().length>0,nextRunAt:()=>checks.nextDueAt(),resultStatus:result=>result?.checked?'succeeded':'skipped'});
 const token='connection-check-test-'.repeat(3),api=createApi({token,uiSettings:{system:async()=>({disks:[]})},profiles:{list:()=>[{}]},jobs:{all:()=>[]},downloadClients:clients,sourceHealth:health,connectionChecks:checks,taskCommands:tasks});
 await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+api.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const get=async route=>(await fetch(base+'/api/v1/'+route,{headers})).json(),runTask=async()=>(await fetch(base+'/api/v1/tasks/run',{method:'POST',headers,body:JSON.stringify({id:'connection-check'})})).json();
 const messages=async()=>(await get('health')).items.filter(item=>item.id.startsWith('client:')).map(item=>item.severity+': '+item.message);
 // The second client answers; the first one is not running.
 const open=[];let hang=false;const other=await listen(P[9],(req,res)=>{res.end('v5.0.4');});let qbit=null;
 try{
  const listed=(await get('tasks')).items.find(item=>item.id==='connection-check');
  assert.deepEqual([listed.name,listed.enabled,listed.intervalSeconds,listed.state],['Check download clients and indexers',true,900,'never-run']);
  assert.deepEqual(await messages(),[]);
  assert.equal((await runTask()).state,'succeeded');assert.deepEqual(await messages(),[],'one failed check');
  now+=minute;assert.equal((await runTask()).state,'succeeded');
  assert.deepEqual(await messages(),['warning: Download client qBittorrent is unavailable. It did not answer. Check the address and port, and that it is running.']);
  assert.equal((await get('tasks')).runs.filter(run=>run.taskId==='connection-check'&&run.trigger==='manual').length,2);
  // The client is started but answers slowly: reading the health page starts a check and does not wait for it.
  hang=true;qbit=await listen(P[8],(req,res)=>{if(hang)open.push(res);else res.end('v5.0.4');});
  now+=minute;const asked=Date.now();assert.equal((await messages()).length,1);assert.ok(Date.now()-asked<2000,'health answered in '+(Date.now()-asked)+' ms');
  assert.equal(checks.running.size,1,'the check runs in the background');
  hang=false;for(const res of open)res.end('v5.0.4');await Promise.all([...checks.running.values()]);
  assert.deepEqual(await messages(),[],'cleared by the answer');
  assert.equal((await get('tasks')).items.find(item=>item.id==='connection-check').nextRunAt,now+14*minute,'next: 15 minutes after the second client was last asked');
 }finally{for(const res of open)res.destroy();await close(other);if(qbit)await close(qbit);await close(api);db.close();}
});
