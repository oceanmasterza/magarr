// Remove for IRC and Relay downloads that stopped: off the list, out of the queue and the health count, files kept.
// Relay is a fake HTTP server on 127.0.0.1 that fails the test if it is asked anything; nothing here talks to IRC.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,mkdir,rm,writeFile,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {JobStore} from '../src/jobs.mjs';
import {IrcDownloads} from '../src/irc-downloads.mjs';
import {RelayDownloads} from '../src/relay-downloads.mjs';
import {DirectDownloads} from '../src/direct-downloads.mjs';
import {createApi} from '../src/api.mjs';
import {systemHealth} from '../src/system-health.mjs';
import {buildBacklog} from '../src/backlog.mjs';
import {removableJob} from '../src/job-diagnostics.mjs';
import {apiErrorMessage} from '../web/api-errors.js';
import {queueRemoveRoute} from '../web/queue-rows.js';

const ircId=()=>'irc-'+randomUUID(),relayId=()=>'relay-'+randomUUID(),directId=()=>'direct-'+randomUUID();
const hash='a'.repeat(40);
async function world(t,{relayRecord={mode:'external',apiKey:'test-key',url:'http://127.0.0.1:19545'}}={}){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-download-remove-')),jobs=new JobStore(':memory:'),events=[];
 const save=jobs.save.bind(jobs);jobs.save=(job,event)=>{if(event)events.push(job.id+': '+event);return save(job,event);};
 const common={root,jobs,metadata:{get:()=>({document:{}})},importer:{import:async()=>({id:'copy',sha256:'0'.repeat(64)})},inspect:async()=>({pages:1})};
 const irc=new IrcDownloads({...common,downloadRoot:path.join(root,'downloads')});
 const direct=new DirectDownloads({...common,downloadRoot:path.join(root,'downloads')});
 // Any request to Relay is a failure of the test: Remove must not ask Relay anything.
 const asked=[],relay=new RelayDownloads({...common,directory:path.join(root,'relay'),downloadRoot:path.join(root,'relay-downloads'),record:relayRecord,fetchImpl:async url=>{asked.push(String(url));throw Error('Relay was asked');}});
 t.after(async()=>{await relay.stop();jobs.close();await rm(root,{recursive:true,force:true});});
 return {root,jobs,events,irc,relay,direct,asked};
}
const ircJob=(state,extra={})=>({id:ircId(),protocol:'irc',filename:'issue.pdf',title:'issue.pdf',state,fingerprint:randomUUID(),receivedBytes:0,createdAt:'2026-12-17T10:00:00.000Z',...extra});
const relayJob=(state,extra={})=>({id:relayId(),protocol:'relay',filename:'sample.pdf',title:'sample.pdf',issueId:'issue-1',state,fingerprint:randomUUID(),relayUrl:'http://127.0.0.1:19545',receivedBytes:0,createdAt:'2026-12-17T10:00:00.000Z',...extra});

test('an IRC transfer that stopped is removed from the list; its record, history and files stay',async t=>{
 const {root,jobs,events,irc}=await world(t),folder=path.join(root,'downloads','.magarr-irc');await mkdir(folder,{recursive:true});
 const failed=ircJob('failed',{workerError:'dcc_size_mismatch',partialName:'kept.partial',totalBytes:10}),cancelled=ircJob('cancelled',{workerError:'irc_cancelled'}),done=ircJob('completed',{importedJobId:'manual-1'}),review=ircJob('awaiting-review',{relativePath:'.magarr-irc/ready.pdf',sha256:'b'.repeat(64)}),queued=ircJob('queued'),running=ircJob('downloading');
 await writeFile(path.join(folder,'kept.partial'),'part');await writeFile(path.join(folder,'ready.pdf'),'%PDF-ready');
 for(const job of [failed,cancelled,done,review,queued,running])jobs.save(job);
 irc.active={id:running.id,controller:new AbortController(),job:running};
 for(const job of [queued,running])assert.throws(()=>irc.remove(job.id),{code:'irc_job_not_removable',status:409});
 for(const id of ['irc-'+randomUUID(),hash])assert.throws(()=>irc.remove(id),{code:'irc_job_not_removable'});
 assert.equal(irc.status().items.length,6);
 for(const job of [failed,cancelled,done,review])assert.deepEqual(irc.remove(job.id),{id:job.id,removed:true});
 assert.deepEqual(irc.status().items.map(job=>job.id).sort(),[queued.id,running.id].sort());
 // Nothing but the flag changed, and nothing on disk was touched.
 assert.deepEqual([failed,cancelled,done,review].map(job=>jobs.get(job.id).state),['failed','cancelled','completed','awaiting-review']);
 assert.equal(jobs.get(failed.id).partialName,'kept.partial');assert.equal(jobs.get(failed.id).workerError,'dcc_size_mismatch');
 assert.deepEqual((await readdir(folder)).sort(),['kept.partial','ready.pdf']);assert.equal(await readFile(path.join(folder,'kept.partial'),'utf8'),'part');
 assert.match(events.at(-1),/Removed from the IRC transfer list by user; downloaded and partial files retained/);
 assert.equal(jobs.history(failed.id).length,1);
 // Removed is final: not removed twice, not retried, not imported.
 assert.throws(()=>irc.remove(failed.id),{code:'irc_job_not_removable'});
 irc.record.enabled=true;await assert.rejects(irc.retry(failed.id),{code:'invalid_irc_state'});await assert.rejects(irc.import({id:review.id,issueId:'issue-1',confirmed:true}),{code:'irc_import_review_required'});
});

