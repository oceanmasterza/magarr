import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {TransmissionClient} from '../src/transmission-client.mjs';
import {decideTransmissionRemoval,describeTransmission,normalizeTransmissionPolicy,transmissionGoalsMet} from '../src/transmission-policy.mjs';
import {torrentProgress,DownloadProgress} from '../src/download-progress.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {TorrentWorker} from '../src/worker.mjs';
import {JobStore} from '../src/jobs.mjs';

const hash='a'.repeat(40),decoy='b'.repeat(40);
function json(body,status=200,headers){return new Response(JSON.stringify(body),{status,headers});}
function daemon(initial=[]){
  const torrents=new Map(initial.map(row=>[row.hashString.toLowerCase(),row]));
  const calls=[];let session='';
  const fetcher=async(url,options)=>{
    const body=JSON.parse(options.body);
    calls.push({url:String(url),method:body.method,arguments:body.arguments,authorization:options.headers.Authorization||'',session:options.headers['X-Transmission-Session-Id']||''});
    if(!session){session='sid-1';return json({result:'csrf'},409,{'X-Transmission-Session-Id':session});}
    if(options.headers['X-Transmission-Session-Id']!==session)return json({result:'csrf'},409,{'X-Transmission-Session-Id':session});
    const args=body.arguments||{};
    if(body.method==='session-get')return json({result:'success',arguments:{version:'4.0.5 (live-fixture)','rpc-version':17}});
    if(body.method==='torrent-get')return json({result:'success',arguments:{torrents:args.ids.map(id=>torrents.get(id.toLowerCase())).filter(Boolean)}});
    if(body.method==='torrent-add'){
      const id=hash,row={id:1,name:'issue.pdf',hashString:id};
      if(torrents.has(id))return json({result:'success',arguments:{'torrent-duplicate':row}});
      torrents.set(id,{hashString:id,status:6,error:0,percentDone:1,leftUntilDone:0,totalSize:12,sizeWhenDone:12,downloadDir:args['download-dir'],labels:[...args.labels],files:[{name:'issue.pdf',length:12,bytesCompleted:12}],uploadRatio:0,secondsSeeding:0,seedRatioLimit:0,seedRatioMode:0,seedIdleMode:0,rateDownload:0,eta:-1,name:'issue.pdf'});
      return json({result:'success',arguments:{'torrent-added':row}});
    }
    if(body.method==='torrent-set'){
      const row=torrents.get(args.ids[0].toLowerCase());
      Object.assign(row,{labels:[...args.labels],seedRatioLimit:args.seedRatioLimit,seedRatioMode:args.seedRatioMode,seedIdleMode:args.seedIdleMode});
      return json({result:'success',arguments:{}});
    }
    if(body.method==='torrent-remove'){torrents.delete(args.ids[0].toLowerCase());return json({result:'success',arguments:{}});}
    return json({result:'no such method'},200);
  };
  return {calls,torrents,fetcher};
}

test('Transmission states report stopped seeding, active seeding, and queued checks',()=>{
  assert.deepEqual(describeTransmission({status:0,percentDone:1,leftUntilDone:0,error:0}),{activity:'paused',paused:true,seeding:true,clientState:'stopped'});
  assert.deepEqual(describeTransmission({status:0,percentDone:0.4,leftUntilDone:10,error:0}),{activity:'paused',paused:true,seeding:false,clientState:'stopped'});
  assert.equal(describeTransmission({status:6,percentDone:1,leftUntilDone:0,error:0}).activity,'seeding');
  assert.equal(describeTransmission({status:4,percentDone:0.2,leftUntilDone:8,error:0}).activity,'downloading');
  assert.equal(describeTransmission({status:2,error:0}).activity,'queued');
  assert.equal(describeTransmission({status:6,error:3,percentDone:1,leftUntilDone:0}).activity,'warning');
  const progress=torrentProgress({activity:'seeding',paused:false,seeding:true,clientState:'seeding',size:10,amount_left:0,dlspeed:4,eta:12,state:'6'});
  assert.equal(progress.activity,'seeding');assert.equal(progress.clientState,'seeding');assert.equal(progress.speedBytesPerSecond,4);assert.equal(JSON.stringify(progress).includes('downloadDir'),false);
});

