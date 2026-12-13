import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {Aria2Client} from '../src/aria2-client.mjs';
import {aria2GoalsMet,decideAria2Removal,describeAria2,normalizeAria2Policy} from '../src/aria2-policy.mjs';
import {torrentProgress,DownloadProgress} from '../src/download-progress.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {TorrentWorker} from '../src/worker.mjs';
import {JobStore} from '../src/jobs.mjs';

const hash='a'.repeat(40),decoy='b'.repeat(40);
function json(result,status=200){return new Response(JSON.stringify({jsonrpc:'2.0',id:'magarr',result}),{status,headers:{'Content-Type':'application/json'}});}
function rpcError(message){return new Response(JSON.stringify({jsonrpc:'2.0',id:'magarr',error:{code:1,message}}),{status:200,headers:{'Content-Type':'application/json'}});}
function row(id,extra={}){
  const directory=extra.dir||'/downloads/magarr';
  const name=extra.name||'issue.pdf';
  const size=extra.size??12,done=extra.completed??size;
  return {gid:extra.gid||'1'.repeat(16),status:extra.status||'active',totalLength:String(size),completedLength:String(done),uploadLength:String(extra.upload??0),downloadSpeed:'0',infoHash:extra.infoHash===null?undefined:id,numSeeders:'0',seeder:extra.seeder??'true',dir:directory,errorCode:extra.errorCode||'0',errorMessage:extra.errorMessage||'',files:extra.files===null?[]:[{index:'1',path:`${directory}/${name}`,length:String(size),completedLength:String(done),selected:'true',uris:[]}],bittorrent:extra.infoHash===null?undefined:{info:{name}},options:{dir:directory,'seed-ratio':extra.seedRatio??'0.0',...(extra.seedTime!=null?{'seed-time':String(extra.seedTime)}:{})}};
}
function daemon({version='1.37.0',initial=[]}={}){
  const downloads=new Map(initial.map(item=>[item.gid,structuredClone(item)])),calls=[];
  let sequence=10;
  function lists(){return [...downloads.values()];}
  function one(method,params){
    if(method==='aria2.getVersion')return {version,enabledFeatures:['BitTorrent']};
    if(method==='aria2.tellStatus'){const item=downloads.get(params[0]);if(!item)throw new Error(`GID#${params[0]} is not found`);return item;}
    if(method==='aria2.tellActive')return lists().filter(item=>item.status==='active'||item.status==='paused');
    if(method==='aria2.tellWaiting')return lists().filter(item=>item.status==='waiting').slice(params[0],params[0]+params[1]);
    if(method==='aria2.tellStopped')return lists().filter(item=>['complete','error','removed'].includes(item.status)).slice(params[0],params[0]+params[1]);
    if(method==='aria2.getOption'){const item=downloads.get(params[0]);if(!item)throw new Error(`GID#${params[0]} is not found`);return item.options;}
    if(method==='aria2.getFiles'){const item=downloads.get(params[0]);if(!item)throw new Error(`GID#${params[0]} is not found`);return item.files;}
    if(method==='aria2.addTorrent'||method==='aria2.addUri'){
      const options=method==='aria2.addTorrent'?params[2]:params[1];
      const uri=method==='aria2.addUri'?params[0][0]:'';
      const infoHash=method==='aria2.addUri'&&uri.startsWith('magnet:')?uri.match(/btih:([a-f0-9]{40})/i)[1].toLowerCase():method==='aria2.addTorrent'?hash:undefined;
      if(infoHash&&lists().some(item=>item.infoHash===infoHash))throw new Error(`InfoHash ${infoHash} is already registered.`);
      const gid=(++sequence).toString(16).padStart(16,'0');
      const name=uri.startsWith('http')?decodeURIComponent(new URL(uri).pathname.split('/').pop()||'download.bin'):'issue.pdf';
      downloads.set(gid,row(infoHash,{gid,dir:options.dir,name:infoHash?name:'http-issue.txt',infoHash:infoHash?undefined:null,status:infoHash?'active':'complete',seeder:infoHash?'true':undefined,seedRatio:options['seed-ratio'],seedTime:options['seed-time'],size:infoHash?12:8,completed:infoHash?12:8}));
      if(!infoHash)downloads.get(gid).infoHash=undefined;
      return gid;
    }
    if(method==='aria2.changeOption'){const item=downloads.get(params[0]);if(!item)throw new Error(`GID#${params[0]} is not found`);if(item.status==='complete')throw new Error('Cannot change option for this download');Object.assign(item.options,params[1]);if(params[1]['seed-time']==='0')item.status='complete';return 'OK';}
    if(method==='aria2.remove'){const item=downloads.get(params[0]);if(!item||item.status==='complete')throw new Error('Active Download not found');item.status='complete';return params[0];}
    if(method==='aria2.forceRemove'){const item=downloads.get(params[0]);if(!item)throw new Error(`GID#${params[0]} is not found`);item.status='removed';return params[0];}
    if(method==='aria2.removeDownloadResult'){if(!downloads.delete(params[0]))throw new Error(`GID#${params[0]} is not found`);return 'OK';}
    throw new Error('Unknown method');
  }
  const fetcher=async(url,options)=>{
    const body=JSON.parse(options.body);
    calls.push({url:String(url),method:body.method,params:body.params,body:options.body});
    if(body.params[0]!=='token:secret-password')return rpcError('Unauthorized');
    try{return json(one(body.method,body.params.slice(1)));}catch(error){return rpcError(error.message);}
  };
  return {calls,downloads,fetcher};
}