test('a Relay download that stopped is removed without asking Relay, also one of an earlier Relay server',async t=>{
 const {root,jobs,events,relay,asked}=await world(t),folder=path.join(root,'relay-downloads','.magarr-relay');
 const failed=relayJob('failed',{relayId:randomUUID(),workerError:'relay_http_404'}),unsent=relayJob('failed',{workerError:'relay_http_422'}),cancelled=relayJob('cancelled'),done=relayJob('completed',{importedJobId:'manual-2'});
 const other=relayJob('failed',{relayUrl:'integrated',relayId:randomUUID(),workerError:'relay_unavailable'}),attention=relayJob('attention',{relayId:randomUUID(),workerError:'relay_file_unavailable',workerMessage:'relay_file_unavailable'});
 const active=['submitting','downloading','paused','importing'].map(state=>relayJob(state,{relayId:randomUUID()}));
 for(const job of [failed,unsent,cancelled,done,other,attention,...active])jobs.save(job);
 await mkdir(path.join(folder,attention.id),{recursive:true});await writeFile(path.join(folder,attention.id,'sample.pdf'),'%PDF-copy');
 assert.equal(relay.status().items.length,9,'a job of another Relay server is not in the Relay list');
 for(const job of active)await assert.rejects(relay.remove(job.id),{code:'relay_job_not_removable',status:409});
 for(const id of [relayId(),hash,'irc-'+randomUUID()])await assert.rejects(relay.remove(id),{code:'relay_job_not_removable'});
 for(const job of [failed,unsent,cancelled,done,other,attention])assert.deepEqual(await relay.remove(job.id),{id:job.id,removed:true});
 assert.deepEqual(asked,[],'Relay was not asked');
 assert.deepEqual(relay.status().items.map(job=>job.state).sort(),['downloading','importing','paused','submitting']);
 assert.deepEqual([failed,unsent,cancelled,done,other].map(job=>jobs.get(job.id).state),['failed','failed','cancelled','completed','failed']);
 // An import that needed attention is dismissed, so the issue is searched for again.
 assert.equal(jobs.get(attention.id).state,'cancelled');assert.equal(jobs.get(attention.id).workerError,undefined);
 assert.equal(await readFile(path.join(folder,attention.id,'sample.pdf'),'utf8'),'%PDF-copy');
 assert.equal(jobs.get(failed.id).relayId,failed.relayId,'the Relay job itself is left as it is');
 assert.match(events.at(-1),/Removed from the Relay download list by user; Relay original and downloaded files retained/);
 await assert.rejects(relay.remove(failed.id),{code:'relay_job_not_removable'});
 for(const action of ['retry','cancel','resume','pause'])await assert.rejects(relay.action(failed.id,action),{code:'invalid_relay_action'});
 assert.deepEqual(asked,[]);
});

test('the same Relay request can be queued again after its failed job was removed',async t=>{
 const {jobs,relay}=await world(t),request={issueId:'issue-1',networkId:'network',bot:'reader',filename:'sample.pdf',pack:1};
 const first=await relay.queue(request);assert.equal((await relay.queue(request)).id,first.id,'the same request is one job');
 const stored=jobs.get(first.id);stored.state='failed';stored.workerError='relay_http_422';jobs.save(stored);
 await relay.remove(first.id);
 const second=await relay.queue(request);assert.notEqual(second.id,first.id);assert.equal(second.state,'submitting');
 assert.deepEqual(relay.status().items.map(job=>job.id),[second.id]);assert.equal(jobs.get(first.id).removedFromList,true);
});

