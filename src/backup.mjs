import {DatabaseSync,backup} from 'node:sqlite';
import {Worker} from 'node:worker_threads';
import {mkdir,readFile,writeFile,copyFile,stat,readdir,lstat,unlink,rm,rmdir} from 'node:fs/promises';
import {crc32} from 'node:zlib';
import path from 'node:path';
import {sha256} from './importer.mjs';
const files=['metadata.sqlite','magarr.sqlite','profiles.sqlite','monitors.sqlite','telegram.sqlite','magazine-metadata.sqlite','magazine-add.sqlite','metadata-cache.sqlite'];
// The full check of a 100 MB database takes seconds, so it runs beside the application, not inside its event loop.
const checker=`const {workerData,parentPort}=require('node:worker_threads'),{DatabaseSync}=require('node:sqlite');
let ok=false;try{const db=new DatabaseSync(workerData.filename,{readOnly:!workerData.trim});try{
 if(workerData.trim&&db.prepare("SELECT 1 FROM sqlite_schema WHERE name='metadata_entries'").get())db.exec('DELETE FROM metadata_entries WHERE permanent=0; VACUUM;');
 const rows=db.prepare('PRAGMA integrity_check').all();ok=rows.length===1&&Object.values(rows[0])[0]==='ok';
}finally{db.close();}}catch{}parentPort.postMessage(ok);`;
async function checkDatabase(filename,{trim=false}={}){
  const worker=new Worker(checker,{eval:true,workerData:{filename,trim}});
  const ok=await new Promise((resolve,reject)=>{worker.once('message',resolve);worker.once('error',reject);worker.once('exit',()=>resolve(false));});
  await worker.terminate();if(!ok)throw new Error('Backup database integrity failed');
}
// A backup is what Magarr itself wrote under runtime/backups: a snapshot folder or one encrypted file.
// Names are matched whole, so a path separator, a dot segment or any other file is never a backup.
export function backupKind(name){return typeof name!=='string'||name.length>80?null:/^backup-[\d-]+$/.test(name)?'snapshot':/^secure-backup-\d+\.magarr$/.test(name)?'encrypted':null;}
const refuse=(status,code)=>Object.assign(new Error(code),{status,code});
async function locateBackup(directory,name){
  const kind=backupKind(name);if(!kind)throw refuse(400,'invalid_backup_name');
  const base=path.resolve(directory),target=path.resolve(base,name);
  if(path.dirname(target)!==base||path.basename(target)!==name)throw refuse(400,'invalid_backup_name');
  let info;try{if((await lstat(base)).isSymbolicLink())throw refuse(400,'invalid_backup_name');info=await lstat(target);}catch(error){if(error.code==='ENOENT')throw refuse(404,'backup_not_found');throw error;}
  if(info.isSymbolicLink()||(kind==='snapshot'?!info.isDirectory():!info.isFile()))throw refuse(400,'invalid_backup_name');
  return {kind,target};
}
const snapshotFiles=()=>new Set(['manifest.json',...files.flatMap(name=>[name,name+'-wal',name+'-shm'])]);
async function snapshotEntries(target){
  const entries=await readdir(target,{withFileTypes:true}),known=snapshotFiles();
  // A folder holding anything Magarr did not write is left exactly as it is.
  if(entries.some(entry=>!entry.isFile()||!known.has(entry.name)))throw refuse(409,'backup_has_other_files');
  return entries.map(entry=>entry.name).sort();
}
// Deletes one backup and nothing else: the encrypted file, or the snapshot folder's own files and then the empty folder.
export async function deleteBackup(directory,name){
  const {kind,target}=await locateBackup(directory,name);
  if(kind==='encrypted'){await unlink(target);return {name,deleted:true};}
  for(const entry of await snapshotEntries(target))await unlink(path.join(target,entry));
  await rmdir(target);
  return {name,deleted:true};
}
// One snapshot folder as a ZIP (stored, no compression) for download.
export async function snapshotArchive(directory,name,{maxBytes=256*1024*1024}={}){
  const {kind,target}=await locateBackup(directory,name);if(kind!=='snapshot')throw refuse(400,'invalid_backup_name');
  const names=(await snapshotEntries(target)).filter(entry=>!/-(wal|shm)$/.test(entry));let total=0;
  for(const entry of names){total+=(await stat(path.join(target,entry))).size;if(total>maxBytes)throw refuse(413,'backup_too_large');}
  const parts=[],central=[];let offset=0;
  for(const entry of names){
    const data=await readFile(path.join(target,entry)),label=Buffer.from(name+'/'+entry,'utf8'),sum=crc32(data)>>>0,local=Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(0,8);local.writeUInt16LE(0,10);local.writeUInt16LE(0x21,12);local.writeUInt32LE(sum,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(label.length,26);local.writeUInt16LE(0,28);
    const header=Buffer.alloc(46);header.writeUInt32LE(0x02014b50,0);header.writeUInt16LE(20,4);header.writeUInt16LE(20,6);header.writeUInt16LE(0x0800,8);header.writeUInt16LE(0,10);header.writeUInt16LE(0,12);header.writeUInt16LE(0x21,14);header.writeUInt32LE(sum,16);header.writeUInt32LE(data.length,20);header.writeUInt32LE(data.length,24);header.writeUInt16LE(label.length,28);header.writeUInt32LE(offset,42);
    parts.push(local,label,data);central.push(header,label);offset+=30+label.length+data.length;
  }
  const directoryBytes=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(names.length,8);end.writeUInt16LE(names.length,10);end.writeUInt32LE(directoryBytes.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...parts,directoryBytes,end]);
}
export async function createBackup(runtime,destination){
  await mkdir(destination,{recursive:false});
  const manifest={schemaVersion:1,createdAt:new Date().toISOString(),scope:'Local databases only; excludes payloads, cached torrent/NZB files and credentials',files:[]};
  try{for(const name of files){
    const source=path.join(runtime,name);try{await stat(source);}catch(error){if(error.code==='ENOENT')continue;throw error;}
    const target=path.join(destination,name),db=new DatabaseSync(source,{readOnly:true});
    // SQLite starts a copy again whenever another connection writes, so an active download could postpone the end for ever.
    // An open read transaction keeps one snapshot of a WAL database; the writers are not held up.
    try{if(db.prepare('PRAGMA journal_mode').get().journal_mode==='wal')db.exec('BEGIN; SELECT count(*) FROM sqlite_schema;');await backup(db,target);}finally{db.close();}
    // Cached web answers can be fetched again. Left in, they alone could exceed the size of an encrypted backup.
    await checkDatabase(target,{trim:name==='metadata-cache.sqlite'});manifest.files.push({name,sha256:await sha256(target),size:(await stat(target)).size});
  }
  if(!manifest.files.length)throw new Error('No databases found to back up');
  await writeFile(path.join(destination,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
  }catch(error){
    // Without a manifest this copy is no backup, and hourly attempts would fill the disk with such copies.
    for(const name of files)for(const suffix of ['','-journal','-wal','-shm'])await rm(path.join(destination,name+suffix),{force:true}).catch(()=>{});
    await rm(path.join(destination,'manifest.json'),{force:true}).catch(()=>{});await rmdir(destination).catch(()=>{});throw error;
  }
  return manifest;
}
export async function restoreBackup(source,destination){
  const manifest=JSON.parse(await readFile(path.join(source,'manifest.json'),'utf8'));
  if(Number.isSafeInteger(manifest?.schemaVersion)&&manifest.schemaVersion>1)throw new Error('Backup made by a newer version');
  if(manifest.schemaVersion!==1||!Array.isArray(manifest.files)||!manifest.files.length||manifest.files.length>files.length)throw new Error('Invalid backup manifest');
  const names=new Set();
  // Verify every input before creating output. Restore never overwrites a live runtime.
  for(const entry of manifest.files){
    if(!files.includes(entry.name)||names.has(entry.name)||!/^[a-f0-9]{64}$/.test(entry.sha256))throw new Error('Invalid backup file');names.add(entry.name);
    const file=path.join(source,entry.name);if((await stat(file)).size!==entry.size||await sha256(file)!==entry.sha256)throw new Error('Backup checksum mismatch');await checkDatabase(file);
  }
  try{await stat(destination);throw new Error('Restore destination must not exist');}catch(error){if(error.code!=='ENOENT')throw error;}
  await mkdir(destination,{recursive:false});
  for(const entry of manifest.files){const target=path.join(destination,entry.name);await copyFile(path.join(source,entry.name),target,1);if(await sha256(target)!==entry.sha256)throw new Error('Restored checksum mismatch');await checkDatabase(target);}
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
