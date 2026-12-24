import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdir,mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {ClientRegistry} from '../src/client-registry.mjs';
import {QbitClient} from '../src/clients.mjs';
import {SabClient} from '../src/usenet.mjs';
import {stripAdoptedConnections} from '../src/connections.mjs';
import {UiSettings} from '../src/ui-settings.mjs';

async function serve(handler){
 const server=http.createServer((req,res)=>{const chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',()=>handler(req,Buffer.concat(chunks),res));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {origin:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>{server.closeAllConnections?.();server.close(resolve);})};
}
const factories={qbittorrent:config=>new QbitClient(config),sabnzbd:config=>new SabClient(config)};
const hash='d'.repeat(40);

test('a qBittorrent and a SABnzbd connection of an older build become ordinary clients once, with their credentials and their jobs',async()=>{
 const saved=[],jobs={all:()=>[{id:hash,protocol:'torrent',state:'imported'},{id:'nzb-1',protocol:'usenet',state:'downloading',clientId:'nzo'}]};
 const legacy={qbittorrent:{baseUrl:'http://127.0.0.1:8080',username:'admin',password:'fixture-pass',cookie:'',directory:'D:\\Torrents\\magarr',seedRatio:2,seedTimeMinutes:null,removeCompleted:false,remoteMappings:[]},sabnzbd:{baseUrl:'http://127.0.0.1:8085/api',apiKey:'fixture-key'}};
 const registry=new ClientRegistry({jobs,legacy,factories,record:{revision:3,items:[],legacyOverrides:[{id:'legacy-qbittorrent',enabled:true,priority:7,tags:['science']}]},persist:async record=>{saved.push(record);}});
 assert.deepEqual(await registry.adoptLegacy(),['qbittorrent','sabnzbd']);assert.equal(registry.adopts,true);
 const status=registry.status();
 assert.deepEqual(status.items.map(item=>[item.id,item.name,item.type,item.legacy,item.priority,item.enabled]),[['legacy-qbittorrent','qBittorrent','qbittorrent',false,7,true],['legacy-sabnzbd','SABnzbd','sabnzbd',false,100,true]]);
 assert.deepEqual(status.items[0].tagIds,['science']);assert.equal(status.items[0].directory,'D:\\Torrents\\magarr');assert.equal(status.items[0].seedRatio,2);
 assert.deepEqual(status.items[0].credentialConfigured,{username:true,password:true,apiKey:false,cookie:false});assert.equal(status.items[1].credentialConfigured.apiKey,true);
 assert.doesNotMatch(JSON.stringify(status),/fixture-pass|fixture-key/);
 assert.deepEqual(saved.at(-1).adopted,['qbittorrent','sabnzbd']);assert.equal(saved.at(-1).legacyOverrides.length,0);
 // Jobs grabbed before any client was saved on them still find their client.
 assert.equal(registry.entryForJob({protocol:'torrent'}).id,'legacy-qbittorrent');assert.equal(registry.entryForJob({protocol:'usenet'}).id,'legacy-sabnzbd');
 assert.equal(registry.forJob({protocol:'torrent'}).username,'admin');assert.equal(registry.forJob({protocol:'usenet'}).config.apiKey,'fixture-key');
 // It is edited like any other client: a new name, priority and password, and the address while no job is bound to it.
 const item=status.items[1],changed=await registry.save({expectedRevision:status.revision,items:[status.items[0],{...item,name:'Main SAB',priority:2}].map(({credentialConfigured,kind,tags,legacy:l,restartRequired,hasUsername,hasPassword,hasApiKey,hasCookie,torrentTags,...rest})=>rest)});
 assert.equal(changed.items[1].name,'Main SAB');assert.equal(registry.forJob({protocol:'usenet'}).config.apiKey,'fixture-key','a blank API key keeps the saved one');
 // The old connection settings are never read again for an adopted kind.
 registry.applyLegacy({qbittorrent:{...legacy.qbittorrent,baseUrl:'http://127.0.0.1:9999'}});assert.equal(registry.status().items.filter(entry=>entry.type==='qbittorrent').length,1);assert.equal(registry.status().items[0].baseUrl,'http://127.0.0.1:8080');
 const again=new ClientRegistry({jobs,legacy,factories,record:saved.at(-1),persist:async()=>{throw Error('must not save');}});
 assert.deepEqual(await again.adoptLegacy(),[]);assert.equal(again.status().items.length,2);
});

test('an adopted client that the user deletes does not come back at the next start',async()=>{
 let record;const jobs={all:()=>[]},legacy={sabnzbd:{baseUrl:'http://127.0.0.1:8085',apiKey:'fixture-key'}};
 const first=new ClientRegistry({jobs,legacy,factories,persist:async value=>{record=value;}});await first.adoptLegacy();
 await first.save({expectedRevision:first.status().revision,items:[]});assert.equal(first.status().items.length,0);
 const second=new ClientRegistry({jobs,legacy,factories,record,persist:async value=>{record=value;}});await second.adoptLegacy();
 assert.equal(second.status().items.length,0);
 // A legacy- id is only ever the adopted connection: it cannot be claimed by a new client of another kind.
 await assert.rejects(second.save({expectedRevision:second.status().revision,items:[{id:'legacy-sabnzbd',name:'Other',type:'nzbget',baseUrl:'http://127.0.0.1:6789',enabled:true,priority:1,tagIds:[],directory:'/nzb'}]}),/legacy_client_connection_readonly/);
});

test('the old connection file loses the adopted connections and keeps the rest, with a copy of the file as it was',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/adopt-'));await mkdir(path.join(root,'runtime'),{recursive:true});
 const file=path.join(root,'runtime/connections.json'),before={prowlarr:{indexerId:4},qbittorrent:{baseUrl:'http://127.0.0.1:8080'},sabnzbd:{baseUrl:'http://127.0.0.1:8085/api',apiKeyEnv:'MAGARR_UI_A'},newznab:{baseUrl:'https://indexer.invalid',apiKeyEnv:'MAGARR_UI_B'}};
 await writeFile(file,JSON.stringify(before));
 assert.equal(await stripAdoptedConnections(root,['qbittorrent','sabnzbd','newznab']),true);
 assert.deepEqual(JSON.parse(await readFile(file,'utf8')),{prowlarr:{indexerId:4}});
 const backups=(await readdir(path.join(root,'runtime'))).filter(name=>name.startsWith('connections.json.backup-'));assert.equal(backups.length,1);
 assert.deepEqual(JSON.parse(await readFile(path.join(root,'runtime',backups[0]),'utf8')),before);
 assert.equal(await stripAdoptedConnections(root,['qbittorrent','sabnzbd','newznab']),false,'nothing left to remove');
 assert.equal(await stripAdoptedConnections(await mkdtemp(path.resolve('runtime/test/adopt-none-')),['qbittorrent']),false,'no connection file');
});

test('once clients have their own page, the old connection settings refuse a qBittorrent, SABnzbd or Newznab entry',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/adopt-ui-'));await mkdir(path.join(root,'runtime'),{recursive:true});
 await writeFile(path.join(root,'runtime/connections.json'),JSON.stringify({sabnzbd:{baseUrl:'http://127.0.0.1:8085/api',apiKeyEnv:'MAGARR_UI_A'}}));
 const settings=new UiSettings(root);settings.cards=true;let applied=null;settings.onSaved=async kind=>{applied=kind;return ['indexerOptions'];};
 let state=await settings.read('connections');
 await assert.rejects(settings.save({kind:'connections',document:{qbittorrent:{baseUrl:'http://127.0.0.1:8080'}},expectedRevision:state.revision}),error=>error.status===400&&error.code==='connection_moved');
 await assert.rejects(settings.save({kind:'connections',document:{sabnzbd:{baseUrl:'http://127.0.0.1:1/api',apiKeyEnv:'MAGARR_UI_A'}},expectedRevision:state.revision}),error=>error.code==='connection_moved');
 // A leftover entry that was sent back unchanged is dropped, and the rest of the document is saved.
 const result=await settings.save({kind:'connections',document:{sabnzbd:{baseUrl:'http://127.0.0.1:8085/api',apiKeyEnv:'MAGARR_UI_A'},prowlarr:{indexerId:3}},expectedRevision:state.revision});
 assert.deepEqual(result.document,{prowlarr:{indexerId:3}});assert.equal(applied,'connections');assert.deepEqual(result.applied,['indexerOptions']);
});

