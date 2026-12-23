import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {MetadataStore} from '../src/metadata-store.mjs';
import {MetadataCache} from '../src/metadata-cache.mjs';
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

test('a backup finishes while another connection keeps writing',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-backup-')),runtime=path.join(root,'source');await mkdir(runtime);t.after(()=>rm(root,{recursive:true,force:true}));
 const jobs=new JobStore(path.join(runtime,'magarr.sqlite')),text='x'.repeat(900);jobs.db.exec('BEGIN');const insert=jobs.db.prepare('INSERT INTO jobs VALUES(?,?,?)');for(let i=0;i<30000;i++)insert.run('job-'+i,JSON.stringify({id:'job-'+i,state:'imported',text}),'2026');jobs.db.exec('COMMIT');
 let count=0;const writer=setInterval(()=>jobs.save({id:'progress',state:'downloading',bytes:++count}),5);
 try{const result=await Promise.race([createBackup(runtime,path.join(root,'backup')),new Promise(resolve=>setTimeout(()=>resolve('never finished'),60000).unref())]);assert.equal(result.files?.length,1,String(result));assert.ok(count>5);}
 finally{clearInterval(writer);jobs.close();}
});
test('a failed backup leaves no partial copy to fill the disk',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-backup-')),runtime=path.join(root,'source'),backups=path.join(root,'backups');await mkdir(runtime);await mkdir(backups);t.after(()=>rm(root,{recursive:true,force:true}));
 new MetadataStore(path.join(runtime,'metadata.sqlite')).close();await writeFile(path.join(runtime,'magarr.sqlite'),'not a database');
 await assert.rejects(createBackup(runtime,path.join(backups,'backup-1')));assert.deepEqual(await readdir(backups),[]);
});
test('a backup keeps the cache settings and lasting entries but not the re-fetchable answers',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-backup-')),runtime=path.join(root,'source');await mkdir(runtime);t.after(()=>rm(root,{recursive:true,force:true}));
 const cache=new MetadataCache({filename:path.join(runtime,'metadata-cache.sqlite')});cache.save({expectedRevision:0,settings:{ttlHours:48}});
 for(let i=0;i<20;i++)cache.put('page','p'+i,{body:'y'.repeat(100000)});cache.put('identity','kept',{items:[1]},{permanent:true});cache.close();
 const manifest=await createBackup(runtime,path.join(root,'backup'));assert.ok(manifest.files[0].size<100000);
 const copy=new MetadataCache({filename:path.join(root,'backup','metadata-cache.sqlite')});
 try{assert.equal(copy.config().settings.ttlHours,48);assert.equal(copy.get('page','p1'),undefined);assert.deepEqual(copy.get('identity','kept'),{items:[1]});}finally{copy.close();}
});
test('a backup is deleted or downloaded only by its own exact name inside the backups folder', async () => {
 const {mkdtemp:temp,mkdir:make,writeFile:write,readdir:list,stat:info}=await import('node:fs/promises'),os=await import('node:os');
 const {backupKind,deleteBackup,snapshotArchive}=await import('../src/backup.mjs');
 const root=await temp(path.join(os.tmpdir(),'magarr-backup-names-')),directory=path.join(root,'backups');
 await make(path.join(directory,'backup-1700000000000'),{recursive:true});
 await write(path.join(directory,'backup-1700000000000','manifest.json'),'{"schemaVersion":1}');
 await write(path.join(directory,'backup-1700000000000','magarr.sqlite'),'synthetic database bytes');
 await write(path.join(directory,'secure-backup-1700000000001.magarr'),'{}');
 await write(path.join(directory,'notes.txt'),'not a backup');
 await write(path.join(root,'outside.txt'),'outside the backups folder');
 await make(path.join(directory,'backup-1700000000002'));
 await write(path.join(directory,'backup-1700000000002','holiday.jpg'),'not written by Magarr');
 assert.equal(backupKind('backup-1700000000000'),'snapshot');
 assert.equal(backupKind('secure-backup-1700000000001.magarr'),'encrypted');
 for(const name of ['../outside.txt','..','backup-1/../../outside.txt','backup-1700000000000/manifest.json','backup-1700000000000\\manifest.json','notes.txt','secure-backup-1.magarr.txt','',null,'backup-'+'1'.repeat(90)]){
  assert.equal(backupKind(name),null);
  await assert.rejects(deleteBackup(directory,name),{status:400,code:'invalid_backup_name'});
  await assert.rejects(snapshotArchive(directory,name),{status:400,code:'invalid_backup_name'});
 }
 await assert.rejects(deleteBackup(directory,'backup-1700000000009'),{status:404,code:'backup_not_found'});
 await assert.rejects(snapshotArchive(directory,'backup-1700000000009'),{status:404,code:'backup_not_found'});
 await assert.rejects(deleteBackup(directory,'backup-1700000000002'),{status:409,code:'backup_has_other_files'});
 assert.deepEqual(await list(path.join(directory,'backup-1700000000002')),['holiday.jpg']);
 await assert.rejects(snapshotArchive(directory,'backup-1700000000000',{maxBytes:4}),{status:413,code:'backup_too_large'});
 const archive=await snapshotArchive(directory,'backup-1700000000000');
 assert.equal(archive.readUInt32LE(0),0x04034b50);
 assert.equal(archive.readUInt32LE(archive.length-22),0x06054b50);
 assert.equal(archive.readUInt16LE(archive.length-12),2);
 assert.ok(archive.includes(Buffer.from('backup-1700000000000/magarr.sqlite')));
 assert.ok(archive.includes(Buffer.from('synthetic database bytes')));
 assert.deepEqual(await deleteBackup(directory,'backup-1700000000000'),{name:'backup-1700000000000',deleted:true});
 assert.deepEqual(await deleteBackup(directory,'secure-backup-1700000000001.magarr'),{name:'secure-backup-1700000000001.magarr',deleted:true});
 assert.deepEqual((await list(directory)).sort(),['backup-1700000000002','notes.txt']);
 assert.equal((await info(path.join(root,'outside.txt'))).size,26);
});
