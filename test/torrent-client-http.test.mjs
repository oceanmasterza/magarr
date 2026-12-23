// Full-cycle checks against local fake HTTP servers. No real download client is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {ProwlarrClient,QbitClient} from '../src/clients.mjs';
import {magnetInfo} from '../src/torrent.mjs';
import {AcquisitionService} from '../src/acquisition.mjs';
import {defaultProfile} from '../src/quality.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {describeTorrent} from '../src/qbittorrent-policy.mjs';
import {TransmissionClient} from '../src/transmission-client.mjs';
import {Aria2Client} from '../src/aria2-client.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {createTorrentRouter} from '../src/client-routing.mjs';
import {decodeXmlRpc,decodeXmlRpcCall,encodeXmlRpcResponse,encodeXmlRpcFault} from '../src/rtorrent-xmlrpc.mjs';
import {DelugeClient} from '../src/deluge-client.mjs';
import {RtorrentClient} from '../src/rtorrent-client.mjs';
import {FloodClient} from '../src/flood-client.mjs';
import {DownloadStationClient} from '../src/download-station-client.mjs';
import {SabClient} from '../src/usenet.mjs';
import {testFailureText} from '../web/download-client-settings.js';
import path from 'node:path';

const hash='0123456789abcdef0123456789abcdef01234567';
const destructive=/delete|remove|erase|pause|stop|setLocation|set-location|move|rename|recheck/i;
async function serve(handler){
  const server=http.createServer((req,res)=>{const chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',()=>Promise.resolve().then(()=>handler(req,Buffer.concat(chunks),res)).catch(error=>{res.writeHead(500);res.end(String(error.message));}));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {origin:`http://127.0.0.1:${server.address().port}`,close:()=>new Promise(resolve=>{server.closeAllConnections?.();server.close(resolve);})};
}
const reply=(res,status,body,headers={})=>{res.writeHead(status,headers);res.end(typeof body==='string'?body:JSON.stringify(body));};
function setup(kind,baseUrl,factory,extra={}){
  const job={id:hash,protocol:'torrent',state:'downloading',downloadClientId:'main'};
  const registry=new ClientRegistry({jobs:{all:()=>[job]},factories:{[kind]:factory}});
  const item={id:'main',name:'Main',type:kind,enabled:true,priority:1,tagIds:[],baseUrl,directory:'/downloads/magarr',seedRatio:2,seedTimeMinutes:null,remoteMappings:[],...extra};
  return {job,registry,item,router:createTorrentRouter({registry,jobs:{get:id=>String(id).toLowerCase()===hash?job:null}})};
}

test('qBittorrent: URL base, login, add, status, files and re-login after the session expires',async()=>{
  const seen=[],torrents=[],categories={};let sid='first',logins=0;
  const server=await serve((req,body,res)=>{
    const url=new URL(req.url,'http://x');seen.push(req.method+' '+url.pathname);
    if(!url.pathname.startsWith('/qbt/api/v2/'))return reply(res,404,'');
    const route=url.pathname.slice('/qbt/api/v2/'.length),text=body.toString('latin1');
    if(route==='auth/login'){logins++;const form=new URLSearchParams(text);if(form.get('username')!=='user'||form.get('password')!=='fixture-pass')return reply(res,200,'Fails.');return reply(res,200,'Ok.',{'Set-Cookie':`SID=${sid}; HttpOnly; path=/`});}
    if(req.headers.cookie!==`SID=${sid}`)return reply(res,403,'Forbidden');
    if(!String(req.headers.referer||'').startsWith(`http://${req.headers.host}`))return reply(res,401,'Unauthorized');
    if(route==='app/version')return reply(res,200,'v5.0.2');
    if(route==='torrents/categories')return reply(res,200,categories);
    if(route==='torrents/createCategory'){const form=new URLSearchParams(text);categories[form.get('category')]={name:form.get('category'),savePath:form.get('savePath')};return reply(res,200,'');}
    if(route==='torrents/info')return reply(res,200,torrents.filter(row=>url.searchParams.get('hashes').split('|').includes(row.hash)));
    if(route==='torrents/files')return reply(res,200,url.searchParams.get('hash')===hash?[{name:'Issue/issue.pdf',size:10,progress:1}]:[]);
    if(route==='torrents/setShareLimits'){const form=new URLSearchParams(text);for(const row of torrents)if(row.hash===form.get('hashes'))Object.assign(row,{ratio_limit:Number(form.get('ratioLimit')),seeding_time_limit:Number(form.get('seedingTimeLimit')),inactive_seeding_time_limit:Number(form.get('inactiveSeedingTimeLimit'))});return reply(res,200,'');}
    if(route==='torrents/add'){
      const field=name=>text.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`))?.[1];
      if(!/name="torrents"; filename="[a-f0-9]{40}\.torrent"/.test(text))return reply(res,200,'Fails.');
      torrents.push({hash,name:'Issue',state:'uploading',progress:1,amount_left:0,category:field('category'),tags:field('tags'),save_path:field('savepath'),content_path:field('savepath')+'/Issue',ratio_limit:Number(field('ratioLimit')),seeding_time_limit:Number(field('seedingTimeLimit')),inactive_seeding_time_limit:Number(field('inactiveSeedingTimeLimit')),stopped:field('stopped'),autoTMM:field('autoTMM')});
      return reply(res,200,'Ok.');
    }
    return reply(res,404,'');
  });
  try{
    const {registry,item,router}=setup('qbittorrent',server.origin+'/qbt',config=>new QbitClient(config),{username:'user',password:'fixture-pass'});
    await registry.save({expectedRevision:0,items:[item,{...item,id:'wrong',name:'Wrong',priority:2,password:'not-the-password'}]});
    assert.deepEqual(await registry.test('main'),{id:'main',ok:true});
    await assert.rejects(registry.test('wrong'),/download_client_test_failed/);
    assert.deepEqual(await router.submit(Buffer.from('d4:infod4:name5:Issueee'),{hash,savePath:'/elsewhere'}),{existing:false});
    assert.deepEqual(categories.magarr,{name:'magarr',savePath:'/downloads/magarr'});
    const added=torrents[0];
    assert.deepEqual([added.category,added.tags,added.save_path,added.ratio_limit,added.seeding_time_limit,added.inactive_seeding_time_limit,added.stopped,added.autoTMM],['magarr','magarr','/downloads/magarr',2,-1,-1,'false','false']);
    assert.deepEqual(await router.submit(Buffer.from('d4:infod4:name5:Issueee'),{hash,savePath:'/elsewhere'}),{existing:true});
    sid='second';const before=logins;
    const status=await router.get(hash);
    assert.equal(logins,before+1);assert.equal(status.progress,1);assert.equal(status.content_path,'/downloads/magarr/Issue');
    assert.deepEqual(describeTorrent(status.state),{activity:'seeding',paused:false,seeding:true});
    assert.deepEqual(await router.files(hash),[{name:'Issue/issue.pdf',size:10,progress:1}]);
    assert.equal((await router.enforceSeedPolicy(hash)).ratio_limit,2);
    const rows=await router.request('torrents/info',{hashes:hash});
    assert.equal(rows.length,1);assert.equal(rows[0].downloadClientId,'main');
    assert.equal(seen.filter(line=>destructive.test(line)).length,0);
  }finally{await server.close();}
});

test('Transmission: URL base, basic auth, session id retry, add with label and directory, seeding status',async()=>{
  const methods=[],torrents=[];let session='one';
  const server=await serve((req,body,res)=>{
    if(req.url!=='/tr/transmission/rpc')return reply(res,404,'');
    if(req.headers.authorization!=='Basic '+Buffer.from('user:fixture-pass').toString('base64'))return reply(res,401,'');
    if(req.headers['x-transmission-session-id']!==session)return reply(res,409,'',{'X-Transmission-Session-Id':session});
    const call=JSON.parse(body.toString('utf8')),args=call.arguments||{};methods.push(call.method);
    if(call.method==='session-get')return reply(res,200,{result:'success',arguments:{version:'4.0.6 (38c164933e)','rpc-version':17}});
    if(call.method==='torrent-get')return reply(res,200,{result:'success',arguments:{torrents:torrents.filter(row=>args.ids.includes(row.hashString))}});
    if(call.method==='torrent-add'){torrents.push({hashString:hash,name:'Issue',status:args.paused?0:6,error:0,errorString:'',percentDone:1,leftUntilDone:0,sizeWhenDone:10,totalSize:10,downloadDir:args['download-dir'],labels:args.labels,files:[{name:'Issue/issue.pdf',length:10,bytesCompleted:10}],uploadRatio:0.5,secondsSeeding:60,seedRatioLimit:0,seedRatioMode:0,seedIdleMode:0,rateDownload:0,eta:-1,metainfo:args.metainfo});return reply(res,200,{result:'success',arguments:{'torrent-added':{id:1,name:'Issue',hashString:hash}}});}
    if(call.method==='torrent-set'){for(const row of torrents)if(args.ids.includes(row.hashString))Object.assign(row,{seedRatioLimit:args.seedRatioLimit,seedRatioMode:args.seedRatioMode,seedIdleMode:args.seedIdleMode,labels:args.labels});return reply(res,200,{result:'success',arguments:{}});}
    return reply(res,200,{result:'method not recognized',arguments:{}});
  });
  try{
    const {registry,item,router}=setup('transmission',server.origin+'/tr',config=>new TransmissionClient(config),{username:'user',password:'fixture-pass'});
    await registry.save({expectedRevision:0,items:[item,{...item,id:'wrong',name:'Wrong',priority:2,password:'not-the-password'}]});
    assert.deepEqual(await registry.test('main'),{id:'main',ok:true});
    await assert.rejects(registry.test('wrong'),/download_client_test_failed/);
    const bytes=Buffer.from('d4:infod4:name5:Issueee');
    assert.deepEqual(await router.submit(bytes,{hash,savePath:'/elsewhere'}),{existing:false});
    assert.equal(torrents[0].metainfo,bytes.toString('base64'));assert.equal(torrents[0].downloadDir,'/downloads/magarr');assert.deepEqual(torrents[0].labels,['magarr']);
    assert.equal(torrents[0].seedRatioMode,1);assert.equal(torrents[0].seedRatioLimit,2);assert.equal(torrents[0].seedIdleMode,2);
    session='two';
    const status=await router.get(hash);
    assert.equal(status.progress,1);assert.equal(status.save_path,'/downloads/magarr');assert.equal(status.activity,'seeding');assert.equal(status.seeding,true);assert.equal(status.paused,false);
    assert.deepEqual(await router.files(hash),[{name:'Issue/issue.pdf',size:10,progress:1}]);
    assert.equal(methods.filter(method=>destructive.test(method)).length,0);
  }finally{await server.close();}
});

test('Aria2: a JSON-RPC error sent with HTTP 400 is read as wrong secret or unknown GID',async()=>{
  const server=await serve((req,body,res)=>{
    const call=JSON.parse(body.toString('utf8')),answer=(status,value)=>reply(res,status,{id:call.id,jsonrpc:'2.0',...value},{'Content-Type':'application/json-rpc'});
    if(call.params[0]!=='token:fixture-secret')return answer(400,{error:{code:1,message:'Unauthorized'}});
    if(call.method==='aria2.getVersion')return answer(200,{result:{version:'1.37.0',enabledFeatures:['BitTorrent']}});
    if(call.method==='aria2.tellStatus')return answer(400,{error:{code:1,message:`GID ${call.params[1]} is not found`}});
    return answer(404,{error:{code:-32601,message:'Method not found'}});
  });
  try{
    await assert.rejects(new Aria2Client({baseUrl:server.origin,apiKey:'wrong-secret'}).request('aria2.getVersion'),/Aria2 authentication failed/);
    const client=new Aria2Client({baseUrl:server.origin,apiKey:'fixture-secret'});
    assert.deepEqual(await client.request('aria2.getVersion'),{version:'1.37.0',enabledFeatures:['BitTorrent']});
    assert.equal(await client.statusByGid('00000000000000a1'),null);
  }finally{await server.close();}
});

test('rTorrent XML-RPC decodes untyped strings, ex:i8, ex:nil and an empty params element',()=>{
  const wrap=value=>`<?xml version="1.0"?><methodResponse><params><param><value>${value}</value></param></params></methodResponse>`;
  assert.equal(decodeXmlRpc(wrap(' Issue &amp; Co ')),' Issue & Co ');
  assert.equal(decodeXmlRpc(wrap('<ex:i8>5000000000</ex:i8>')),5000000000);
  assert.equal(decodeXmlRpc(wrap('<i8>-1</i8>')),-1);
  assert.equal(decodeXmlRpc(wrap('<ex:nil/>')),null);
  assert.deepEqual(decodeXmlRpc(wrap('<array><data><value>a</value><value><i4>0</i4></value><value><base64>aGk=</base64></value></data></array>')),['a',0,Buffer.from('hi')]);
  assert.equal(decodeXmlRpc('<methodResponse><params/></methodResponse>'),null);
  assert.throws(()=>decodeXmlRpc('<methodResponse><fault><value><struct><member><name>faultCode</name><value><i4>-501</i4></value></member><member><name>faultString</name><value>Could not find info-hash.</value></member></struct></value></fault></methodResponse>'),error=>error.faultCode===-501&&error.faultString==='Could not find info-hash.');
  assert.throws(()=>decodeXmlRpc(wrap('<i8>12x</i8>')),/Invalid rTorrent response/);
});

test('registry registers every client kind, picks by protocol and priority, and the router exposes no removal',async()=>{
  const kinds={qbittorrent:'torrent',transmission:'torrent',deluge:'torrent',rtorrent:'torrent',aria2:'torrent',flood:'torrent',sabnzbd:'usenet',nzbget:'usenet','usenet-blackhole':'usenet','download-station':'usenet',nzbvortex:'usenet'};
  const credentials={qbittorrent:{},transmission:{},deluge:{password:'p'},rtorrent:{},aria2:{},flood:{username:'u',password:'p'},sabnzbd:{apiKey:'k'},nzbget:{directory:'/nzb'},'usenet-blackhole':{nzbFolder:path.join(tmpdir(),'magarr-nzb'),watchFolder:path.join(tmpdir(),'magarr-done')},'download-station':{username:'u',password:'p',directory:'/nzb'},nzbvortex:{apiKey:'k',directory:'/nzb'}};
  const factories=Object.fromEntries(Object.keys(kinds).map(kind=>[kind,config=>({kind,config,request:async()=>true})]));
  const registry=new ClientRegistry({jobs:{all:()=>[]},factories});
  const items=Object.keys(kinds).map((kind,index)=>({id:'c-'+kind,name:kind,type:kind,enabled:true,priority:50-index,tagIds:[],baseUrl:'http://127.0.0.1:9000',...credentials[kind]}));
  const saved=await registry.save({expectedRevision:0,items});
  assert.equal(saved.items.length,11);
  for(const item of saved.items){assert.deepEqual(await registry.test(item.id),{id:item.id,ok:true});const client=registry.forJob({protocol:kinds[item.type],downloadClientId:item.id});assert.equal(client.kind,item.type);assert.notEqual(client.config.removeCompleted,true);}
  assert.equal(registry.select({protocol:'torrent'}).type,'flood');
  assert.equal(registry.select({protocol:'usenet'}).type,'nzbvortex');
  assert.throws(()=>registry.forJob({protocol:'usenet',downloadClientId:'c-flood'}),/pinned_download_client_unavailable/);
  assert.throws(()=>registry.select({protocol:'ftp'}),/invalid_client_selection/);
  await assert.rejects(registry.save({expectedRevision:1,items:[{...items[0],seedRatio:1,removeCompleted:true}]}),/torrent_retention_required/);
  for(const kind of ['nzbget','download-station','nzbvortex'])await assert.rejects(registry.save({expectedRevision:1,items:[{...items.find(item=>item.type===kind),directory:''}]}),/invalid_client/);
  const router=createTorrentRouter({registry,jobs:{get:()=>null}});
  assert.deepEqual(Object.keys(router).sort(),['enforceSeedPolicy','files','get','mapSavePath','preserveForever','request','submit','submitMagnet']);
  await assert.rejects(router.request('torrents/delete',{hashes:hash},'POST'),/client_route_not_allowed/);
});

// Retention: no client object can issue a request that deletes, erases, stops, pauses or moves a torrent.
const gid='00000000000000a1';
const refused={
  qBittorrent:[fetcher=>new QbitClient({directory:'/downloads/magarr',seedRatio:1,removeCompleted:true},fetcher),client=>[client.request('torrents/delete',{hashes:hash,deleteFiles:'true'},'POST'),client.request('torrents/delete',{hashes:hash,deleteFiles:'false'},'POST'),client.request('torrents/pause',{hashes:hash},'POST'),client.request('torrents/stop',{hashes:hash},'POST'),client.request('torrents/setLocation',{hashes:hash,location:'/elsewhere'},'POST'),client.request('torrents/delete',{hashes:hash},'DELETE')]],
  Transmission:[fetcher=>new TransmissionClient({directory:'/downloads/magarr',seedRatio:1,removeCompleted:true},fetcher),client=>[client.request('torrent-remove',{ids:[hash],'delete-local-data':true}),client.request('torrent-remove',{ids:[hash]}),client.request('torrent-stop',{ids:[hash]}),client.request('torrent-set-location',{ids:[hash],location:'/elsewhere',move:true})]],
  Deluge:[fetcher=>new DelugeClient({directory:'/downloads/magarr',seedRatio:1,removeCompleted:true},fetcher),client=>[client.request('core.remove_torrent',[hash,true]),client.request('core.remove_torrent',[hash,false]),client.request('core.pause_torrent',[[hash]]),client.request('core.move_storage',[[hash],'/elsewhere']),client.rpc('core.remove_torrent',[hash,true])]],
  rTorrent:[fetcher=>new RtorrentClient({directory:'/downloads/magarr',seedRatio:1,removeCompleted:true},fetcher),client=>[client.request('d.erase',[hash]),client.request('d.stop',[hash]),client.request('d.close',[hash]),client.request('d.pause',[hash]),client.request('d.directory.set',[hash,'/elsewhere']),client.request('execute.nothrow',['','/bin/rm','-f','--','/downloads/magarr/issue.pdf']),client.rpc('d.erase',[hash])]],
  Flood:[fetcher=>new FloodClient({directory:'/downloads/magarr',seedRatio:1,removeCompleted:true},fetcher),client=>[client.request('torrents/delete',{method:'POST',body:{hashes:[hash.toUpperCase()],deleteData:true}}),client.request('torrents/delete',{method:'POST',body:{hashes:[hash.toUpperCase()],deleteData:false}}),client.request('torrents/stop',{method:'POST',body:{hashes:[hash.toUpperCase()]}}),client.request('torrents/move',{method:'POST',body:{hashes:[hash.toUpperCase()],destination:'/elsewhere',moveFiles:true}})]],
  Aria2:[fetcher=>new Aria2Client({directory:'/downloads/magarr',seedRatio:1,removeCompleted:true},fetcher),client=>[client.request('aria2.remove',[gid]),client.request('aria2.forceRemove',[gid]),client.request('aria2.removeDownloadResult',[gid]),client.request('aria2.purgeDownloadResult',[]),client.request('aria2.pause',[gid]),client.request('aria2.forcePause',[gid])]]
};
for(const [name,[build,attempts]] of Object.entries(refused))test(name+' client refuses delete, erase, stop, pause and move requests before any network call',async()=>{
  let sent=0;const client=build(async()=>{sent++;throw Error('network must not be used');});
  assert.equal(client.removeCompleted,false);
  for(const member of ['removeAfterImport','removalDecision','deleteFiles','forget'])assert.equal(typeof client[member],'undefined');
  for(const attempt of attempts(client))await assert.rejects(attempt,/forbidden/);
  assert.equal(sent,0);
});

test('SABnzbd connection test uses the authenticated check, not the open version call',async()=>{
  const calls=[],registry=new ClientRegistry({jobs:{all:()=>[]},factories:{sabnzbd:()=>({request:async mode=>{calls.push('request:'+mode);return {version:'4.3.0'};},testConnection:async()=>{calls.push('testConnection');throw Error('API Key Incorrect');}})}});
  await registry.save({expectedRevision:0,items:[{id:'sab',name:'SAB',type:'sabnzbd',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:8081',apiKey:'wrong-key'}]});
  await assert.rejects(registry.test('sab'),/download_client_test_failed/);
  assert.deepEqual(calls,['testConnection']);
});

test('every owned client reports its completed-download folder through its own remote mapping',()=>{
  const local=path.resolve('runtime-fixture-downloads'),options={directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local}]};
  for(const client of [new QbitClient(options),new TransmissionClient(options),new DelugeClient(options),new RtorrentClient(options),new FloodClient(options),new Aria2Client(options)])assert.equal(client.completedRoot(),local);
  assert.equal(new QbitClient({}).completedRoot(),'');
  assert.equal(new DownloadStationClient({baseUrl:'http://127.0.0.1:5000',directory:'/volume1/downloads',remoteMappings:[{remote:'/volume1/downloads',local}]}).completedRoot(),path.join(local,'magarr'));
});

// Magnet-only releases: each client adds the magnet with its native add-by-URL call, with the same label and directory.
const magnetUri=`magnet:?xt=urn:btih:${hash}&dn=Issue&tr=http%3A%2F%2Ftracker.invalid%2Fannounce`;
const magnetJob=(kind,baseUrl,factory,extra)=>{const context=setup(kind,baseUrl,factory,extra);return context.registry.save({expectedRevision:0,items:[context.item]}).then(()=>context.router);};

test('magnet links give the infohash from hex or base32 and anything else is refused',()=>{
  assert.deepEqual(magnetInfo(magnetUri),{magnet:magnetUri,infoHash:hash});
  assert.equal(magnetInfo('magnet:?dn=x&xt=urn:btih:AERUKZ4JVPG66AJDIVTYTK6N54ASGRLH').infoHash,hash);
  for(const bad of ['magnet:?xt=urn:btih:1234','magnet:?xt=urn:sha1:'+hash,'http://127.0.0.1/x?xt=urn:btih:'+hash,magnetUri+'\n',null])assert.equal(magnetInfo(bad),null);
});

test('Prowlarr download link that redirects to a magnet returns the magnet without following it',async()=>{
  const seen=[];
  const server=await serve((req,body,res)=>{seen.push(req.url);if(req.url.startsWith('/7/download'))return reply(res,301,'',{Location:magnetUri});if(req.url.startsWith('/8/download'))return reply(res,302,'',{Location:'http://127.0.0.1:1/elsewhere'});return reply(res,404,'');});
  try{
    const client=new ProwlarrClient({baseUrl:server.origin,apiKey:'fixture-key'});
    assert.deepEqual(await client.fetchTorrent({indexerId:7,downloadUrl:server.origin+'/7/download?link=x'}),{magnet:magnetUri,infoHash:hash});
    assert.deepEqual(await client.fetchTorrent({indexerId:7,magnetUrl:server.origin+'/7/download?link=x'}),{magnet:magnetUri,infoHash:hash});
    assert.deepEqual(await client.fetchTorrent({indexerId:7,downloadUrl:magnetUri}),{magnet:magnetUri,infoHash:hash});
    await assert.rejects(client.fetchTorrent({indexerId:8,downloadUrl:server.origin+'/8/download'}),/Torrent retrieval redirected/);
    assert.equal(seen.length,3);
  }finally{await server.close();}
});

test('qBittorrent adds a magnet with urls, category, tag and save path',async()=>{
  const torrents=[],bodies=[];
  const server=await serve((req,body,res)=>{
    const url=new URL(req.url,'http://x'),route=url.pathname.replace('/api/v2/',''),text=body.toString('latin1');
    if(route==='torrents/info')return reply(res,200,torrents);
    if(route==='torrents/categories')return reply(res,200,{});
    if(route==='torrents/createCategory')return reply(res,200,'');
    if(route==='torrents/setShareLimits')return reply(res,200,'');
    if(route==='torrents/add'){bodies.push(text);const field=name=>text.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`))?.[1];torrents.push({hash,state:'metaDL',progress:0,amount_left:0,category:field('category'),tags:field('tags'),save_path:field('savepath'),urls:field('urls'),ratio_limit:Number(field('ratioLimit')),seeding_time_limit:-1,inactive_seeding_time_limit:-1,stopped:field('stopped')});return reply(res,200,'Ok.');}
    return reply(res,404,'');
  });
  try{
    const router=await magnetJob('qbittorrent',server.origin,config=>new QbitClient(config));
    assert.deepEqual(await router.submitMagnet(magnetUri,{hash,savePath:'/elsewhere'}),{existing:false});
    assert.deepEqual([torrents[0].urls,torrents[0].category,torrents[0].tags,torrents[0].save_path,torrents[0].ratio_limit,torrents[0].stopped],[magnetUri,'magarr','magarr','/downloads/magarr',2,'false']);
    assert.equal(bodies[0].includes('name="torrents"'),false);
    assert.deepEqual(await router.submitMagnet(magnetUri,{hash}),{existing:true});
    await assert.rejects(router.submitMagnet(magnetUri.replace(hash,'f'.repeat(40)),{hash}),/does not match/);
    assert.equal(bodies.length,1);
  }finally{await server.close();}
});

