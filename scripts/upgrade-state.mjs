import {createBackup,restoreBackup} from '../src/backup.mjs';
import {acquireInstanceLock} from '../src/instance-lock.mjs';
import {readFile,writeFile,mkdir,rename,copyFile,lstat,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
const [action,target]=process.argv.slice(2);
async function main(){
 if(!target||!path.isAbsolute(target)||!['backup','restore'].includes(action))throw Error('Invalid upgrade state operation');
 const runtime=path.join(target,'runtime'),state=path.join(target,'.magarr-installer');
 async function realDirectory(dir){
  try{const info=await lstat(dir);if(info.isSymbolicLink())throw Error('Linked upgrade state directory');if(!info.isDirectory())throw Error('Upgrade state path is not a directory');return true;}
  catch(error){if(error.code==='ENOENT')return false;throw error;}
 }
 const runtimeExists=await realDirectory(runtime);
 if(!await realDirectory(state))throw Error('Upgrade state directory is missing');
 let release=()=>{};
 if(runtimeExists){
  try{release=acquireInstanceLock(path.join(runtime,'instance.sqlite'),{owner:{mode:'upgrade'}});}
  catch(error){
   if(error.code!=='instance_locked')throw error;
   throw Error(error.message+'. Its databases cannot be copied while it runs. Close Magarr, then run Setup again.');
  }
 }
 try{
  if(action==='backup'){
   const name='state-backup-'+randomUUID(),destination=path.join(state,name);
   try{
    if(!runtimeExists)throw Error('No databases found to back up');
    await createBackup(runtime,destination);
    await writeFile(path.join(state,'last-state-backup.json'),JSON.stringify({name}));
    console.log('Application database snapshot verified.');
   }catch(error){
    // A snapshot that was not finished is not kept: it would look like a good one.
    await rm(destination,{recursive:true,force:true});
    if(error.message!=='No databases found to back up')throw error;
    console.log('No application databases yet; continuing without a snapshot.');
   }
  }else{
   const {name}=JSON.parse(await readFile(path.join(state,'last-state-backup.json'),'utf8'));if(!/^state-backup-[a-f0-9-]{36}$/.test(name))throw Error('Invalid state backup');
   const source=path.join(state,name),staged=path.join(state,'state-restore-'+randomUUID());await restoreBackup(source,staged);
   const manifest=JSON.parse(await readFile(path.join(source,'manifest.json'),'utf8')),failed=path.join(state,'failed-state-'+randomUUID());await mkdir(failed);
   for(const file of manifest.files){for(const suffix of ['','-wal','-shm']){const current=path.join(runtime,file.name+suffix);try{if((await lstat(current)).isSymbolicLink())throw Error('Linked live database');await rename(current,path.join(failed,file.name+suffix));}catch(error){if(error.code!=='ENOENT')throw error;}}await copyFile(path.join(staged,file.name),path.join(runtime,file.name),1);}
   console.log('Previous databases restored; automation is disabled for review. Credentials and media were not replaced.');
  }
 }finally{release();}
}
try{await main();}
catch(error){
 // Setup shows this line to the user. A stack trace says nothing to them.
 console.error(error?.message||String(error));
 process.exitCode=1;
}
