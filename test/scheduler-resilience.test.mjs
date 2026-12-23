import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {TaskCommands} from '../src/task-commands.mjs';
import {UpdateChecker} from '../src/updates.mjs';
import {BackupScheduler} from '../src/backup-scheduler.mjs';
import {ImportLists} from '../src/import-lists.mjs';
import {RssSync} from '../src/rss.mjs';
import {DirectDownloads,directSettings} from '../src/direct-downloads.mjs';
import {IrcDownloads} from '../src/irc-downloads.mjs';
import {ircSettings} from '../src/irc-transport.mjs';

const unhandled=t=>{const seen=[],listen=error=>seen.push(error);process.on('unhandledRejection',listen);t.after(()=>process.off('unhandledRejection',listen));return seen;};
const settle=()=>new Promise(resolve=>setTimeout(resolve,20));

test('a full disk stops the task history, not the task or the application',async()=>{
 const db=new DatabaseSync(':memory:'),tasks=new TaskCommands({db});let ran=0;const worker={tick:async()=>{ran++;return 'done';}};
 tasks.instrument(worker,'tick',{id:'worker',name:'Worker'});
 const prepare=db.prepare.bind(db);db.prepare=sql=>{if(/^(INSERT|UPDATE|DELETE)/.test(sql))throw Object.assign(Error('database or disk is full'),{code:'ERR_SQLITE_ERROR'});return prepare(sql);};
 assert.equal(await worker.tick(),'done');assert.equal(ran,1);assert.equal(tasks.status('worker').state,'succeeded');assert.equal(tasks.status('worker').running,false);
 db.prepare=prepare;assert.equal(await worker.tick(),'done');assert.equal(tasks.list().runs.length,1);
});
test('update checks go on after a failed one and return sooner than a day',async t=>{
 const seen=unhandled(t);t.mock.timers.enable({apis:['setTimeout']});let calls=0;
 const updates=new UpdateChecker({publicKey:'key',fetcher:async()=>{calls++;throw Error('offline');}});
 const check=updates.check.bind(updates);updates.check=async()=>{const result=await check();if(calls===1)throw Error('history unavailable');return result;};
 updates.start();for(let i=0;i<20;i++)await Promise.resolve();
 t.mock.timers.tick(3600000);for(let i=0;i<20;i++)await Promise.resolve();
 assert.equal(calls,2);await updates.stop();t.mock.timers.reset();await settle();assert.deepEqual(seen,[]);
});
test('a backup check that rejects is not an unhandled rejection',async t=>{
 const seen=unhandled(t),backups=new BackupScheduler({uiSettings:{}});backups.tick=async()=>{throw Error('history unavailable');};
 backups.start();await settle();await backups.stop();assert.deepEqual(seen,[]);
});
test('a backup dated in the future does not hold back every later one',async()=>{
 let made=0;const day=86400000,uiSettings={root:'unused',get:async()=>({effective:{backupIntervalDays:1,backupRetentionDays:0}}),backups:async()=>({items:[{createdAt:new Date(900*day).toISOString()}]}),backup:async()=>{made++;}};
 await new BackupScheduler({uiSettings,clock:()=>10*day}).tick();assert.equal(made,1);
});
test('a clock set back does not silence RSS until the old time returns',async()=>{
 let now=1e12;const db=new DatabaseSync(':memory:'),search=[];
 const rss=new RssSync({monitors:{db,reconcilePublications(){},enabled:()=>[]},metadata:{},profiles:{},jobs:{all:()=>[]},search:{rss:async()=>search.push(1)},acquisition:{},clock:()=>now});
 rss.configure({enabled:true,intervalMinutes:15,expectedRevision:0});await rss.tick();now-=365*86400000;const before=rss.settings().nextRunAt;await rss.tick();assert.ok(rss.settings().nextRunAt<before);
});
test('a list that could not be reached is tried again well before a weekly interval',async()=>{
 const db=new DatabaseSync(':memory:'),lists=new ImportLists({metadata:{},db,clock:()=>1e12,fetcher:async()=>{throw Error('offline');},record:{revision:1,items:[{id:'a',name:'A',url:'https://example.test/list',enabled:true,autoImport:false,intervalMinutes:10080,exclusions:[]}]}});
 await lists.refresh('a');const item=lists.status().items[0];assert.equal(item.status,'refresh-failed');assert.ok(item.nextCheckAt-1e12<=3600000);
});
test('a transfer whose failure cannot be saved is recorded once the disk has room again',async t=>{
 const seen=unhandled(t);
 for(const make of [jobs=>new DirectDownloads({root:'missing',downloadRoot:'\0invalid',jobs,record:{revision:0,...directSettings({enabled:true})}}),jobs=>new IrcDownloads({root:'missing',downloadRoot:'\0invalid',jobs,record:{revision:0,...ircSettings({enabled:true})}})]){
  let full=true;const rows=new Map(),jobs={all:()=>[...rows.values()].map(row=>structuredClone(row)),get:id=>structuredClone(rows.get(id)),save:job=>{if(full&&job.state==='failed')throw Error('database or disk is full');rows.set(job.id,structuredClone(job));}};
  const downloads=make(jobs),protocol=downloads instanceof DirectDownloads?'direct':'irc';
  t.mock.timers.enable({apis:['setInterval']});downloads.start();rows.set('a',{id:'a',protocol,state:'queued',filename:'a.pdf'});
  t.mock.timers.tick(1000);t.mock.timers.reset();await downloads.running;await settle();
  // What a run that died between two saves leaves behind.
  rows.set('a',{...rows.get('a'),state:'downloading'});full=false;downloads.reconcile();
  assert.equal(rows.get('a').state,'failed');assert.equal(rows.get('a').workerError,'interrupted_transfer');await downloads.stop();
 }
 assert.deepEqual(seen,[]);
});