test('seed goals use Transmission ratio mode or seconds seeding and ignore unlimited mode',()=>{
  assert.equal(transmissionGoalsMet({seedRatioMode:2,seedRatioLimit:1,uploadRatio:5,seedTimeMinutes:null,secondsSeeding:99999}),false);
  assert.equal(transmissionGoalsMet({seedRatioMode:1,seedRatioLimit:0,uploadRatio:0,seedTimeMinutes:null,secondsSeeding:0}),true);
  assert.equal(transmissionGoalsMet({seedRatioMode:2,seedRatioLimit:0,uploadRatio:0,seedTimeMinutes:1,secondsSeeding:60}),true);
  assert.equal(transmissionGoalsMet({seedRatioMode:2,seedRatioLimit:0,uploadRatio:0,seedTimeMinutes:1,secondsSeeding:59}),false);
  const seeding={progress:1,amount_left:0,activity:'seeding',seeding:true,labels:['magarr'],seedRatioMode:1,seedRatioLimit:1,uploadRatio:1,seedTimeMinutes:null,secondsSeeding:0};
  assert.equal(decideTransmissionRemoval({removeCompleted:false},seeding),'retain');
  assert.equal(decideTransmissionRemoval({removeCompleted:true},{...seeding,labels:['movies']}),'refuse');
  assert.equal(decideTransmissionRemoval({removeCompleted:true},{...seeding,seedRatioMode:2}),'wait');
  assert.equal(decideTransmissionRemoval({removeCompleted:true},{...seeding,activity:'downloading',seeding:false,progress:.2,amount_left:4}),'wait');
  assert.equal(decideTransmissionRemoval({removeCompleted:true},seeding),'remove');
  assert.throws(()=>normalizeTransmissionPolicy({removeCompleted:true}),/seed_goal_required/);
  assert.throws(()=>normalizeTransmissionPolicy({directory:'relative/path'}));
});

test('Transmission RPC sets the magarr label and download directory, and deletion stays gated',async()=>{
  const remote=daemon();
  const client=new TransmissionClient({baseUrl:'http://127.0.0.1:9091',username:'magarr',password:'secret-password',directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]},remote.fetcher);
  assert.equal(client.mapSavePath('/downloads/magarr/issue.pdf'),'/tmp/host-magazines/issue.pdf');
  assert.equal(client.rpcUrl,'http://127.0.0.1:9091/transmission/rpc');
  await client.submit(Buffer.from('fixture'),{hash,savePath:'/should-not-win'});
  const add=remote.calls.find(call=>call.method==='torrent-add');
  assert.equal(add.arguments.labels[0],'magarr');assert.equal(add.arguments['download-dir'],'/downloads/magarr');assert.equal(add.arguments.paused,false);
  assert.match(add.authorization,/^Basic /);assert.equal(add.authorization.includes('secret-password'),false);
  const set=remote.calls.filter(call=>call.method==='torrent-set').at(-1);
  assert.equal(set.arguments.seedRatioMode,2);assert.equal(set.arguments.seedIdleMode,2);assert.deepEqual(set.arguments.labels,['magarr']);assert.deepEqual(set.arguments.ids,[hash]);
  const current=await client.get(hash);
  assert.equal(current.activity,'seeding');assert.equal(current.progress,1);assert.equal(current.save_path,'/downloads/magarr');
  await assert.rejects(client.request('torrent-remove',{ids:[hash],'delete-local-data':true}),/forbidden/);
  await assert.rejects(client.removeAfterImport(hash,current),/not allowed/);
  assert.equal(remote.calls.some(call=>call.method==='torrent-remove'),false);
  const limitedRemote=daemon([[...remote.torrents.values()][0]]);
  const limited=new TransmissionClient({baseUrl:'http://127.0.0.1:9091/transmission/rpc',username:'magarr',password:'secret-password',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr'},limitedRemote.fetcher);
  await limited.enforceSeedPolicy(hash);
  const finished=await limited.get(hash);
  assert.equal(finished.seedRatioMode,1);assert.equal(finished.seedRatioLimit,0);assert.equal(limited.removalDecision(finished),'remove');
  limitedRemote.torrents.set(decoy,{hashString:decoy,status:6,error:0,percentDone:1,leftUntilDone:0,totalSize:4,sizeWhenDone:4,downloadDir:'/downloads/movies',labels:['movies'],files:[],uploadRatio:1,secondsSeeding:100,seedRatioLimit:0,seedRatioMode:1,seedIdleMode:2,rateDownload:0,eta:-1});
  const other=await limited.get(decoy);
  await assert.rejects(limited.removeAfterImport(decoy,other),/not allowed/);
  await limited.removeAfterImport(hash,finished);
  const removal=limitedRemote.calls.filter(call=>call.method==='torrent-remove');
  assert.equal(removal.length,1);assert.deepEqual(removal[0].arguments.ids,[hash]);assert.equal(removal[0].arguments['delete-local-data'],true);
  assert.equal(await limited.get(hash),null);assert.equal((await limited.get(decoy)).labels[0],'movies');
  const old=new TransmissionClient({baseUrl:'http://127.0.0.1:9091'},async()=>json({result:'success',arguments:{version:'3.00','rpc-version':16}}));
  await assert.rejects(old.request('session-get'),/4\.0/);
});

test('registry stores Transmission separately from qBittorrent and pins the selected torrent client',async()=>{
  const calls=[];const registry=new ClientRegistry({jobs:{all:()=>[]},legacy:{qbittorrent:{baseUrl:'http://127.0.0.1:8080'}},factories:{qbittorrent:config=>({kind:'qbittorrent',...config,request:async route=>calls.push(route)}),transmission:config=>({kind:'transmission',...config,request:async route=>calls.push(route)}),sabnzbd:config=>config}});
  const item={id:'client-tr',name:'Magazine Transmission',type:'transmission',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:9091/transmission/rpc',username:'user',password:'secret-password',directory:'/downloads/magarr',seedRatio:0,seedTimeMinutes:null,removeCompleted:true,remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]};
  await registry.save({expectedRevision:0,items:[item]});
  const status=registry.status().items.find(entry=>entry.id==='client-tr');
  assert.equal(status.label,'magarr');assert.equal(status.seedRatio,0);assert.equal(status.removeCompleted,true);assert.equal(JSON.stringify(status).includes('secret-password'),false);
  assert.equal(registry.select({protocol:'torrent'}).id,'client-tr');
  assert.equal(registry.forJob({protocol:'torrent'}).kind,'qbittorrent');
  const job=registry.pin({id:hash,protocol:'torrent',state:'submitting'});
  assert.equal(job.downloadClientId,'client-tr');assert.equal(registry.forJob(job).directory,'/downloads/magarr');
  await registry.test('client-tr');assert.deepEqual(calls,['session-get']);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',seedRatio:null,removeCompleted:true}]}),/seed_goal_required/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',cookie:'SID=secret'}]}),/invalid_client_credentials/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{id:'sab',name:'SAB',type:'sabnzbd',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:8081',apiKey:'key',removeCompleted:true,seedRatio:1}]}),/invalid_client/);
});

