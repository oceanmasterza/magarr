import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,readFile,readdir,writeFile,stat,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {TelegramBridge} from '../src/telegram-bridge.mjs';
import {TelegramStore} from '../src/telegram-store.mjs';
import {TelegramService,telegramTypeMatches} from '../src/telegram-service.mjs';
import {matcher,matchIndex} from '../src/telegram-matches.mjs';
import {DatabaseSync} from 'node:sqlite';

// Every test here drives a synthetic bridge process. Nothing contacts Telegram or reads a saved session.
const fake=fileURLToPath(new URL('./fixtures/telegram-fake-bridge.mjs',import.meta.url));
function bridgeFor(root,options={}){
 const bridge=new TelegramBridge(root,{command:process.execPath,args:[fake],requestTimeoutMs:4000,downloadIdleMs:4000,killGraceMs:2000,...options});
 bridge.secure=async()=>{};bridge.secrets=async()=>({apiId:1,apiHash:'f'.repeat(32)});
 return bridge;
}
const temp=()=>mkdtemp(path.join(os.tmpdir(),'magarr-telegram-'));
const code=expected=>error=>{assert.equal(error.code,expected);assert.ok(error.status>=400);return true;};

test('bridge reassembles an answer split across writes, including a divided multi-byte character',async()=>{
 const bridge=bridgeFor(await temp());
 const result=await bridge.request('history',{mode:'split'});
 assert.equal(result.items[0].name,'Café Flower – été.pdf');
 const echo=await bridge.request('history',{mode:'echo'});
 assert.deepEqual(echo,{ok:true,action:'history',hasCredentials:true,privateRoot:'string'});
});
test('bridge accepts a multi-megabyte answer and a final line that has no newline',async()=>{
 const bridge=bridgeFor(await temp()),seen=[];
 const large=await bridge.request('history',{mode:'large'});
 assert.equal(large.items.length,20000);assert.equal(large.items[19999].name,'Flower Magazine 19999.pdf');
 const tail=await bridge.request('history',{mode:'no-newline'},progress=>seen.push(progress.bytes));
 assert.equal(tail.tail,true);assert.deepEqual(seen,[1]);
});
test('bridge names a crash, a missing package and a missing interpreter, then serves the next request',async()=>{
 const bridge=bridgeFor(await temp());
 await assert.rejects(bridge.request('history',{mode:'crash'}),code('telegram_bridge_crashed'));
 await assert.rejects(bridge.request('history',{mode:'no-module'}),code('telegram_dependency_missing'));
 await assert.rejects(bridge.request('history',{mode:'no-python'}),code('telegram_python_missing'));
 assert.equal(bridge.pending,false);assert.equal(bridge.active,null);
 assert.equal((await bridge.request('history',{mode:'echo'})).ok,true);
});
test('bridge that cannot be started reports why instead of hanging',async()=>{
 const root=await temp(),missing=new TelegramBridge(root);
 await assert.rejects(missing.request('dependency'),code('telegram_dependency_missing'));
 const broken=bridgeFor(root);broken.available=async()=>true;broken.python=path.join(root,'absent-python.exe');
 await assert.rejects(broken.request('history'),code('telegram_bridge_unavailable'));
 assert.equal(broken.pending,false);assert.equal(broken.active,null);
});
test('bridge times out a silent adapter and rejects unreadable or oversized output',async()=>{
 const bridge=bridgeFor(await temp(),{requestTimeoutMs:300});
 const started=Date.now();
 await assert.rejects(bridge.request('history',{mode:'hang'}),code('telegram_timeout'));
 assert.ok(Date.now()-started<3500);
 // Only the silent adapter uses the short limit: on a busy machine a fresh process can take longer than 300 ms to answer at all.
 const wide=bridgeFor(await temp());
 await assert.rejects(wide.request('history',{mode:'garbage'}),code('telegram_invalid_response'));
 await assert.rejects(wide.request('history',{mode:'array'}),code('telegram_invalid_response'));
 await assert.rejects(wide.request('history',{mode:'oversize',bytes:9*1024*1024}),code('telegram_response_too_large'));
 assert.equal(bridge.active,null);assert.equal(wide.active,null);
});
test('bridge keeps a flood wait, hides unexpected error text and reports a cancelled request',async()=>{
 const bridge=bridgeFor(await temp());
 await assert.rejects(bridge.request('history',{mode:'flood'}),error=>error.code==='telegram_flood_wait'&&error.retryAfter===7);
 await assert.rejects(bridge.request('history',{mode:'echo'}),error=>error.code==='telegram_flood_wait'&&error.status===429);
 const other=bridgeFor(await temp());
 await assert.rejects(other.request('history',{mode:'odd-error'}),error=>error.code==='telegram_bridge_failed'&&!/private/.test(error.message));
 const pending=other.request('history',{mode:'hang'});
 while(!other.active)await new Promise(resolve=>setTimeout(resolve,10));
 other.cancel();
 await assert.rejects(pending,code('telegram_cancelled'));
});

