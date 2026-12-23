import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {RelayDownloads} from '../src/relay-downloads.mjs';
import {unpackRelayDocument} from '../src/relay-archives.mjs';
const tar=process.platform==='win32'?path.join(process.env.SystemRoot,'System32/tar.exe'):'tar';
async function fixture(t,options={}){const directory=await mkdtemp(path.join(tmpdir(),'magarr-relay-')),jobs=new Map();
 const relay=new RelayDownloads({directory,downloadRoot:directory,jobs:{all:()=>[...jobs.values()],get:id=>jobs.get(id),save:j=>jobs.set(j.id,j)},metadata:{get:()=>true},inspect:async()=>{},importer:{import:async()=>({id:'copy'})},...options});
 t.after(async()=>{await relay.stop();await rm(directory,{recursive:true,force:true});});return {relay,directory};}
const request={issueId:'issue',bot:'reader',filename:'sample.pdf',pack:1};

test('a request the integrated engine rejects fails once and stays dismissible',async t=>{
 const {relay}=await fixture(t);relay.start();
 const {networks:[network]}=relay.integrated().saveNetwork({name:'Test',host:'irc.invalid',nick:'reader',port:6697,channels:['#test']});
 const job=await relay.queue({...request,networkId:network.id,pack:100000000});
 await relay.tick();
 assert.equal(job.state,'failed');assert.equal(job.workerError,'relay_invalid_request');
 assert.equal((await relay.action(job.id,'retry')).state,'submitting');
 assert.equal((await relay.action(job.id,'cancel')).state,'cancelled');
 const unknown=await relay.queue({...request,networkId:'missing'});await relay.tick();
 assert.equal(unknown.workerError,'relay_unknown_network');assert.equal(unknown.state,'failed');
 await assert.rejects(relay.request('/jobs/00000000-0000-0000-0000-000000000000'),{code:'relay_unknown_job'});
});

test('an unsent standalone request can be cancelled; only a definite rejection marks it failed',async t=>{
 let status=0;
 const {relay}=await fixture(t,{record:{mode:'external',apiKey:'test'},fetchImpl:async()=>{if(!status)throw Error('offline');return new Response('{}',{status});}});
 const job=await relay.queue({...request,networkId:'n'});
 await relay.tick();assert.equal(job.state,'submitting');assert.equal(job.workerError,'relay_unavailable');
 status=401;await relay.tick();assert.equal(job.state,'submitting');
 assert.equal((await relay.action(job.id,'cancel')).state,'cancelled');
 assert.equal((await relay.action(job.id,'retry')).state,'submitting');
 status=400;await relay.tick();assert.equal(job.state,'failed');assert.equal(job.workerError,'relay_http_400');
});

test('tar archives unpack without UnRAR, including bracketed magazine names',async t=>{
 const {directory}=await fixture(t),name='Magazine [2026-05].pdf';
 await writeFile(path.join(directory,name),'synthetic');
 await promisify(execFile)(tar,['-cf','pack.tar',name],{cwd:directory});
 const unpacked=await unpackRelayDocument(path.join(directory,'pack.tar'),{unrar:path.join(directory,'missing-unrar.exe')});
 assert.equal(path.basename(unpacked.file),name);assert.equal(await readFile(unpacked.file,'utf8'),'synthetic');
});

test('a RAR archive without UnRAR says what to install',async t=>{
 const {directory}=await fixture(t),file=path.join(directory,'pack.rar');await writeFile(file,'synthetic');
 await assert.rejects(unpackRelayDocument(file,{unrar:path.join(directory,'missing-unrar.exe')}),{code:'relay_unrar_required'});
});

