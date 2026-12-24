import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,lstat,readFile,writeFile,rename,unlink,open} from 'node:fs/promises';

// Source-package transactions only. Runtime provisioning and service lifecycle
// are separate installer steps; this module never writes into content folders.
const directories=new Set(['src','web','test','schemas','licenses','config','dotnet','scripts','assessment','data','distribution','assets','node_modules']);
const topFiles=new Set(['.gitignore','LICENSE','README.md','package.json','package-lock.json','global.json','Start-Magarr.ps1','THIRD-PARTY-NOTICES.txt']);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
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
async function noLinks(target){
 target=path.resolve(target);
 for(let current=target;;current=path.dirname(current)){
  try{if((await lstat(current)).isSymbolicLink())throw Error('Linked installation paths are not allowed');}catch(error){if(error.code!=='ENOENT')throw error;}
  if(path.dirname(current)===current)break;
 }
}
async function bytesOrNull(file){try{return await readFile(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
function installRoot(root){if(!path.isAbsolute(root)||path.parse(root).root===path.resolve(root))throw Error('Installation requires an absolute non-root directory');return path.resolve(root);}
async function withLock(root,action){
 root=installRoot(root);await noLinks(root);
 const state=path.join(root,'.magarr-installer');await noLinks(state);await mkdir(state,{recursive:true});
 const lockPath=path.join(state,'lock');const lock=await open(lockPath,'wx');
 try{return await action(state);}finally{await lock.close();await unlink(lockPath);}
}
async function receiptAt(state){
 const file=path.join(state,'receipt.json');await noLinks(file);const bytes=await bytesOrNull(file);
 return bytes?validateManifest(JSON.parse(bytes)):null;
}

export async function installSourcePackage({source,target,afterWrite}){
 source=installRoot(source);target=installRoot(target);
 const relative=path.relative(source,target),reverse=path.relative(target,source);
 if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative))||(!reverse.startsWith('..'+path.sep)&&reverse!=='..'&&!path.isAbsolute(reverse)))throw Error('Source and installation directories must be separate');
 await noLinks(path.join(source,'source-manifest.json'));
 const manifest=validateManifest(JSON.parse(await readFile(path.join(source,'source-manifest.json'),'utf8')));
 // Read and verify every byte before creating or changing the installation.
 const payload=new Map();
 for(const file of manifest.files){const name=path.join(source,file.name);await noLinks(name);const bytes=await readFile(name);if(hash(bytes)!==file.sha256)throw Error('Package checksum mismatch: '+file.name);payload.set(file.name,bytes);}
 return withLock(target,async state=>{
  const previous=await receiptAt(state),owned=new Map((previous?.files||[]).map(f=>[f.name.toLowerCase(),f]));
  for(const file of manifest.files){const old=owned.get(file.name.toLowerCase());if(old&&old.name!==file.name)throw Error('Case-only package renames require an explicit migration');}
  const allNames=[...new Set([...(previous?.files||[]).map(f=>f.name),...manifest.files.map(f=>f.name)])];
  const before=new Map(),beforeHashes={},retain=new Set();
  // Radarr's update mirror overwrites application files and leaves AppData alone.
  // A receipt marks an upgrade: replace every packaged file, even when a script
  // was edited after install. A first install still refuses an existing file.
  // Files this package does not ship are deleted only when they still match the
  // receipt. A modified copy is kept, same as uninstall, and is not user data
  // (library, downloads and runtime state are outside the manifest allowlist).
  for(const name of allNames){const file=path.join(target,name);await noLinks(file);const bytes=await bytesOrNull(file),record=owned.get(name.toLowerCase()),packaged=payload.has(name);
   if(bytes&&!previous)throw Error('Existing or modified application file retained: '+name);
   if(bytes&&previous&&!packaged&&(!record||hash(bytes)!==record.sha256))retain.add(name);
   if(bytes)beforeHashes[name]=hash(bytes);
   before.set(name,bytes);
  }
  const transaction=path.join(state,'transaction-'+randomUUID());await mkdir(transaction);
  // Durable rollback material is retained, including files removed by an upgrade.
  for(const [name,bytes]of before)if(bytes){const file=path.join(transaction,'before',name);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,bytes,{flag:'wx'});}
  await writeFile(path.join(transaction,'plan.json'),JSON.stringify({previous,manifest,files:allNames,beforePresent:[...before].filter(([,bytes])=>bytes!==null).map(([name])=>name),beforeHashes},null,2),{flag:'wx'});
  const changed=[];
  async function replace(name,bytes){const file=path.join(target,name);await noLinks(file);if(bytes===null){if(await bytesOrNull(file))await unlink(file);return;}await mkdir(path.dirname(file),{recursive:true});const temp=file+'.install-'+randomUUID();await writeFile(temp,bytes,{flag:'wx'});await rename(temp,file);}
  try{
   for(const name of allNames){if(retain.has(name))continue;changed.push(name);await replace(name,payload.get(name)??null);if(afterWrite)await afterWrite(name);}
   const temp=path.join(state,'receipt-'+randomUUID()+'.json');await writeFile(temp,JSON.stringify(manifest,null,2),{flag:'wx'});await rename(temp,path.join(state,'receipt.json'));
  }catch(error){
   const failures=[];for(const name of changed.reverse())try{await replace(name,before.get(name));}catch{failures.push(name);}
   await writeFile(path.join(transaction,'result.json'),JSON.stringify({installed:false,rolledBack:failures.length===0,restoreFailures:failures}));
   if(failures.length)throw new AggregateError([error], 'Install failed; rollback needs recovery from '+transaction);
   throw error;
  }
  await writeFile(path.join(transaction,'result.json'),JSON.stringify({installed:true}));
  return {installed:true,upgraded:!!previous,files:manifest.files.length,transaction,scope:'Application source only; dependencies and service checks are separate'};
 });
}

