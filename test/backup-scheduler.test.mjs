import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdtemp,mkdir,writeFile,readdir} from 'node:fs/promises';
import {BackupScheduler,pruneBackups} from '../src/backup-scheduler.mjs';
import {loadRuntimeConfig} from '../src/config.mjs';
test('task outcome distinguishes disabled, failed and backoff runs without reusing stale error',async()=>{let enabled=false;const worker=new BackupScheduler({clock:()=>1000,uiSettings:{get:async()=>({effective:{backupIntervalDays:enabled?1:0}}),backups:async()=>{throw Error('unavailable')}}});assert.equal((await worker.tick()).status,'skipped');enabled=true;assert.equal((await worker.tick()).status,'failed');assert.ok(worker.lastError);assert.equal((await worker.tick()).status,'skipped');});
test('backup scheduling is opt-in, respects last snapshot and backs off failures',async()=>{
 let now=1800000000000,interval=0,saved=0,created=0,fail=false;
 const uiSettings={root:'unused',get:async()=>({effective:{backupIntervalDays:interval,backupRetentionDays:0}}),backups:async()=>({items:created?[{createdAt:new Date(created).toISOString()}]:[]}),backup:async()=>{saved++;if(fail)throw Error('disk full');created=now;}};
 const worker=new BackupScheduler({uiSettings,clock:()=>now});await worker.tick();assert.equal(saved,0);
 interval=7;await Promise.all([worker.tick(),worker.tick()]);assert.equal(saved,1);await worker.tick();assert.equal(saved,1);
 now+=8*86400000;fail=true;await worker.tick();assert.equal(saved,2);assert.match(worker.lastError,/failed/);await worker.tick();assert.equal(saved,2);
 now+=3600001;fail=false;await worker.tick();assert.equal(saved,3);assert.equal(worker.lastError,null);
});
test('backup retention only removes recognized snapshots and keeps the newest',async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/retention-')),now=1800000000000;
 async function fixture(name,age,extra=false){const folder=path.join(root,name);await mkdir(folder);await writeFile(path.join(folder,'metadata.sqlite'),'fixture database');await writeFile(path.join(folder,'manifest.json'),JSON.stringify({schemaVersion:1,createdAt:new Date(now-age*86400000).toISOString(),files:[{name:'metadata.sqlite'}]}));if(extra)await writeFile(path.join(folder,'original.pdf'),'preserve');}
 await fixture('backup-1',50);await fixture('backup-2',40);await fixture('backup-3',60,true);await fixture('foreign-folder',100);
 assert.equal(await pruneBackups(root,28,now),1);assert.deepEqual((await readdir(root)).sort(),['backup-2','backup-3','foreign-folder']);
 assert.equal(await pruneBackups(root,0,now),0);
});
test('backup settings reject invalid intervals and preserve default disabled scheduling',async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/backup-config-'));
 assert.equal((await loadRuntimeConfig(root,{},{})).backupIntervalDays,0);
 for(const settings of [{backupIntervalDays:-1},{backupIntervalDays:1.5},{backupRetentionDays:4000},{backupRetentionDays:'28'}])await assert.rejects(loadRuntimeConfig(root,{},settings),/backup/);
});