test('a queue request with a missing or wrong field is refused with its own code before the catalogue is read',async t=>{
 let lookups=0;const {relay}=await fixture(t,{record:{mode:'external',apiKey:'test'},metadata:{get:(kind,id)=>{lookups++;if(typeof id!=='string')throw TypeError('store reached with a bad id');return id==='issue';}}});
 const full={...request,networkId:'network'};
 for(const [input,code] of [[undefined,'invalid_relay_request'],[null,'invalid_relay_request'],[[],'invalid_relay_request'],[{},'relay_issue_required'],
  [{...full,issueId:undefined},'relay_issue_required'],[{...full,issueId:7},'relay_issue_required'],
  [{...full,networkId:undefined},'relay_network_required'],[{...full,networkId:5},'relay_network_required'],
  [{...full,bot:undefined},'relay_bot_required'],[{...full,bot:'two words'},'relay_bot_required'],
  [{...full,pack:undefined},'relay_pack_required'],[{...full,pack:'3'},'relay_pack_required'],[{...full,pack:0},'relay_pack_required'],
  [{...full,filename:undefined},'invalid_relay_filename'],[{...full,filename:'notes.txt'},'invalid_relay_filename']])
  await assert.rejects(relay.queue(input),{code,status:400},JSON.stringify(input)+' -> '+code);
 assert.equal(lookups,0);assert.equal(relay.status().items.length,0);
 await assert.rejects(relay.queue({...full,issueId:'unknown'}),{code:'relay_issue_required',status:400});
 assert.equal((await relay.queue(full)).state,'submitting');
});

test('integrated DCC settings keep passive off by default and refuse it until an interface and public address are set',async t=>{
 const {relay}=await fixture(t);relay.start();const embedded=relay.integrated(),initial=embedded.dccSettings();
 assert.equal(initial.passiveEnabled,false);assert.notEqual(initial.bindAddress,'0.0.0.0');assert(Array.isArray(initial.interfaces));
 assert.throws(()=>embedded.saveDccSettings({passiveEnabled:true}),{code:'relay_invalid_dcc_settings',status:400,detail:/^[\w .-]{1,80}$/});
 assert.throws(()=>embedded.saveDccSettings({passiveEnabled:true,publicAddress:'8.8.8.8'}),{code:'relay_invalid_dcc_settings'});
 assert.throws(()=>embedded.saveDccSettings({unknown:true}),{code:'relay_invalid_dcc_settings'});
 const saved=embedded.saveDccSettings({passiveEnabled:true,publicAddress:'8.8.8.8',bindAddress:'192.168.1.20',portStart:50000,portEnd:50004});
 assert.equal(saved.passiveEnabled,true);assert.equal(embedded.dccSettings().bindAddress,'192.168.1.20');
});
test('a search result queued for an issue is submitted as a channel trigger without a pack number, and progress is kept for that issue',async t=>{
 const {relay}=await fixture(t),sent=[];
 relay.embedded={close:async()=>{},request:async(route,method,value,key)=>{sent.push({route,method,value,key});
  if(route==='/jobs')return {id:'11111111-1111-4111-8111-111111111111'};
  return {expectedFilename:'sample.pdf',category:'magarr',state:'downloading',bytes:1024,size:4096,speed:512,eta:6,remoteStatus:'Sending'};}};
 const trigger={channel:'#magazines',text:'!reader sample.pdf'};
 await assert.rejects(relay.queue({issueId:'issue',networkId:'network',filename:'sample.pdf',pack:4,trigger}),{code:'relay_trigger_invalid'});
 const job=await relay.queue({issueId:'issue',networkId:'network',filename:'sample.pdf',trigger});
 assert.equal(job.state,'submitting');assert.equal(job.spec.bot,'reader');assert.deepEqual(job.spec.trigger,trigger);assert.equal('pack' in job.spec,false);
 await relay.tick();
 assert.deepEqual(sent[0],{route:'/jobs',method:'POST',value:job.spec,key:job.id});
 const [stored]=relay.status().items;
 assert.equal(stored.state,'downloading');assert.equal(stored.issueId,'issue');assert.equal(stored.receivedBytes,1024);assert.equal(stored.totalBytes,4096);assert.equal(stored.eta,6);
});
