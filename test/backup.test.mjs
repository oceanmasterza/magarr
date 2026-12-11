import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {JobStore} from '../src/jobs.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {createBackup,restoreBackup} from '../src/backup.mjs';
import {DatabaseSync} from 'node:sqlite';
import {TelegramStore} from '../src/telegram-store.mjs';

test('Telegram restore preserves indexed media and completed files but disables automation and pauses unfinished jobs',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/telegram-backup-')),runtime=path.join(root,'source');await mkdir(runtime);
 const telegram=new TelegramStore(path.join(runtime,'telegram.sqlite'),{defaultRoot:path.join(root,'downloads')});
 telegram.saveSettings({...telegram.settings(),enabled:true});
 telegram.saveChannel({id:'channel',autoDownload:true,historyScanning:true,lastSeenId:17,historyOffset:8});
 telegram.upsertMedia('channel',{messageId:17,type:'document',name:'issue.pdf',size:1});
 const group=telegram.saveSearchGroup(null,{name:'Pilot magazines',terms:['MagPi','PC Gamer'],expectedRevision:0});
 for(const state of ['queued','downloading','retry','completed','paused','failed'])telegram.saveJob({id:state,state,nextAttemptAt:123,destination:'retained.pdf',partial:'retained.partial'});telegram.close();
 await mkdir(path.join(runtime,'telegram'));await writeFile(path.join(runtime,'telegram','secret.json'),'secret-must-not-copy');await writeFile(path.join(runtime,'telegram','account.session'),'session-must-not-copy');
 await writeFile(path.join(runtime,'sessions.sqlite'),'browser-session-secret-must-not-copy');
 const archive=path.join(root,'backup'),destination=path.join(root,'restored');await createBackup(runtime,archive);const result=await restoreBackup(archive,destination);assert.equal(result.telegramAutomationEnabled,false);assert.equal(result.credentialsRestored,false);
 await assert.rejects(readFile(path.join(archive,'telegram','secret.json')));await assert.rejects(readFile(path.join(destination,'telegram','account.session')));
 await assert.rejects(readFile(path.join(archive,'sessions.sqlite')));await assert.rejects(readFile(path.join(destination,'sessions.sqlite')));
 const restored=new DatabaseSync(path.join(destination,'telegram.sqlite'),{readOnly:true});
 try{
  assert.equal(JSON.parse(restored.prepare('SELECT document FROM telegram_settings').get().document).enabled,false);
  const channel=JSON.parse(restored.prepare('SELECT document FROM telegram_channels').get().document);assert.equal(channel.autoDownload,false);assert.equal(channel.historyScanning,false);assert.equal(channel.lastSeenId,17);assert.equal(channel.historyOffset,8);
  assert.equal(restored.prepare('SELECT COUNT(*) AS count FROM telegram_media').get().count,1);
  assert.deepEqual(JSON.parse(restored.prepare('SELECT document FROM telegram_search_groups WHERE id=?').get(group.id).document),group);
  for(const row of restored.prepare('SELECT id,document FROM telegram_jobs').all()){
   const job=JSON.parse(row.document);assert.equal(job.state,['queued','downloading','retry'].includes(row.id)?'paused':row.id);assert.equal(job.destination,'retained.pdf');assert.equal(job.partial,'retained.partial');if(['queued','downloading','retry'].includes(row.id))assert.equal(job.nextAttemptAt,undefined);
  }
 }finally{restored.close();}
});
test('backup captures committed WAL data and restore preserves jobs while disabling monitoring',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/backup-')),runtime=path.join(root,'source');await mkdir(runtime);
 const jobs=new JobStore(path.join(runtime,'magarr.sqlite')),monitors=new MonitorStore(path.join(runtime,'monitors.sqlite'));
 try{jobs.save({id:'original',state:'imported',protocol:'torrent'},'Imported');monitors.save({issueId:'137',enabled:true,revision:1});await writeFile(path.join(runtime,'api-token'),'must-not-copy');
 monitors.configurePublication({editionId:'english',enabled:true,query:'MagPi'},{get:()=>({}),list:()=>[]},{list:()=>[{document:{id:'magazine-pdf'}}]});
 const archive=path.join(root,'backup'),restored=path.join(root,'restored');const manifest=await createBackup(runtime,archive);assert.equal(manifest.files.length,2);
 await assert.rejects(readFile(path.join(archive,'api-token')));await restoreBackup(archive,restored);
 const restoredJobs=new JobStore(path.join(restored,'magarr.sqlite')),restoredMonitors=new MonitorStore(path.join(restored,'monitors.sqlite'));try{assert.equal(restoredJobs.get('original').state,'imported');assert.equal(restoredJobs.history('original').length,1);assert.equal(restoredMonitors.get('137').enabled,false);assert.equal(restoredMonitors.publications()[0].enabled,false);}finally{restoredJobs.close();restoredMonitors.close();}
 await assert.rejects(restoreBackup(archive,restored),/must not exist/);
 await writeFile(path.join(archive,'magarr.sqlite'),'corrupt');await assert.rejects(restoreBackup(archive,path.join(root,'bad-restore')),/checksum/);
 }finally{jobs.close();monitors.close();}
});
