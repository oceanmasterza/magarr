// Start-up check of who may open the API key and the sign-in store on Windows.
//
// PowerShell does the real check and repair. It needs half a second to start on an idle PC and
// minutes on a busy one (at boot, during a virus scan), and Magarr listens only after the check.
// So what PowerShell approved is remembered as a fingerprint of icacls' answer for each file;
// icacls is a small program that starts in milliseconds. While every fingerprint still matches,
// nothing about the permissions has changed since PowerShell approved them and it is not started.
// Any difference, a missing record or another Windows account is looked at without PowerShell first:
// icacls can write a file's permissions as a list of account numbers (SIDs), and when that list is
// closed to inheritance and names only this account, SYSTEM, Administrators and Magarr's own service,
// it is what PowerShell would approve. Everything else, and every doubt, goes to PowerShell.
import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,rename,rm,stat,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';

const account=()=>{try{return os.userInfo().username;}catch{return process.env.USERNAME||'';}};

export async function permissionFingerprints(files,{run=promisify(execFile),systemRoot=process.env.SystemRoot}={}){
 const tool=path.join(systemRoot||'C:/Windows','System32','icacls.exe'),prints={};
 for(const file of files){
  const {stdout}=await run(tool,[file],{windowsHide:true,timeout:15000});
  if(!/:\(/.test(String(stdout)))throw Error('icacls listed no permissions');
  prints[file]=createHash('sha256').update(String(stdout)).digest('hex');
 }
 return prints;
}

// The SID of the account 'NT SERVICE\<name>': S-1-5-80 and the SHA-1 of the upper-case name as five numbers.
export function serviceSid(name){
 const hash=createHash('sha1').update(Buffer.from(String(name).toUpperCase(),'utf16le')).digest();
 return 'S-1-5-80-'+[0,4,8,12,16].map(at=>hash.readUInt32LE(at)).join('-');
}

const shortNames={SY:'S-1-5-18',BA:'S-1-5-32-544'};
// True only for a permission list that is closed to inheritance and whose every entry either denies
// access or allows it to one of the accounts in allowed. Any entry of another kind is a doubt.
// The audit list that may follow (S:...) says what Windows logs and gives nobody access.
export function sddlIsPrivate(sddl,allowed){
 const list=/^D:([A-Z]*)((?:\([^()]*\))+)(?:S:[A-Z_]*(?:\([^()]*\))*)?$/.exec(String(sddl).trim());
 if(!list||!list[1].includes('P'))return false;
 for(const entry of list[2].slice(1,-1).split(')(')){
  const parts=entry.split(';');
  if(parts.length!==6)return false;
  if(parts[0]==='D')continue;
  if(parts[0]!=='A'||!allowed.includes(shortNames[parts[5]]||parts[5]))return false;
 }
 return true;
}

const systemTool=systemRoot=>name=>path.join(systemRoot||'C:/Windows','System32',name);
async function ownSid(run,system){
 const {stdout}=await run(system('whoami.exe'),['/user','/fo','csv','/nh'],{windowsHide:true,timeout:15000});
 return /"(S-1-[0-9-]+)"\s*$/.exec(String(stdout).trim())?.[1]||null;
}

// The check without PowerShell. It only ever answers "these are private" or "I cannot tell".
export async function looksPrivate(files,{root,run=promisify(execFile),systemRoot=process.env.SystemRoot}={}){
 const system=systemTool(systemRoot);
 const me=await ownSid(run,system);
 if(!me)return false;
 let service='Magarr';
 try{service=JSON.parse(await readFile(path.join(root,'runtime','service-registration.json'),'utf8')).name;}catch(error){if(error?.code!=='ENOENT')return false;}
 if(typeof service!=='string'||!/^Magarr(?:-[A-Za-z0-9_-]{1,40})?$/.test(service))return false;
 const allowed=[me,'S-1-5-18','S-1-5-32-544',serviceSid(service)];
 for(const file of files){
  const listing=path.join(root,'runtime','permissions-'+randomUUID()+'.tmp');
  try{
   await run(system('icacls.exe'),[file,'/save',listing],{windowsHide:true,timeout:15000});
   const lines=(await readFile(listing)).toString('utf16le').replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean);
   if(lines.length!==2||!sddlIsPrivate(lines[1],allowed))return false;
  }finally{await rm(listing,{force:true}).catch(()=>{});}
 }
 return true;
}

