import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {DelugeClient} from '../src/deluge-client.mjs';
import {decideDelugeRemoval,describeDeluge,delugeGoalsMet,normalizeDelugePolicy} from '../src/deluge-policy.mjs';
import {torrentProgress,DownloadProgress} from '../src/download-progress.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {TorrentWorker} from '../src/worker.mjs';
import {JobStore} from '../src/jobs.mjs';

const hash='a'.repeat(40),decoy='b'.repeat(40),hostId='c'.repeat(32);
function json(result,status=200,headers,error=null){return new Response(JSON.stringify({id:1,result,error}),{status,headers});}
function row(id,extra={}){return {hash:id,name:'issue.pdf',state:'Seeding',paused:false,progress:100,is_seed:true,is_finished:true,total_size:12,total_remaining:0,total_done:12,save_path:'/downloads/magarr',label:'magarr',ratio:0,seeding_time:0,stop_ratio:0,stop_at_ratio:false,remove_at_ratio:false,eta:-1,download_payload_rate:0,files:[{index:0,path:'issue.pdf',size:12,offset:0}],file_progress:[1],message:'OK',...extra};}
function daemon({version='2.1.1',plugins=['Label'],initial=[]}={}){
  const torrents=new Map(initial.map(item=>[item.hash.toLowerCase(),structuredClone(item)])),labels=new Set(initial.map(item=>item.label).filter(label=>label&&label!=='No Label')),calls=[];
  let cookie='',connected=false;
  const fetcher=async(url,options)=>{
    const body=JSON.parse(options.body);
    calls.push({url:String(url),method:body.method,params:body.params,cookie:options.headers.Cookie||''});
    if(body.method==='auth.login'){cookie='_session_id=session123';return json(true,200,{'set-cookie':cookie+'; Path=/json'});}
    if(options.headers.Cookie!==cookie)return json(null,200,{},{message:'Not authenticated',code:1});
    const params=body.params||[];
    if(body.method==='web.connected')return json(connected);
    if(body.method==='web.get_hosts')return json([[hostId,'127.0.0.1',58846,'localclient']]);
    if(body.method==='web.connect'){connected=true;return json(['daemon.get_version','core.add_torrent_file']);}
    if(body.method==='daemon.get_version')return json(version);
    if(body.method==='core.get_enabled_plugins')return json(plugins);
    if(body.method==='label.get_labels')return json([...labels]);
    if(body.method==='label.add'){labels.add(params[0]);return json(null);}
    if(body.method==='core.get_torrent_status'){const item=torrents.get(String(params[0]).toLowerCase());return item?json(item):json(null,200,{},{message:'InvalidTorrentError: torrent_id not in session.',code:3});}
    if(body.method==='core.get_torrents_status'){const found={};for(const id of params[0].id){const item=torrents.get(id.toLowerCase());if(item)found[id.toLowerCase()]=item;}return json(found);}
    if(body.method==='core.add_torrent_file'){
      const id=hash,options=params[2];
      torrents.set(id,row(id,{save_path:options.download_location,label:'',stop_ratio:options.stop_ratio,stop_at_ratio:options.stop_at_ratio,remove_at_ratio:options.remove_at_ratio}));
      return json(id);
    }
    if(body.method==='label.set_torrent'){const item=torrents.get(params[0].toLowerCase());if(!item||!labels.has(params[1]))return json(null,200,{},{message:'Unknown Label',code:3});item.label=params[1];return json(null);}
    if(body.method==='core.set_torrent_options'){Object.assign(torrents.get(params[0][0].toLowerCase()),params[1]);return json(null);}
    if(body.method==='core.remove_torrent'){torrents.delete(String(params[0]).toLowerCase());return json(true);}
    return json(null,200,{},{message:'Unknown method',code:2});
  };
  return {calls,torrents,fetcher};
}

test('Deluge states report paused seeding, active seeding, queued checks, and auto-managed pauses',()=>{
  assert.deepEqual(describeDeluge({state:'Paused',progress:100,total_remaining:0,is_seed:true}),{activity:'paused',paused:true,seeding:true,clientState:'Paused'});
  assert.deepEqual(describeDeluge({state:'Paused',progress:40,total_remaining:10,is_seed:false}),{activity:'paused',paused:true,seeding:false,clientState:'Paused'});
  assert.equal(describeDeluge({state:'Seeding',progress:100,total_remaining:0,is_seed:true}).activity,'seeding');
  assert.equal(describeDeluge({state:'Downloading',progress:20,total_remaining:8}).activity,'downloading');
  assert.equal(describeDeluge({state:'Checking',progress:0,total_remaining:8}).activity,'queued');
  assert.equal(describeDeluge({state:'Queued',progress:100,total_remaining:0,is_seed:true}).activity,'paused');
  assert.equal(describeDeluge({state:'Queued',progress:0,total_remaining:8}).activity,'queued');
  assert.equal(describeDeluge({state:'Error',progress:100,total_remaining:0}).activity,'warning');
  const progress=torrentProgress({activity:'seeding',paused:false,seeding:true,clientState:'Seeding',size:10,amount_left:0,dlspeed:4,eta:12,state:'Seeding'});
  assert.equal(progress.activity,'seeding');assert.equal(progress.clientState,'Seeding');assert.equal(progress.speedBytesPerSecond,4);assert.equal(JSON.stringify(progress).includes('save_path'),false);
});

