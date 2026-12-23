import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {TelegramBridge} from '../src/telegram-bridge.mjs';
import {TelegramStore} from '../src/telegram-store.mjs';
import {TelegramService} from '../src/telegram-service.mjs';
import {matchIndex} from '../src/telegram-matches.mjs';
import {telegramSetupStep,telegramCredentialProblem,telegramCodeProblem,telegramChannelProblem,telegramChannelName,telegramSettingsProblem,telegramJobPercent,telegramErrorText} from '../web/telegram.js';

// The whole user path against the synthetic account in the fake bridge. Nothing contacts Telegram.
const fake=fileURLToPath(new URL('./fixtures/telegram-fake-bridge.mjs',import.meta.url));
const code=expected=>error=>{assert.equal(error.code,expected);return true;};
async function fixture(){
 const root=await mkdtemp(path.join(os.tmpdir(),'magarr-telegram-path-')),handed=[];
 const bridge=new TelegramBridge(root,{command:process.execPath,args:[fake],requestTimeoutMs:8000,downloadIdleMs:8000,killGraceMs:2000});
 bridge.secure=async()=>{const {mkdir}=await import('node:fs/promises');await mkdir(bridge.privateRoot,{recursive:true});};
 const store=new TelegramStore(path.join(root,'telegram.sqlite'),{magazinesOnly:true,defaultRoot:path.join(root,'telegram-downloads'),forbiddenRoots:[path.join(root,'library')]});
 let now=1000000;
 const service=new TelegramService({store,bridge,clock:()=>now,onDownloaded:async file=>{handed.push(file);}});
 const call=(method,route,input={})=>service.route(method,route.split('?')[0],new URLSearchParams(route.split('?')[1]||''),input);
 return {root,bridge,store,service,handed,call,advance:ms=>{now+=ms;},close:async()=>{store.close();await rm(root,{recursive:true,force:true});}};
}
test('a new user is told the runtime is missing, then signs in step by step with named failures',async()=>{
 const f=await fixture();
 try{
  const missing=new TelegramService({store:f.store,bridge:new TelegramBridge(f.root)});
  const first=await missing.route('GET','status',new URLSearchParams(),{});
  assert.equal(first.available,false);assert.equal(first.configured,false);assert.equal(first.platform,process.platform);assert.equal(telegramSetupStep(first),'runtime');
  assert.deepEqual(await missing.route('POST','runtime/check',new URLSearchParams(),{}),{available:false});
  await assert.rejects(missing.route('POST','auth/check',new URLSearchParams(),{}),code('telegram_dependency_missing'));

  assert.deepEqual(await f.call('POST','runtime/check'),{available:true});
  assert.equal(telegramSetupStep(await f.call('GET','status')),'credentials');
  await assert.rejects(f.call('POST','auth/check'),code('telegram_setup_required'));
  await assert.rejects(f.call('PUT','credentials',{apiId:12345,apiHash:'not-a-hash'}),code('telegram_invalid_credentials'));
  await f.call('PUT','credentials',{apiId:12345,apiHash:'ab'.repeat(16)});
  let status=await f.call('GET','status');
  assert.equal(telegramSetupStep(status),'phone');assert.ok(!JSON.stringify(status).includes('ab'.repeat(16)));
  assert.deepEqual(await f.call('POST','auth/check'),{authorized:false});
  await assert.rejects(f.call('POST','channels',{channel:'@flowermags',magazineApproved:true}),code('telegram_login_required'));
  await assert.rejects(f.call('POST','auth/send-code',{phone:'0820000000'}),code('telegram_invalid_phone'));
  assert.deepEqual(await f.call('POST','auth/send-code',{phone:'+27820000001'}),{authorized:false,codeSent:true});
  assert.equal(telegramSetupStep(await f.call('GET','status')),'code');
  await assert.rejects(f.call('POST','auth/verify-code',{code:'12'}),code('telegram_invalid_code'));
  await assert.rejects(f.call('POST','auth/verify-code',{code:'33333'}),code('telegram_invalid_code'));
  await assert.rejects(f.call('POST','auth/verify-code',{code:'99999'}),code('telegram_code_expired'));
  assert.deepEqual(await f.call('POST','auth/verify-code',{code:'11111'}),{authorized:false,passwordRequired:true});
  assert.equal(telegramSetupStep(await f.call('GET','status')),'password');
  await assert.rejects(f.call('POST','auth/verify-password',{password:'wrong-fixture'}),code('telegram_invalid_password'));
  assert.deepEqual(await f.call('POST','auth/verify-password',{password:'fixture-two-step'}),{authorized:true});
  status=await f.call('GET','status');
  assert.equal(telegramSetupStep(status),'ready');
  const saved=JSON.stringify(status)+await readFile(f.bridge.filename,'utf8');
  for(const secret of ['fixture-two-step','11111','wrong-fixture'])assert.ok(!saved.includes(secret),'a code or password was kept');
 }finally{await f.close();}
});
test('channel, search, scored matches, download, interruption, resume and hand-off to import review',async()=>{
 const f=await fixture();
 try{
  await f.call('PUT','credentials',{apiId:12345,apiHash:'ab'.repeat(16)});
  await f.call('POST','auth/send-code',{phone:'+27820000001'});
  await f.call('POST','auth/verify-code',{code:'22222'});
  await assert.rejects(f.call('POST','channels',{channel:'@flowermags'}),code('telegram_approval_required'));
  await assert.rejects(f.call('POST','channels',{channel:'bad channel',magazineApproved:true}),code('telegram_invalid_channel'));
  await assert.rejects(f.call('POST','channels',{channel:'@nosuchchannel',magazineApproved:true}),code('telegram_channel_not_found'));
  await assert.rejects(f.call('POST','channels',{channel:'@privatemags',magazineApproved:true}),code('telegram_channel_private'));
  const channel=await f.call('POST','channels',{channel:telegramChannelName('t.me/flowermags/'),magazineApproved:true});
  assert.equal(channel.title,'Flower Magazines');assert.equal(channel.autoDownload,false);
  assert.equal((await f.call('GET','channels')).items.length,1);
  assert.equal((await f.call('GET','media')).total,0);
  assert.deepEqual(await f.call('POST','channels/'+channel.id+'/history'),{indexed:6,complete:true});
  assert.equal(f.store.jobs().length,0,'indexing must not download');
  assert.equal((await f.call('GET','media?query=flower+arranger')).total,2);
  assert.equal((await f.call('GET','media?extension=cbz')).total,1);

  // Matches: 100 for a missing issue, 80 for one already held, 40 for a title without a recognised issue.
  const backlog=[
   {publicationId:'p1',editionId:'e1',issueId:'i1',publication:'The Flower Arranger',coverLabel:'January 2026',status:'missing'},
   {publicationId:'p1',editionId:'e1',issueId:'i2',publication:'The Flower Arranger',coverLabel:'February 2026',status:'downloaded'},
   {publicationId:'p2',editionId:'e2',issueId:'i3',publication:'Amateur Gardening',coverLabel:'7 March 2026',status:'missing'}];
  const issues=[{id:'i1',document:{coverDate:'2026-01'}},{id:'i2',document:{coverDate:'2026-02'}},{id:'i3',document:{coverDate:'2026-03-07'}}];
  const matches=await matchIndex(f.store,backlog,issues);
  assert.equal(matches.scanned,5);
  const byName=Object.fromEntries(matches.items.filter(item=>!item.protected).map(item=>[item.name.split('.').pop(),item]));
  assert.deepEqual([byName.pdf.score,byName.epub.score,byName.cbz.score],[100,80,40]);
  assert.equal(byName.pdf.mediaId,channel.id+':1');assert.equal(byName.pdf.protected,false);
  assert.ok(matches.items.some(item=>item.protected===true),'a restricted file is marked so the page can refuse it');

  await assert.rejects(f.call('POST','jobs',{mediaId:channel.id+':4'}),code('telegram_protected_content'));
  await assert.rejects(f.call('POST','jobs',{mediaId:'nope'}),code('telegram_unknown_media'));
  // Queued while "Run Telegram downloads" is off: the page says where to switch it on.
  assert.deepEqual(await f.call('POST','jobs',{mediaId:byName.pdf.mediaId}),{id:channel.id+':1',state:'queued',existing:false,processing:false});
  await f.service.tick();assert.equal(f.store.job(channel.id+':1').state,'queued');
  await f.call('PUT','settings',{...f.store.settings(),enabled:true});
  await f.service.tick();
  let job=(await f.call('GET','jobs')).items.find(item=>item.id===channel.id+':1');
  assert.equal(job.state,'completed');assert.equal(telegramJobPercent(job),100);assert.equal(job.handoff,'queued');
  assert.equal(f.handed.length,1);assert.equal(f.handed[0].path,job.destination);assert.equal(f.handed[0].size,300000);assert.match(f.handed[0].sha256,/^[a-f0-9]{64}$/);
  assert.equal((await f.call('POST','jobs',{mediaId:channel.id+':1'})).existing,true);

  // The CBZ breaks off half-way: the partial is kept, the job waits, and Resume continues from it.
  await f.call('POST','jobs',{mediaId:channel.id+':3'});
  f.service.lastWork=null;await f.service.tick();
  job=f.store.job(channel.id+':3');
  assert.equal(job.state,'retry');assert.equal(job.error,'telegram_bridge_crashed');assert.equal(job.bytes,100000);assert.equal(telegramJobPercent(job),50);
  assert.ok(telegramErrorText(job.error,502).length>20);
  const folder=path.dirname(job.destination);
  assert.deepEqual((await readdir(folder)).filter(name=>name.endsWith('.partial')).length,1);
  assert.deepEqual(await f.call('POST','job-action',{id:job.id,action:'pause'}),{id:job.id,state:'paused'});
  assert.deepEqual(await f.call('POST','job-action',{id:job.id,action:'resume'}),{id:job.id,state:'queued'});
  await assert.rejects(f.call('POST','job-action',{id:job.id,action:'resume'}),code('telegram_job_not_resumable'));
  f.service.lastWork=null;await f.service.tick();
  job=f.store.job(channel.id+':3');
  assert.equal(job.state,'completed');assert.equal(job.handoff,'queued');assert.equal(f.handed.length,2);
  assert.deepEqual((await readdir(folder)).filter(name=>name.endsWith('.partial')),[]);
  assert.equal((await readFile(job.destination)).length,200000);
 }finally{await f.close();}
});
test('the page checks what the user typed before anything is sent',()=>{
 assert.equal(telegramCredentialProblem('12345','ab'.repeat(16)),'');
 for(const [id,hash] of [['',''],['abc','ab'.repeat(16)],['0','ab'.repeat(16)],['12345','short'],['12345','zz'.repeat(16)]])assert.ok(telegramCredentialProblem(id,hash).length>20);
 assert.equal(telegramCodeProblem(' 12345 '),'');for(const value of ['','12 345','abcde','123'])assert.ok(telegramCodeProblem(value));
 for(const value of ['@flowermags','https://t.me/flowermags','t.me/flowermags/','-1001000000001'])assert.equal(telegramChannelProblem(value),'',value);
 for(const value of ['','flower mags','@ab','https://example.org/x'])assert.ok(telegramChannelProblem(value),value);
 assert.equal(telegramChannelName('http://t.me/flowermags/'),'https://t.me/flowermags');
 assert.equal(telegramSettingsProblem({downloadRoot:'C:\\Telegram',pollMinutes:5,maxFileMiB:2048}),'');
 for(const value of [{downloadRoot:' ',pollMinutes:5,maxFileMiB:1},{downloadRoot:'C:\\T',pollMinutes:0,maxFileMiB:1},{downloadRoot:'C:\\T',pollMinutes:5,maxFileMiB:5000},{downloadRoot:'C:\\T',pollMinutes:1.5,maxFileMiB:1}])assert.ok(telegramSettingsProblem(value));
 assert.deepEqual(['runtime','credentials','credentials','phone','code','password','ready'],[{},{available:true},{available:true,configured:true,credentialsRejected:true},{available:true,configured:true},{available:true,configured:true,codePending:true},{available:true,configured:true,passwordRequired:true},{available:true,configured:true,authorized:true}].map(telegramSetupStep));
 for(const name of ['telegram_dependency_missing','telegram_setup_required','telegram_login_required','telegram_invalid_action','telegram_invalid_job','telegram_unknown_action'])assert.ok(!/request failed/.test(telegramErrorText(name,400)),name);
});
