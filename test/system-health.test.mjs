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
test('magazines whose background setup did not finish are one warning that names the magazine and the step, and leads to Tasks',()=>{
 const base={profileCount:1},line=additions=>systemHealth({...base,additions}).items.filter(item=>item.id==='magazine-additions');
 assert.deepEqual(line([]),[]);assert.equal(systemHealth(base).status,'healthy');assert.equal(systemHealth({...base,additions:[{title:'A',stage:'details'}]}).status,'warning');
 assert.deepEqual(line([{title:'Country Living',stage:'configuration',lastError:{code:'publication_provider_unavailable',stage:'details'}}]),[{id:'magazine-additions',severity:'warning',message:'"Country Living" was added, but its issue list could not be confirmed.',target:'#tasks',wikiUrl:'https://magarr.media/wiki/health-checks.html#magazine-added-not-finished'}]);
 assert.equal(line([{title:'A',stage:'root-folder'}])[0].message,'"A" was added, but its library folder could not be set.');
 assert.equal(line([{title:'A',stage:'details'},{title:'B',stage:'details'}])[0].message,'2 magazines were added, but their setup did not finish.');
 assert.ok(!JSON.stringify(line([{title:'A',stage:'details',lastError:{code:'secret-code',stage:'details'}}])).includes('secret-code'));
});