test('seed goals use Deluge stop ratio or seeding time and ignore unlimited seeding',()=>{
  assert.equal(delugeGoalsMet({stop_at_ratio:false,stop_ratio:2,ratio:5,seedTimeMinutes:null,seeding_time:99999}),false);
  assert.equal(delugeGoalsMet({stop_at_ratio:true,stop_ratio:0,ratio:0,seedTimeMinutes:null,seeding_time:0}),true);
  assert.equal(delugeGoalsMet({stop_at_ratio:false,stop_ratio:0,ratio:-1,seedTimeMinutes:1,seeding_time:60}),true);
  assert.equal(delugeGoalsMet({stop_at_ratio:false,stop_ratio:0,ratio:0,seedTimeMinutes:1,seeding_time:59}),false);
  const seeding={progress:1,amount_left:0,activity:'seeding',seeding:true,label:'magarr',stop_at_ratio:true,stop_ratio:1,ratio:1,seedTimeMinutes:null,seeding_time:0};
  assert.equal(decideDelugeRemoval({removeCompleted:false},seeding),'retain');
  assert.equal(decideDelugeRemoval({removeCompleted:true},{...seeding,label:'movies'}),'refuse');
  assert.equal(decideDelugeRemoval({removeCompleted:true},{...seeding,stop_at_ratio:false}),'wait');
  assert.equal(decideDelugeRemoval({removeCompleted:true},{...seeding,activity:'downloading',seeding:false,progress:.2,amount_left:4}),'wait');
  assert.equal(decideDelugeRemoval({removeCompleted:true},seeding),'remove');
  assert.throws(()=>normalizeDelugePolicy({removeCompleted:true}),/seed_goal_required/);
  assert.throws(()=>normalizeDelugePolicy({directory:'relative/path'}));
});

