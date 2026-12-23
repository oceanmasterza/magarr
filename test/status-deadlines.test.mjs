import test from 'node:test';
import assert from 'node:assert/strict';
import {folderSpace} from '../src/folder-space.mjs';
import {DownloadProgress} from '../src/download-progress.mjs';

const space={bavail:2,blocks:4,bsize:10};
test('an offline network share answers "unavailable" quickly and is asked only once at a time',async()=>{
 let asked=0,fail;const probe=()=>{asked++;return new Promise((resolve,reject)=>{fail=reject;});},options={probe,timeoutMs:50},started=performance.now();
 assert.deepEqual(await Promise.all([folderSpace('//offline/share',options),folderSpace('//offline/share',options)]),[null,null]);
 for(let i=0;i<5;i++)assert.equal(await folderSpace('//offline/share',options),null);
 assert.equal(asked,1);assert.ok(performance.now()-started<500);
 fail(Error('gone'));await new Promise(setImmediate);assert.deepEqual(await folderSpace('//offline/share',{...options,probe:async()=>space}),{free:20,total:40});
});
test('one slow answer does not make a healthy folder look offline',async()=>{
 let now=0;const clock=()=>now;assert.deepEqual(await folderSpace('//slow/share',{probe:async()=>space,clock}),{free:20,total:40});
 const late={probe:()=>new Promise(()=>{}),timeoutMs:20,clock};now=30000;assert.deepEqual(await folderSpace('//slow/share',late),{free:20,total:40});
 now=200000;assert.equal(await folderSpace('//slow/share',late),null);
});
const hash=letter=>letter.repeat(40),job=(id,client)=>({id,protocol:'torrent',state:'downloading',downloadClientId:client});
test('a client that hangs delays neither the other clients nor the next poll',async()=>{
 let now=1e6,asked=0,answer;const rows=[job(hash('a'),'dead'),job(hash('b'),'alive')];
 const clients={dead:{listTorrents:()=>{asked++;return new Promise(resolve=>{answer=()=>resolve([{hash:hash('a'),size:10,completed:5}]);});}},alive:{listTorrents:async()=>[{hash:hash('b'),size:10,completed:10}]}};
 const progress=new DownloadProgress({jobs:{all:()=>rows},clock:()=>now,clientTimeoutMs:60,downloadClients:{forJob:j=>clients[j.downloadClientId],entryForJob:j=>({id:j.downloadClientId,kind:'transmission'})}});
 let started=performance.now(),result=await progress.status();assert.ok(performance.now()-started<1000);
 assert.deepEqual(result.items.map(item=>item.status),['unavailable','available']);assert.equal(result.errors.length,1);
 now+=16000;started=performance.now();await progress.status();assert.ok(performance.now()-started<50);assert.equal(asked,1);
 answer();await new Promise(setImmediate);now+=16000;result=await progress.status();
 // The late answer is shown while the next question is still open.
 assert.equal(result.items[0].status,'available');assert.equal(result.items[0].percent,50);
});
