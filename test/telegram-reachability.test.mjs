import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,stat,rm,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {TelegramStore} from '../src/telegram-store.mjs';
import * as telegram from '../src/telegram-service.mjs';

// Synthetic fixtures only. Nothing here contacts Telegram or reads a saved session.
const temp=()=>mkdtemp(path.join(os.tmpdir(),'magarr-telegram-'));
const memory=()=>new TelegramStore(':memory:',{defaultRoot:path.resolve(os.tmpdir(),'magarr-telegram-unused')});
const media=(messageId,name)=>({messageId,type:'document',name,size:20,extension:'pdf'});
const channel=extra=>({id:'-100123',title:'Pilot',lastSeenId:1,historyOffset:0,historyComplete:false,historyScanning:false,autoDownload:false,types:['document'],nameFilter:'',nextSyncAt:0,failures:0,status:'ready',...extra});

test('one-word and multi-word searches find filenames that separate words with dots, underscores or hyphens',()=>{
 const store=memory();
 try{
  ['New_Scientist_2026-01-03.pdf','New.Scientist.2026.01.10.pdf','new-scientist - 17 January 2026.pdf','New Scientist 24 January 2026.pdf','Scientific American.pdf','Internet Weekly.pdf','Équinoxe - Été.pdf'].forEach((name,i)=>store.upsertMedia('-1',media(i+1,name)));
  assert.equal(store.listMedia({query:'Scientist'}).total,4);
  for(const query of ['New Scientist','new_scientist','NEW  SCIENTIST'])assert.equal(store.listMedia({query,type:'document',limit:100}).total,4,query);
  assert.equal(store.listMedia({query:'.net Weekly'}).total,0);
  assert.equal(store.listMedia({query:'--'}).total,0);
  assert.equal(store.listMedia({query:'équinoxe été'}).total,1);
  const group=store.saveSearchGroup(null,{name:'Science',terms:['New Scientist'],expectedRevision:0});
  assert.equal(store.listMedia({groupId:group.id}).total,4);
 }finally{store.close();}
});
test('automatic filename filter matches the same separator spellings as search',()=>{
 const service=new telegram.TelegramService({store:{magazinesOnly:true},bridge:{}});
 assert.equal(service.matches({type:'document',name:'New_Scientist_2026.pdf'},{types:['document'],nameFilter:'New Scientist'}),true);
 assert.equal(service.matches({type:'document',name:'Scientific American.pdf'},{types:['document'],nameFilter:'New Scientist'}),false);
});
test('saving the policy of a channel stopped for attention gives it a fresh set of attempts',()=>{
 const store=memory();
 try{
  store.saveChannel(channel({status:'attention',failures:5,nextRetryAt:9e12,error:'telegram_timeout'}));
  const policy={autoDownload:false,historyScanning:false,types:['document'],nameFilter:''};
  assert.equal(store.configureChannel('-100123',policy).status,'attention');
  const revived=store.configureChannel('-100123',{...policy,historyScanning:true});
  assert.deepEqual([revived.status,revived.failures,revived.nextRetryAt,revived.error],['ready',0,0,null]);
 }finally{store.close();}
});
test('a long filename keeps its extension so the finished download can still be imported',()=>{
 const store=memory();
 try{
  const service=new telegram.TelegramService({store,bridge:{}});
  store.upsertMedia('-100123',media(1,'A very long magazine title '.repeat(8)+'October 2026.pdf'));
  service.queue('-100123:1');
  const name=path.basename(store.job('-100123:1').destination);
  assert.ok(name.endsWith('.pdf'),name);assert.ok(name.length<=130,name);
 }finally{store.close();}
});
test('queueing reports whether Telegram processing is switched on',()=>{
 const store=memory();
 try{
  const service=new telegram.TelegramService({store,bridge:{}});
  store.upsertMedia('-100123',media(1,'a.pdf'));store.upsertMedia('-100123',media(2,'b.pdf'));
  assert.equal(service.queue('-100123:1').processing,false);
  store.saveSettings({...store.settings(),enabled:true});
  assert.equal(service.queue('-100123:2').processing,true);
 }finally{store.close();}
});
test('publishing works on folders without hard links and never overwrites an existing file',async()=>{
 const root=await temp();
 try{
  const partial=path.join(root,'x.partial'),destination=path.join(root,'x.pdf');
  const noLinks=async()=>{throw Object.assign(new Error('unsupported'),{code:'EISDIR'});};
  await writeFile(partial,'%PDF-new');
  await telegram.publishExclusive(partial,destination,noLinks);
  assert.equal(await readFile(destination,'utf8'),'%PDF-new');await assert.rejects(stat(partial),/ENOENT/);
  await writeFile(partial,'%PDF-other');
  await assert.rejects(telegram.publishExclusive(partial,destination,noLinks),error=>error.code==='EEXIST');
  await assert.rejects(telegram.publishExclusive(partial,destination),error=>error.code==='EEXIST');
  assert.equal(await readFile(destination,'utf8'),'%PDF-new');assert.equal(await readFile(partial,'utf8'),'%PDF-other');
 }finally{await rm(root,{recursive:true,force:true});}
});

