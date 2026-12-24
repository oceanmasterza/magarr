import {spawn} from 'node:child_process';
import path from 'node:path';

// 75 tells the Magarr service host to start this same Node script again.
// It is not a request to stop any other process.
export const serviceRestartExitCode=75;

// Windows PowerShell exits without running anything when it has no console, which is what a detached
// process gets. A detached Node process has no such limit, outlives this one and gives PowerShell a hidden console.
const hiddenRunner="require('node:child_process').spawn(process.argv[1],process.argv.slice(2),{stdio:'ignore',windowsHide:true})";

export function scheduleProcessRestart({pid=process.pid,platform=process.platform,env=process.env,execPath=process.execPath,applicationRoot,spawnImpl=spawn,supervised=false}={}){
  if(!Number.isInteger(pid)||pid<1) throw Error('Invalid process id');
  if(typeof applicationRoot!=='string'||!applicationRoot||/[\0\r\n]/.test(applicationRoot)) throw Error('Invalid application root');
  if(env.MAGARR_SERVICE==='1') return {action:'service-exit',code:serviceRestartExitCode};
  if(env.INVOCATION_ID||supervised) return {action:'supervisor-exit',code:1};
  if(platform==='win32'){
    const root=env.SystemRoot;
    if(typeof root!=='string'||!root||/[\0\r\n]/.test(root)) throw Error('Invalid Windows root');
    const starter=path.join(applicationRoot,'scripts','Start-MagarrBackground.ps1');
    const command=`try{Wait-Process -Id ${pid} -Timeout 30 -ErrorAction Stop}catch{};if(Get-Process -Id ${pid} -ErrorAction SilentlyContinue){exit 0};& '${starter.replaceAll("'","''")}'`;
    const child=spawnImpl(execPath,['-e',hiddenRunner,path.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe'),'-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{detached:true,stdio:'ignore',windowsHide:true});
    child.unref?.();
    return {action:'background-start'};
  }
  const child=spawnImpl(execPath,[path.join(applicationRoot,'scripts','start-server.mjs')],{cwd:applicationRoot,detached:true,stdio:'ignore',windowsHide:true,env});
  child.unref?.();
  return {action:'reexec'};
}
