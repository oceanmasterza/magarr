import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {RtorrentClient} from '../src/rtorrent-client.mjs';
import {decodeXmlRpcCall,encodeXmlRpcFault,encodeXmlRpcResponse} from '../src/rtorrent-xmlrpc.mjs';
import {decideRtorrentRemoval,describeRtorrent,normalizeRtorrentPolicy,rtorrentGoalsMet} from '../src/rtorrent-policy.mjs';
import {torrentProgress,DownloadProgress} from '../src/download-progress.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {TorrentWorker} from '../src/worker.mjs';
import {JobStore} from '../src/jobs.mjs';

const hash='a'.repeat(40),decoy='b'.repeat(40);
function xml(value,status=200){return new Response(encodeXmlRpcResponse(value),{status,headers:{'Content-Type':'text/xml'}});}
function fault(message){return new Response(encodeXmlRpcFault(-501,message),{status:200,headers:{'Content-Type':'text/xml'}});}
function row(id,extra={}){return {hash:id,name:'issue.pdf',directory:'/downloads/magarr',label:'magarr',state:1,is_active:1,is_open:1,complete:1,hashing:0,ratio:0,down_rate:0,size:12,completed:12,left:0,message:'Tracker: [Tried all trackers.]',finished:1_700_000_000,custom:{'magarr-ratio':'','magarr-minutes':''},files:[{name:'issue.pdf',size:12,done:1,chunks:1}],...extra};}
function daemon({version='0.9.8',initial=[]}={}){
  const torrents=new Map(initial.map(item=>[item.hash.toLowerCase(),structuredClone(item)])),calls=[];
  const read={
    'd.hash':item=>item.hash.toUpperCase(),'d.name':item=>item.name,'d.directory':item=>item.directory,'d.base_path':item=>`${item.directory.replace(/\/$/,'')}/${item.files[0].name}`,'d.custom1':item=>item.label,'d.is_active':item=>item.is_active,'d.is_open':item=>item.is_open,'d.complete':item=>item.complete,'d.state':item=>item.state,'d.hashing':item=>item.hashing,'d.ratio':item=>item.ratio,'d.down.rate':item=>item.down_rate,'d.size_bytes':item=>item.size,'d.completed_bytes':item=>item.completed,'d.left_bytes':item=>item.left,'d.message':item=>item.message,'d.timestamp.finished':item=>item.finished,'d.up.total':()=>0,'d.down.total':()=>0
  };
  function one(method,params){
    if(method==='system.client_version')return version;
    if(method==='system.api_version')return '10';
    if(method==='system.multicall')return params[0].map(call=>{try{return [one(call.methodName,call.params)];}catch(error){return {faultCode:-501,faultString:error.message};}});
    if(method==='load.raw_start'){const id=hash,directory=String(params[2]).replace('d.directory.set=',''),label=String(params[3]).replace('d.custom1.set=','');torrents.set(id,row(id,{directory,label,name:'issue.pdf'}));return 0;}
    if(method==='d.custom.set'){const item=torrents.get(String(params[0]).toLowerCase());if(!item)throw new Error('Could not find info-hash.');item.custom[params[1]]=params[2];return 0;}
    if(method==='d.custom'){const item=torrents.get(String(params[0]).toLowerCase());if(!item)throw new Error('Could not find info-hash.');return item.custom[params[1]]||'';}
    if(method==='f.multicall'){const item=torrents.get(String(params[0]).toLowerCase());if(!item)throw new Error('Could not find info-hash.');return item.files.map(file=>[file.name,file.size,file.done,file.chunks]);}
    if(method==='d.stop'){const item=torrents.get(String(params[0]).toLowerCase());if(!item)throw new Error('Could not find info-hash.');item.state=0;item.is_active=0;return 0;}
    if(method==='d.close'){const item=torrents.get(String(params[0]).toLowerCase());if(!item)throw new Error('Could not find info-hash.');item.is_open=0;return 0;}
    if(method==='d.erase'){if(!torrents.delete(String(params[0]).toLowerCase()))throw new Error('Could not find info-hash.');return 0;}
    if(method==='execute.nothrow')return 0;
    if(read[method]){const item=torrents.get(String(params[0]).toLowerCase());if(!item)throw new Error('Could not find info-hash.');return read[method](item);}
    throw new Error('Unknown method');
  }
  const fetcher=async(url,options)=>{
    const body=String(options.body),call=decodeXmlRpcCall(body);
    calls.push({url:String(url),method:call.method,params:call.params,authorization:options.headers.Authorization||'',body});
    try{return xml(one(call.method,call.params));}catch(error){return fault(error.message);}
  };
  return {calls,torrents,fetcher};
}

