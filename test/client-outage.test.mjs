import test from 'node:test';
import assert from 'node:assert/strict';
import {TorrentWorker} from '../src/worker.mjs';
import {SabWorker} from '../src/sab-worker.mjs';
import {ClientRegistry,connectionFailure,testFailureReason} from '../src/client-registry.mjs';
import {createTorrentRouter,readSabSnapshots} from '../src/client-routing.mjs';
import {SourceHealth,watchHealth,failureText} from '../src/source-health.mjs';
import {systemHealth,failingSources} from '../src/system-health.mjs';
import {jobDiagnostics} from '../src/job-diagnostics.mjs';

const refused=()=>Object.assign(new TypeError('fetch failed'),{cause:Object.assign(Error('connect ECONNREFUSED 127.0.0.1:1'),{code:'ECONNREFUSED'})});
const hashA='a'.repeat(40),hashB='b'.repeat(40),hashC='c'.repeat(40);
function store(list){const events=[];return {events,all:()=>list.map(job=>structuredClone(job)),get:id=>{const job=list.find(item=>item.id===id);return job?structuredClone(job):null;},save:(job,event)=>{const index=list.findIndex(item=>item.id===job.id);list[index]=structuredClone(job);if(event)events.push(job.id+': '+event);}};}

test('a torrent client that is down for hours never parks its downloads in Needs attention, and they continue when it answers',async()=>{
 let now=1_000_000,up=false,asked=0;const list=[{id:hashA,protocol:'torrent',state:'downloading',issueId:'i1',downloadClientId:'main'}],jobs=store(list),health=new SourceHealth({clock:()=>now});
 const qbit={get:async()=>{asked++;if(!up){health.failed('client:main',connectionFailure(refused()));throw refused();}health.succeeded('client:main');return {progress:0.5,amount_left:10,state:'downloading'};},preserveForever:async()=>{}};
 const worker=new TorrentWorker({jobs,qbit,metadata:{get:()=>null},health,clock:()=>now});
 // Four hours of polling every 15 seconds.
 for(let poll=0;poll<960;poll++){await worker.tick();now+=15000;}
 assert.equal(list[0].state,'downloading');assert.equal(list[0].workerError,'client-unavailable');assert.equal(list[0].attempts||0,0);
 // The wait between questions grows to five minutes: far fewer questions than polls.
 assert.ok(asked>=40&&asked<=70,'asked '+asked+' times');
 assert.equal(jobs.events.filter(event=>/not answering/.test(event)).length,1,'one event for the whole outage');
 assert.equal(jobDiagnostics(list[0]).code,'client-unavailable');assert.equal(jobDiagnostics(list[0]).canRetry,false);
 up=true;now+=301000;await worker.tick();
 assert.equal(list[0].state,'downloading');assert.equal(list[0].workerError,undefined);assert.equal(list[0].outages,undefined);assert.equal(health.list().length,0);
});

test('one dead client is asked once per pass and does not keep the jobs of a working client waiting',async()=>{
 let now=5_000_000;const calls=[];
 const list=[{id:hashA,protocol:'torrent',state:'downloading',issueId:'i1',downloadClientId:'dead'},{id:hashB,protocol:'torrent',state:'downloading',issueId:'i2',downloadClientId:'dead'},{id:hashC,protocol:'torrent',state:'downloading',issueId:'i3',downloadClientId:'alive'}],jobs=store(list);
 const health=new SourceHealth({clock:()=>now});
 const registry=new ClientRegistry({jobs,health,factories:{qbittorrent:config=>({get:async hash=>{calls.push(config.baseUrl.endsWith('1')?'dead':'alive');if(config.baseUrl.endsWith('1'))throw refused();return {hash,progress:0.2,amount_left:5,state:'downloading'};},enforceSeedPolicy:async()=>{},preserveForever:async()=>{}})}});
 await registry.save({expectedRevision:0,items:[{id:'dead',name:'Dead',type:'qbittorrent',baseUrl:'http://127.0.0.1:1',enabled:true,priority:1,tagIds:[]},{id:'alive',name:'Alive',type:'qbittorrent',baseUrl:'http://127.0.0.1:2',enabled:true,priority:2,tagIds:[]}]});
 const worker=new TorrentWorker({jobs,qbit:createTorrentRouter({registry,jobs}),metadata:{get:()=>null},health,clock:()=>now});
 await worker.tick();
 assert.deepEqual(calls,['dead','alive'],'the second job of the dead client was not asked');
 assert.equal(list[0].workerError,'client-unavailable');assert.equal(list[2].workerError,undefined);
 // While Magarr waits to ask the dead client again, the working one is still polled every pass.
 now+=15000;calls.length=0;list[0].nextAttemptAt=0;list[1].nextAttemptAt=0;await worker.tick();assert.deepEqual(calls,['alive']);
 assert.equal(health.get('client:dead').failures,1);assert.equal(health.get('client:alive'),null);
});

