import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {existsSync} from 'node:fs';
const root=fileURLToPath(new URL('../',import.meta.url));
export function bridgePath(applicationRoot=root){const release=path.join(applicationRoot,'runtime/arr-bridge/ArrBridge.dll');return existsSync(release)?release:path.join(applicationRoot,'dotnet/ArrBridge/bin/Debug/net10.0/ArrBridge.dll');}
export function dotnetPath(applicationRoot=root){return path.join(applicationRoot,'runtime/dotnet',process.platform==='win32'?'dotnet.exe':'dotnet');}
export function parseWithArr(xml,{timeout=15000}={}){
  return new Promise((resolve,reject)=>{
    const process=spawn(dotnetPath(),[bridgePath()],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let output='',size=0;const timer=setTimeout(()=>{process.kill();reject(new Error('Arr parser timed out'));},timeout);
    process.stdout.on('data',part=>{size+=part.length;if(size>32*1024*1024){process.kill();reject(new Error('Arr parser output exceeded limit'));}else output+=part;});
    process.stderr.on('data',()=>{}); // Never echo provider exceptions/URLs to a console.
    process.on('error',error=>{clearTimeout(timer);reject(new Error('Arr parser could not start',{cause:error}));});
    process.on('close',code=>{clearTimeout(timer);try{const value=JSON.parse(output);if(code!==0||!value.ok)reject(new Error(`Arr feed parser rejected response: ${value.error||'unknown'}`));else resolve(value.releases);}catch{reject(new Error('Invalid Arr parser response'));}});
    process.stdin.on('error',()=>{});process.stdin.end(JSON.stringify({action:'parse-newznab',xml}));
  });
}
