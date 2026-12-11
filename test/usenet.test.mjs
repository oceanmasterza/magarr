import test from 'node:test';
import assert from 'node:assert/strict';
import { SabClient,parseNewznab } from '../src/usenet.mjs';
test('HTTP 200 Newznab errors remain failures, not empty successful searches',()=>assert.throws(()=>parseNewznab('<error code="102" description="denied"/>'),/102/));
test('Newznab parser handles CDATA and encoded enclosure URLs',()=>{const rows=parseNewznab('<rss><channel><item><title><![CDATA[The MagPi 137]]></title><guid>x</guid><enclosure url="https://test/api?t=get&amp;id=1" length="42"/></item></channel></rss>');assert.equal(rows[0].title,'The MagPi 137');assert.equal(rows[0].downloadUrl,'https://test/api?t=get&id=1');});
test('SAB submission retains archives and disables category scripts',async()=>{let requested;const s=new SabClient({baseUrl:'http://localhost/api',apiKey:'test'},async url=>{requested=new URL(url);return new Response(JSON.stringify({status:true,nzo_ids:['id']}));});await s.submit(Buffer.from('<nzb/>'),'name');assert.equal(requested.searchParams.get('pp'),'2');assert.equal(requested.searchParams.get('script'),'None');});
test('SAB deletes and unrelated config changes cannot reach client',async()=>{let calls=0;const s=new SabClient({baseUrl:'http://localhost/api',apiKey:'test'},async()=>{calls++;});await assert.rejects(s.request('queue',{name:'delete',value:'all'}));await assert.rejects(s.request('set_config',{section:'servers'}));assert.equal(calls,0);});
test('SAB error payload is not a successful submission',async()=>{const s=new SabClient({baseUrl:'http://localhost/api',apiKey:'test'},async()=>new Response(JSON.stringify({status:false,error:'bad'})));await assert.rejects(s.submit(Buffer.from('<nzb/>'),'name'),/rejected/);});
test('SAB mode spoofing and destructive postprocessing overrides fail before network access',async()=>{
 let calls=0;const s=new SabClient({baseUrl:'http://localhost/api',apiKey:'test'},async()=>{calls++;});
 for(const mode of ['version','get_cats','addfile','set_config'])await assert.rejects(s.request(mode,{mode:'history',name:'delete',value:'all'}));
 for(const patch of [{pp:'3'},{script:'cleanup.py'},{cat:'other'},{priority:'2'}])await assert.rejects(s.request('addfile',{nzbname:'test',cat:'magarr-pilot',pp:'2',script:'None',priority:'0',...patch},Buffer.from('<nzb/>')));
 assert.equal(calls,0);
});