async function downloads({size=5000,step=1000,name='Flower Magazine - October 2026.pdf',onDownloaded}={}){
 const root=await temp(),store=new TelegramStore(':memory:',{defaultRoot:path.join(root,'downloads')}),bridge=bridgeFor(root);
 const request=bridge.request.bind(bridge);let extra={step};
 bridge.request=(action,data,progress)=>request(action,{...data,mode:'download',...extra},progress);
 const service=new TelegramService({store,bridge,onDownloaded});
 store.upsertMedia('-100123',{messageId:7,type:'document',name,size,extension:'pdf'});
 store.saveSettings({...store.settings(),enabled:true});
 const queued=service.queue('-100123:7');
 return {root,store,bridge,service,id:queued.id,set:value=>{extra={step,...value};}};
}
test('download reports progress, resumes its own partial after a crash and hands the verified file on',async()=>{
 const handed=[];const f=await downloads({onDownloaded:async file=>{handed.push(file);}});
 try{
  f.set({stopAfter:3000});
  await f.service.download(f.store.job(f.id));
  let job=f.store.job(f.id);
  assert.equal(job.state,'retry');assert.equal(job.error,'telegram_bridge_crashed');assert.equal(job.bytes,3000);
  const partial=job.partial;assert.equal((await stat(partial)).size,3000);
  f.set({});
  await f.service.download(f.store.job(f.id));
  job=f.store.job(f.id);
  assert.equal(job.state,'completed');assert.equal(job.bytes,5000);assert.equal(job.partial,null);assert.equal(job.handoff,'queued');
  const folder=await readdir(path.dirname(job.destination));
  assert.deepEqual(folder,[path.basename(job.destination)]);
  assert.equal((await readFile(job.destination)).subarray(0,5).toString(),'%PDF-');
  assert.equal(handed.length,1);assert.equal(handed[0].path,job.destination);assert.equal(handed[0].sha256,job.sha256);assert.equal(handed[0].size,5000);
 }finally{f.store.close();await rm(f.root,{recursive:true,force:true});}
});
test('download with a complete retained partial is verified without another Telegram request',async()=>{
 const f=await downloads({size:2000});
 try{
  f.set({stopAfter:2000});
  await f.service.download(f.store.job(f.id));
  assert.equal(f.store.job(f.id).state,'retry');
  f.bridge.request=async()=>{throw new Error('unexpected Telegram request');};
  await f.service.download(f.store.job(f.id));
  assert.equal(f.store.job(f.id).state,'completed');
 }finally{f.store.close();await rm(f.root,{recursive:true,force:true});}
});
test('download whose content is not the format its name claims waits for attention and is not handed on',async()=>{
 const handed=[];const f=await downloads({onDownloaded:async file=>{handed.push(file);}});
 try{
  f.bridge.request=async(action,input)=>{await writeFile(input.destination,Buffer.alloc(input.expectedSize,0x3c),{flag:'wx'});return {ok:true};};
  await f.service.download(f.store.job(f.id));
  const job=f.store.job(f.id);
  assert.equal(job.state,'attention');assert.equal(job.error,'telegram_type_mismatch');assert.equal(handed.length,0);
  await assert.rejects(stat(job.destination),/ENOENT/);
 }finally{f.store.close();await rm(f.root,{recursive:true,force:true});}
});
test('a refused hand-off keeps the completed download and records the refusal',async()=>{
 const f=await downloads({onDownloaded:async()=>{throw new Error('import queue refused');}});
 try{
  await f.service.download(f.store.job(f.id));
  const job=f.store.job(f.id);
  assert.equal(job.state,'completed');assert.equal(job.handoff,'failed');assert.equal((await stat(job.destination)).size,5000);
 }finally{f.store.close();await rm(f.root,{recursive:true,force:true});}
});
test('content check accepts PDF, EPUB and CBZ signatures and leaves other names unjudged',async()=>{
 const root=await temp();
 try{
  const write=async(name,bytes)=>{const file=path.join(root,name);await writeFile(file,bytes);return file;};
  const zip=Buffer.from([0x50,0x4b,3,4,0,0]),pdf=Buffer.from('\n%PDF-1.4'),html=Buffer.from('<html>');
  assert.equal(await telegramTypeMatches(await write('a',pdf),'Issue.PDF'),true);
  assert.equal(await telegramTypeMatches(await write('b',zip),'Issue.epub'),true);
  assert.equal(await telegramTypeMatches(await write('c',zip),'Issue.cbz'),true);
  assert.equal(await telegramTypeMatches(await write('d',html),'Issue.pdf'),false);
  assert.equal(await telegramTypeMatches(await write('e',pdf),'Issue.cbz'),false);
  assert.equal(await telegramTypeMatches(await write('f',html),'cover.jpg'),true);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('lost session and refused application credentials update sign-in state and allow a correction',async()=>{
 const store=new TelegramStore(':memory:',{defaultRoot:path.resolve('telegram-test-downloads')});
 let secrets={apiId:5,apiHash:'a'.repeat(32),phone:'+27123456789',phoneCodeHash:'old'},failure='telegram_login_required';
 const bridge={active:null,pending:false,available:async()=>true,secrets:async()=>secrets,saveSecrets:async value=>{secrets=value;},cancel:()=>{},request:async()=>{throw Object.assign(new Error(failure),{code:failure,status:502});}};
 const service=new TelegramService({store,bridge});
 try{
  service.authState='authorized';
  await assert.rejects(service.route('POST','channels',new URLSearchParams(),{channel:'@flowermagazine'}),/login_required/);
  assert.equal((await service.status()).authState,'login-required');
  await assert.rejects(service.configureCredentials({apiId:6,apiHash:'b'.repeat(32)}),error=>error.status===409);
  failure='telegram_invalid_api_credentials';
  await assert.rejects(service.route('POST','auth/send-code',new URLSearchParams(),{phone:'+27123456789'}),/invalid_api_credentials/);
  assert.equal((await service.status()).credentialsRejected,true);
  await service.configureCredentials({apiId:6,apiHash:'b'.repeat(32)});
  assert.deepEqual(secrets,{apiId:6,apiHash:'b'.repeat(32)});
  assert.equal((await service.status()).credentialsRejected,false);
 }finally{store.close();}
});
test('a failed channel check records its reason and a later success clears it',async()=>{
 const store=new TelegramStore(':memory:',{defaultRoot:path.resolve('telegram-test-downloads')});
 let fail=true,now=1000;
 const bridge={active:null,pending:false,available:async()=>true,secrets:async()=>({apiId:5}),cancel:()=>{},request:async()=>{if(fail)throw Object.assign(new Error('x'),{code:'telegram_channel_private',status:502});return {items:[],nextOffset:0,complete:true};}};
 const service=new TelegramService({store,bridge,clock:()=>now});
 try{
  store.saveChannel({id:'-100123',title:'Flowers',lastSeenId:1,historyOffset:0,historyComplete:false,historyScanning:true,autoDownload:false,types:['document'],nameFilter:'',nextSyncAt:0,failures:0,status:'ready'});
  await service.tick();
  assert.equal(store.channel('-100123').error,'telegram_channel_private');assert.equal(store.channel('-100123').status,'retry');
  fail=false;now=store.channel('-100123').nextRetryAt;
  await service.tick();
  assert.equal(store.channel('-100123').error,null);assert.equal(store.channel('-100123').status,'ready');
 }finally{store.close();}
});
test('catalogue matching scores the wanted issue above held issues and title-only names, for PDF, EPUB and CBZ',async()=>{
 const wanted={publicationId:'p',editionId:'e',issueId:'i1',publication:'Flower Magazine',number:'10',status:'missing'};
 const held={...wanted,issueId:'i2',number:'9',status:'imported'};
 const issues=[{id:'i1',document:{coverDate:'2026-10'}},{id:'i2',document:{coverDate:'2026-09'}}];
 const match=matcher([wanted,held],issues);
 assert.equal(match('Flower Magazine - October 2026.pdf').score,100);
 assert.equal(match('Flower Magazine - September 2026.pdf').score,80);
 assert.equal(match('Flower Magazine - 2026.pdf').score,40);
 assert.equal(match('Garden Weekly - October 2026.pdf'),null);
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE telegram_channels(id TEXT,document TEXT); CREATE TABLE telegram_media(channel_id TEXT,document TEXT)');
  db.prepare('INSERT INTO telegram_channels VALUES (?,?)').run('c',JSON.stringify({magazineApproved:true,username:'flowers'}));
  for(const name of ['Flower Magazine - September 2026.epub','Flower Magazine - October 2026.cbz','Flower Magazine - October 2026.zip','Flower Magazine - 2026.pdf'])db.prepare('INSERT INTO telegram_media VALUES (?,?)').run('c',JSON.stringify({name}));
  const report=await matchIndex({db},[wanted,held],issues);
  assert.equal(report.scanned,3);assert.equal(report.issueMatches,2);assert.equal(report.missingMatches,1);
  assert.deepEqual(report.items.map(item=>item.score),[100,80,40]);
 }finally{db.close();}
});
test('the completed-download payload is accepted field for field by the import queue',async()=>{
 const {ManualImporter}=await import('../src/manual-import.mjs'),{JobStore}=await import('../src/jobs.mjs');
 const root=await temp(),store=new TelegramStore(':memory:',{defaultRoot:path.join(root,'telegram-downloads')}),jobs=new JobStore(':memory:');
 const importer=new ManualImporter({metadata:{get:()=>null,list:()=>[]},jobs,downloadRoot:path.join(root,'downloads'),libraryRoot:path.join(root,'library'),minimumFreeSpaceMiB:0,inspect:async()=>({pages:1})});
 importer.registerSourceRoot(()=>store.settings().downloadRoot);
 const bridge={active:null,pending:false,cancel:()=>{},request:async(action,input)=>{await writeFile(input.destination,Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(input.expectedSize,0x61)]).subarray(0,input.expectedSize),{flag:'wx'});return {ok:true};}};
 const service=new TelegramService({store,bridge,onDownloaded:file=>importer.queueDownloaded({...file,protocol:'telegram'})});
 try{
  store.upsertMedia('-100123',{messageId:7,type:'document',name:'Flower Magazine '.repeat(12)+'October 2026.pdf',size:400,extension:'pdf'});
  store.upsertMedia('-100123',{messageId:8,type:'photo',name:'cover.jpg',size:400,extension:'jpg'});
  for(const id of ['-100123:7','-100123:8']){service.queue(id);await service.download(store.job(id));}
  const done=store.job('-100123:7');
  assert.equal(done.state,'completed');assert.equal(done.handoff,'queued');
  const queued=jobs.all();assert.equal(queued.length,1);
  assert.equal(queued[0].protocol,'telegram');assert.equal(queued[0].state,'awaiting-review');assert.equal(queued[0].sha256,done.sha256);assert.equal(queued[0].totalBytes,400);
  assert.deepEqual(queued[0].origin,{id:'-100123:7',channelId:'-100123',messageId:7});
  // A photo is a finished download but not a magazine file, so it is not offered to the import queue.
  assert.equal(store.job('-100123:8').state,'completed');assert.equal(store.job('-100123:8').handoff,undefined);
 }finally{store.close();jobs.close();await rm(root,{recursive:true,force:true});}
});
