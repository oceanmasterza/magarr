import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
export async function readConnectionSecrets(root){try{return JSON.parse(await readFile(path.join(root,'runtime/connection-secrets/values.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return {};throw new Error('Connection credentials unavailable');}}
export async function writeConnectionSecrets(root,values){
 const directory=path.join(root,'runtime/connection-secrets');await mkdir(directory,{recursive:true,mode:0o700});
 if(process.platform==='win32')await promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/Protect-ConnectionSecrets.ps1')],{windowsHide:true,timeout:15000});
 const target=path.join(directory,'values.json'),temp=target+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(values),{flag:'wx',mode:0o600});await rename(temp,target);
}