test('Transmission adds a magnet with filename, label and download directory',async()=>{
  const torrents=[],adds=[];
  const server=await serve((req,body,res)=>{
    if(req.headers['x-transmission-session-id']!=='s')return reply(res,409,'',{'X-Transmission-Session-Id':'s'});
    const call=JSON.parse(body.toString('utf8')),args=call.arguments||{};
    if(call.method==='session-get')return reply(res,200,{result:'success',arguments:{version:'4.0.6','rpc-version':17}});
    if(call.method==='torrent-get')return reply(res,200,{result:'success',arguments:{torrents}});
    if(call.method==='torrent-add'){adds.push(args);torrents.push({hashString:hash,name:'Issue',status:4,error:0,percentDone:0,leftUntilDone:1,sizeWhenDone:0,totalSize:0,downloadDir:args['download-dir'],labels:args.labels,files:[],uploadRatio:0,secondsSeeding:0,seedRatioLimit:0,seedRatioMode:0,seedIdleMode:0,rateDownload:0,eta:-1});return reply(res,200,{result:'success',arguments:{'torrent-added':{id:1,name:'Issue',hashString:hash}}});}
    if(call.method==='torrent-set'){Object.assign(torrents[0],{seedRatioLimit:args.seedRatioLimit,seedRatioMode:args.seedRatioMode,seedIdleMode:args.seedIdleMode});return reply(res,200,{result:'success',arguments:{}});}
    return reply(res,200,{result:'no',arguments:{}});
  });
  try{
    const router=await magnetJob('transmission',server.origin,config=>new TransmissionClient(config));
    assert.deepEqual(await router.submitMagnet(magnetUri,{hash,savePath:'/elsewhere'}),{existing:false});
    assert.deepEqual(adds,[{filename:magnetUri,'download-dir':'/downloads/magarr',labels:['magarr'],paused:false}]);
    assert.equal(torrents[0].seedRatioMode,1);assert.equal((await router.get(hash)).activity,'downloading');
    await assert.rejects(router.submitMagnet(magnetUri.replace(hash,'f'.repeat(40)),{hash}),/does not match/);
  }finally{await server.close();}
});

