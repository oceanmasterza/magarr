import {lstat,readdir,rmdir,unlink} from 'node:fs/promises';
import path from 'node:path';

// The files a backup run writes (backup.mjs, secure-backup.mjs) and what SQLite puts beside them.
const databases=['metadata.sqlite','magarr.sqlite','profiles.sqlite','monitors.sqlite','telegram.sqlite','magazine-metadata.sqlite','magazine-add.sqlite','metadata-cache.sqlite','telegram-session.sqlite'];
const written=new Set(databases.flatMap(name=>[name,name+'-journal',name+'-wal',name+'-shm']));

// A backup that a crash or a power cut stopped has no manifest: it is not listed, cannot be restored and cannot
// be deleted on the Backups page, and the working copy of an encrypted backup stays in the private folder. Both
// are removed at the next start. Only folders this Magarr names itself and that hold nothing but its own backup
// files qualify; anything else is left alone. Never recurses.
export async function removeUnfinishedBackups(root,{before=Date.now(),log=console.error}={}){
 let removed=0;
 const clear=async(directory,qualifies,finished)=>{
  let names;
  try{if((await lstat(directory)).isSymbolicLink())return;names=await readdir(directory);}catch(error){if(error.code==='ENOENT')return;throw error;}
  for(const name of names.filter(qualifies)){
   const folder=path.join(directory,name);
   try{
    const info=await lstat(folder);if(!info.isDirectory()||info.isSymbolicLink())continue;
    const entries=await readdir(folder);
    if(finished(entries)||entries.some(entry=>entry!=='manifest.json'&&!written.has(entry)))continue;
    let ordinary=true;for(const entry of entries){const file=await lstat(path.join(folder,entry));if(!file.isFile()||file.isSymbolicLink())ordinary=false;}
    if(!ordinary)continue;
    for(const entry of entries)await unlink(path.join(folder,entry));
    await rmdir(folder);removed++;
   }catch{/* Still in use or not removable: it stays for the next start. */}
  }
 };
 // backup-<time in milliseconds>, started before this run. With a manifest it is a finished backup.
 await clear(path.join(root,'runtime','backups'),name=>/^backup-\d{13}$/.test(name)&&Number(name.slice(7))<before,entries=>entries.includes('manifest.json'));
 // The working copy is removed as soon as the encrypted file is written, so any that exists at a start was cut off.
 await clear(path.join(root,'runtime','connection-secrets'),name=>/^backup-stage-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name),()=>false);
 if(removed)log(removed===1?'An unfinished backup from an interrupted run was removed.':removed+' unfinished backups from interrupted runs were removed.');
 return removed;
}
