import {mkdir,lstat,readFile,open,rename,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
// Virus scanners and indexers briefly hold a file they just noticed; Windows then refuses the rename.
const heldOpen=new Set(['EPERM','EBUSY','EACCES']);
async function replaceFile(temporary,filename,renameFile){
 for(let attempt=0;;attempt++)try{return await renameFile(temporary,filename);}
 catch(error){if(process.platform!=='win32'||!heldOpen.has(error.code)||attempt>=7)throw error;await new Promise(resolve=>setTimeout(resolve,20*2**attempt));}
}
// The bytes reach the disk before the name does, so a power cut leaves the old file or the new one, never half of one.
export async function writeFileAtomic(filename,data,{mode=0o600,temporary=filename+'.'+randomUUID()+'.tmp',renameFile=rename}={}){
 let handle;
 try{
  handle=await open(temporary,'wx',mode);
  try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
  await replaceFile(temporary,filename,renameFile);
 }catch(error){if(handle)await unlink(temporary).catch(()=>{});throw error;}
}
const protect=root=>promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/Protect-ConnectionSecrets.ps1')],{windowsHide:true,timeout:15000});
const folders=new Map();
// Checking who may open the private folder starts PowerShell, which takes one to three seconds. Windows changes the
// folder's ctime with every change of its permissions or its entries, so the check is only repeated when something
// other than our own write touched the folder (a change within the same clock tick of about 16 ms as our write is seen
// at the next change). Writes to one folder take turns, so each sees the stamp of the last.
export function inPrivateFolder(root,work=()=>{},{platform=process.platform,run=protect}={}){
 const directory=path.join(root,'runtime/connection-secrets'),folder=folders.get(directory)||{last:Promise.resolve(),stamp:null};folders.set(directory,folder);
 const stamp=async()=>{const info=await lstat(directory,{bigint:true});return [info.dev,info.ino,info.birthtimeNs,info.ctimeNs].join();};
 const result=folder.last.then(async()=>{
  await mkdir(directory,{recursive:true,mode:0o700});if(platform!=='win32')return work(directory);
  if(folder.stamp===null||folder.stamp!==await stamp()){folder.stamp=null;await run(root);folder.stamp=await stamp();}
  try{return await work(directory);}finally{folder.stamp=await stamp().catch(()=>null);}
 });
 folder.last=result.catch(()=>{});return result;
}
// Settings of features Magarr can start without. A damaged one must not keep the whole library offline.
// Absent on purpose: download clients (jobs are pinned to them), root folders (where imports go), the proxy
// (starting without it would send traffic around it) and sign-in files. Those stop the start and are named.
const optionalFiles=new Set(['import-lists','direct-downloads','direct-feeds','direct-feed-state','direct-sources','irc-downloads','irc-sources','discovery-providers','publication-discovery','cover-recognition','gpu-hub-jobs','opds','plugins','relay-downloads'].map(name=>name+'.json'));
export function privateJson(root,name,{log=console.error}={}){
 if(!/^[a-z-]+\.json$/.test(name))throw Error('Invalid private filename');
 const directory=path.join(root,'runtime/connection-secrets'),filename=path.join(directory,name);
 const check=async()=>{for(const target of [path.join(root,'runtime'),directory,filename])try{if((await lstat(target)).isSymbolicLink())throw Error('Linked private configuration');}catch(error){if(error.code!=='ENOENT')throw error;}};
 return {read:async()=>{
  await check();let text;
  try{text=await readFile(filename,'utf8');}catch(error){if(error.code==='ENOENT')return undefined;throw Error('Private configuration unavailable: '+name);}
  try{return JSON.parse(text);}catch{
   if(!optionalFiles.has(name))throw Error('Private configuration unavailable: '+name);
   const kept=name+'.damaged-'+Date.now();await rename(filename,path.join(directory,kept));
   log(`${name} is not valid JSON. It was kept as ${kept} and this feature uses its default settings.`);return undefined;
  }
 },write:async record=>{await check();await inPrivateFolder(root,()=>writeFileAtomic(filename,JSON.stringify(record)));}};
}