test('a Usenet client that is down keeps its downloads waiting, not in Needs attention, and they continue when it answers',async()=>{
 let now=9_000_000,up=false;const job={id:'nzb-1',name:'deterministic',protocol:'usenet',state:'downloading',clientId:'nzo-1'},saved=[];
 const sab={queue:async()=>{if(!up)throw refused();return {slots:[{filename:'deterministic',nzo_id:'nzo-1',status:'Downloading'}]};},history:async()=>({slots:[]})};
 const worker=new SabWorker({jobs:{all:()=>[job],save:(value,event)=>{if(event)saved.push(event);}},sab,clock:()=>now});
 for(let poll=0;poll<400;poll++){await worker.tick();now+=30000;}
 assert.equal(job.state,'downloading');assert.equal(job.workerError,'sab-unavailable');assert.equal(job.attempts||0,0);
 assert.equal(saved.filter(event=>/not answering/.test(event)).length,1);
 assert.match(jobDiagnostics(job).action,/keeps trying/);
 up=true;now+=301000;await worker.tick();assert.equal(job.state,'downloading');assert.equal(job.workerError,undefined);
});

test('Usenet clients are asked at the same time, so a slow one does not delay the others',async()=>{
 const order=[];let release;const gate=new Promise(resolve=>{release=resolve;});
 const clients={slow:{queue:async()=>{order.push('slow asked');await gate;return {slots:[]};},history:async()=>({slots:[]})},fast:{queue:async()=>{order.push('fast asked');return {slots:[]};},history:async()=>{order.push('fast done');release();return {slots:[]};}}};
 const registry={forJob:job=>clients[job.downloadClientId],entryForJob:job=>({id:job.downloadClientId})};
 const result=await readSabSnapshots({registry,jobs:[{id:'a',protocol:'usenet',downloadClientId:'slow'},{id:'b',protocol:'usenet',downloadClientId:'fast'}]});
 // The slow client only finishes because the fast one was asked while it was still waiting.
 assert.deepEqual(order.slice(0,2),['slow asked','fast asked']);assert.equal(result.length,2);assert.ok(result.every(row=>row.error===null));
});

test('waits grow with each failure in a row, the first answer clears them, and removed clients are forgotten',()=>{
 let now=0;const health=new SourceHealth({clock:()=>now});
 const waits=[];for(let n=0;n<6;n++){const row=health.failed('client:x',{reason:'unreachable',detail:'ECONNREFUSED'});waits.push((row.retryAt-now)/1000);}
 assert.deepEqual(waits,[30,60,120,300,300,300]);assert.equal(health.waiting('client:x'),true);now+=300001;assert.equal(health.waiting('client:x'),false);
 assert.equal(health.succeeded('client:x'),true);assert.equal(health.get('client:x'),null);
 // A detail that is not a short fixed phrase is dropped, so an address or a key can never be stored.
 assert.equal(health.failed('client:y',{reason:'unauthorized',detail:'http://host/?apikey=SECRET'}).detail,'');assert.equal(health.failed('client:z',{reason:'made up'}).reason,'unexpected_response');
 health.keep('client:',['y']);assert.deepEqual(health.list('client:').map(row=>row.id),['client:y']);
});

