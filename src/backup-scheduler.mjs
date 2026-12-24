import {lstat,readFile,readdir,unlink,rmdir} from 'node:fs/promises';
import path from 'node:path';
const day=86400000;
const databases=new Set(['metadata.sqlite','magarr.sqlite','profiles.sqlite','monitors.sqlite','telegram.sqlite','magazine-metadata.sqlite','metadata-cache.sqlite','magazine-add.sqlite']);
// Never recurse: only complete, recognized snapshots with ordinary files qualify.
export async function pruneBackups(directory,retentionDays,now=Date.now()){
 if(!retentionDays)return 0;
 if((await lstat(directory)).isSymbolicLink())throw new Error('Backup folder cannot be a link');
 const candidates=[];
 for(const name of await readdir(directory)){
  if(!/^backup-\d+$/.test(name))continue;
  const folder=path.join(directory,name),info=await lstat(folder);if(!info.isDirectory()||info.isSymbolicLink())continue;
  try{
   const manifestFile=path.join(folder,'manifest.json');if(!(await lstat(manifestFile)).isFile()||(await lstat(manifestFile)).isSymbolicLink())continue;
   const manifest=JSON.parse(await readFile(manifestFile,'utf8')),created=Date.parse(manifest.createdAt);
   if(manifest.schemaVersion!==1||!Number.isFinite(created)||!Array.isArray(manifest.files)||!manifest.files.length)continue;
   const names=manifest.files.map(f=>f.name);
   if(new Set(names).size!==names.length||names.some(n=>!databases.has(n)))continue;
   const entries=await readdir(folder);if(entries.length!==names.length+1||entries.some(n=>n!=='manifest.json'&&!names.includes(n)))continue;
   let safe=true;for(const n of names){const s=await lstat(path.join(folder,n));if(!s.isFile()||s.isSymbolicLink())safe=false;}if(!safe)continue;
   candidates.push({folder,created,names});
  }catch{/* Incomplete or foreign directories are retained. */}
 }
 candidates.sort((a,b)=>b.created-a.created);let removed=0;
 // Keep the newest complete snapshot even if every snapshot is older than retention.
 for(const item of candidates.slice(1))if(item.created<now-retentionDays*day){
  for(const name of [...item.names,'manifest.json'])await unlink(path.join(item.folder,name));
  await rmdir(item.folder);removed++;
 }
 return removed;
}
export class BackupScheduler{
 constructor({uiSettings,clock=Date.now}){Object.assign(this,{uiSettings,clock});this.pending=null;this.nextAttempt=0;}
 tick(){if(this.pending)return this.pending;this.pending=this.run().finally(()=>{this.pending=null;});return this.pending;}
 async run(){
  if(this.clock()<this.nextAttempt)return {status:'skipped'};
  try{
   const {effective}=await this.uiSettings.get();if(!effective.backupIntervalDays)return {status:'skipped'};
   const {items}=await this.uiSettings.backups(),latest=Math.max(0,...items.map(i=>Date.parse(i.createdAt)||0).filter(at=>at<=this.clock()+day));
   if(this.clock()-latest<effective.backupIntervalDays*day)return {status:'skipped'};
   await this.uiSettings.backup();
   await pruneBackups(await this.uiSettings.backupDirectory?.()||path.join(this.uiSettings.root,'runtime','backups'),effective.backupRetentionDays,this.clock());
   this.lastError=null;return {status:'succeeded'};
  }catch{this.lastError='Automatic backup failed; check disk space and permissions.';this.nextAttempt=this.clock()+3600000;return {status:'failed'};}
 }
 start(){const run=()=>this.tick().catch(()=>{});this.timer=setInterval(run,60000);this.timer.unref();run();}
 async stop(){clearInterval(this.timer);if(this.pending)await this.pending;}
}