const python=['python','python3','py'].find(command=>spawnSync(command,['--version']).status===0);
test('the Python adapter reads non-ASCII passwords and folders sent by Node',{skip:!python&&'Python is not on PATH'},async()=>{
 const root=await temp();
 try{
  const fake=path.join(root,'fake/telethon');await mkdir(fake,{recursive:true});
  await writeFile(path.join(fake,'__init__.py'),[
   '__version__ = "0-fake"',
   'class _Errors:',
   '    def __getattr__(self, name):',
   '        value = type(name, (Exception,), {})',
   '        setattr(self, name, value)',
   '        return value',
   'errors, utils, types = _Errors(), None, None',
   'class TelegramClient:',
   '    def __init__(self, session, *a, **k): self.session = session',
   '    async def connect(self): pass',
   '    async def disconnect(self): pass',
   '    async def is_user_authorized(self): return True',
   '    async def sign_in(self, password=None, **k):',
   '        with open(self.session + ".seen", "w", encoding="utf-8") as stream: stream.write(password)',''].join('\n'));
  const privateRoot=path.join(root,'Jos\u00e9 \u2013 caf\u00e9'),password='p\u00e4ss\u201dw\u014drd';await mkdir(privateRoot);
  const env={...process.env,PYTHONPATH:path.join(root,'fake'),PYTHONDONTWRITEBYTECODE:'1'};delete env.PYTHONUTF8;delete env.PYTHONIOENCODING;
  const result=spawnSync(python,['-u',fileURLToPath(new URL('../scripts/telegram_bridge.py',import.meta.url))],{env,input:JSON.stringify({action:'verify-password',privateRoot,credentials:{apiId:1,apiHash:'x'},password})+'\n',timeout:30000});
  assert.deepEqual(JSON.parse(result.stdout.toString()),{ok:true,authorized:true});
  assert.equal(await readFile(path.join(privateRoot,'account.seen'),'utf8'),password);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('an evening without a connection does not switch off automatic downloads or give up on a file',async()=>{
 for(const [code,given] of [['telegram_connection_failed','retry'],['telegram_channel_private','attention']]){
  const store=memory(),folder=await realpath(await temp());let now=1e6;
  let reported=code;const bridge={active:null,pending:false,available:async()=>true,secrets:async()=>({apiId:1}),cancel(){},request:async()=>{throw Object.assign(Error('x'),{code:reported});}};
  const service=new telegram.TelegramService({store,bridge,clock:()=>now});
  try{
   store.saveSettings({...store.settings(),enabled:true});store.saveChannel(channel({autoDownload:true}));
   for(let i=0;i<8;i++){await service.tick();const {nextRetryAt=0}=store.channel('-100123');assert.ok(nextRetryAt-now<=3600000);now=Math.max(now,nextRetryAt);}
   assert.equal(store.channel('-100123').autoDownload,given==='retry');assert.equal(store.channel('-100123').status,given);
   if(given==='retry'){reported='telegram_flood_wait';await service.tick();assert.equal(store.channel('-100123').autoDownload,true);assert.equal(store.channel('-100123').failures,1);reported=code;}
   store.saveChannel(channel());store.upsertMedia('-100123',media(1,'issue.pdf'));service.queue('-100123:1');store.saveJob({...store.job('-100123:1'),downloadRoot:folder,destination:path.join(folder,'channel','issue.pdf')});
   for(let i=0;i<8;i++){await service.tick();now=Math.max(now,store.job('-100123:1').nextAttemptAt);}
   assert.equal(store.job('-100123:1').state,given);
  }finally{store.close();await rm(folder,{recursive:true,force:true});}
 }
});