test('a watched client reports connection failures only, and any answer clears them',async()=>{
 const health=new SourceHealth();let mode='refused';
 const client={label:'magarr',directory(){return 'sync';},async get(){if(mode==='refused')throw refused();if(mode==='local')throw new Error('Invalid infohash');return {ok:true};}};
 const watched=watchHealth(client,health,'client:w',connectionFailure);
 assert.equal(watched.label,'magarr');assert.equal(watched.directory(),'sync');
 await assert.rejects(watched.get());assert.equal(health.get('client:w').reason,'unreachable');
 mode='local';await assert.rejects(watched.get(),/Invalid infohash/);assert.equal(health.get('client:w').failures,1,'a refused request of Magarr itself is not a client failure');
 mode='ok';assert.deepEqual(await watched.get(),{ok:true});assert.equal(health.get('client:w'),null);
});

test('System > Status names a client or indexer that keeps failing and clears it when it answers',()=>{
 let now=0;const clients=new SourceHealth({clock:()=>now}),indexers=new SourceHealth({clock:()=>now});
 const report=()=>systemHealth({profileCount:1,clients:[{id:'qb',name:'qBittorrent',enabled:true},{id:'sab',name:'SABnzbd',enabled:true}],failingClients:failingSources({health:clients,prefix:'client:',names:{qb:'qBittorrent',sab:'SABnzbd'}}),failingIndexers:failingSources({health:indexers,prefix:'indexer:',names:{nz:'My indexer',prowlarr:'Prowlarr'}})});
 clients.failed('client:qb',{reason:'unreachable'});assert.equal(report().status,'healthy','one failed poll is not reported');
 clients.failed('client:qb',{reason:'unauthorized',detail:'HTTP 403'});indexers.failed('indexer:nz',{reason:'limit_reached'});indexers.failed('indexer:nz',{reason:'limit_reached'});
 let health=report();assert.equal(health.status,'warning');
 assert.deepEqual(health.items.map(item=>[item.id,item.severity,item.target]),[['client:qb','warning','#settings/clients'],['indexer:nz','warning','#settings/indexers']]);
 assert.equal(health.items[0].message,'Download client qBittorrent is unavailable. It refused the username, password or API key.');
 assert.equal(health.items[1].message,'Indexer My indexer is unavailable. The request limit of the account is used up.');
 // Every enabled client down is an error, as upstream.
 clients.failed('client:sab',{reason:'tls'});clients.failed('client:sab',{reason:'tls'});assert.equal(report().status,'error');
 clients.succeeded('client:qb');clients.succeeded('client:sab');indexers.succeeded('indexer:nz');assert.equal(report().status,'healthy');
 // A failure of a client that was deleted since has no name and is not shown.
 clients.failed('client:gone',{});clients.failed('client:gone',{});assert.equal(report().status,'healthy');
 const empty=systemHealth({profileCount:1,noDownloadClient:true,noIndexer:true});assert.deepEqual(empty.items.map(item=>item.message),['No download client is available.','No indexer is available.']);
 assert.equal(failureText('nonsense'),failureText('unexpected_response'));
});

test('connection test reasons: a gateway error is the client being down, a redirect is named, a web page is not a wrong password',()=>{
 assert.deepEqual(testFailureReason(Error('qBittorrent app/version HTTP 502')),{reason:'unreachable',detail:'HTTP 502'});
 assert.deepEqual(testFailureReason(Object.assign(new TypeError('fetch failed'),{cause:Error('unexpected redirect')})),{reason:'redirect',detail:''});
 const login=answer=>Object.assign(Error('qBittorrent authentication failed'),{cause:Object.assign(Error('Login rejected'),answer)});
 assert.equal(testFailureReason(login({httpStatus:200,loginAnswer:'refused'})).reason,'unauthorized');
 assert.equal(testFailureReason(login({httpStatus:403,loginAnswer:'refused'})).reason,'unauthorized');
 assert.deepEqual(testFailureReason(login({httpStatus:200,loginAnswer:'unexpected'})),{reason:'unexpected_response',detail:'HTTP 200'});
 assert.deepEqual(testFailureReason(login({httpStatus:500,loginAnswer:'unexpected'})),{reason:'unexpected_response',detail:'HTTP 500'});
 assert.equal(connectionFailure(Error('Invalid infohash')),null);assert.equal(connectionFailure(refused()).reason,'unreachable');
});