test('Deluge adds a magnet with core.add_torrent_magnet, the magarr label and download directory',async()=>{
  const calls=[];let torrent=null;
  const server=await serve((req,body,res)=>{
    const call=JSON.parse(body.toString('utf8')),answer=(result,headers={})=>reply(res,200,{id:call.id,result,error:null},headers);calls.push(call);
    if(call.method==='auth.login')return answer(true,{'Set-Cookie':'_session_id=fixture; Path=/json'});
    if(call.method==='web.connected')return answer(true);
    if(call.method==='daemon.get_version')return answer('2.1.1');
    if(call.method==='core.get_enabled_plugins')return answer(['Label']);
    if(call.method==='label.get_labels')return answer([]);
    if(call.method==='label.add')return answer(null);
    if(call.method==='core.get_torrent_status')return answer(torrent||{});
    if(call.method==='core.add_torrent_magnet'){const options=call.params[1];torrent={hash,name:'Issue',state:'Downloading',paused:false,progress:0,is_seed:false,is_finished:false,total_size:0,total_remaining:1,total_done:0,save_path:options.download_location,label:'',ratio:0,seeding_time:0,stop_ratio:options.stop_ratio,stop_at_ratio:options.stop_at_ratio,remove_at_ratio:options.remove_at_ratio,eta:0,download_payload_rate:0,files:[],file_progress:[],message:'OK'};return answer(hash);}
    if(call.method==='label.set_torrent'){torrent.label=call.params[1];return answer(null);}
    if(call.method==='core.set_torrent_options'){Object.assign(torrent,call.params[1]);return answer(null);}
    return reply(res,200,{id:call.id,result:null,error:{message:'Unknown method',code:2}});
  });
  try{
    const router=await magnetJob('deluge',server.origin,config=>new DelugeClient(config),{password:'fixture-pass'});
    assert.deepEqual(await router.submitMagnet(magnetUri,{hash,savePath:'/elsewhere'}),{existing:false});
    const add=calls.find(call=>call.method==='core.add_torrent_magnet');
    assert.deepEqual(add.params,[magnetUri,{download_location:'/downloads/magarr',add_paused:false,auto_managed:false,move_completed:false,stop_at_ratio:true,stop_ratio:2,remove_at_ratio:false}]);
    assert.equal(torrent.label,'magarr');assert.equal(calls.some(call=>call.method==='core.add_torrent_file'),false);
    await assert.rejects(router.submitMagnet(magnetUri.replace(hash,'f'.repeat(40)),{hash}),/does not match/);
  }finally{await server.close();}
});