test('rTorrent states report stopped seeding, paused seeding, active seeding, and hashing',()=>{
  assert.deepEqual(describeRtorrent({state:0,is_active:0,complete:1,left_bytes:0,hashing:0,message:'Tracker: [Couldn\'t connect to server]'}),{activity:'paused',paused:true,seeding:true,clientState:'stopped'});
  assert.deepEqual(describeRtorrent({state:0,is_active:0,complete:0,left_bytes:10,hashing:0,message:''}),{activity:'paused',paused:true,seeding:false,clientState:'stopped'});
  assert.deepEqual(describeRtorrent({state:1,is_active:0,complete:1,left_bytes:0,hashing:0,message:''}),{activity:'paused',paused:true,seeding:true,clientState:'paused'});
  assert.equal(describeRtorrent({state:1,is_active:1,complete:1,left_bytes:0,hashing:0,message:'Tracker: [Tried all trackers.]'}).activity,'seeding');
  assert.equal(describeRtorrent({state:1,is_active:1,complete:0,left_bytes:8,hashing:0,message:''}).activity,'downloading');
  assert.equal(describeRtorrent({state:1,is_active:1,complete:0,left_bytes:8,hashing:2,message:''}).activity,'queued');
  assert.equal(describeRtorrent({state:1,is_active:1,complete:1,left_bytes:0,hashing:0,message:'Could not open file'}).activity,'warning');
  const progress=torrentProgress({activity:'seeding',paused:false,seeding:true,clientState:'seeding',size:10,amount_left:0,dlspeed:4,eta:-1,state:'seeding'});
  assert.equal(progress.activity,'seeding');assert.equal(progress.clientState,'seeding');assert.equal(progress.speedBytesPerSecond,4);assert.equal(JSON.stringify(progress).includes('save_path'),false);
});

test('seed goals use the per-torrent rTorrent custom ratio or minutes and ignore unlimited seeding',()=>{
  assert.equal(rtorrentGoalsMet({magarrRatio:'',magarrMinutes:'',ratio:5,secondsSeeding:99999}),false);
  assert.equal(rtorrentGoalsMet({magarrRatio:'0',magarrMinutes:'',ratio:0,secondsSeeding:0}),true);
  assert.equal(rtorrentGoalsMet({magarrRatio:1.5,magarrMinutes:null,ratio:1.5,secondsSeeding:0}),true);
  assert.equal(rtorrentGoalsMet({magarrRatio:'',magarrMinutes:'1',ratio:0,secondsSeeding:60}),true);
  assert.equal(rtorrentGoalsMet({magarrRatio:'',magarrMinutes:'1',ratio:0,secondsSeeding:59}),false);
  const seeding={progress:1,amount_left:0,activity:'seeding',seeding:true,label:'magarr',magarrRatio:'1',magarrMinutes:'',ratio:1,secondsSeeding:0};
  assert.equal(decideRtorrentRemoval({removeCompleted:false},seeding),'retain');
  assert.equal(decideRtorrentRemoval({removeCompleted:true},{...seeding,label:'movies'}),'refuse');
  assert.equal(decideRtorrentRemoval({removeCompleted:true},{...seeding,magarrRatio:'',magarrMinutes:''}),'wait');
  assert.equal(decideRtorrentRemoval({removeCompleted:true},{...seeding,activity:'downloading',seeding:false,progress:.2,amount_left:4}),'wait');
  assert.equal(decideRtorrentRemoval({removeCompleted:true},seeding),'remove');
  assert.throws(()=>normalizeRtorrentPolicy({removeCompleted:true}),/seed_goal_required/);
  assert.throws(()=>normalizeRtorrentPolicy({directory:'relative/path'}));
  assert.throws(()=>normalizeRtorrentPolicy({directory:'/downloads/a=b'}));
});