test('Aria2 states report seeding, paused seeding, complete torrents, HTTP completion, and errors',()=>{
  assert.equal(describeAria2({status:'active',seeder:'true',totalLength:'12',completedLength:'12',infoHash:hash}).activity,'seeding');
  assert.deepEqual(describeAria2({status:'paused',seeder:'true',totalLength:'12',completedLength:'12',infoHash:hash}),{activity:'paused',paused:true,seeding:true,clientState:'paused'});
  assert.equal(describeAria2({status:'active',seeder:'false',totalLength:'12',completedLength:'4',infoHash:hash}).activity,'downloading');
  assert.equal(describeAria2({status:'waiting',totalLength:'12',completedLength:'0',infoHash:hash}).activity,'queued');
  assert.equal(describeAria2({status:'error',errorCode:'13',infoHash:hash}).activity,'warning');
  assert.equal(describeAria2({status:'complete',totalLength:'12',completedLength:'12',infoHash:hash}).seeding,true);
  assert.equal(describeAria2({status:'complete',totalLength:'8',completedLength:'8'}).seeding,false);
  const progress=torrentProgress({activity:'seeding',paused:false,seeding:true,clientState:'seeding',size:12,amount_left:0,dlspeed:4,eta:-1,state:'seeding'});
  assert.equal(progress.activity,'seeding');assert.equal(progress.speedBytesPerSecond,4);assert.equal(JSON.stringify(progress).includes('save_path'),false);
});

test('seed goals use Aria2 ratio and completion, and unlimited seeding does not expire',()=>{
  assert.equal(aria2GoalsMet({hash,seedRatio:null,seedTimeMinutes:null,ratio:5,status:'active',progress:1}),false);
  assert.equal(aria2GoalsMet({hash,seedRatio:0,seedTimeMinutes:null,ratio:0,status:'active',progress:1}),true);
  assert.equal(aria2GoalsMet({hash,seedRatio:1.5,seedTimeMinutes:null,ratio:1.5,status:'active',progress:1}),true);
  assert.equal(aria2GoalsMet({hash,seedRatio:null,seedTimeMinutes:1,ratio:0,status:'active',progress:1}),false);
  assert.equal(aria2GoalsMet({hash,seedRatio:null,seedTimeMinutes:1,ratio:0,status:'complete',progress:1}),true);
  assert.equal(aria2GoalsMet({hash:'',seedRatio:0,seedTimeMinutes:null,ratio:0,status:'complete',progress:1}),true);
  assert.equal(aria2GoalsMet({hash:'',seedRatio:1.5,seedTimeMinutes:null,ratio:0,status:'complete',progress:1}),false);
  const seeding={hash,progress:1,amount_left:0,activity:'seeding',seeding:true,status:'active',save_path:'/downloads/magarr',seedRatio:1,seedTimeMinutes:null,ratio:1};
  assert.equal(decideAria2Removal({removeCompleted:false,directory:'/downloads/magarr'},seeding),'retain');
  assert.equal(decideAria2Removal({removeCompleted:true,directory:'/downloads/magarr'},{...seeding,save_path:'/downloads/movies'}),'refuse');
  assert.equal(decideAria2Removal({removeCompleted:true,directory:'/downloads/magarr'},{...seeding,seedRatio:null}),'wait');
  assert.equal(decideAria2Removal({removeCompleted:true,directory:'/downloads/magarr'},{...seeding,activity:'downloading',seeding:false,progress:.2,amount_left:4}),'wait');
  assert.equal(decideAria2Removal({removeCompleted:true,directory:'/downloads/magarr'},seeding),'remove');
  assert.throws(()=>normalizeAria2Policy({removeCompleted:true}),/seed_goal_required/);
  assert.throws(()=>normalizeAria2Policy({directory:'relative/path'}));
});