// Closes new files and folders to everyone but this account, SYSTEM and Administrators with icacls.
// It answers false, and PowerShell does the work, whenever a Magarr service may belong to this folder:
// the service's own account needs access then, and the PowerShell scripts know how to grant it.
export async function makePrivate(files,{root,run=promisify(execFile),systemRoot=process.env.SystemRoot}={}){
 const system=systemTool(systemRoot);
 try{await stat(path.join(root,'runtime','service-registration.json'));return false;}catch(error){if(error?.code!=='ENOENT')return false;}
 let service=null;
 try{service=String((await run(system('sc.exe'),['qc','Magarr'],{windowsHide:true,timeout:15000})).stdout);}
 catch(error){if(!/\b1060\b/.test(String(error?.stdout??'')))return false;/* 1060: no service of that name */}
 if(service!==null){
  const image=/BINARY_PATH_NAME\s*:\s*(.+)/.exec(service)?.[1];
  if(!image||image.toLowerCase().includes(path.resolve(root).toLowerCase()))return false;
 }
 const me=await ownSid(run,system);
 if(!me)return false;
 for(const file of files){
  const right=(await stat(file)).isDirectory()?':(OI)(CI)F':':F';
  await run(system('icacls.exe'),[file,'/inheritance:r','/grant:r','*S-1-5-18'+right,'*S-1-5-32-544'+right,'*'+me+right],{windowsHide:true,timeout:15000});
 }
 return true;
}

const same=(a,b)=>{const keys=Object.keys(b);return !!a&&typeof a==='object'&&Object.keys(a).length===keys.length&&keys.every(key=>a[key]===b[key]);};

// repair(): the PowerShell check. Returns 'unchanged' when the record still matches, 'verified' when the
// permissions were found private without PowerShell, 'closed' when icacls made them private, and
// 'checked' when PowerShell ran.
export async function verifiedProtection({root,files,repair,stateFile=path.join(root,'runtime','protection-verified.json'),fingerprints=permissionFingerprints,native=looksPrivate,close=makePrivate,user=account()}){
 const isPrivate=()=>Promise.resolve().then(()=>native(absolute,{root})).then(answer=>answer===true,()=>false);
 const record=async prints=>{const temporary=stateFile+'.tmp';await writeFile(temporary,JSON.stringify({version:1,user,files:prints}));await rename(temporary,stateFile);};
 const absolute=files.map(file=>path.join(root,file));
 let before=null;try{before=await fingerprints(absolute);}catch{/* PowerShell decides */}
 if(before){
  try{const saved=JSON.parse(await readFile(stateFile,'utf8'));if(saved?.version===1&&saved.user===user&&same(saved.files,before))return 'unchanged';}catch{/* no record yet, or one that cannot be read */}
 }
 if(before&&await isPrivate()){
  // Recorded only if nothing changed while it was being read.
  try{if(same(await fingerprints(absolute),before))await record(before);}catch{/* the next start looks again */}
  return 'verified';
 }
 // What icacls closed is read back before it is trusted.
 if(before&&await Promise.resolve().then(()=>close(absolute,{root})).then(answer=>answer===true,()=>false)&&await isPrivate()){
  try{await record(await fingerprints(absolute));}catch{/* the next start looks again */}
  return 'closed';
 }
 await repair();
 try{await record(await fingerprints(absolute));}catch{/* the next start checks again */}
 return 'checked';
}