test('completed Transmission import removes the labeled download after the seed goal and reports the client',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/transmission-import-')),host=path.join(root,'host'),bytes='%PDF-1.4\ntr';
  await mkdir(host);await writeFile(path.join(host,'issue.pdf'),bytes);
  const row={hashString:hash,status:6,error:0,percentDone:1,leftUntilDone:0,totalSize:Buffer.byteLength(bytes),sizeWhenDone:Buffer.byteLength(bytes),downloadDir:'/downloads/magarr',labels:['magarr'],files:[{name:'issue.pdf',length:Buffer.byteLength(bytes),bytesCompleted:Buffer.byteLength(bytes)}],uploadRatio:0,secondsSeeding:0,seedRatioLimit:0,seedRatioMode:1,seedIdleMode:2,rateDownload:0,eta:-1,name:'issue.pdf'};
  const remote=daemon([row]);
  remote.fetcher=async(url,options)=>{const result=await daemonFetcher(remote,url,options);if(JSON.parse(options.body).method==='torrent-remove')await writeFile(path.join(host,'issue.pdf'),'');return result;};
  const client=new TransmissionClient({baseUrl:'http://127.0.0.1:9091/transmission/rpc',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:host}]},remote.fetcher);
  const jobs=new JobStore(':memory:');try{jobs.save({id:hash,issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')},'Prepared');
    const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2024-01',coverLabel:'January 2024'}}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title:'MagPi'}}};
    await new TorrentWorker({jobs,qbit:client,metadata,inspect:async()=>({pages:1})}).tick();
    const job=jobs.get(hash);assert.equal(job.state,'imported');assert.equal(job.torrentRemoved,true);assert.equal(await readFile(job.import.destination,'utf8'),bytes);
    assert.equal(remote.calls.some(call=>call.method==='torrent-remove'&&call.arguments.ids[0]===hash&&call.arguments['delete-local-data']===true),true);
    const progress=new DownloadProgress({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-tr'}]},downloadClients:new ClientRegistry({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-tr'}]},record:{revision:1,items:[{id:'client-tr',name:'Transmission',kind:'transmission',baseUrl:'http://127.0.0.1:9091/transmission/rpc',enabled:true,priority:1,tags:[]}],legacyOverrides:[]},factories:{transmission:()=>client}}),clock:()=>1});
    await progress.refresh({jobs:progress.jobs.all()});
    assert.equal(progress.snapshot.items[0].client,'Transmission');
  }finally{jobs.close();}
});

function daemonFetcher(remote,url,options){
  const body=JSON.parse(options.body);
  remote.calls.push({url:String(url),method:body.method,arguments:body.arguments,authorization:options.headers.Authorization||'',session:options.headers['X-Transmission-Session-Id']||''});
  if(!remote.session){remote.session='sid-1';return json({result:'csrf'},409,{'X-Transmission-Session-Id':remote.session});}
  if(options.headers['X-Transmission-Session-Id']!==remote.session)return json({result:'csrf'},409,{'X-Transmission-Session-Id':remote.session});
  const args=body.arguments||{};
  if(body.method==='session-get')return json({result:'success',arguments:{version:'4.0.5 (live-fixture)','rpc-version':17}});
  if(body.method==='torrent-get')return json({result:'success',arguments:{torrents:args.ids.map(id=>remote.torrents.get(id.toLowerCase())).filter(Boolean)}});
  if(body.method==='torrent-set'){Object.assign(remote.torrents.get(args.ids[0].toLowerCase()),{labels:[...args.labels],seedRatioLimit:args.seedRatioLimit,seedRatioMode:args.seedRatioMode,seedIdleMode:args.seedIdleMode});return json({result:'success',arguments:{}});}
  if(body.method==='torrent-remove'){remote.torrents.delete(args.ids[0].toLowerCase());return json({result:'success',arguments:{}});}
  return json({result:'no such method'},200);
}