test('Aria2 JSON-RPC sets the magazine directory, keeps HTTP and magnets, and deletion stays gated',async()=>{
  const remote=daemon();
  const client=new Aria2Client({baseUrl:'http://127.0.0.1:6800',apiKey:'secret-password',directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]},remote.fetcher);
  assert.equal(client.mapSavePath('/downloads/magarr/issue.pdf'),'/tmp/host-magazines/issue.pdf');
  assert.equal(client.rpcUrl,'http://127.0.0.1:6800/jsonrpc');
  await client.submit(Buffer.from('fixture-torrent'),{hash,savePath:'/should-not-win'});
  const add=remote.calls.find(call=>call.method==='aria2.addTorrent');
  assert.equal(add.params[0],'token:secret-password');
  assert.equal(add.params[1],Buffer.from('fixture-torrent').toString('base64'));
  assert.deepEqual(add.params[2],[]);
  assert.equal(add.params[3].dir,'/downloads/magarr');
  assert.equal(add.params[3]['seed-ratio'],'0.0');
  assert.equal(add.params[3]['seed-time'],undefined);
  const current=await client.get(hash);
  assert.equal(current.activity,'seeding');assert.equal(current.progress,1);assert.equal(current.save_path,'/downloads/magarr');assert.equal(current.seedRatioOption,0);assert.equal(current.seedTimeOption,null);
  await assert.rejects(client.request('aria2.remove',[current.gid]),/forbidden/);
  await assert.rejects(client.request('aria2.purgeDownloadResult',[]),/forbidden/);
  await assert.rejects(client.removeAfterImport(hash,current),/not allowed/);
  assert.equal(remote.calls.some(call=>call.method==='aria2.remove'||call.method==='aria2.removeDownloadResult'),false);
  const magnet=await client.addUri(`magnet:?xt=urn:btih:${decoy}&dn=movie`,{hash:decoy});
  assert.equal((await client.get(decoy)).save_path,'/downloads/magarr');
  assert.equal(magnet.existing,false);
  const http=await client.addUri('https://downloads.example/issue.bin');
  const httpDownload=await client.getByGid(http.gid);
  assert.equal(httpDownload.hash,'');assert.equal(httpDownload.status,'complete');assert.equal(httpDownload.seeding,false);assert.equal(httpDownload.save_path,'/downloads/magarr');
  const limitedRemote=daemon({initial:[row(hash,{seedRatio:'0.0'})]});
  const limited=new Aria2Client({baseUrl:'http://127.0.0.1:6800/jsonrpc',apiKey:'secret-password',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr'},limitedRemote.fetcher);
  await limited.enforceSeedPolicy(hash);
  const finished=await limited.get(hash);
  assert.equal(finished.seedTimeOption,0);assert.equal(finished.status,'complete');assert.equal(limited.removalDecision(finished),'remove');
  const decoyGid='2'.repeat(16);
  limitedRemote.downloads.set(decoyGid,row(decoy,{gid:decoyGid,name:'movie.txt',dir:'/downloads/movies',seedRatio:'0.0'}));
  const other=await limited.get(decoy);
  await assert.rejects(limited.removeAfterImport(decoy,other),/not allowed/);
  await assert.rejects(limited.enforceSeedPolicy(decoy),/directory verification failed/);
  await limited.removeAfterImport(hash,finished);
  assert.equal(await limited.get(hash),null);assert.equal((await limited.get(decoy)).save_path,'/downloads/movies');
  assert.equal(limitedRemote.calls.some(call=>call.method==='aria2.purgeDownloadResult'),false);
  const old=daemon({version:'1.34.0'});
  await assert.rejects(new Aria2Client({baseUrl:'http://127.0.0.1:6800',apiKey:'secret-password'},old.fetcher).request('aria2.getVersion'),/1\.35\.0/);
});

test('removing one magazine download leaves a different download in the same directory',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/aria2-same-dir-'));
  await writeFile(path.join(root,'issue.pdf'),'magazine');await writeFile(path.join(root,'other.pdf'),'other');
  const shared='/downloads/magarr',other='c'.repeat(40);
  const remote=daemon({initial:[row(hash,{gid:'3'.repeat(16),name:'issue.pdf',seedRatio:'0.0',seedTime:'0',status:'complete'}),row(other,{gid:'4'.repeat(16),name:'other.pdf',seedRatio:'0.0',seedTime:'0',status:'complete',dir:shared})]});
  const client=new Aria2Client({baseUrl:'http://127.0.0.1:6800/jsonrpc',apiKey:'secret-password',seedRatio:0,removeCompleted:true,directory:shared,remoteMappings:[{remote:shared,local:root}]},remote.fetcher);
  const extra=await client.get(other);
  assert.equal(client.removalDecision(extra),'remove');
  await client.removeAfterImport(hash,await client.get(hash));
  await assert.rejects(readFile(path.join(root,'issue.pdf')));
  assert.equal(await readFile(path.join(root,'other.pdf'),'utf8'),'other');
  assert.equal((await client.get(other)).hash,other);
  assert.deepEqual(remote.calls.filter(call=>call.method==='aria2.removeDownloadResult').map(call=>call.params[1]),['3'.repeat(16)]);
});
test('registry stores Aria2 separately from qBittorrent and pins the selected torrent client',async()=>{
  const calls=[];const registry=new ClientRegistry({jobs:{all:()=>[]},legacy:{qbittorrent:{baseUrl:'http://127.0.0.1:8080'}},factories:{qbittorrent:config=>({kind:'qbittorrent',...config,request:async route=>calls.push(route)}),aria2:config=>({kind:'aria2',...config,request:async route=>calls.push(route)}),sabnzbd:config=>config}});
  const item={id:'client-a2',name:'Magazine Aria2',type:'aria2',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:6800/jsonrpc',apiKey:'secret-token',directory:'/downloads/magarr',seedRatio:0,seedTimeMinutes:null,removeCompleted:true,remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]};
  await registry.save({expectedRevision:0,items:[item]});
  const status=registry.status().items.find(entry=>entry.id==='client-a2');
  assert.equal(status.label,undefined);assert.equal(status.directory,'/downloads/magarr');assert.equal(status.seedRatio,0);assert.equal(status.removeCompleted,true);assert.equal(JSON.stringify(status).includes('secret-token'),false);
  assert.equal(registry.select({protocol:'torrent'}).id,'client-a2');
  assert.equal(registry.forJob({protocol:'torrent'}).kind,'qbittorrent');
  const job=registry.pin({id:hash,protocol:'torrent',state:'submitting'});
  assert.equal(job.downloadClientId,'client-a2');assert.equal(registry.forJob(job).directory,'/downloads/magarr');
  await registry.test('client-a2');assert.deepEqual(calls,['aria2.getVersion']);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,apiKey:'',seedRatio:null,removeCompleted:true}]}),/seed_goal_required/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,apiKey:'',username:'magarr',password:'secret'}]}),/invalid_client_credentials/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{id:'sab',name:'SAB',type:'sabnzbd',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:8081',apiKey:'key',removeCompleted:true,seedRatio:1}]}),/invalid_client/);
});