test('a removed download does not count on the health page or for its issue, and only stopped direct, IRC and Relay jobs are removable',()=>{
 const attention={id:'relay-x',protocol:'relay',state:'attention',issueId:'i1'};
 assert.equal(systemHealth({profileCount:1,jobs:[attention]}).items[0].message,'1 download needs attention.');
 assert.equal(systemHealth({profileCount:1,jobs:[{...attention,removedFromList:true}]}).status,'healthy');
 const issues=[{id:'i1',document:{editionId:'e1',coverLabel:'May 2026',status:'publisher-verified'}}],editions=[{id:'e1',document:{publicationId:'p1',label:'UK'}}],publications=[{id:'p1',document:{title:'Fixture'}}];
 const status=job=>buildBacklog({issues,editions,publications,jobs:[job],monitors:[]})[0].status;
 assert.equal(status({id:'relay-y',protocol:'relay',state:'failed',issueId:'i1'}),'attention');
 assert.equal(status({id:'relay-y',protocol:'relay',state:'failed',issueId:'i1',removedFromList:true}),'missing');
 const can=(protocol,state,extra={})=>removableJob({protocol,state,...extra});
 for(const protocol of ['direct','irc','relay'])assert.equal(can(protocol,'failed'),true,protocol);
 assert.equal(can('relay','attention'),true);assert.equal(can('irc','attention'),false);
 for(const state of ['queued','downloading','submitting','importing','paused','awaiting-review','completed','cancelled'])assert.equal(can('relay',state),false,state);
 // A torrent or a Usenet job is never removable, whatever its state: it stays in its download client.
 for(const protocol of ['torrent','usenet','telegram','manual'])for(const state of ['failed','attention','downloading'])assert.equal(can(protocol,state),false,protocol+' '+state);
 assert.equal(can('relay','failed',{removedFromList:true}),false);
 assert.equal(queueRemoveRoute({id:'relay-1',protocol:'relay',removable:true}),'relay-downloads/relay-1/remove');
 assert.equal(queueRemoveRoute({id:'irc-1',protocol:'irc',removable:true}),'irc-downloads/irc-1/remove');
 assert.equal(queueRemoveRoute({id:'direct-1',protocol:'direct',removable:true}),'direct-downloads/direct-1/remove');
 assert.equal(queueRemoveRoute({id:hash,protocol:'torrent',removable:true}),null);assert.equal(queueRemoveRoute({id:'relay-1',protocol:'relay',removable:false}),null);
 for(const code of ['irc_job_not_removable','relay_job_not_removable'])assert.match(apiErrorMessage(409,code),/^Only a (transfer|download) that is finished, failed or cancelled can be removed\./);
});

