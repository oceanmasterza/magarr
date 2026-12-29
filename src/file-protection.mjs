// Start-up check of who may open the API key and the sign-in store on Windows.
//
// PowerShell does the real check and repair. It needs half a second to start on an idle PC and
// minutes on a busy one (at boot, during a virus scan), and Magarr listens only after the check.
// So what PowerShell approved is remembered as a fingerprint of icacls' answer for each file;
// icacls is a small program that starts in milliseconds. While every fingerprint still matches,
// nothing about the permissions has changed since PowerShell approved them and it is not started.
// Any difference, a missing record, another Windows account or a failed icacls runs PowerShell.
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile,rename,writeFile} from 'node:fs/promises';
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

const same=(a,b)=>{const keys=Object.keys(b);return !!a&&typeof a==='object'&&Object.keys(a).length===keys.length&&keys.every(key=>a[key]===b[key]);};

// repair(): the PowerShell check. Returns 'unchanged' when it was not needed and 'checked' when it ran.
export async function verifiedProtection({root,files,repair,stateFile=path.join(root,'runtime','protection-verified.json'),fingerprints=permissionFingerprints,user=account()}){
 const absolute=files.map(file=>path.join(root,file));
 let before=null;try{before=await fingerprints(absolute);}catch{/* PowerShell decides */}
 if(before){
  try{const saved=JSON.parse(await readFile(stateFile,'utf8'));if(saved?.version===1&&saved.user===user&&same(saved.files,before))return 'unchanged';}catch{/* no record yet, or one that cannot be read */}
 }
 await repair();
 try{
  const after=await fingerprints(absolute),temporary=stateFile+'.tmp';
  await writeFile(temporary,JSON.stringify({version:1,user,files:after}));await rename(temporary,stateFile);
 }catch{/* the next start checks with PowerShell again */}
 return 'checked';
}