export async function rollbackPackage(target,transactionName){
 target=installRoot(target);
 if(!/^transaction-[a-f0-9-]{36}$/.test(transactionName))throw Error('Invalid rollback transaction');
 return withLock(target,async state=>{
  const transaction=path.join(state,transactionName);await noLinks(transaction);
  const plan=JSON.parse(await readFile(path.join(transaction,'plan.json'),'utf8'));
  validateManifest(plan.manifest);if(plan.previous)validateManifest(plan.previous);
  const current=await receiptAt(state);
  if(JSON.stringify(current)!==JSON.stringify(plan.manifest)||!Array.isArray(plan.beforePresent))throw Error('Rollback does not match the installed package');
  const names=[...new Set([...(plan.previous?.files||[]).map(f=>f.name),...plan.manifest.files.map(f=>f.name)])],old=new Map((plan.previous?.files||[]).map(f=>[f.name,f])),installed=new Map(plan.manifest.files.map(f=>[f.name,f]));
  if(plan.beforePresent.some(n=>!old.has(n)&&!installed.has(n)))throw Error('Invalid rollback source inventory');
  const restore=new Map();
  // Verify both the backup and every current destination before restoring any file.
  // beforeHashes records the bytes actually replaced, including a packaged script
  // that no longer matched the previous receipt. Older plans only stored receipt hashes.
  for(const name of names){const file=path.join(target,name);await noLinks(file);const bytes=await bytesOrNull(file);if(bytes&&installed.has(name)&&hash(bytes)!==installed.get(name).sha256)throw Error('Modified file retained during rollback: '+name);
   if(plan.beforePresent.includes(name)){const backup=path.join(transaction,'before',name);await noLinks(backup);const original=await readFile(backup);const expected=plan.beforeHashes?.[name]??old.get(name)?.sha256;if(hash(original)!==expected)throw Error('Rollback checksum mismatch');restore.set(name,original);}else restore.set(name,null);
  }
  for(const [name,bytes]of restore){const file=path.join(target,name);if(bytes===null){if(await bytesOrNull(file))await unlink(file);}else{await mkdir(path.dirname(file),{recursive:true});const temp=file+'.restore-'+randomUUID();await writeFile(temp,bytes,{flag:'wx'});await rename(temp,file);}}
  if(plan.previous){const temp=path.join(state,'receipt-'+randomUUID()+'.json');await writeFile(temp,JSON.stringify(plan.previous,null,2),{flag:'wx'});await rename(temp,path.join(state,'receipt.json'));}else await unlink(path.join(state,'receipt.json'));
  await writeFile(path.join(transaction,'rollback-result.json'),JSON.stringify({rolledBack:true,at:new Date().toISOString()}));
  return {rolledBack:true,files:restore.size};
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