test('rTorrent adds a magnet with load.start, the magarr label and download directory',async()=>{
  const calls=[];let torrent=null;
  const read={'d.hash':t=>t.hash.toUpperCase(),'d.name':()=>'Issue','d.directory':t=>t.directory,'d.base_path':()=>'','d.custom1':t=>t.label,'d.is_active':()=>1,'d.is_open':()=>1,'d.complete':()=>0,'d.state':()=>1,'d.hashing':()=>0,'d.ratio':()=>0,'d.down.rate':()=>0,'d.size_bytes':()=>0,'d.completed_bytes':()=>0,'d.left_bytes':()=>1,'d.message':()=>'','d.timestamp.finished':()=>0,'d.up.total':()=>0,'d.down.total':()=>0,'d.custom':(t,params)=>t.custom[params[1]]||'','f.multicall':()=>[]};
  const server=await serve((req,body,res)=>{
    const call=decodeXmlRpcCall(body.toString('utf8')),answer=value=>reply(res,200,encodeXmlRpcResponse(value),{'Content-Type':'text/xml'});calls.push(call);
    if(call.method==='system.client_version')return answer('0.9.8');
    if(call.method==='system.multicall')return answer(call.params[0].map(item=>torrent?[read[item.methodName](torrent,item.params)]:{faultCode:-501,faultString:'Could not find info-hash.'}));
    if(call.method==='load.start'){torrent={hash,directory:call.params[2].replace('d.directory.set=',''),label:call.params[3].replace('d.custom1.set=',''),custom:{}};return answer(0);}
    if(call.method==='d.custom.set'){torrent.custom[call.params[1]]=call.params[2];return answer(0);}
    return reply(res,200,encodeXmlRpcFault(-506,'Method not defined'),{'Content-Type':'text/xml'});
  });
  try{
    const router=await magnetJob('rtorrent',server.origin,config=>new RtorrentClient(config));
    assert.deepEqual(await router.submitMagnet(magnetUri,{hash,savePath:'/elsewhere'}),{existing:false});
    assert.deepEqual(calls.find(call=>call.method==='load.start').params,['',magnetUri,'d.directory.set=/downloads/magarr','d.custom1.set=magarr']);
    assert.equal(calls.some(call=>call.method==='load.raw_start'),false);assert.equal(torrent.custom['magarr-ratio'],'2');
    await assert.rejects(router.submitMagnet(magnetUri.replace(hash,'f'.repeat(40)),{hash}),/does not match/);
  }finally{await server.close();}
});

