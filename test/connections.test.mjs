import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {loadConnections} from '../src/connections.mjs';
test('connection settings use explicit endpoints and environment credentials without reading other installations',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/connections-'));await mkdir(path.join(root,'runtime'));
 const filename=path.join(root,'runtime/connections.json'),config={prowlarr:{baseUrl:'http://server:9696/base',apiKeyEnv:'MAGARR_PROWLARR_TEST',indexerId:7},qbittorrent:{baseUrl:'http://server:8080',cookieEnv:'MAGARR_QBIT_TEST'},sabnzbd:{baseUrl:'http://server:8081/api',apiKeyEnv:'MAGARR_SAB_TEST'},newznab:{baseUrl:'https://indexer.example',apiKeyEnv:'MAGARR_NZB_TEST'}};
 const env={MAGARR_PROWLARR_TEST:'private-key',MAGARR_QBIT_TEST:'SID=session',MAGARR_SAB_TEST:'sab-key',MAGARR_NZB_TEST:'nzb-key'};
 await writeFile(filename,JSON.stringify(config));const connections=await loadConnections(root,env);
 assert.equal(connections.indexerId,7);assert.equal((await connections.prowlarr()).apiKey,'private-key');assert.equal(connections.qbit().cookie,'SID=session');assert.equal(connections.newznab().config.baseUrl,'https://indexer.example');assert.equal((await connections.sab()).baseUrl,'http://server:8081/api');
 await assert.rejects(loadConnections(root,{}),error=>!error.message.includes('private-key')&&/credential/.test(error.message));
 for(const bad of [{...config.prowlarr,baseUrl:'https://user:secret@host'},{...config.prowlarr,apiKey:'literal-secret'},{...config.prowlarr,indexerId:0},{...config.prowlarr,baseUrl:'http://host/?apikey=secret'}]){await writeFile(filename,JSON.stringify({prowlarr:bad}));await assert.rejects(loadConnections(root,env),/Invalid/);}
});
test('fresh installations never discover or contact another installation without configuration',async()=>{
 const config=await loadConnections('runtime/test/nonexistent-connections',{});assert.equal(config.indexerId,null);assert.deepEqual(config.configured,[]);
 assert.throws(()=>config.prowlarr(),/not configured/);assert.throws(()=>config.sab(),/not configured/);assert.throws(()=>config.newznab(),/not configured/);await assert.rejects(config.qbit().request('app/version'),/not configured/);
});

test('local tracker override needs no copied credential and rejects partial remote config',async()=>{
 const root=await mkdtemp(path.resolve('runtime/test/tracker-selection-'));await mkdir(path.join(root,'runtime'));
 const filename=path.join(root,'runtime/connections.json');
 await writeFile(filename,JSON.stringify({prowlarr:{indexerId:51}}));
 const config=await loadConnections(root,{});assert.equal(config.indexerId,51);assert.deepEqual(config.configured,['prowlarr']);
 await writeFile(filename,JSON.stringify({prowlarr:{indexerId:50,category:7000}}));assert.equal((await loadConnections(root,{})).category,7000);
 for(const category of [0,-1,'7000',1000000,1.5]){await writeFile(filename,JSON.stringify({prowlarr:{indexerId:50,category}}));await assert.rejects(loadConnections(root,{}),/category/);}
 for(const prowlarr of [{indexerId:0},{indexerId:'51'},{indexerId:51,baseUrl:'http://remote:9696'},{indexerId:51,apiKeyEnv:'MAGARR_SECRET'}]){
  await writeFile(filename,JSON.stringify({prowlarr}));await assert.rejects(loadConnections(root,{}));
 }
});
