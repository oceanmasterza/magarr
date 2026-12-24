import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,lstat,stat,readFile,writeFile,rename,unlink,open,readdir,rm,rmdir,statfs} from 'node:fs/promises';

// Source-package transactions only. Runtime provisioning and service lifecycle
// are separate installer steps; this module never writes into content folders.
const directories=new Set(['src','web','test','schemas','licenses','config','dotnet','scripts','assessment','data','distribution','assets','node_modules']);
const topFiles=new Set(['.gitignore','LICENSE','README.md','package.json','package-lock.json','global.json','Start-Magarr.ps1','THIRD-PARTY-NOTICES.txt']);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const megabytes=bytes=>Math.ceil(bytes/1048576);
function safeName(name){
 if(typeof name!=='string'||name.length>240||name.includes('\\')||name.includes(':')||name.startsWith('/')||name.split('/').some(p=>!p||p==='.'||p==='..'||/[. ]$|[<>"|?*\x00-\x1f]/.test(p)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)))throw Error('Unsafe package path');
 const binary=/^runtime\/(?:dotnet|service-node|service-host|arr-bridge|launcher)\/.+/.test(name);
 // The website is not installed. Only the magazine catalogue the server reads is.
 const catalogue=/^site\/catalogue\/[\w.-]+\.json$/.test(name);
 if(!binary&&!catalogue&&(name.includes('/')?!directories.has(name.split('/')[0]):!topFiles.has(name)))throw Error('Package path is outside the application allowlist');
 return name;
}
// The build uses this too, so it cannot produce a package that Setup would refuse.
export function validateManifest(value){
 if(value?.schemaVersion!==1||!['public-source-candidate','windows-package-candidate'].includes(value.type)||!Array.isArray(value.files)||!value.files.length||value.files.length>10000)throw Error('Invalid package manifest');
 const names=new Set();
 for(const file of value.files){safeName(file.name);const key=file.name.toLowerCase();if(names.has(key)||!/^[a-f0-9]{64}$/.test(file.sha256))throw Error('Duplicate path or invalid package checksum');names.add(key);}
 return value;
}
// Refuses a link in the path. "above" is a folder whose own parents are not checked (the
// unpacked package lives in the user's temporary folder, which may be reached through a link).
// "checked" remembers folders already looked at, so 6000 files do not walk to the drive root each.
async function noLinks(target,{above=null,checked=null}={}){
 target=path.resolve(target);
 for(let current=target;;current=path.dirname(current)){
  if(current===above||checked?.has(current))break;
  try{if((await lstat(current)).isSymbolicLink())throw Error('Linked installation paths are not allowed: '+current+' is a link. Choose a normal folder.');}catch(error){if(error.code!=='ENOENT')throw error;}
  if(current!==target)checked?.add(current);
  if(path.dirname(current)===current)break;
 }
}
async function bytesOrNull(file){try{return await readFile(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
function installRoot(root){if(!path.isAbsolute(root)||path.parse(root).root===path.resolve(root))throw Error('Installation requires an absolute non-root directory');return path.resolve(root);}

// Antivirus and the search indexer open a new file for a moment. Windows then refuses to
// replace or delete it. Try again for a few seconds before calling the file in use.
const busyCodes=new Set(['EPERM','EBUSY','EACCES']);
async function patiently(name,action,{attempts=24,delayMs=250}={}){
 for(let attempt=1;;attempt++){
  try{return await action();}
  catch(error){
   if(!busyCodes.has(error.code))throw error;
   if(attempt>=attempts)throw Object.assign(Error('Setup could not replace '+name+' because another program has it open. Close Magarr and any program that uses this folder, then run Setup again.',{cause:error}),{code:'MAGARR_FILE_IN_USE'});
   await new Promise(resolve=>setTimeout(resolve,delayMs));
  }
 }
}

const busyMessage='Another Magarr Setup is working in this folder. Wait for it to finish, then run Setup again.';
// Setup never runs for longer than this; the wizard gives up after 30 minutes.
const lockMaxAgeMs=45*60000;
// A Setup that was ended by force, by a power cut or by a restart leaves its lock behind.
async function staleLock(lockPath,now=Date.now()){
 let info,text='';
 try{info=await stat(lockPath);text=await readFile(lockPath,'utf8');}catch(error){return error.code==='ENOENT';}
 let owner=null;try{owner=JSON.parse(text);}catch{/* an older Setup wrote an empty lock */}
 const started=Date.parse(owner?.startedAt)||info.mtimeMs;
 if(now-started>lockMaxAgeMs||started<now-os.uptime()*1000-5000)return true;
 if(!Number.isInteger(owner?.pid)||owner.pid<1)return false;
 if(owner.pid===process.pid)return false;
 try{process.kill(owner.pid,0);return false;}catch(error){return error.code==='ESRCH';}
}
async function withLock(root,action){
 root=installRoot(root);await noLinks(root);
 const state=path.join(root,'.magarr-installer');await noLinks(state);await mkdir(state,{recursive:true});
 const lockPath=path.join(state,'lock');let lock;
 for(let attempt=0;!lock;attempt++){
  try{lock=await open(lockPath,'wx');}
  catch(error){
   if(error.code!=='EEXIST')throw error;
   if(attempt||!await staleLock(lockPath))throw Object.assign(Error(busyMessage),{code:'MAGARR_SETUP_BUSY'});
   await unlink(lockPath).catch(()=>{});
  }
 }
 try{await lock.writeFile(JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));return await action(state);}
 finally{await lock.close();await unlink(lockPath).catch(()=>{});}
}
async function receiptAt(state){
 const file=path.join(state,'receipt.json');await noLinks(file);const bytes=await bytesOrNull(file);
 return bytes?validateManifest(JSON.parse(bytes)):null;
}
const transactionName=/^transaction-[a-f0-9-]{36}$/;
const leftoverFile=/\.(?:install|restore)-[a-f0-9-]{36}$/;
// Transactions that never finished: Setup was ended while it copied. Their plans say which
// files in the folder are ours, so the next Setup can replace them instead of refusing them.
async function interruptedTransactions(state){
 const found=[];
 for(const entry of await readdir(state,{withFileTypes:true})){
  if(!entry.isDirectory()||!transactionName.test(entry.name))continue;
  const folder=path.join(state,entry.name);
  if(await bytesOrNull(path.join(folder,'result.json')))continue;
  let plan=null;
  try{plan=JSON.parse(await readFile(path.join(folder,'plan.json'),'utf8'));validateManifest(plan.manifest);}catch{plan=null;}
  found.push({name:entry.name,files:plan?plan.manifest.files:[]});
 }
 return found;
}
async function removeLeftoverFiles(target,names,checked){
 const folders=new Set(names.map(name=>path.dirname(path.join(target,name))));
 for(const folder of folders){
  await noLinks(folder,{checked});
  let entries;try{entries=await readdir(folder,{withFileTypes:true});}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')continue;throw error;}
  for(const entry of entries)if(entry.isFile()&&leftoverFile.test(entry.name))await unlink(path.join(folder,entry.name)).catch(()=>{});
 }
}
// Folders that an upgrade emptied. Never the installation folder itself, and rmdir refuses a folder that still holds anything.
async function removeEmptyFolders(target,names){
 const folders=new Set();
 for(const name of names)for(let folder=path.dirname(name);folder&&folder!=='.';folder=path.dirname(folder))folders.add(folder);
 for(const folder of [...folders].sort((a,b)=>b.length-a.length))await rmdir(path.join(target,folder)).catch(()=>{});
}
async function freeBytesAt(folder){try{const info=await statfs(folder);return Number(info.bavail)*Number(info.bsize);}catch{return null;}}

// onCheck(step,done,total) reports the two passes that read files before anything is changed:
// 'package' (every packaged file is read and its checksum compared) and 'installed'.
export async function installSourcePackage({source,target,afterWrite,onCheck,freeBytes=freeBytesAt,retry}){
 source=installRoot(source);target=installRoot(target);
 const relative=path.relative(source,target),reverse=path.relative(target,source);
 if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative))||(!reverse.startsWith('..'+path.sep)&&reverse!=='..'&&!path.isAbsolute(reverse)))throw Error('Source and installation directories must be separate');
 const above=path.dirname(source),sourceChecked=new Set();
 await noLinks(path.join(source,'source-manifest.json'),{above,checked:sourceChecked});
 const manifest=validateManifest(JSON.parse(await readFile(path.join(source,'source-manifest.json'),'utf8')));
 // Read and verify every byte before creating or changing the installation.
 const payload=new Map(),packagedHash=new Map(manifest.files.map(file=>[file.name,file.sha256]));
 for(const file of manifest.files){const name=path.join(source,file.name);await noLinks(name,{above,checked:sourceChecked});const bytes=await readFile(name);if(hash(bytes)!==file.sha256)throw Error('Package checksum mismatch: '+file.name);payload.set(file.name,bytes);if(onCheck)await onCheck('package',payload.size,manifest.files.length);}
 return withLock(target,async state=>{
  const checked=new Set();
  const previous=await receiptAt(state),owned=new Map((previous?.files||[]).map(f=>[f.name.toLowerCase(),f]));
  for(const file of manifest.files){const old=owned.get(file.name.toLowerCase());if(old&&old.name!==file.name)throw Error('Case-only package renames require an explicit migration');}
  const interrupted=await interruptedTransactions(state),partial=new Map();
  for(const file of interrupted.flatMap(item=>item.files)){if(!partial.has(file.name))partial.set(file.name,new Set());partial.get(file.name).add(file.sha256);}
  await removeLeftoverFiles(target,[...partial.keys()],checked);
  const allNames=[...new Set([...(previous?.files||[]).map(f=>f.name),...partial.keys(),...manifest.files.map(f=>f.name)])];
  const before=new Map(),beforeHashes={},retain=new Set(),unchanged=new Set();
  // Radarr's update mirror overwrites application files and leaves AppData alone.
  // A receipt marks an upgrade: replace every packaged file, even when a script
  // was edited after install. A first install still refuses an existing file,
  // unless an earlier Setup that was cut short put that very file there.
  // Files this package does not ship are deleted only when they still match the
  // receipt. A modified copy is kept, same as uninstall, and is not user data
  // (library, downloads and runtime state are outside the manifest allowlist).
  // A file that already holds the packaged bytes is left alone: no copy, no backup.
  let compared=0;
  for(const name of allNames){if(onCheck)await onCheck('installed',++compared,allNames.length);const file=path.join(target,name);await noLinks(file,{checked});const bytes=await bytesOrNull(file),record=owned.get(name.toLowerCase()),packaged=payload.has(name);
   const sum=bytes?hash(bytes):null,ours=bytes&&(record?.sha256===sum||partial.get(name)?.has(sum));
   if(!bytes&&!packaged)continue;
   if(bytes&&!previous&&!ours)throw Error('Existing or modified application file retained: '+name);
   if(bytes&&!packaged&&!ours){retain.add(name);continue;}
   if(bytes&&packaged&&sum===packagedHash.get(name)){unchanged.add(name);continue;}
   if(bytes)beforeHashes[name]=sum;
   before.set(name,bytes);
  }
  const needed=[...before].reduce((total,[name,bytes])=>total+(bytes?.length||0)+(payload.get(name)?.length||0),0)+16*1048576,free=await freeBytes(target);
  if(free!==null&&free<needed)throw Object.assign(Error('Not enough free disk space on drive '+path.parse(target).root.replace(/[\\/]$/,'')+'. Setup needs '+megabytes(needed)+' MB; '+megabytes(free)+' MB is free.'),{code:'MAGARR_DISK_FULL'});
  const transaction=path.join(state,'transaction-'+randomUUID());await mkdir(transaction);
  // What an undo of this Setup run needs: every file it replaces or removes.
  for(const [name,bytes]of before)if(bytes){const file=path.join(transaction,'before',name);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,bytes,{flag:'wx'});}
  await writeFile(path.join(transaction,'plan.json'),JSON.stringify({previous,manifest,files:[...before.keys()],beforePresent:[...before].filter(([,bytes])=>bytes!==null).map(([name])=>name),beforeHashes},null,2),{flag:'wx'});
  const changed=[];
  async function replace(name,bytes){const file=path.join(target,name);await noLinks(file,{checked});
   if(bytes===null){await patiently(name,async()=>{try{await unlink(file);}catch(error){if(error.code!=='ENOENT')throw error;}},retry);return;}
   await mkdir(path.dirname(file),{recursive:true});const temp=file+'.install-'+randomUUID();await writeFile(temp,bytes,{flag:'wx'});
   try{await patiently(name,()=>rename(temp,file),retry);}catch(error){await unlink(temp).catch(()=>{});throw error;}
  }
  try{
   for(const name of allNames){
    if(before.has(name)){await replace(name,payload.get(name)??null);changed.push(name);}
    if(afterWrite)await afterWrite(name);
   }
   const temp=path.join(state,'receipt-'+randomUUID()+'.json');await writeFile(temp,JSON.stringify(manifest,null,2),{flag:'wx'});await rename(temp,path.join(state,'receipt.json'));
  }catch(error){
   const failures=[];for(const name of changed.reverse())try{await replace(name,before.get(name));}catch{failures.push(name);}
   // A first install that fails leaves no tree of empty folders behind.
   await removeEmptyFolders(target,[...before].filter(([,bytes])=>bytes===null).map(([name])=>name));
   await writeFile(path.join(transaction,'result.json'),JSON.stringify({installed:false,rolledBack:failures.length===0,restoreFailures:failures}));
   if(failures.length)throw new AggregateError([error],error.message+' Setup could not put back '+failures.length+' file(s); their copies are in '+transaction);
   throw error;
  }
  const removed=[...before].filter(([name])=>!payload.has(name)).map(([name])=>name);
  await removeEmptyFolders(target,removed);
  await writeFile(path.join(transaction,'result.json'),JSON.stringify({installed:true,at:new Date().toISOString()}));
  for(const item of interrupted)await rm(path.join(state,item.name),{recursive:true,force:true}).catch(()=>{});
  return {installed:true,upgraded:!!previous,files:manifest.files.length,replaced:changed.length-removed.length,removed:removed.length,unchanged:unchanged.size,retained:[...retain],transaction,scope:'Application source only; dependencies and service checks are separate'};
 });
}

export async function rollbackPackage(target,transaction){
 target=installRoot(target);
 if(!transactionName.test(transaction))throw Error('Invalid rollback transaction');
 return withLock(target,async state=>{
  const folder=path.join(state,transaction);await noLinks(folder);
  let plan;
  try{plan=JSON.parse(await readFile(path.join(folder,'plan.json'),'utf8'));}
  catch(error){if(error.code==='ENOENT')throw Error('That Setup finished and its copies of the previous files were removed. It cannot be undone.');throw error;}
  validateManifest(plan.manifest);if(plan.previous)validateManifest(plan.previous);
  const current=await receiptAt(state);
  if(JSON.stringify(current)!==JSON.stringify(plan.manifest)||!Array.isArray(plan.beforePresent)||!Array.isArray(plan.files))throw Error('Rollback does not match the installed package');
  const names=plan.files.map(safeName),listed=new Set(names),installed=new Map(plan.manifest.files.map(f=>[f.name,f])),present=new Set(plan.beforePresent);
  if(plan.beforePresent.some(name=>!listed.has(name)))throw Error('Invalid rollback source inventory');
  const restore=new Map(),checked=new Set();
  // Verify both the backup and every current destination before restoring any file.
  // beforeHashes records the bytes actually replaced, including a packaged script
  // that no longer matched the previous receipt. Files the upgrade left alone are not in the plan.
  for(const name of names){const file=path.join(target,name);await noLinks(file,{checked});const bytes=await bytesOrNull(file);if(bytes&&installed.has(name)&&hash(bytes)!==installed.get(name).sha256)throw Error('Modified file retained during rollback: '+name);
   if(present.has(name)){const backup=path.join(folder,'before',name);await noLinks(backup,{checked});const original=await readFile(backup);if(hash(original)!==plan.beforeHashes?.[name])throw Error('Rollback checksum mismatch');restore.set(name,original);}else restore.set(name,null);
  }
  for(const [name,bytes]of restore){const file=path.join(target,name);
   if(bytes===null){await patiently(name,async()=>{try{await unlink(file);}catch(error){if(error.code!=='ENOENT')throw error;}});continue;}
   await mkdir(path.dirname(file),{recursive:true});const temp=file+'.restore-'+randomUUID();await writeFile(temp,bytes,{flag:'wx'});
   try{await patiently(name,()=>rename(temp,file));}catch(error){await unlink(temp).catch(()=>{});throw error;}
  }
  await removeEmptyFolders(target,[...restore].filter(([,bytes])=>bytes===null).map(([name])=>name));
  if(plan.previous){const temp=path.join(state,'receipt-'+randomUUID()+'.json');await writeFile(temp,JSON.stringify(plan.previous,null,2),{flag:'wx'});await rename(temp,path.join(state,'receipt.json'));}else await unlink(path.join(state,'receipt.json'));
  await writeFile(path.join(folder,'rollback-result.json'),JSON.stringify({rolledBack:true,at:new Date().toISOString()}));
  return {rolledBack:true,files:restore.size};
 });
}

async function folderBytes(folder){
 let total=0;
 for(const entry of await readdir(folder,{withFileTypes:true})){
  const item=path.join(folder,entry.name);
  if(entry.isDirectory())total+=await folderBytes(item);else if(entry.isFile())total+=(await stat(item)).size;
 }
 return total;
}
// Called once the new version has answered. Until then every copy is kept, because undoing a
// failed Setup needs them. Afterwards:
//  - the copies of the files the last Setup replaced are deleted, and every older transaction with them;
//    of the last one only its result stays, as the record that it finished;
//  - the newest database snapshot stays, older ones go;
//  - databases set aside by an undone upgrade stay for 30 days;
//  - the ten newest Setup logs stay.
// Only names Setup itself creates are ever deleted. Settings, databases in use and magazines are elsewhere.
export async function pruneInstallerState(target,{now=Date.now(),keepLogs=10,failedStateDays=30}={}){
 target=installRoot(target);
 return withLock(target,async state=>{
  const read=async name=>{try{return JSON.parse(await readFile(path.join(state,name),'utf8'));}catch{return null;}};
  const lastInstall=await read('last-install.json'),lastBackup=await read('last-state-backup.json');
  const keepTransaction=typeof lastInstall?.transaction==='string'?path.basename(lastInstall.transaction):null;
  const keepBackup=typeof lastBackup?.name==='string'?lastBackup.name:null;
  const removed=[];let freed=0;
  const drop=async(name,inside='')=>{
   const item=path.join(state,name,inside);
   let info;try{info=await lstat(item);}catch{return;}
   if(info.isSymbolicLink())return;
   const size=info.isDirectory()?await folderBytes(item):info.size;
   await rm(item,{recursive:true,force:true,maxRetries:3,retryDelay:200});
   removed.push(inside?name+'/'+inside:name);freed+=size;
  };
  const entries=await readdir(state,{withFileTypes:true}),logs=[];
  for(const entry of entries){
   const name=entry.name;
   if(entry.isDirectory()&&transactionName.test(name)){
    if(name!==keepTransaction)await drop(name);
    else if((await read(name+'/result.json'))?.installed===true&&!await read(name+'/rollback-result.json')){await drop(name,'before');await drop(name,'plan.json');}
   }else if(entry.isDirectory()&&/^state-backup-[a-f0-9-]{36}$/.test(name)){if(name!==keepBackup)await drop(name);}
   else if(entry.isDirectory()&&/^state-restore-[a-f0-9-]{36}$/.test(name))await drop(name);
   else if(entry.isDirectory()&&/^failed-state-[a-f0-9-]{36}$/.test(name)){if(now-(await stat(path.join(state,name))).mtimeMs>failedStateDays*86400000)await drop(name);}
   else if(entry.isFile()&&/^receipt-[a-f0-9-]{36}\.json$/.test(name))await drop(name);
   else if(entry.isFile()&&/^setup-\d{14}\.log$/.test(name))logs.push(name);
  }
  for(const name of logs.sort().reverse().slice(keepLogs))await drop(name);
  return {pruned:true,removed,freedBytes:freed};
 });
}

export async function uninstallSourcePackage(target){
 target=installRoot(target);
 return withLock(target,async state=>{
  const receipt=await receiptAt(state);if(!receipt)throw Error('No installation receipt; no files removed');
  const removed=[],retained=[];
  for(const file of receipt.files){if(file.name.startsWith('runtime/')){retained.push(file.name);continue;}const name=path.join(target,file.name);await noLinks(name);const bytes=await bytesOrNull(name);if(!bytes)continue;if(hash(bytes)!==file.sha256){retained.push(file.name);continue;}await unlink(name);removed.push(file.name);}
  // Keep receipt and rollback archives for recovery; never remove directories.
  return {uninstalled:true,removed,retained,dataPreserved:true};
 });
}
