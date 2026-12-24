// What the Setup tests share: Windows PowerShell with this PC's own Magarr service hidden from the
// scripts, and a small package whose server and start script are stand-ins. Setup-Package.ps1,
// Uninstall-Package.ps1 and the helpers they load are the real ones.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,writeFile,readFile,readdir,copyFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const windows={skip:process.platform!=='win32'};
export const repo=fileURLToPath(new URL('../',import.meta.url));
export const helper=path.join(repo,'scripts','Background-Process.ps1');
export const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
export const text=file=>readFile(file,'utf8');
export const names=async folder=>(await readdir(folder)).sort();
export const freePort=async()=>{const server=createServer().listen(0,'127.0.0.1');await once(server,'listening');const {port}=server.address();server.close();await once(server,'close');return port;};
export async function scratch(label){await mkdir(path.join(repo,'runtime/test'),{recursive:true});return mkdtemp(path.join(repo,'runtime/test',label+' '));}
// Windows PowerShell with the Magarr service this PC may really have hidden from the scripts.
export async function powershell(script,{expect=0}={}){
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',`$ErrorActionPreference='Stop';function Get-Service { };${script}`],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 let out='',err='';child.stdout.on('data',data=>out+=data);child.stderr.on('data',data=>err+=data);
 const [code]=await once(child,'close');if(expect!==null)assert.equal(code,expect,err+out);return {code,out:out.trim(),err};
}

// A small package and an installed copy of it, with stand-ins for the server and for the script that starts it.
// Setup-Package.ps1 itself is the real one.
const fakeServer=`import http from 'node:http';const port=Number(process.argv[2]);
http.createServer((req,res)=>{if(req.url.endsWith('/shutdown')){res.setHeader('Content-Type','application/json');res.end('{"stopping":true}');setTimeout(()=>process.exit(0),50);return;}
 if(req.url.includes('/api/')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({processId:process.pid}));return;}
 res.setHeader('Content-Type','text/html');res.end('<!doctype html>');}).listen(port,'127.0.0.1',()=>console.log('ready'));`;
const fakeStart=behaviour=>`$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
${behaviour==='fails'?"throw 'Magarr exited during startup. Inspect the log.'":''}
${behaviour==='damages'?"Set-Content -LiteralPath (Join-Path $root 'src/main.mjs') -Value 'changed while Setup ran';throw 'Magarr exited during startup. Inspect the log.'":''}
$port=[int](Get-Content -LiteralPath (Join-Path $root 'runtime/settings.json') -Raw | ConvertFrom-Json).port
$script=Join-Path $root 'scripts/start-server.mjs'
$process=Start-Process -FilePath $env:MAGARR_TEST_NODE -ArgumentList ('"'+$script+'"'),$port -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $root 'runtime/out.log') -RedirectStandardError (Join-Path $root 'runtime/err.log')
$null=$process.Handle
[ordered]@{owner='Magarr-background-v1';processId=$process.Id;startedAt=$process.StartTime.ToUniversalTime().ToString('o');executable=$env:MAGARR_TEST_NODE;script=$script;port=$port;urlBase=''} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'runtime/background-process.json') -Encoding utf8
`;
export async function miniPackage(folder,version,behaviour){
 const files={'src/main.mjs':'version '+version,'scripts/start-server.mjs':fakeServer,'scripts/Start-MagarrBackground.ps1':fakeStart(behaviour),'src/package-install.mjs':await text(path.join(repo,'src/package-install.mjs'))};
 for(const name of ['Setup-Package.ps1','Uninstall-Package.ps1','Background-Process.ps1','Native-Arguments.ps1','install-package.mjs','setup-progress.mjs'])files['scripts/'+name]=await text(path.join(repo,'scripts',name));
 // No databases in this stand-in, so the snapshot step has nothing to copy.
 files['scripts/upgrade-state.mjs']="console.log('No application databases yet; continuing without a snapshot.');";
 if(version===1)files['data/title-database.sqlite']='eleven megabytes';
 const manifest={schemaVersion:1,type:'windows-package-candidate',files:[]};
 for(const [name,body]of Object.entries(files)){await mkdir(path.dirname(path.join(folder,name)),{recursive:true});await writeFile(path.join(folder,name),body);manifest.files.push({name,sha256:createHash('sha256').update(body).digest('hex')});}
 await writeFile(path.join(folder,'source-manifest.json'),JSON.stringify(manifest));
 await mkdir(path.join(folder,'runtime/service-node'),{recursive:true});await copyFile(process.execPath,path.join(folder,'runtime/service-node/node.exe'));
 return folder;
}
export async function runSetup(packageRoot,target,progress){
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',`function Get-Service { };& ${quote(path.join(packageRoot,'scripts','Setup-Package.ps1'))} -ApplicationRoot ${quote(target)} -ProgressFile ${quote(progress)}`],{windowsHide:true,stdio:'ignore',env:{...process.env,MAGARR_TEST_NODE:process.execPath}});
 const [code]=await once(child,'exit');
 return {code,done:await text(progress+'.done'),error:existsSync(progress+'.error')?await text(progress+'.error'):''};
}