test('rTorrent XML-RPC sets the magarr label and download directory, and deletion stays gated',async()=>{
  const remote=daemon();
  const client=new RtorrentClient({baseUrl:'http://127.0.0.1:8080',username:'magarr',password:'secret-password',directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]},remote.fetcher);
  assert.equal(client.mapSavePath('/downloads/magarr/issue.pdf'),'/tmp/host-magazines/issue.pdf');
  assert.equal(client.rpcUrl,'http://127.0.0.1:8080/RPC2');
  assert.equal(new RtorrentClient({baseUrl:'http://127.0.0.1/rutorrent/plugins/httprpc/action.php'}).rpcUrl,'http://127.0.0.1/rutorrent/plugins/httprpc/action.php');
  await client.submit(Buffer.from('fixture'),{hash,savePath:'/should-not-win'});
  const add=remote.calls.find(call=>call.method==='load.raw_start');
  assert.equal(add.params[2],'d.directory.set=/downloads/magarr');assert.equal(add.params[3],'d.custom1.set=magarr');assert.equal(Buffer.isBuffer(add.params[1]),true);assert.equal(add.params[1].equals(Buffer.from('fixture')),true);
  assert.match(add.authorization,/^Basic /);assert.equal(add.body.includes('secret-password'),false);
  const sets=remote.calls.filter(call=>call.method==='d.custom.set');
  assert.deepEqual(sets.map(call=>call.params),[ [hash,'magarr-ratio',''],[hash,'magarr-minutes',''] ]);
  const current=await client.get(hash);
  assert.equal(current.activity,'seeding');assert.equal(current.progress,1);assert.equal(current.label,'magarr');assert.equal(current.save_path,'/downloads/magarr');assert.equal(current.ratio,0);
  await assert.rejects(client.request('d.erase',[hash]),/forbidden/);
  await assert.rejects(client.request('execute.nothrow',['','/bin/rm','-f','--','/downloads/magarr/issue.pdf']),/forbidden/);
  await assert.rejects(client.removeAfterImport(hash,current),/not allowed/);
  assert.equal(remote.calls.some(call=>call.method==='d.erase'||call.method==='execute.nothrow'),false);
  const limitedRemote=daemon({initial:[row(hash)]});
  const limited=new RtorrentClient({baseUrl:'http://127.0.0.1:8080/RPC2',username:'magarr',password:'secret-password',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr'},limitedRemote.fetcher);
  await limited.enforceSeedPolicy(hash);
  const finished=await limited.get(hash);
  assert.equal(finished.magarrRatio,'0');assert.equal(finished.magarrMinutes,'');assert.equal(limited.removalDecision(finished),'remove');
  limitedRemote.torrents.set(decoy,row(decoy,{name:'movie.txt',label:'movies',directory:'/downloads/movies',files:[{name:'movie.txt',size:4,done:1,chunks:1}]}));
  const other=await limited.get(decoy);
  await assert.rejects(limited.removeAfterImport(decoy,other),/not allowed/);
  await assert.rejects(limited.enforceSeedPolicy(decoy),/label verification failed/);
  await limited.removeAfterImport(hash,finished);
  const removal=limitedRemote.calls.filter(call=>call.method==='d.erase');
  assert.equal(removal.length,1);assert.deepEqual(removal[0].params,[hash]);
  assert.deepEqual(limitedRemote.calls.find(call=>call.method==='execute.nothrow').params,['','/bin/rm','-f','--','/downloads/magarr/issue.pdf']);
  assert.equal(await limited.get(hash),null);assert.equal((await limited.get(decoy)).label,'movies');
  const old=daemon({version:'0.9.6'});
  await assert.rejects(new RtorrentClient({baseUrl:'http://127.0.0.1:8080'},old.fetcher).request('system.client_version'),/0\.9\.7/);
});

test('registry stores rTorrent separately from qBittorrent and pins the selected torrent client',async()=>{
  const calls=[];const registry=new ClientRegistry({jobs:{all:()=>[]},legacy:{qbittorrent:{baseUrl:'http://127.0.0.1:8080'}},factories:{qbittorrent:config=>({kind:'qbittorrent',...config,request:async route=>calls.push(route)}),rtorrent:config=>({kind:'rtorrent',...config,request:async route=>calls.push(route)}),sabnzbd:config=>config}});
  const item={id:'client-rt',name:'Magazine rTorrent',type:'rtorrent',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:8080/RPC2',username:'magarr',password:'secret-password',directory:'/downloads/magarr',seedRatio:0,seedTimeMinutes:null,removeCompleted:true,remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]};
  await registry.save({expectedRevision:0,items:[item]});
  const status=registry.status().items.find(entry=>entry.id==='client-rt');
  assert.equal(status.label,'magarr');assert.equal(status.seedRatio,0);assert.equal(status.removeCompleted,true);assert.equal(JSON.stringify(status).includes('secret-password'),false);
  assert.equal(registry.select({protocol:'torrent'}).id,'client-rt');
  assert.equal(registry.forJob({protocol:'torrent'}).kind,'qbittorrent');
  const job=registry.pin({id:hash,protocol:'torrent',state:'submitting'});
  assert.equal(job.downloadClientId,'client-rt');assert.equal(registry.forJob(job).directory,'/downloads/magarr');
  await registry.test('client-rt');assert.deepEqual(calls,['system.client_version']);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',seedRatio:null,removeCompleted:true}]}),/seed_goal_required/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',cookie:'SID=secret'}]}),/invalid_client_credentials/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{id:'sab',name:'SAB',type:'sabnzbd',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:8081',apiKey:'key',removeCompleted:true,seedRatio:1}]}),/invalid_client/);
});

