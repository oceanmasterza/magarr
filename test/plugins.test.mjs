import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlugins} from '../src/plugins.mjs';
import {createApi} from '../src/api.mjs';

test('plugin switches are authenticated, independent and durable',async t=>{
 const events=[];
 const service=id=>({start:()=>events.push('start '+id),stop:()=>events.push('stop '+id),status:()=>({ok:true}),route:()=>({ok:true})});
 const services={relay:service('relay'),telegram:service('telegram')};
 let saved;
 const file={read:async()=>saved,write:async value=>{saved=value;}};
 const plugins=await createPlugins('.',services,file);
 plugins.start();
 assert.deepEqual(events,[]);
 const token='session-test'.repeat(5);
 const server=createApi({plugins,token,relayDownloads:services.relay,telegram:services.telegram});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>server.close());
 const base='http://127.0.0.1:'+server.address().port+'/api/v1/';
 const call=(path,enabled)=>fetch(base+path,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(enabled===undefined?{}:{method:'PUT',body:JSON.stringify({enabled})})});
 assert.equal((await fetch(base+'plugins')).status,401);
 assert.deepEqual(await (await call('plugins')).json(),{telegram:false,relay:false});
 assert.equal((await call('plugins/relay','true')).status,400);
 for(const [id,path] of [['relay','relay-downloads'],['telegram','telegram/status']]){
  assert.equal((await call(path)).status,403);
  assert.equal((await call('plugins/'+id,true)).status,200);
  assert.equal((await call(path)).status,200);
  await call('plugins/'+id,true);
  await call('plugins/'+id,false);
  assert.equal((await call(path)).status,403);
 }
 assert.deepEqual(events,['start relay','stop relay','start telegram','stop telegram']);
 await Promise.all([plugins.set('relay',true),plugins.set('telegram',true)]);
 assert.deepEqual(saved,{relay:true,telegram:true});
 const restored=await createPlugins('.',services,file);
 restored.start();
 assert.deepEqual(events.slice(-2),['start relay','start telegram']);
 file.write=async()=>{throw Error('disk full');};
 await assert.rejects(restored.set('relay',false));
 assert.equal(restored.enabled('relay'),true);
});

import {RelayDownloads} from '../src/relay-downloads.mjs';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

test('integrated Relay stores networks locally and verifies copies without a standalone server',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'magarr-relay-'));
 const jobs=new Map();
 let imported;
 const relay=new RelayDownloads({directory,downloadRoot:directory,
  jobs:{all:()=>[...jobs.values()],get:id=>jobs.get(id),save:j=>jobs.set(j.id,j)},
  fetchImpl:()=>assert.fail('unexpected standalone request'),
  metadata:{get:()=>true},inspect:async()=>{},
  importer:{import:async input=>{imported=input;return {id:'copy'};}}});
 t.after(async()=>{await relay.stop();await rm(directory,{recursive:true,force:true});});
 assert.equal(relay.embedded,undefined);
 relay.start();
 assert.equal(relay.status().settings.mode,'integrated');
 const external={id:'old',protocol:'relay',relayUrl:'http://127.0.0.1:8788',state:'downloading'};
 jobs.set('old',external);
 assert.deepEqual(relay.status().items,[]);
 await relay.tick();
 assert.equal(external.workerError,undefined);
 await assert.rejects(relay.action('old','cancel'),/invalid_relay_action/);
 external.state='paused';
 const profile={name:'Test',host:'irc.invalid',nick:'reader',port:6697,channels:['#test']};
 const {networks:[network]}=relay.integrated().saveNetwork(profile);
 assert.equal(network.tls,true);
 assert.equal(Object.hasOwn(network,'password'),false);
 await relay.stop();
 relay.start();
 assert.equal((await relay.test()).networks[0].id,network.id);
 const j=await relay.queue({networkId:network.id,issueId:'issue',bot:'reader',filename:'sample.pdf',pack:1});
 await assert.rejects(relay.save({mode:'external',enabled:true,url:'http://127.0.0.1:8788',apiKey:'test'}),/relay_jobs_active/);
 const file=path.join(directory,'sample.pdf'),data='test document';
 await writeFile(file,data);
 j.relayId=randomUUID();
 relay.integrated().store.saveJob({id:j.relayId,state:'completed',path:file,category:'magarr',expectedFilename:j.filename,filename:j.filename,size:data.length,sha256:createHash('sha256').update(data).digest('hex')});
 await relay.tick();
 assert.equal(j.state,'completed',j.workerMessage);
 assert.equal(await readFile(file,'utf8'),data);
 assert.notEqual(imported.relativePath,file);
 assert.equal(await readFile(imported.relativePath,'utf8'),data);
 await relay.save({mode:'external',enabled:true,url:'http://127.0.0.1:8788',apiKey:'test'});
 assert.equal(relay.embedded,null);
 assert.deepEqual(relay.status().items,[external]);
 assert.equal(relay.status().settings.hasApiKey,true);
 await relay.save({mode:'integrated'});
 assert.equal((await relay.test()).networks[0].id,network.id);
});
