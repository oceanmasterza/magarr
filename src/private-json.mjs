import {mkdir,lstat,readFile,writeFile,rename} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
export function privateJson(root,name){
 if(!/^[a-z-]+\.json$/.test(name))throw Error('Invalid private filename');
 const directory=path.join(root,'runtime/connection-secrets'),filename=path.join(directory,name);
 const check=async()=>{for(const target of [path.join(root,'runtime'),directory,filename])try{if((await lstat(target)).isSymbolicLink())throw Error('Linked private configuration');}catch(error){if(error.code!=='ENOENT')throw error;}};
 return {read:async()=>{await check();try{return JSON.parse(await readFile(filename,'utf8'));}catch(error){if(error.code==='ENOENT')return undefined;throw Error('Private configuration unavailable');}},write:async record=>{await check();await mkdir(directory,{recursive:true,mode:0o700});if(process.platform==='win32')await promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/Protect-ConnectionSecrets.ps1')],{windowsHide:true,timeout:15000});const temporary=filename+'.'+randomUUID()+'.tmp';await writeFile(temporary,JSON.stringify(record),{flag:'wx',mode:0o600});await rename(temporary,filename);}};
}
