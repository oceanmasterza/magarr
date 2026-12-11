import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Blocklist} from '../src/blocklist.mjs';
import {AcquisitionService} from '../src/acquisition.mjs';
import {SabAcquisition} from '../src/sab-acquisition.mjs';
test('blocklist persists only release title, size, protocol and reason; never private URLs',()=>{
 const db=new DatabaseSync(':memory:');try{const store=new Blocklist(db),release={title:'Example PDF',size:10000,downloadUrl:'https://private.invalid/?secret=password'};
 const item=store.add(release,'torrent','Wrong issue');assert.equal(store.has({...release,title:'EXAMPLE PDF'},'torrent'),true);assert.equal(store.has(release,'usenet'),false);assert.equal(store.has({...release,size:10001},'torrent'),false);assert.ok(!JSON.stringify(store.list()).includes('password'));
 assert.throws(()=>store.add({...release,size:null},'torrent','bad'),/known size/);store.remove(item.id);assert.equal(store.has(release,'torrent'),false);
 }finally{db.close();}
});
test('a release blocked after searching cannot use cached grab, review or inspection paths',async()=>{
 for(const protocol of ['torrent','usenet']){const search={clock:()=>0,results:new Map([['result',{protocol,release:{},expiresAt:100}]]),blocklist:{has:()=>true}};
 const service=protocol==='torrent'?new AcquisitionService({search,root:process.cwd()}):new SabAcquisition({search});
 await assert.rejects(service.submit('result'),/blocklisted/);await assert.rejects(service.submit('result',{inspectionOnly:true,confirmed:true}),/blocklisted/);
 }
});
