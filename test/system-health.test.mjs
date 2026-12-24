import test from 'node:test';import assert from 'node:assert/strict';import {systemHealth} from '../src/system-health.mjs';import {createApi} from '../src/api.mjs';
test('health checks distinguish errors and warnings without echoing raw job/provider secrets',()=>{const result=systemHealth({roots:[{id:'a',label:'Archive',available:false},{id:'b',label:'Library',available:true,freeSpace:1}],disks:[{label:'Downloads',unavailable:true}],jobs:[{state:'attention',error:'secret-token'}],clients:[{restartRequired:true,password:'secret'}],tasks:[{id:'rss',name:'RSS',enabled:true,state:'failed',lastError:'secret'}],minimumFreeSpaceMiB:100});assert.equal(result.status,'error');assert.equal(result.items.length,7);assert.ok(!JSON.stringify(result).includes('secret'));assert.equal(systemHealth({profileCount:1}).status,'healthy');});
test('health and disk routes require auth and report every configured library root',async()=>{const token='health-test-token-'.repeat(3),server=createApi({token,uiSettings:{system:async()=>({disks:[{label:'Downloads',path:'download',free:10,total:20},{label:'Library',path:'old'}]})},profiles:{list:()=>[{}]},rootFolders:{status:async()=>({items:[{id:'one',label:'Main',path:'a',available:true,freeSpace:10,totalSpace:30},{id:'two',label:'Archive',path:'b',available:false,freeSpace:null,totalSpace:null}]})}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;try{assert.equal((await fetch(base+'/api/v1/health')).status,401);const headers={Authorization:'Bearer '+token};const health=await(await fetch(base+'/api/v1/health',{headers})).json();assert.equal(health.items[0].id,'root:two');const info=await(await fetch(base+'/api/v1/system-status',{headers})).json();assert.deepEqual(info.disks.map(d=>d.path),['download','a','b']);assert.equal(info.disks[2].unavailable,true);}finally{await new Promise(r=>server.close(r));}});

test('health reports a missing PDF inspector only when the caller knows it is missing',()=>{
 const base={profileCount:1};
 const missing=systemHealth({...base,pdfInspector:false});
 assert.equal(missing.status,'error');
 assert.deepEqual(missing.items.map(item=>[item.id,item.severity,item.target]),[['pdf-inspector','error','#settings/general']]);
 assert.match(missing.items[0].message,/PDF inspector.*Settings → General/);
 assert.equal(systemHealth({...base,pdfInspector:true}).status,'healthy');
 assert.equal(systemHealth(base).status,'healthy');
});test('health reports a nearly full data disk, and nothing when the space is unknown or sufficient',()=>{
 const space=free=>systemHealth({profileCount:1,dataFolder:free===null?null:{free,total:1e12}}).items.filter(item=>item.id==='data-space');
 assert.deepEqual(space(50*1048576).map(item=>[item.severity,item.message]),[['error','The disk with the Magarr data folder has less than 100 MB free. Changes and backups can fail until space is freed.']]);
 assert.deepEqual(space(100*1048576),[]);assert.deepEqual(space(null),[]);
});