test('over HTTP: Remove takes a failed IRC, Relay or direct job out of the queue and clears the health warning, with the Relay plugin off too',async t=>{
 const {jobs,irc,relay,direct,asked}=await world(t);
 const failedIrc=ircJob('failed',{workerError:'irc_transfer_timeout'}),failedRelay=relayJob('failed',{relayId:randomUUID(),workerError:'relay_http_404'}),stuck=relayJob('attention',{relayUrl:'integrated',relayId:randomUUID(),workerError:'relay_import_failed'});
 const failedDirect={id:directId(),protocol:'direct',title:'direct.pdf',state:'failed',workerError:'host_returned_web_page',fingerprint:'f'},runningRelay=relayJob('downloading',{relayId:randomUUID()});
 const torrent={id:hash,protocol:'torrent',title:'A torrent',state:'attention',resumeState:'downloading',issueId:'issue-2',workerError:'client-needs-attention'};
 for(const job of [failedIrc,failedRelay,stuck,failedDirect,runningRelay,torrent])jobs.save(job);
 let relayOn=false;const token='download-remove-test-'.repeat(3);
 const api=createApi({token,jobs,ircDownloads:irc,relayDownloads:relay,directDownloads:direct,plugins:{status:()=>({relay:relayOn}),enabled:id=>id==='relay'?relayOn:true,set:async()=>({})},uiSettings:{system:async()=>({disks:[]})},profiles:{list:()=>[{}]}});
 await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{api.closeAllConnections();api.close(resolve);}));
 const base='http://127.0.0.1:'+api.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const get=async route=>(await fetch(base+'/api/v1/'+route,{headers})).json(),post=async route=>{const response=await fetch(base+'/api/v1/'+route,{method:'POST',headers,body:'{}'});return [response.status,await response.json()];};
 const attention=async()=>(await get('health')).items.filter(item=>item.id==='acquisitions').map(item=>item.message);
 const queue=async()=>Object.fromEntries((await get('jobs')).items.map(job=>[job.id,job.removable]));
 assert.deepEqual(await attention(),['2 downloads need attention.']);
 assert.deepEqual(await queue(),{[failedIrc.id]:true,[failedRelay.id]:true,[stuck.id]:true,[failedDirect.id]:true,[runningRelay.id]:false,[torrent.id]:false});
 // What must be refused: no sign-in, a wrong method, a running job, a torrent, an unknown id.
 assert.equal((await fetch(base+'/api/v1/relay-downloads/'+stuck.id+'/remove',{method:'POST',body:'{}'})).status,401);
 assert.equal((await fetch(base+'/api/v1/irc-downloads/'+failedIrc.id+'/remove',{headers})).status,405);
 assert.deepEqual(await post('relay-downloads/'+runningRelay.id+'/remove'),[409,{error:'relay_job_not_removable'}]);
 assert.equal((await post('relay-downloads/'+hash+'/remove'))[0],403,'not a Relay job id: the plugin is off');assert.equal((await post('irc-downloads/'+hash+'/remove'))[0],404);
 assert.deepEqual(await post('irc-downloads/'+ircId()+'/remove'),[409,{error:'irc_job_not_removable'}]);
 // The Relay plugin is off: its other addresses are closed, Remove still works.
 assert.deepEqual(await post('relay-downloads/'+stuck.id+'/cancel'),[403,{error:'relay_plugin_disabled'}]);assert.equal((await fetch(base+'/api/v1/relay-downloads',{headers})).status,403);
 assert.deepEqual(await post('relay-downloads/'+stuck.id+'/remove'),[200,{id:stuck.id,removed:true}]);
 assert.deepEqual(await attention(),['1 download needs attention.'],'the torrent is still counted, the Relay job is not');
 assert.deepEqual(await post('relay-downloads/'+failedRelay.id+'/remove'),[200,{id:failedRelay.id,removed:true}]);
 assert.deepEqual(await post('irc-downloads/'+failedIrc.id+'/remove'),[200,{id:failedIrc.id,removed:true}]);
 assert.deepEqual(await post('direct-downloads/'+failedDirect.id+'/remove'),[200,{id:failedDirect.id,removed:true}]);
 assert.deepEqual(await queue(),{[runningRelay.id]:false,[torrent.id]:false},'only the running Relay job and the torrent are left in the queue');
 assert.deepEqual(await post('relay-downloads/'+stuck.id+'/remove'),[409,{error:'relay_job_not_removable'}]);
 relayOn=true;assert.equal((await post('relay-downloads/'+hash+'/remove'))[0],404,'a torrent id is not an address here');assert.deepEqual((await get('relay-downloads')).items.map(job=>job.id),[runningRelay.id]);assert.deepEqual((await get('irc-downloads')).items,[]);
 // The torrent was never touched, and Relay was never asked.
 assert.deepEqual(jobs.get(torrent.id),torrent);assert.deepEqual(asked,[]);
 assert.equal(jobs.all().length,6,'no job record was deleted');
});

test('the Remove buttons are in the IRC table, the Relay table and the queue, and the API lists the addresses',async()=>{
 const read=name=>readFile(new URL('../'+name,import.meta.url),'utf8');
 const [ircPage,relayPage,app,routes,spec]=await Promise.all(['web/irc-downloads.js','web/relay-downloads.js','web/app.js','src/api-routes.mjs','site/docs/api/openapi.json'].map(read));
 assert.match(ircPage,/\['completed','failed','cancelled','awaiting-review'\]\.includes\(job\.state\)\)\{const remove=button\('Remove','small'\)/);assert.match(ircPage,/api\('\/'\+job\.id\+'\/remove','POST',\{\}\)/);
 assert.match(relayPage,/const removableStates=\['completed','failed','cancelled','attention'\];/);assert.match(relayPage,/removableStates\.includes\(job\.state\)\)\{const remove=button\('Remove','small'\)/);
 assert.match(app,/view==='queue'&&queueRemoveRoute\(item\)\)\{const remove=el\('button','Remove'\)/);
 assert.match(routes,/irc-downloads\\\/irc-\[a-f0-9-\]\{36\}\\\/\(\?:cancel\|retry\|import\|remove\)\$/);assert.match(routes,/relay-downloads\\\/relay-\[a-f0-9-\]\{36\}\\\/\(\?:pause\|resume\|cancel\|retry\|remove\)\$/);
 const paths=JSON.parse(spec).paths;
 for(const route of ['/api/v1/irc-downloads/{id}/remove','/api/v1/relay-downloads/{id}/remove'])assert.match(paths[route].post.summary,/from the list\. .*[Ff]iles on disk are kept\./,route);
});