test('completed Aria2 import removes the magazine download after the seed goal and reports the client',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/aria2-import-')),host=path.join(root,'host'),bytes='%PDF-1.4\na2';
  await mkdir(host);await writeFile(path.join(host,'issue.pdf'),bytes);
  const remote=daemon({initial:[row(hash,{size:Buffer.byteLength(bytes),completed:Buffer.byteLength(bytes),name:'issue.pdf'})]});
  const client=new Aria2Client({baseUrl:'http://127.0.0.1:6800/jsonrpc',apiKey:'secret-password',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:host}]},remote.fetcher);
  const jobs=new JobStore(':memory:');try{jobs.save({id:hash,issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')},'Prepared');
    const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2024-01',coverLabel:'January 2024'}}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title:'MagPi'}}};
    await new TorrentWorker({jobs,qbit:client,metadata,inspect:async()=>({pages:1})}).tick();
    const job=jobs.get(hash);assert.equal(job.state,'imported');assert.equal(job.torrentRemoved,true);assert.equal(await readFile(job.import.destination,'utf8'),bytes);
    await assert.rejects(readFile(path.join(host,'issue.pdf')));
    assert.equal(remote.calls.some(call=>call.method==='aria2.removeDownloadResult'),true);
    const progress=new DownloadProgress({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-a2'}]},downloadClients:new ClientRegistry({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-a2'}]},record:{revision:1,items:[{id:'client-a2',name:'Aria2',kind:'aria2',baseUrl:'http://127.0.0.1:6800/jsonrpc',enabled:true,priority:1,tags:[]}],legacyOverrides:[]},factories:{aria2:()=>client}}),clock:()=>1});
    await progress.refresh({jobs:progress.jobs.all()});
    assert.equal(progress.snapshot.items[0].client,'Aria2');
  }finally{jobs.close();}
});