test('Flood adds a magnet with add-urls, the magarr tag and download directory',async()=>{
  const posts=[];let torrent=null;
  const server=await serve((req,body,res)=>{
    const route=req.url.replace('/api/','');
    if(route==='auth/authenticate')return reply(res,200,{success:true},{'Set-Cookie':'jwt=aaa.bbb.ccc; Path=/'});
    if(req.headers.cookie!=='jwt=aaa.bbb.ccc')return reply(res,401,'');
    if(route==='client/connection-test')return reply(res,200,{isConnected:true});
    if(route==='client/capabilities')return reply(res,200,{client:'qBittorrent',tags:true});
    if(route==='torrents'&&req.method==='GET')return reply(res,200,{torrents:torrent?{[hash.toUpperCase()]:torrent}:{}});
    if(/\/contents$/.test(route))return reply(res,200,[]);
    if(route==='torrents/add-urls'){const sent=JSON.parse(body.toString('utf8'));posts.push({route,sent});torrent={hash:hash.toUpperCase(),name:'Issue',directory:sent.destination,tags:sent.tags,status:['downloading'],sizeBytes:0,bytesDone:0,percentComplete:0,ratio:0,dateFinished:0,downRate:0,eta:-1};return reply(res,200,'');}
    if(route==='torrents/tags'){torrent.tags=JSON.parse(body.toString('utf8')).tags;return reply(res,200,'');}
    posts.push({route});return reply(res,404,'');
  });
  try{
    const router=await magnetJob('flood',server.origin,config=>new FloodClient(config),{username:'user',password:'fixture-pass'});
    assert.deepEqual(await router.submitMagnet(magnetUri,{hash,savePath:'/elsewhere'}),{existing:false});
    assert.deepEqual(posts,[{route:'torrents/add-urls',sent:{urls:[magnetUri],destination:'/downloads/magarr',isBasePath:false,isCompleted:false,isSequential:false,isInitialSeeding:false,start:true,tags:['magarr','magarr:ratio=2']}}]);
    await assert.rejects(router.submitMagnet(magnetUri.replace(hash,'f'.repeat(40)),{hash}),/does not match/);
  }finally{await server.close();}
});

test('Aria2 adds a magnet with addUri and the download directory',async()=>{
  const calls=[];let download=null,options=null;const gid='00000000000000b2';
  const server=await serve((req,body,res)=>{
    const call=JSON.parse(body.toString('utf8')),answer=result=>reply(res,200,{id:call.id,jsonrpc:'2.0',result});calls.push(call);
    if(call.method==='aria2.getVersion')return answer({version:'1.37.0'});
    if(call.method==='aria2.tellActive')return answer(download?[download]:[]);
    if(call.method==='aria2.tellWaiting'||call.method==='aria2.tellStopped')return answer([]);
    if(call.method==='aria2.addUri'){options={...call.params[1]};download={gid,status:'active',dir:options.dir,infoHash:hash,totalLength:'0',completedLength:'0',uploadLength:'0',downloadSpeed:'0',files:[],bittorrent:{}};return answer(gid);}
    if(call.method==='aria2.tellStatus')return download?answer(download):reply(res,400,{id:call.id,jsonrpc:'2.0',error:{code:1,message:'GID not found'}});
    if(call.method==='aria2.getOption')return answer(options);
    if(call.method==='aria2.changeOption'){Object.assign(options,call.params[1]);return answer('OK');}
    return reply(res,404,{id:call.id,jsonrpc:'2.0',error:{code:-32601,message:'Method not found'}});
  });
  try{
    const router=await magnetJob('aria2',server.origin,config=>new Aria2Client(config));
    const added=await router.submitMagnet(magnetUri,{hash,savePath:'/elsewhere'});
    assert.equal(added.existing,false);assert.equal(added.gid,gid);
    const add=calls.find(call=>call.method==='aria2.addUri');
    assert.deepEqual(add.params[0],[magnetUri]);assert.equal(add.params[1].dir,'/downloads/magarr');
    assert.equal(calls.some(call=>call.method==='aria2.addTorrent'),false);
    await assert.rejects(router.submitMagnet(magnetUri.replace(hash,'f'.repeat(40)),{hash}),/Invalid infohash/);
  }finally{await server.close();}
});

