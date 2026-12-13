import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {FloodClient} from '../src/flood-client.mjs';
import {decideFloodRemoval,describeFlood,floodGoalsMet,normalizeFloodPolicy} from '../src/flood-policy.mjs';
import {torrentProgress,DownloadProgress} from '../src/download-progress.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {TorrentWorker} from '../src/worker.mjs';
import {JobStore} from '../src/jobs.mjs';
import {auditImports} from '../src/integrity-audit.mjs';

const hash='a'.repeat(40),decoy='b'.repeat(40),token='eyJhbGciOiJub25lIn0.eyJ1c2VybmFtZSI6Im1hZ2FyciJ9.sig';
function response(body,status=200,extra={}){const headers={'Content-Type':'application/json',...extra};return new Response(body==null?'':JSON.stringify(body),{status,headers});}
function torrent(id,extra={}){
  const directory=extra.directory||'/downloads/magarr',name=extra.name||'issue.pdf',size=extra.size??12,done=extra.completed??size;
  return {bytesDone:done,dateFinished:extra.dateFinished??1_700_000_000,directory,downRate:extra.downRate??0,eta:-1,hash:id.toUpperCase(),hostFile:extra.hostFile,name,percentComplete:extra.percent??(done===size?100:size?done/size*100:0),ratio:extra.ratio??0,sizeBytes:size,status:extra.status||['complete','inactive','seeding'],tags:extra.tags??['magarr']};
}
function daemon({tags=true,client='qBittorrent',initial=[]}={}){
  const torrents=new Map(initial.map(item=>[item.hash.toLowerCase(),structuredClone(item)])),calls=[];
  const fetcher=async(url,options)=>{
    const route=new URL(url).pathname.replace(/^\/api\//,''),method=options.method||'GET',body=options.body?JSON.parse(options.body):null;
    calls.push({route,method,body,cookie:options.headers?.Cookie||''});
    if(route==='auth/authenticate'){if(body?.username!=='magarr'||body?.password!=='secret-password')return response({message:'Failed login.'},401);return response({success:true,username:'magarr',level:10},200,{'set-cookie':`jwt=${token}; Path=/; HttpOnly`});}
    if(!String(options.headers?.Cookie||'').includes(`jwt=${token}`))return response({message:'Unauthorized'},401);
    if(route==='client/connection-test')return response({isConnected:true});
    if(route==='client/capabilities')return response({client,tags,initialSeeding:client==='qBittorrent',sequential:false,torrentPriority:'queue',filePriority:true,add:{url:true,magnet:true,basePath:true},move:{files:false,checkHash:false,basePath:false},trackers:{toggle:false,remove:true},clientSettings:[]});
    if(route==='torrents'&&method==='GET')return response({id:1,torrents:Object.fromEntries([...torrents.values()].map(item=>[item.hash,item]))});
    const contents=/^torrents\/([a-f0-9]{40})\/contents$/i.exec(route);
    if(contents&&method==='GET'){const item=torrents.get(contents[1].toLowerCase());if(!item)return response({message:'missing'},404);return response([{index:0,path:item.name,filename:item.name,percentComplete:item.percentComplete,priority:1,sizeBytes:item.sizeBytes}]);}
    if(route==='torrents/add-files'){const id=hash,name='issue.pdf';if(torrents.has(id))return response([],202);torrents.set(id,torrent(id,{directory:body.destination,tags:body.tags||[],name}));return response([id.toUpperCase()]);}
    if(route==='torrents/tags'){const item=torrents.get(String(body.hashes[0]).toLowerCase());if(!item)return response({message:'missing'},404);item.tags=[...body.tags];return response(null);}
    if(route==='torrents/delete'){const id=String(body.hashes[0]).toLowerCase(),item=torrents.get(id);if(!item||body.deleteData!==true)return response({message:'rejected'},500);torrents.delete(id);if(item.hostFile)await rm(item.hostFile,{force:true});return response(null);}
    return response({message:'nope'},404);
  };
  return {calls,torrents,fetcher};
}

test('Flood states report seeding, paused seeding, queued seeding, downloading, and errors',()=>{
  assert.equal(describeFlood({status:['complete','inactive','seeding'],percentComplete:100}).activity,'seeding');
  assert.deepEqual(describeFlood({status:['complete','inactive','stopped'],percentComplete:100}),{activity:'paused',paused:true,seeding:true,clientState:'stopped'});
  assert.equal(describeFlood({status:['complete','inactive','seeding','queued'],percentComplete:100}).activity,'queued');
  assert.equal(describeFlood({status:['active','downloading'],percentComplete:40}).activity,'downloading');
  assert.equal(describeFlood({status:['error','inactive','stopped'],percentComplete:0}).activity,'warning');
  assert.equal(describeFlood({status:['complete','checking'],percentComplete:100}).activity,'queued');
  assert.equal(describeFlood({status:['complete','active','seeding','warning'],percentComplete:100}).activity,'seeding');
  const progress=torrentProgress({activity:'seeding',paused:false,seeding:true,clientState:'seeding',size:12,amount_left:0,dlspeed:4,eta:-1,state:'seeding'});
  assert.equal(progress.activity,'seeding');assert.equal(progress.speedBytesPerSecond,4);assert.equal(JSON.stringify(progress).includes('save_path'),false);
});

test('seed goals use Flood tags, and unlimited seeding does not expire',()=>{
  const seeding={hash,progress:1,amount_left:0,activity:'seeding',seeding:true,paused:false,label:'magarr',tagsSupported:true,save_path:'/downloads/magarr',ratio:0,secondsSeeding:0,magarrRatio:null,magarrMinutes:null};
  assert.equal(floodGoalsMet(seeding),false);
  assert.equal(floodGoalsMet({...seeding,magarrRatio:0,ratio:0}),true);
  assert.equal(floodGoalsMet({...seeding,magarrRatio:1.5,ratio:1.4}),false);
  assert.equal(floodGoalsMet({...seeding,magarrMinutes:1,secondsSeeding:59}),false);
  assert.equal(floodGoalsMet({...seeding,magarrMinutes:1,secondsSeeding:60}),true);
  assert.equal(floodGoalsMet({...seeding,tagsSupported:false,seedRatio:0,seedTimeMinutes:null,magarrRatio:null}),true);
  assert.equal(decideFloodRemoval({removeCompleted:false,directory:'/downloads/magarr'},seeding),'retain');
  assert.equal(decideFloodRemoval({removeCompleted:true,directory:'/downloads/magarr'},{...seeding,magarrRatio:0,save_path:'/downloads/movies'}),'refuse');
  assert.equal(decideFloodRemoval({removeCompleted:true,directory:'/downloads/magarr'},{...seeding,label:'movies',magarrRatio:0}),'refuse');
  assert.equal(decideFloodRemoval({removeCompleted:true,directory:'/downloads/magarr'},{...seeding,activity:'queued',magarrRatio:0}),'wait');
  assert.equal(decideFloodRemoval({removeCompleted:true,directory:'/downloads/magarr'},{...seeding,magarrRatio:0}),'remove');
  assert.equal(decideFloodRemoval({removeCompleted:true,directory:'/downloads/magarr'},{...seeding,tagsSupported:false,label:'',seedRatio:0,save_path:'/downloads/movies'}),'refuse');
  assert.throws(()=>normalizeFloodPolicy({removeCompleted:true}),/seed_goal_required/);
  assert.throws(()=>normalizeFloodPolicy({directory:'relative/path'}));
});

test('Flood API sets the magazine tag and directory, and deletion stays gated',async()=>{
  const remote=daemon();
  const client=new FloodClient({baseUrl:'http://127.0.0.1:3000',username:'magarr',password:'secret-password',directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]},remote.fetcher);
  assert.equal(client.mapSavePath('/downloads/magarr/issue.pdf'),'/tmp/host-magazines/issue.pdf');
  const connected=await client.request('client/connection-test');
  assert.equal(connected.isConnected,true);assert.equal(client.backend,'qBittorrent');assert.equal(client.tagsSupported,true);
  await client.submit(Buffer.from('fixture-torrent'),{hash,savePath:'/should-not-win'});
  const add=remote.calls.find(call=>call.route==='torrents/add-files');
  assert.equal(add.body.destination,'/downloads/magarr');
  assert.deepEqual(add.body.tags,['magarr']);
  assert.equal(add.body.start,true);assert.equal(add.body.isBasePath,false);
  assert.equal(add.body.files[0],Buffer.from('fixture-torrent').toString('base64'));
  const current=await client.get(hash);
  assert.equal(current.activity,'seeding');assert.equal(current.progress,1);assert.equal(current.label,'magarr');assert.equal(current.magarrRatio,null);assert.equal(current.save_path,'/downloads/magarr');assert.equal(current.backend,'qBittorrent');
  await assert.rejects(client.request('torrents/delete',{method:'POST',body:{hashes:[hash.toUpperCase()],deleteData:true}}),/forbidden/);
  await assert.rejects(client.request('torrents/stop',{method:'POST',body:{hashes:[hash.toUpperCase()]}}),/forbidden/);
  await assert.rejects(client.removeAfterImport(hash,current),/not allowed/);
  assert.equal(remote.calls.some(call=>call.route==='torrents/delete'),false);
  const limitedRemote=daemon({initial:[torrent(hash)]});
  const limited=new FloodClient({baseUrl:'http://127.0.0.1:3000/api',username:'magarr',password:'secret-password',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr'},limitedRemote.fetcher);
  await limited.enforceSeedPolicy(hash);
  const finished=await limited.get(hash);
  assert.equal(finished.magarrRatio,0);assert.equal(finished.label,'magarr');assert.equal(limited.removalDecision(hash,finished),'remove');
  limitedRemote.torrents.set(decoy,torrent(decoy,{name:'movie.txt',directory:'/downloads/movies',tags:['movies']}));
  const other=await limited.get(decoy);
  assert.equal(other.label,'');assert.equal(limited.removalDecision(decoy,other),'refuse');
  await assert.rejects(limited.removeAfterImport(decoy,other),/not allowed/);
  await assert.rejects(limited.enforceSeedPolicy(decoy),/tag verification failed/);
  const sameDir=torrent('c'.repeat(40),{name:'other.pdf',tags:['movies'],directory:'/downloads/magarr'});
  limitedRemote.torrents.set(sameDir.hash.toLowerCase(),sameDir);
  await assert.rejects(limited.removeAfterImport(sameDir.hash.toLowerCase(),await limited.get(sameDir.hash)),/not allowed/);
  await limited.removeAfterImport(hash,finished);
  assert.equal(await limited.get(hash),null);assert.equal((await limited.get(decoy)).save_path,'/downloads/movies');
  assert.deepEqual(limitedRemote.calls.filter(call=>call.route==='torrents/delete').map(call=>call.body),[{hashes:[hash.toUpperCase()],deleteData:true}]);
});

test('a backend without tags isolates by directory and does not send a tag',async()=>{
  const remote=daemon({tags:false,client:'Deluge'});
  const client=new FloodClient({baseUrl:'http://127.0.0.1:3000',username:'magarr',password:'secret-password',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr'},remote.fetcher);
  await client.submit(Buffer.from('fixture-torrent'),{hash});
  const add=remote.calls.find(call=>call.route==='torrents/add-files');
  assert.equal(Object.hasOwn(add.body,'tags'),false);
  assert.equal(remote.calls.some(call=>call.route==='torrents/tags'),false);
  const current=await client.get(hash);
  assert.equal(current.tagsSupported,false);assert.equal(current.seedRatio,0);assert.equal(client.removalDecision(hash,current),'remove');
  remote.torrents.set(decoy,torrent(decoy,{directory:'/downloads/movies',tags:[]}));
  await assert.rejects(client.removeAfterImport(decoy,await client.get(decoy)),/not allowed/);
  const sibling='c'.repeat(40);
  remote.torrents.set(sibling,torrent(sibling,{name:'other.pdf',directory:'/downloads/magarr',tags:[]}));
  const other=await client.get(sibling);
  assert.equal(client.removalDecision(sibling,other),'remove');
  await client.removeAfterImport(hash,current);
  assert.equal(await client.get(hash),null);assert.equal((await client.get(sibling)).hash,sibling);
});

test('registry stores Flood separately from qBittorrent and pins the selected torrent client',async()=>{
  const calls=[];const registry=new ClientRegistry({jobs:{all:()=>[]},legacy:{qbittorrent:{baseUrl:'http://127.0.0.1:8080'}},factories:{qbittorrent:config=>({kind:'qbittorrent',...config,request:async route=>calls.push(route)}),flood:config=>({kind:'flood',...config,request:async route=>calls.push(route)}),sabnzbd:config=>config}});
  const item={id:'client-fl',name:'Magazine Flood',type:'flood',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:3000',username:'magarr',password:'secret-password',directory:'/downloads/magarr',seedRatio:0,seedTimeMinutes:null,removeCompleted:true,remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]};
  await registry.save({expectedRevision:0,items:[item]});
  const status=registry.status().items.find(entry=>entry.id==='client-fl');
  assert.equal(status.tag,'magarr');assert.equal(status.category,undefined);assert.equal(status.directory,'/downloads/magarr');assert.equal(status.seedRatio,0);assert.equal(status.removeCompleted,true);assert.equal(JSON.stringify(status).includes('secret-password'),false);
  assert.equal(registry.select({protocol:'torrent'}).id,'client-fl');
  assert.equal(registry.forJob({protocol:'torrent'}).kind,'qbittorrent');
  const job=registry.pin({id:hash,protocol:'torrent',state:'submitting'});
  assert.equal(job.downloadClientId,'client-fl');assert.equal(registry.forJob(job).directory,'/downloads/magarr');
  await registry.test('client-fl');assert.deepEqual(calls,['client/connection-test']);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',seedRatio:null,removeCompleted:true}]}),/seed_goal_required/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',apiKey:'secret'}]}),/invalid_client_credentials/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',cookie:'jwt'}]}),/invalid_client_credentials/);
});

test('completed Flood import removes one magazine torrent after the seed goal and reports the client',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/flood-import-')),bytes='%PDF-1.4\nfl';
  await writeFile(path.join(root,'issue.pdf'),bytes);
  const remote=daemon({initial:[torrent(hash,{directory:root,size:Buffer.byteLength(bytes),completed:Buffer.byteLength(bytes),tags:['magarr','magarr:ratio=0'],hostFile:path.join(root,'issue.pdf')})]});
  const client=new FloodClient({baseUrl:'http://127.0.0.1:3000',username:'magarr',password:'secret-password',seedRatio:0,removeCompleted:true,directory:root,remoteMappings:[{remote:root,local:root}]},remote.fetcher);
  const jobs=new JobStore(':memory:');try{jobs.save({id:hash,issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')},'Prepared');
    const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2024-01',coverLabel:'January 2024'}}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title:'MagPi'}}};
    await new TorrentWorker({jobs,qbit:client,metadata,inspect:async()=>({pages:1})}).tick();
    const job=jobs.get(hash);assert.equal(job.state,'imported');assert.equal(job.torrentRemoved,true);assert.equal(await readFile(job.import.destination,'utf8'),bytes);
    await assert.rejects(readFile(path.join(root,'issue.pdf')));
    assert.equal(remote.calls.some(call=>call.route==='torrents/delete'&&call.body.deleteData===true&&call.body.hashes.length===1),true);
    const progress=new DownloadProgress({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-fl'}]},downloadClients:new ClientRegistry({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-fl'}]},record:{revision:1,items:[{id:'client-fl',name:'Flood',kind:'flood',baseUrl:'http://127.0.0.1:3000',enabled:true,priority:1,tags:[]}],legacyOverrides:[]},factories:{flood:()=>client}}),clock:()=>1});
    await progress.refresh({jobs:progress.jobs.all()});
    assert.equal(progress.snapshot.items[0].client,'Flood');
    const report=await auditImports([{...job,import:{...job.import,source:job.import.destination}}],{get:async()=>({clientKind:'flood',state:'seeding',activity:'seeding',paused:false,progress:1,amount_left:0,magarrRatio:null,magarrMinutes:null})});
    assert.equal(report.passed,true);
    const limited=await auditImports([{...job,import:{...job.import,source:job.import.destination}}],{get:async()=>({clientKind:'flood',state:'seeding',activity:'seeding',paused:false,progress:1,amount_left:0,magarrRatio:0,magarrMinutes:null})});
    assert.equal(limited.passed,false);assert.ok(limited.items[0].errors.includes('torrent-sharing-limit-not-unlimited'));
  }finally{jobs.close();}
});