test('Test in the add window checks the typed values before anything is saved',async()=>{
 const seen=[];
 const server=await serve((req,body,res)=>{
  const url=new URL(req.url,'http://x');seen.push(req.method+' '+url.pathname);
  if(url.pathname==='/api/v2/auth/login'){const form=new URLSearchParams(body.toString());if(form.get('password')==='right-pass'){res.writeHead(200,{'Set-Cookie':'SID=abc; path=/'});return res.end('Ok.');}res.writeHead(200);return res.end('Fails.');}
  if(url.pathname==='/api/v2/app/version'){if(req.headers.cookie!=='SID=abc'){res.writeHead(403);return res.end();}res.writeHead(200);return res.end('v4.6.5');}
  res.writeHead(404);res.end();
 });
 try{
  let persisted=0;const registry=new ClientRegistry({jobs:{all:()=>[]},factories,persist:async()=>{persisted++;}});
  const draft={id:'client-new',name:'New qBit',type:'qbittorrent',baseUrl:server.origin,enabled:true,priority:1,tagIds:[],username:'admin',password:'right-pass'};
  assert.deepEqual(await registry.test({item:draft}),{id:'client-new',ok:true});
  assert.equal(persisted,0);assert.equal(registry.status().items.length,0,'nothing was saved');
  const wrong=await registry.test({item:{...draft,password:'wrong-pass'}}).catch(error=>error);
  assert.equal(wrong.status,502);assert.equal(wrong.code,'download_client_test_failed');assert.equal(wrong.reason,'unauthorized');assert.doesNotMatch(JSON.stringify({...wrong,message:wrong.message}),/wrong-pass|right-pass/);
  // The same checks as a save: an impossible value is named before any request is made.
  const calls=seen.length;
  await assert.rejects(registry.test({item:{...draft,baseUrl:'ftp://host'}}),error=>error.status===400&&error.code==='invalid_client_endpoint');
  await assert.rejects(registry.test({item:{...draft,removeCompleted:true}}),error=>error.code==='torrent_retention_required');
  await assert.rejects(registry.test({item:{...draft,password:''}}),error=>error.code==='invalid_client_credentials');
  assert.equal(seen.length,calls);
  // Editing a saved client: a blank password is the saved one, and a typed address is tested without replacing the one in use.
  await registry.save({expectedRevision:0,items:[draft]});const live=registry.forJob({protocol:'torrent',downloadClientId:'client-new'});
  const {password,...blank}=draft;assert.deepEqual(await registry.test({item:blank}),{id:'client-new',ok:true});
  const moved=await registry.test({item:{...blank,baseUrl:'http://127.0.0.1:9'}}).catch(error=>error);assert.equal(moved.code,'download_client_test_failed');
  assert.equal(registry.forJob({protocol:'torrent',downloadClientId:'client-new'}),live);assert.equal(registry.status().items[0].baseUrl,server.origin);
 }finally{await server.close();}
});