test('acquisition grabs a magnet-only release: job keyed by infohash, magnet handed to the client, size checked',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'magarr-magnet-')),saved=new Map(),submitted=[];
  const candidate={protocol:'torrent',expiresAt:100,profileId:defaultProfile.id,release:{title:'Linux Format - March 2025 UK.pdf',size:20000000,seeders:3,indexerId:7}};
  const jobs={all:()=>[...saved.values()],get:id=>saved.get(id)||null,save:job=>saved.set(job.id,structuredClone(job))};
  const qbit={submit:async()=>{throw Error('must not send torrent bytes');},submitMagnet:async(magnet,options)=>{submitted.push({magnet,...options});return {existing:false};},get:async()=>({hash,progress:0}),enforceSeedPolicy:async()=>{}};
  const service=new AcquisitionService({search:{results:new Map([['r',candidate]]),clock:()=>0,profiles:{list:()=>[{document:defaultProfile}]},catalogue:()=>[]},client:{fetchTorrent:async()=>({magnet:magnetUri,infoHash:hash})},jobs,qbit,root,downloadRoot:path.join(root,'downloads'),libraryRoot:path.join(root,'library')});
  try{
    const result=await service.submit('r',{inspectionOnly:true,confirmed:true});
    assert.deepEqual(result,{id:hash,issueId:null,state:'downloading',existing:false});
    assert.deepEqual(submitted,[{magnet:magnetUri,hash,savePath:path.join(root,'downloads')}]);
    const job=saved.get(hash);assert.equal(job.protocol,'torrent');assert.equal(job.torrentPath,null);assert.equal(job.metadata.magnet,true);assert.equal(job.metadata.infoHash,hash);
    assert.equal(JSON.stringify(job).includes('tracker.invalid'),false);
    saved.clear();delete qbit.submitMagnet;
    await assert.rejects(service.submit('r',{inspectionOnly:true,confirmed:true}),/Invalid magnet release/);assert.equal(saved.size,0);
    assert.equal(submitted.length,1);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('NZBGet, Usenet blackhole and Download Station payloads built as the settings screen builds them are saved',async()=>{
  const registry=new ClientRegistry({jobs:{all:()=>[]},factories:{}});
  // Same fields web/download-client-settings.js puts in its PUT body for a new client of each type.
  const common=(type,name)=>({id:'client-'+type,name,type,enabled:true,priority:100,tagIds:[]});
  const folder=tmpdir();
  const items=[
    {...common('nzbget','NZBGet'),baseUrl:'http://127.0.0.1:6789',directory:'/downloads/nzbget',username:'nzbget',password:'fixture-pass'},
    {...common('usenet-blackhole','Blackhole'),baseUrl:'http://127.0.0.1',nzbFolder:path.join(folder,'magarr-nzb'),watchFolder:path.join(folder,'magarr-done')},
    {...common('download-station','Download Station'),baseUrl:'http://127.0.0.1:5000',directory:'downloads',username:'admin',password:'fixture-pass'}
  ];
  let revision=0;
  for(const item of items){const saved=await registry.save({expectedRevision:revision,items:[...registry.status().items.map(({id,name,type,enabled,priority,tagIds,baseUrl,directory,nzbFolder,watchFolder})=>type==='usenet-blackhole'?{id,name,type,enabled,priority,tagIds,baseUrl,nzbFolder,watchFolder}:{id,name,type,enabled,priority,tagIds,baseUrl,directory}),item]});revision=saved.revision;assert.equal(saved.items.at(-1).type,item.type);}
  assert.deepEqual(registry.status().items.map(item=>item.type),['nzbget','usenet-blackhole','download-station']);
  assert.equal(registry.select({protocol:'usenet'}).id,'client-download-station');
  // The blackhole needs two separate folders; one folder for both is refused.
  await assert.rejects(registry.save({expectedRevision:revision,items:[{...items[1],watchFolder:items[1].nzbFolder}]}),/invalid_client_folder/);
  await assert.rejects(registry.save({expectedRevision:revision,items:[{...items[0],directory:''}]}),/invalid_client/);
});

test('Download Station: API discovery, share real path, and sign-in again when the session expires',async()=>{
  const seen=[];let sid=1,logins=0;const tasks=[];
  const server=await serve((req,body,res)=>{
    const url=new URL(req.url,'http://x'),text=body.toString('latin1'),query=url.searchParams,api=query.get('api')||text.match(/name="api"\r\n\r\n([^\r]*)/)?.[1],given=query.get('_sid')||text.match(/name="_sid"\r\n\r\n([^\r]*)/)?.[1];
    seen.push(`${url.pathname} ${api} v${query.get('version')||text.match(/name="version"\r\n\r\n([^\r]*)/)?.[1]} ${query.get('method')||text.match(/name="method"\r\n\r\n([^\r]*)/)?.[1]}`);
    if(api==='SYNO.API.Info'&&url.pathname==='/webapi/query.cgi')return reply(res,200,{success:true,data:{'SYNO.API.Auth':{path:'entry.cgi',minVersion:1,maxVersion:7},'SYNO.DownloadStation.Task':{path:'DownloadStation/task.cgi',minVersion:1,maxVersion:3},'SYNO.FileStation.List':{path:'entry.cgi',minVersion:1,maxVersion:2}}});
    if(api==='SYNO.API.Auth'){logins++;if(url.pathname!=='/webapi/entry.cgi'||query.get('passwd')!=='fixture-pass')return reply(res,200,{success:false,error:{code:400}});return reply(res,200,{success:true,data:{sid:'sid-'+sid}});}
    if(given!=='sid-'+sid)return reply(res,200,{success:false,error:{code:106}});
    if(api==='SYNO.FileStation.List')return reply(res,200,{success:true,data:{shares:[{name:'video',path:'/video',additional:{real_path:'/volume2/video'}},{name:'downloads',path:'/downloads',additional:{real_path:'/volume1/downloads'}}]}});
    if(api==='SYNO.DownloadStation.Task'&&req.method==='POST'){tasks.push({id:'dbid_7',type:'nzb',title:'Magarr-issue.nzb',status:'downloading',size:100,additional:{detail:{destination:text.match(/name="destination"\r\n\r\n([^\r]*)/)[1],uri:'Magarr-issue.nzb'},transfer:{size_downloaded:40}}});return reply(res,200,{success:true});}
    if(api==='SYNO.DownloadStation.Task')return reply(res,200,{success:true,data:{tasks}});
    return reply(res,404,'');
  });
  try{
    const local=path.resolve('nas-downloads');
    const client=new DownloadStationClient({baseUrl:server.origin,username:'admin',password:'fixture-pass',directory:'/downloads',remoteMappings:[{remote:'/volume1/downloads',local}]});
    assert.deepEqual(await client.request('auth'),{ok:true});
    assert.equal(seen.some(line=>line.startsWith('/webapi/entry.cgi SYNO.API.Auth v6 login')),true);
    assert.deepEqual(await client.submit(Buffer.from('<nzb></nzb>'),'Magarr-issue'),{nzo_ids:['dbid_7']});
    assert.equal(tasks[0].additional.detail.destination,'downloads/magarr');
    assert.equal(seen.some(line=>line==='/webapi/DownloadStation/task.cgi SYNO.DownloadStation.Task v2 create'),true);
    assert.equal(client.completedRoot(),path.join(local,'magarr'));
    assert.equal((await client.queue()).slots[0].status,'Downloading');
    sid=2;tasks[0].status='finished';const before=logins;
    const history=await client.history();
    assert.equal(logins,before+1);assert.deepEqual(history.slots.map(slot=>[slot.nzo_id,slot.status,slot.storage]),[['dbid_7','Completed',path.join(local,'magarr')]]);
    await assert.rejects(new DownloadStationClient({baseUrl:server.origin,username:'admin',password:'wrong',directory:'/downloads'}).request('auth'),/rejected/);
    await assert.rejects(client.request('delete'),/not permitted/);
    assert.equal(seen.filter(line=>destructive.test(line)).length,0);
  }finally{await server.close();}
});

test('Deluge full cycle: connect daemon, add file with label and directory, progress, seeding, files, and login again after the session expires',async()=>{
  const methods=[];let session=1,connected=false,torrent=null,logins=0;
  const server=await serve((req,body,res)=>{
    if(req.url!=='/deluge/json')return reply(res,404,'');
    const call=JSON.parse(body.toString('utf8')),answer=(result,headers={})=>reply(res,200,{id:call.id,result,error:null},headers);methods.push(call.method);
    if(call.method==='auth.login'){logins++;return call.params[0]==='fixture-pass'?answer(true,{'Set-Cookie':`_session_id=s${session}; Expires=Fri, 01 Jan 2100 00:00:00 GMT; Path=/json`}):answer(false);}
    if(req.headers.cookie!==`_session_id=s${session}`)return reply(res,200,{id:call.id,result:null,error:{message:'Not authenticated',code:1}});
    if(call.method==='web.connected')return answer(connected);
    if(call.method==='web.get_hosts')return answer([['0123456789abcdef0123456789abcdef','127.0.0.1',58846,'Online']]);
    if(call.method==='web.connect'){connected=true;return answer(null);}
    if(call.method==='daemon.get_version')return answer('2.1.1');
    if(call.method==='core.get_enabled_plugins')return answer(['Label']);
    if(call.method==='label.get_labels')return answer(['other']);
    if(call.method==='label.add')return answer(null);
    if(call.method==='core.get_torrent_status')return answer(torrent||{});
    if(call.method==='core.add_torrent_file'){const options=call.params[2];torrent={hash,name:'Issue',state:'Downloading',paused:false,progress:40,is_seed:false,is_finished:false,total_size:10,total_remaining:6,total_done:4,save_path:options.download_location,label:'',ratio:0,seeding_time:0,stop_ratio:options.stop_ratio,stop_at_ratio:options.stop_at_ratio,remove_at_ratio:options.remove_at_ratio,eta:9,download_payload_rate:2,files:[{index:0,path:'Issue/issue.pdf',size:10,offset:0}],file_progress:[0.4],message:'OK',metainfo:call.params[1]};return answer(hash);}
    if(call.method==='label.set_torrent'){torrent.label=call.params[1];return answer(null);}
    if(call.method==='core.set_torrent_options'){Object.assign(torrent,call.params[1]);return answer(null);}
    return reply(res,200,{id:call.id,result:null,error:{message:'Unknown method',code:2}});
  });
  try{
    const {registry,item,router}=setup('deluge',server.origin+'/deluge',config=>new DelugeClient(config),{password:'fixture-pass'});
    await registry.save({expectedRevision:0,items:[item,{...item,id:'wrong',name:'Wrong',priority:2,password:'not-the-password'}]});
    assert.deepEqual(await registry.test('main'),{id:'main',ok:true});
    await assert.rejects(registry.test('wrong'),/download_client_test_failed/);
    const bytes=Buffer.from('d4:infod4:name5:Issueee');
    assert.deepEqual(await router.submit(bytes,{hash,savePath:'/elsewhere'}),{existing:false});
    assert.equal(torrent.metainfo,bytes.toString('base64'));assert.equal(torrent.label,'magarr');assert.equal(torrent.save_path,'/downloads/magarr');assert.equal(torrent.stop_at_ratio,true);assert.equal(torrent.stop_ratio,2);assert.equal(torrent.remove_at_ratio,false);
    let status=await router.get(hash);
    assert.equal(status.progress,0.4);assert.equal(status.activity,'downloading');assert.equal(status.seeding,false);
    session=2;Object.assign(torrent,{state:'Seeding',progress:100,is_seed:true,is_finished:true,total_remaining:0,total_done:10,file_progress:[1]});const before=logins;
    status=await router.get(hash);
    assert.equal(logins,before+1);assert.equal(status.progress,1);assert.equal(status.amount_left,0);assert.equal(status.activity,'seeding');assert.equal(status.seeding,true);assert.equal(status.paused,false);assert.equal(status.save_path,'/downloads/magarr');
    assert.deepEqual(await router.files(hash),[{name:'Issue/issue.pdf',size:10,progress:1}]);
    assert.deepEqual(await router.submit(bytes,{hash}),{existing:true});
    assert.equal(methods.filter(method=>destructive.test(method)).length,0);
  }finally{await server.close();}
});

test('Flood full cycle: login, add file with tag and directory, progress, seeding, files, and login again on 401',async()=>{
  const seen=[];let token=1,logins=0,torrent=null;
  const server=await serve((req,body,res)=>{
    if(!req.url.startsWith('/flood/api/'))return reply(res,404,'');
    const route=req.url.slice('/flood/api/'.length);seen.push(req.method+' '+route);
    if(route==='auth/authenticate'){logins++;const sent=JSON.parse(body.toString('utf8'));if(sent.username!=='user'||sent.password!=='fixture-pass')return reply(res,401,{message:'Failed login.'});return reply(res,200,{success:true,username:'user',level:10},{'Set-Cookie':`jwt=aaa.bbb.c${token}; Path=/; HttpOnly`});}
    if(req.headers.cookie!==`jwt=aaa.bbb.c${token}`)return reply(res,401,'Unauthorized');
    if(route==='client/connection-test')return reply(res,200,{isConnected:true});
    if(route==='client/capabilities')return reply(res,200,{client:'rTorrent',tags:true});
    if(route==='torrents'&&req.method==='GET')return reply(res,200,{id:1,torrents:torrent?{[hash.toUpperCase()]:torrent}:{}});
    if(route===`torrents/${hash.toUpperCase()}/contents`)return reply(res,200,[{index:0,path:'Issue/issue.pdf',filename:'issue.pdf',percentComplete:torrent.percentComplete,priority:1,sizeBytes:10}]);
    if(route==='torrents/add-files'){const sent=JSON.parse(body.toString('utf8'));torrent={hash:hash.toUpperCase(),name:'Issue',directory:sent.destination,tags:sent.tags,status:['downloading','active'],sizeBytes:10,bytesDone:4,percentComplete:40,ratio:0,dateFinished:0,downRate:2,eta:9,file:sent.files[0],start:sent.start};return reply(res,200,[hash.toUpperCase()]);}
    if(route==='torrents/tags'&&req.method==='PATCH'){torrent.tags=JSON.parse(body.toString('utf8')).tags;return reply(res,200,'');}
    return reply(res,404,'');
  });
  try{
    const {registry,item,router}=setup('flood',server.origin+'/flood',config=>new FloodClient(config),{username:'user',password:'fixture-pass'});
    await registry.save({expectedRevision:0,items:[item,{...item,id:'wrong',name:'Wrong',priority:2,password:'not-the-password'}]});
    assert.deepEqual(await registry.test('main'),{id:'main',ok:true});
    await assert.rejects(registry.test('wrong'),/download_client_test_failed/);
    const bytes=Buffer.from('d4:infod4:name5:Issueee');
    assert.deepEqual(await router.submit(bytes,{hash,savePath:'/elsewhere'}),{existing:false});
    assert.equal(torrent.file,bytes.toString('base64'));assert.equal(torrent.directory,'/downloads/magarr');assert.deepEqual(torrent.tags,['magarr','magarr:ratio=2']);assert.equal(torrent.start,true);
    let status=await router.get(hash);
    assert.equal(status.progress,0.4);assert.equal(status.activity,'downloading');assert.equal(status.seeding,false);assert.equal(status.label,'magarr');
    token=2;Object.assign(torrent,{status:['seeding','complete','active'],bytesDone:10,percentComplete:100,dateFinished:1});const before=logins;
    status=await router.get(hash);
    assert.equal(logins,before+1);assert.equal(status.progress,1);assert.equal(status.amount_left,0);assert.equal(status.activity,'seeding');assert.equal(status.seeding,true);assert.equal(status.paused,false);assert.equal(status.save_path,'/downloads/magarr');
    assert.deepEqual(await router.files(hash),[{name:'Issue/issue.pdf',size:10,progress:1}]);
    assert.deepEqual(await router.submit(bytes,{hash}),{existing:true});
    assert.equal(seen.filter(line=>destructive.test(line)).length,0);
  }finally{await server.close();}
});

test('Aria2 accepts a base32 magnet and tracks it by the hex infohash',async()=>{
  const base32=`magnet:?xt=urn:btih:AERUKZ4JVPG66AJDIVTYTK6N54ASGRLH&dn=Issue`,calls=[];let download=null,options=null;const gid='00000000000000c3';
  const server=await serve((req,body,res)=>{
    const call=JSON.parse(body.toString('utf8')),answer=result=>reply(res,200,{id:call.id,jsonrpc:'2.0',result});calls.push(call);
    if(call.method==='aria2.getVersion')return answer({version:'1.37.0'});
    if(call.method==='aria2.tellActive')return answer(download?[download]:[]);
    if(call.method==='aria2.tellWaiting'||call.method==='aria2.tellStopped')return answer([]);
    if(call.method==='aria2.addUri'){options={...call.params[1]};download={gid,status:'active',dir:options.dir,infoHash:hash,totalLength:'0',completedLength:'0',uploadLength:'0',downloadSpeed:'0',files:[],bittorrent:{}};return answer(gid);}
    if(call.method==='aria2.tellStatus')return answer(download);
    if(call.method==='aria2.getOption')return answer(options);
    if(call.method==='aria2.changeOption'){Object.assign(options,call.params[1]);return answer('OK');}
    return reply(res,404,{id:call.id,jsonrpc:'2.0',error:{code:-32601,message:'Method not found'}});
  });
  try{
    const router=await magnetJob('aria2',server.origin,config=>new Aria2Client(config));
    assert.equal((await router.submitMagnet(base32,{hash})).gid,gid);
    assert.deepEqual(calls.find(call=>call.method==='aria2.addUri').params[0],[base32]);
    assert.equal((await router.get(hash)).hash,hash);
    assert.equal((await router.submitMagnet(base32,{hash})).existing,true);
    assert.equal(calls.filter(call=>call.method==='aria2.addUri').length,1);
  }finally{await server.close();}
});

test('a magnet add that times out after the client accepted it leaves one job and is not sent twice',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'magarr-magnet-retry-')),saved=new Map(),history=[];let adds=0,present=false;
  const candidate={protocol:'torrent',expiresAt:100,profileId:defaultProfile.id,release:{title:'Linux Format - March 2025 UK.pdf',size:20000000,seeders:3,indexerId:7}};
  const jobs={all:()=>[...saved.values()],get:id=>saved.get(id)||null,save:(job,note)=>{saved.set(job.id,structuredClone(job));history.push(job.state+': '+note);}};
  // The client took the magnet, then the reply was lost.
  const qbit={submit:async()=>{throw Error('must not send torrent bytes');},submitMagnet:async()=>{adds++;present=true;throw Error('The operation was aborted due to timeout');},get:async()=>present?{hash,progress:0}:null,enforceSeedPolicy:async()=>{}};
  const service=new AcquisitionService({search:{results:new Map([['r',candidate]]),clock:()=>0,profiles:{list:()=>[{document:defaultProfile}]},catalogue:()=>[]},client:{fetchTorrent:async()=>({magnet:magnetUri,infoHash:hash})},jobs,qbit,root,downloadRoot:path.join(root,'downloads'),libraryRoot:path.join(root,'library')});
  try{
    await assert.rejects(service.submit('r',{inspectionOnly:true,confirmed:true}),error=>error.code==='submission_requires_reconciliation'&&error.status===502);
    assert.equal(saved.size,1);assert.equal(saved.get(hash).state,'submitting');
    assert.deepEqual(await service.submit('r',{inspectionOnly:true,confirmed:true}),{id:hash,issueId:null,state:'submitting',existing:true});
    assert.equal(adds,1);assert.equal(saved.size,1);assert.equal(history.some(line=>line.startsWith('failed')),false);
  }finally{await rm(root,{recursive:true,force:true});}
});

