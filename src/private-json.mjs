import {readFile,rename} from 'node:fs/promises';
import {verifiedProtection} from './file-protection.mjs';
import {closeSync,fsyncSync,lstatSync,mkdirSync,openSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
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
// Synchronous calls for these small files: promise file calls wait for a worker thread, and slow DNS lookups can hold
// all of those, which made a settings save wait for tens of seconds.
export async function writeFileAtomic(filename,data,{mode=0o600,temporary=filename+'.'+randomUUID()+'.tmp',renameFile=renameSync}={}){
 let created=false;
 try{
  const handle=openSync(temporary,'wx',mode);created=true;
  try{writeFileSync(handle,data);fsyncSync(handle);}finally{closeSync(handle);}
  await replaceFile(temporary,filename,renameFile);
 }catch(error){if(created)try{unlinkSync(temporary);}catch{/* already gone */}throw error;}
}
// PowerShell can need a long time to start on a busy PC: at boot, or during a virus scan. A run that
// was stopped for taking too long is tried once more with more time. Any other failure is final.
// The scripts run this way only set who may open a file, so a second run is harmless.
export async function patientExecFile(file,args,{timeouts=[60000,180000],run=promisify(execFile),...options}={}){
 for(const [index,timeout] of timeouts.entries()){
  try{return await run(file,args,{...options,timeout});}
  catch(error){if(!(error?.killed||error?.signal==='SIGTERM')||index===timeouts.length-1)throw error;}
 }
}
const checkedByPowerShell=root=>patientExecFile(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/Protect-ConnectionSecrets.ps1')],{windowsHide:true});
// The folder's permissions as PowerShell last approved them are remembered (see file-protection.mjs), so the
// first save after a start does not wait for PowerShell either unless something changed them.
const protect=root=>verifiedProtection({root,files:['runtime/connection-secrets'],repair:()=>checkedByPowerShell(root),stateFile:path.join(root,'runtime','protection-verified-secrets.json')});
const folders=new Map();
// Checking who may open the private folder starts PowerShell, which takes one to three seconds. Windows changes the
// folder's ctime with every change of its permissions or its entries, so the check is only repeated when something
// other than our own write touched the folder (a change within the same clock tick of about 16 ms as our write is seen
// at the next change). Writes to one folder take turns, so each sees the stamp of the last.
export function inPrivateFolder(root,work=()=>{},{platform=process.platform,run=protect}={}){
 const directory=path.join(root,'runtime/connection-secrets'),folder=folders.get(directory)||{last:Promise.resolve(),stamp:null};folders.set(directory,folder);
 const stamp=()=>{const info=lstatSync(directory,{bigint:true});return [info.dev,info.ino,info.birthtimeNs,info.ctimeNs].join();};
 const result=folder.last.then(async()=>{
  mkdirSync(directory,{recursive:true,mode:0o700});if(platform!=='win32')return work(directory);
  if(folder.stamp===null||folder.stamp!==stamp()){folder.stamp=null;await run(root);folder.stamp=stamp();}
  try{return await work(directory);}finally{try{folder.stamp=stamp();}catch{folder.stamp=null;}}
 });
 folder.last=result.catch(()=>{});return result;
}
// Settings of features Magarr can start without. A damaged one must not keep the whole library offline.
// Absent on purpose: download clients (jobs are pinned to them), root folders (where imports go), the proxy
// (starting without it would send traffic around it) and sign-in files. Those stop the start and are named.
const optionalFiles=new Set(['import-lists','direct-downloads','direct-feeds','direct-feed-state','direct-sources','irc-downloads','irc-sources','discovery-providers','publication-discovery','cover-recognition','gpu-hub-jobs','opds','plugins','relay-downloads','indexers'].map(name=>name+'.json'));
export function privateJson(root,name,{log=console.error}={}){
 if(!/^[a-z-]+\.json$/.test(name))throw Error('Invalid private filename');
 const directory=path.join(root,'runtime/connection-secrets'),filename=path.join(directory,name);
 const check=async()=>{for(const target of [path.join(root,'runtime'),directory,filename])try{if(lstatSync(target).isSymbolicLink())throw Error('Linked private configuration');}catch(error){if(error.code!=='ENOENT')throw error;}};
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