test('completed rTorrent import removes the labeled download after the seed goal and reports the client',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/rtorrent-import-')),host=path.join(root,'host'),bytes='%PDF-1.4\nrt';
  await mkdir(host);await writeFile(path.join(host,'issue.pdf'),bytes);
  const remote=daemon({initial:[row(hash,{size:Buffer.byteLength(bytes),completed:Buffer.byteLength(bytes),files:[{name:'issue.pdf',size:Buffer.byteLength(bytes),done:1,chunks:1}]})]});
  const client=new RtorrentClient({baseUrl:'http://127.0.0.1:8080/RPC2',seedRatio:0,removeCompleted:true,directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:host}]},remote.fetcher);
  const jobs=new JobStore(':memory:');try{jobs.save({id:hash,issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')},'Prepared');
    const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2024-01',coverLabel:'January 2024'}}:kind==='edition'?{document:{publicationId:'magpi',label:'English'}}:{document:{title:'MagPi'}}};
    await new TorrentWorker({jobs,qbit:client,metadata,inspect:async()=>({pages:1})}).tick();
    const job=jobs.get(hash);assert.equal(job.state,'imported');assert.equal(job.torrentRemoved,true);assert.equal(await readFile(job.import.destination,'utf8'),bytes);
    assert.equal(remote.calls.some(call=>call.method==='d.erase'&&call.params[0]===hash),true);
    assert.equal(remote.calls.some(call=>call.method==='execute.nothrow'&&call.params[4]===`/downloads/magarr/issue.pdf`),true);
    const progress=new DownloadProgress({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-rt'}]},downloadClients:new ClientRegistry({jobs:{all:()=>[{id:hash,protocol:'torrent',state:'downloading',downloadClientId:'client-rt'}]},record:{revision:1,items:[{id:'client-rt',name:'rTorrent',kind:'rtorrent',baseUrl:'http://127.0.0.1:8080/RPC2',enabled:true,priority:1,tags:[]}],legacyOverrides:[]},factories:{rtorrent:()=>client}}),clock:()=>1});
    await progress.refresh({jobs:progress.jobs.all()});
    assert.equal(progress.snapshot.items[0].client,'rTorrent');
  }finally{jobs.close();}
});

test('real rTorrent XML responses decode version, empty lists, and faults',async()=>{
  const {decodeXmlRpc}=await import('../src/rtorrent-xmlrpc.mjs');
  assert.equal(decodeXmlRpc('<?xml version="1.0" encoding="UTF-8"?>\r\n<methodResponse>\r\n<params>\r\n<param><value><string>0.9.8</string></value></param>\r\n</params>\r\n</methodResponse>\r\n'),'0.9.8');
  assert.deepEqual(decodeXmlRpc('<?xml version="1.0" encoding="UTF-8"?>\r\n<methodResponse>\r\n<params>\r\n<param><value><array><data>\r\n</data></array></value></param>\r\n</params>\r\n</methodResponse>\r\n'),[]);
  let thrown;try{decodeXmlRpc('<?xml version="1.0" encoding="UTF-8"?>\r\n<methodResponse>\r\n<fault>\r\n<value><struct>\r\n<member><name>faultCode</name>\r\n<value><i4>-501</i4></value></member>\r\n<member><name>faultString</name>\r\n<value><string>Could not find info-hash.</string></value></member>\r\n</struct></value>\r\n</fault>\r\n</methodResponse>\r\n');}catch(error){thrown=error;}
  assert.equal(thrown?.faultCode,-501);assert.equal(thrown?.faultString,'Could not find info-hash.');
});