test('Deluge Web API connects to the daemon, sets the magarr label and download directory, and deletion stays gated',async()=>{
  const remote=daemon();
  const client=new DelugeClient({baseUrl:'http://127.0.0.1:8112',password:'secret-password',directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]},remote.fetcher);
  assert.equal(client.mapSavePath('/downloads/magarr/issue.pdf'),'/tmp/host-magazines/issue.pdf');
  assert.equal(client.jsonUrl,'http://127.0.0.1:8112/json');
  await client.submit(Buffer.from('fixture'),{hash,savePath:'/should-not-win'});
  assert.equal(remote.calls.some(call=>call.method==='web.connect'&&call.params[0]===hostId),true);
  assert.equal(remote.calls.some(call=>call.method==='daemon.get_version'),true);
  assert.equal(remote.calls.some(call=>call.method==='core.get_enabled_plugins'),true);
  const add=remote.calls.find(call=>call.method==='core.add_torrent_file');
  assert.equal(add.params[2].download_location,'/downloads/magarr');
  assert.equal(add.params[2].add_paused,false);assert.equal(add.params[2].auto_managed,false);assert.equal(add.params[2].move_completed,false);assert.equal(add.params[2].remove_at_ratio,false);assert.equal(add.params[2].stop_at_ratio,false);
  assert.equal(add.cookie.startsWith('_session_id='),true);
  assert.equal(remote.calls.filter(call=>call.method!=='auth.login').some(call=>JSON.stringify(call.params).includes('secret-password')),false);
  const labeled=remote.calls.find(call=>call.method==='label.set_torrent');
  assert.deepEqual(labeled.params,[hash,'magarr']);
  const current=await client.get(hash);
  assert.equal(current.activity,'seeding');assert.equal(current.progress,1);assert.equal(current.label,'magarr');assert.equal(current.save_path,'/downloads/magarr');
  await assert.rejects(client.request('core.remove_torrent',[hash,true]),/forbidden/);
  await assert.rejects(client.removeAfterImport(hash,current),/not allowed/);
  assert.equal(remote.calls.some(call=>call.method==='core.remove_torrent'),false);
  const limitedRemote=daemon({initial:[[...remote.torrents.values()][0]]});
  const limited=new DelugeClient({baseUrl:'http://127.0.0.1:8112/json',password:'secret-password',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr'},limitedRemote.fetcher);
  await limited.enforceSeedPolicy(hash);
  const finished=await limited.get(hash);
  assert.equal(finished.stop_at_ratio,true);assert.equal(finished.stop_ratio,0);assert.equal(finished.remove_at_ratio,false);assert.equal(limited.removalDecision(finished),'remove');
  limitedRemote.torrents.set(decoy,row(decoy,{name:'movie.txt',label:'movies',save_path:'/downloads/movies',files:[{index:0,path:'movie.txt',size:4,offset:0}]}));
  const other=await limited.get(decoy);
  await assert.rejects(limited.removeAfterImport(decoy,other),/not allowed/);
  await assert.rejects(limited.enforceSeedPolicy(decoy),/label verification failed/);
  await limited.removeAfterImport(hash,finished);
  const removal=limitedRemote.calls.filter(call=>call.method==='core.remove_torrent');
  assert.equal(removal.length,1);assert.deepEqual(removal[0].params,[hash,true]);
  assert.equal(await limited.get(hash),null);assert.equal((await limited.get(decoy)).label,'movies');
  const old=daemon({version:'1.3.15'});
  await assert.rejects(new DelugeClient({baseUrl:'http://127.0.0.1:8112',password:'secret-password'},old.fetcher).request('daemon.get_version'),/2\.0/);
  const unlabeled=daemon({plugins:['Extractor']});
  await assert.rejects(new DelugeClient({baseUrl:'http://127.0.0.1:8112',password:'secret-password'},unlabeled.fetcher).request('daemon.get_version'),/Label plugin/);
});

test('registry stores Deluge separately from qBittorrent and pins the selected torrent client',async()=>{
  const calls=[];const registry=new ClientRegistry({jobs:{all:()=>[]},legacy:{qbittorrent:{baseUrl:'http://127.0.0.1:8080'}},factories:{qbittorrent:config=>({kind:'qbittorrent',...config,request:async route=>calls.push(route)}),deluge:config=>({kind:'deluge',...config,request:async route=>calls.push(route)}),sabnzbd:config=>config}});
  const item={id:'client-de',name:'Magazine Deluge',type:'deluge',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:8112',password:'secret-password',directory:'/downloads/magarr',seedRatio:0,seedTimeMinutes:null,removeCompleted:true,remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]};
  await registry.save({expectedRevision:0,items:[item]});
  const status=registry.status().items.find(entry=>entry.id==='client-de');
  assert.equal(status.label,'magarr');assert.equal(status.seedRatio,0);assert.equal(status.removeCompleted,true);assert.equal(JSON.stringify(status).includes('secret-password'),false);
  assert.equal(registry.select({protocol:'torrent'}).id,'client-de');
  assert.equal(registry.forJob({protocol:'torrent'}).kind,'qbittorrent');
  const job=registry.pin({id:hash,protocol:'torrent',state:'submitting'});
  assert.equal(job.downloadClientId,'client-de');assert.equal(registry.forJob(job).directory,'/downloads/magarr');
  await registry.test('client-de');assert.deepEqual(calls,['daemon.get_version']);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',seedRatio:null,removeCompleted:true}]}),/seed_goal_required/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',username:'localclient'}]}),/invalid_client_credentials/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{id:'sab',name:'SAB',type:'sabnzbd',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:8081',apiKey:'key',removeCompleted:true,seedRatio:1}]}),/invalid_client/);
});

test('completed Deluge import removes the labeled download after the seed goal and reports the client',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/deluge-import-')),host=path.join(root,'host'),bytes='%PDF-1.4\nde';
  await mkdir(host);await writeFile(path.join(host,'issue.pdf'),bytes);
  const remote=daemon({initial:[row(hash,{total_size:Buffer.byteLength(bytes),total_done:Buffer.byteLength(bytes),stop_at_ratio:true,stop_ratio:0,files:[{index:0,path:'issue.pdf',size:Buffer.byteLength(bytes),offset:0}]})]});
  const client=new DelugeClient({baseUrl:'http://127.0.0.1:8112',password:'secret-password',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:host}]},remote.fetcher);
  const jobs=new JobStore(':memory:');try{jobs.save({id:hash,issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')},'Prepared');
    const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2024-01',coverLabel:'January 2024'}}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title:'MagPi'}}};
    await new TorrentWorker({jobs,qbit:client,metadata,inspect:async()=>({pages:1})}).tick();
    const job=jobs.get(hash);assert.equal(job.state,'imported');assert.equal(job.torrentRemoved,true);assert.equal(await readFile(job.import.destination,'utf8'),bytes);
    assert.equal(remote.calls.some(call=>call.method==='core.remove_torrent'&&call.params[0]===hash&&call.params[1]===true),true);
    const progress=new DownloadProgress({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-de'}]},downloadClients:new ClientRegistry({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-de'}]},record:{revision:1,items:[{id:'client-de',name:'Deluge',kind:'deluge',baseUrl:'http://127.0.0.1:8112',enabled:true,priority:1,tags:[]}],legacyOverrides:[]},factories:{deluge:()=>client}}),clock:()=>1});
    await progress.refresh({jobs:progress.jobs.all()});
    assert.equal(progress.snapshot.items[0].client,'Deluge');
  }finally{jobs.close();}
});