test('a connection test answers within its deadline when the client accepts the connection and then says nothing',async()=>{
 const sockets=new Set(),server=http.createServer(()=>{});server.on('connection',socket=>{sockets.add(socket);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const registry=new ClientRegistry({jobs:{all:()=>[]},factories});registry.testDeadlineMs=300;
  const started=Date.now(),error=await registry.test({item:{id:'slow',name:'Slow',type:'sabnzbd',baseUrl:'http://127.0.0.1:'+server.address().port,enabled:true,priority:1,tagIds:[],apiKey:'fixture-key'}}).catch(value=>value);
  assert.equal(error.code,'download_client_test_failed');assert.deepEqual({reason:error.reason,detail:error.detail},{reason:'unreachable',detail:'timeout'});assert.ok(Date.now()-started<5000);
 }finally{for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));}
});

test('a web page at the address is not reported as a wrong qBittorrent password',async()=>{
 const server=await serve((req,body,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<html>router</html>');});
 try{
  const registry=new ClientRegistry({jobs:{all:()=>[]},factories});
  const error=await registry.test({item:{id:'page',name:'Page',type:'qbittorrent',baseUrl:server.origin,enabled:true,priority:1,tagIds:[],username:'admin',password:'right-pass'}}).catch(value=>value);
  assert.equal(error.reason,'unexpected_response');
 }finally{await server.close();}
 // Nor is an answer far too long to be the two words qBittorrent sends.
 const flood=await serve((req,body,res)=>{res.writeHead(200);res.end('x'.repeat(100000));});
 try{
  const error=await new ClientRegistry({jobs:{all:()=>[]},factories}).test({item:{id:'big',name:'Big',type:'qbittorrent',baseUrl:flood.origin,enabled:true,priority:1,tagIds:[],username:'admin',password:'right-pass'}}).catch(value=>value);
  assert.equal(error.reason,'unexpected_response');
 }finally{await flood.close();}
});