// A failed connection test says why, without the address, password or key.
test('connection test failure names the reason for qBittorrent and SABnzbd',async()=>{
  let mode='ok';
  const server=await serve((req,body,res)=>{
    const url=new URL(req.url,'http://x');
    if(mode==='not_found')return reply(res,404,'Not Found');
    if(mode==='garbage')return reply(res,200,'<html>router login</html>');
    if(url.pathname==='/api/v2/auth/login')return reply(res,200,mode==='unauthorized'?'Fails.':'Ok.',mode==='unauthorized'?{}:{'Set-Cookie':'SID=abc; path=/'});
    if(url.pathname==='/api/v2/app/version')return reply(res,200,'v5.0.2');
    if(url.pathname==='/api'){if(url.searchParams.get('mode')==='version')return reply(res,200,{version:'4.3.0'});return mode==='unauthorized'?reply(res,200,{status:false,error:'API Key Incorrect'}):reply(res,200,{categories:['*']});}
    if(url.pathname==='/transmission/rpc')return reply(res,200,{result:'success',arguments:{version:'3.00','rpc-version':16}});
    if(url.pathname==='/json'){const call=JSON.parse(body.toString('utf8')),result={'auth.login':true,'web.connected':true,'daemon.get_version':'2.1.1','core.get_enabled_plugins':['Extractor']}[call.method];return reply(res,200,{id:call.id,result,error:null},call.method==='auth.login'?{'Set-Cookie':'_session_id=s; Path=/json'}:{});}
    return reply(res,404,'');
  });
  const closed=await serve(()=>{});const dead=closed.origin;await closed.close();
  try{
    const item=(id,type,baseUrl,extra)=>({id,name:id,type,enabled:true,priority:1,tagIds:[],baseUrl,...extra});
    const registry=new ClientRegistry({jobs:{all:()=>[]},factories:{qbittorrent:config=>new QbitClient(config),sabnzbd:config=>new SabClient(config),transmission:config=>new TransmissionClient(config),deluge:config=>new DelugeClient(config)}});
    await registry.save({expectedRevision:0,items:[
      item('qb','qbittorrent',server.origin,{username:'user',password:'fixture-pass'}),item('qb-dead','qbittorrent',dead,{username:'user',password:'fixture-pass'}),item('qb-open-dead','qbittorrent',dead),item('qb-tls','qbittorrent',server.origin.replace('http:','https:')),
      item('sab','sabnzbd',server.origin,{apiKey:'fixture-key'}),item('sab-dead','sabnzbd',dead,{apiKey:'fixture-key'}),
      item('tr','transmission',server.origin),item('de','deluge',server.origin,{password:'fixture-pass'})]});
    const why=async id=>{registry.instances.clear();try{await registry.test(id);return 'passed';}catch(error){assert.equal(error.code,'download_client_test_failed');assert.equal(error.status,502);assert.equal(/fixture-pass|fixture-key|127\.0\.0\.1/.test(JSON.stringify({reason:error.reason,detail:error.detail})),false);return error.reason+(error.detail?':'+error.detail:'');}};
    assert.equal(await why('qb'),'passed');assert.equal(await why('sab'),'passed');
    assert.equal(await why('qb-dead'),'unreachable:ECONNREFUSED');assert.equal(await why('qb-open-dead'),'unreachable:ECONNREFUSED');assert.equal(await why('sab-dead'),'unreachable:ECONNREFUSED');
    assert.match(await why('qb-tls'),/^tls/);
    assert.equal(await why('tr'),'unsupported_version:Transmission 4.0 or newer is required');
    assert.equal(await why('de'),'missing_plugin:Deluge Label plugin is required');
    mode='unauthorized';assert.equal(await why('qb'),'unauthorized');assert.equal(await why('sab'),'unauthorized');
    mode='not_found';assert.equal(await why('qb'),'not_found:HTTP 404');assert.equal(await why('sab'),'not_found:HTTP 404');
    mode='garbage';assert.equal(await why('sab'),'unexpected_response');
    assert.equal(testFailureText({reason:'unauthorized'}),'The client refused the username, password or API key.');
    assert.equal(testFailureText({reason:'unreachable',detail:'ECONNREFUSED'}).endsWith('(ECONNREFUSED)'),true);assert.equal(testFailureText(new Error('x')),'');
  }finally{await server.close();}
});
