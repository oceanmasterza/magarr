import {DatabaseSync,backup} from 'node:sqlite';
import {mkdir,readFile,writeFile,copyFile,stat,readdir} from 'node:fs/promises';
import path from 'node:path';
import {sha256} from './importer.mjs';
const files=['metadata.sqlite','magarr.sqlite','profiles.sqlite','monitors.sqlite','telegram.sqlite','magazine-metadata.sqlite','magazine-add.sqlite','metadata-cache.sqlite'];
function checkDatabase(filename){const db=new DatabaseSync(filename,{readOnly:true});try{const rows=db.prepare('PRAGMA integrity_check').all();if(rows.length!==1||Object.values(rows[0])[0]!=='ok')throw new Error('Backup database integrity failed');}finally{db.close();}}
export async function createBackup(runtime,destination){
  await mkdir(destination,{recursive:false});
  const manifest={schemaVersion:1,createdAt:new Date().toISOString(),scope:'Local databases only; excludes payloads, cached torrent/NZB files and credentials',files:[]};
  for(const name of files){
    const source=path.join(runtime,name);try{await stat(source);}catch(error){if(error.code==='ENOENT')continue;throw error;}
    const target=path.join(destination,name),db=new DatabaseSync(source,{readOnly:true});
    try{await backup(db,target);}finally{db.close();}
    checkDatabase(target);manifest.files.push({name,sha256:await sha256(target),size:(await stat(target)).size});
  }
  if(!manifest.files.length)throw new Error('No databases found to back up');
  await writeFile(path.join(destination,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
  return manifest;
}
export async function restoreBackup(source,destination){
  const manifest=JSON.parse(await readFile(path.join(source,'manifest.json'),'utf8'));
  if(manifest.schemaVersion!==1||!Array.isArray(manifest.files)||!manifest.files.length||manifest.files.length>files.length)throw new Error('Invalid backup manifest');
  const names=new Set();
  // Verify every input before creating output. Restore never overwrites a live runtime.
  for(const entry of manifest.files){
    if(!files.includes(entry.name)||names.has(entry.name)||!/^[a-f0-9]{64}$/.test(entry.sha256))throw new Error('Invalid backup file');names.add(entry.name);
    const file=path.join(source,entry.name);if((await stat(file)).size!==entry.size||await sha256(file)!==entry.sha256)throw new Error('Backup checksum mismatch');checkDatabase(file);
  }
  try{await stat(destination);throw new Error('Restore destination must not exist');}catch(error){if(error.code!=='ENOENT')throw error;}
  await mkdir(destination,{recursive:false});
  for(const entry of manifest.files){const target=path.join(destination,entry.name);await copyFile(path.join(source,entry.name),target,1);if(await sha256(target)!==entry.sha256)throw new Error('Restored checksum mismatch');checkDatabase(target);}
  if(names.has('magazine-metadata.sqlite')){const db=new DatabaseSync(path.join(destination,'magazine-metadata.sqlite'));try{const row=db.prepare('SELECT document FROM magazine_state WHERE id=1').get();if(row){const document=JSON.parse(row.document);document.settings.enabled=false;document.revision++;for(const mapping of document.mappings){mapping.scheduled=false;mapping.autoApply=false;mapping.pending=null;}db.prepare('UPDATE magazine_state SET document=? WHERE id=1').run(JSON.stringify(document));}}finally{db.close();}}
  if(names.has('magazine-add.sqlite')){const db=new DatabaseSync(path.join(destination,'magazine-add.sqlite'));try{db.exec("UPDATE add_operations SET document=json_set(document,'$.suspended',json('true'),'$.suspendReason','restored_backup') WHERE coalesce(json_extract(document,'$.done'),0)=0");}finally{db.close();}}
  // A restored install must not immediately perform grabs. Explicitly re-enable monitors after inspection.
  if(names.has('monitors.sqlite')){const db=new DatabaseSync(path.join(destination,'monitors.sqlite'));try{db.exec('BEGIN IMMEDIATE');for(const row of db.prepare('SELECT issue_id,document FROM monitors').all()){const document=JSON.parse(row.document);document.enabled=false;document.status='disabled-after-restore';document.revision=(document.revision||0)+1;db.prepare('UPDATE monitors SET document=? WHERE issue_id=?').run(JSON.stringify(document),row.issue_id);}if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='publication_monitors'").get())for(const row of db.prepare('SELECT edition_id,document FROM publication_monitors').all()){const document=JSON.parse(row.document);document.enabled=false;document.revision=(document.revision||0)+1;db.prepare('UPDATE publication_monitors SET document=? WHERE edition_id=?').run(JSON.stringify(document),row.edition_id);}db.exec('COMMIT');}finally{db.close();}}
  if(names.has('telegram.sqlite')){
    const db=new DatabaseSync(path.join(destination,'telegram.sqlite'));
    try{
      if(![1,2].includes(db.prepare('PRAGMA user_version').get().user_version))throw new Error('Unsupported Telegram restore schema');
      db.exec('BEGIN IMMEDIATE');
      for(const row of db.prepare('SELECT id,document FROM telegram_settings').all()){
        const document=JSON.parse(row.document);document.enabled=false;
        db.prepare('UPDATE telegram_settings SET document=? WHERE id=?').run(JSON.stringify(document),row.id);
      }
      for(const row of db.prepare('SELECT id,document FROM telegram_channels').all()){
        const document=JSON.parse(row.document);document.autoDownload=false;document.historyScanning=false;
        db.prepare('UPDATE telegram_channels SET document=? WHERE id=?').run(JSON.stringify(document),row.id);
      }
      for(const row of db.prepare('SELECT id,document FROM telegram_jobs').all()){
        const document=JSON.parse(row.document);
        if(['queued','downloading','retry'].includes(document.state)){
          document.state='paused';delete document.nextAttemptAt;
          db.prepare('UPDATE telegram_jobs SET document=? WHERE id=?').run(JSON.stringify(document),row.id);
        }
      }
      db.exec('COMMIT');
    }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}finally{db.close();}
  }
  if(names.has('monitors.sqlite')){const db=new DatabaseSync(path.join(destination,'monitors.sqlite'));try{if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='rss_settings'").get()){const row=db.prepare('SELECT document FROM rss_settings WHERE id=1').get();if(row){const document=JSON.parse(row.document);document.enabled=false;document.status='disabled-after-restore';db.prepare('UPDATE rss_settings SET document=? WHERE id=1').run(JSON.stringify(document));}}}finally{db.close();}}
  return {restored:manifest.files.map(f=>f.name),monitorsEnabled:false,telegramAutomationEnabled:false,credentialsRestored:false};
}
