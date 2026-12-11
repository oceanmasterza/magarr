import {createBackup,restoreBackup} from '../src/backup.mjs';
import {acquireInstanceLock} from '../src/instance-lock.mjs';
import {readFile,writeFile,mkdir,rename,copyFile,lstat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
const [action,target]=process.argv.slice(2);
if(!path.isAbsolute(target)||!['backup','restore'].includes(action))throw Error('Invalid upgrade state operation');
const runtime=path.join(target,'runtime'),state=path.join(target,'.magarr-installer');
for(const dir of [runtime,state])if((await lstat(dir)).isSymbolicLink())throw Error('Linked upgrade state directory');
const release=acquireInstanceLock(path.join(runtime,'instance.sqlite'));
try{
 if(action==='backup'){
  const name='state-backup-'+randomUUID();await createBackup(runtime,path.join(state,name));
  await writeFile(path.join(state,'last-state-backup.json'),JSON.stringify({name}));console.log('Application database snapshot verified.');
 }else{
  const {name}=JSON.parse(await readFile(path.join(state,'last-state-backup.json'),'utf8'));if(!/^state-backup-[a-f0-9-]{36}$/.test(name))throw Error('Invalid state backup');
  const source=path.join(state,name),staged=path.join(state,'state-restore-'+randomUUID());await restoreBackup(source,staged);
  const manifest=JSON.parse(await readFile(path.join(source,'manifest.json'),'utf8')),failed=path.join(state,'failed-state-'+randomUUID());await mkdir(failed);
  for(const file of manifest.files){for(const suffix of ['','-wal','-shm']){const current=path.join(runtime,file.name+suffix);try{if((await lstat(current)).isSymbolicLink())throw Error('Linked live database');await rename(current,path.join(failed,file.name+suffix));}catch(error){if(error.code!=='ENOENT')throw error;}}await copyFile(path.join(staged,file.name),path.join(runtime,file.name),1);}
  console.log('Previous databases restored; automation is disabled for review. Credentials and media were not replaced.');
 }
}finally{release();}
