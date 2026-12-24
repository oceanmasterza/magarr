import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdtemp,mkdir,readdir,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const windows={skip:process.platform!=='win32'};
const helper=fileURLToPath(new URL('../scripts/Background-Process.ps1',import.meta.url));
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
// Runs the setup helpers with the services this PC really has hidden from them.
async function powershell(script,services='function Get-Service { }'){
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',`$ErrorActionPreference='Stop';. ${quote(helper)};${services};${script}`],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 let out='',err='';child.stdout.on('data',data=>out+=data);child.stderr.on('data',data=>err+=data);
 const [code]=await once(child,'close');assert.equal(code,0,err+out);return out.trim();
}
const freePort=async()=>{const server=createServer().listen(0,'127.0.0.1');await once(server,'listening');const {port}=server.address();server.close();await once(server,'close');return port;};
// A small stand-in for the Magarr server. "polite" answers the shutdown request, otherwise it is ignored.
const serverSource=`import http from 'node:http';const [port,polite]=process.argv.slice(2);
http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');if(req.url.endsWith('/shutdown')&&polite==='yes'){res.end('{"stopping":true}');setTimeout(()=>process.exit(0),50);return;}res.end(JSON.stringify({processId:process.pid}));}).listen(Number(port),'127.0.0.1',()=>console.log('ready'));`;
async function install(t){
 const root=await mkdtemp(path.join(tmpdir(),'magarr leftovers ')),port=await freePort();
 await mkdir(path.join(root,'scripts'));await mkdir(path.join(root,'runtime'));
 await writeFile(path.join(root,'scripts','start-server.mjs'),serverSource);
 await writeFile(path.join(root,'runtime','settings.json'),JSON.stringify({port}));
 await writeFile(path.join(root,'runtime','api-token'),'test-token');
 const children=[];
 t.after(async()=>{for(const child of children)if(child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit');}await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});});
 const start=async(polite='yes',folder=root)=>{const child=spawn(process.execPath,[path.join(folder,'scripts','start-server.mjs'),String(port),polite],{windowsHide:true,stdio:['ignore','pipe','ignore']});children.push(child);await once(child.stdout,'data');return child;};
 const note=processId=>writeFile(path.join(root,'runtime','background-process.json'),JSON.stringify({owner:'Magarr-background-v1',processId,startedAt:'2026-01-02T03:04:05.0000000Z',executable:process.execPath,script:path.join(root,'scripts','start-server.mjs'),port}));
 return {root,port,start,note};
}

test('a process note left by an old Magarr is ignored when its number belongs to another program',windows,async t=>{
 const {root,note}=await install(t);await note(process.pid);
 assert.equal(await powershell(`if(Get-MagarrBackgroundProcess ${quote(root)}){'running'}else{'none'};Assert-MagarrInstallTarget ${quote(root)} Magarr 8786;'allowed'`),'none\r\nallowed');
 for(const text of ['not json','{}','{"owner":"Magarr-background-v1","processId":"x"}']){
  await writeFile(path.join(root,'runtime','background-process.json'),text);
  assert.equal(await powershell(`if(Get-MagarrBackgroundProcess ${quote(root)}){'running'}else{'none'}`),'none');
 }
});

test('setup recognises and stops a Magarr that outlived its service, and archives the old note',windows,async t=>{
 const {root,start,note}=await install(t);await note(process.pid);
 for(const polite of ['yes','no']){
  const child=await start(polite),ended=once(child,'exit');
  assert.equal(await powershell(`Assert-MagarrInstallTarget ${quote(root)} Magarr 8786;Stop-MagarrFolderServers ${quote(root)} 1`),'1');
  await ended;
 }
 assert.equal(existsSync(path.join(root,'runtime','background-process.json')),false);
 assert.equal((await readdir(path.join(root,'runtime'))).filter(name=>name.startsWith('background-stopped-')).length,1);
 assert.equal(existsSync(path.join(root,'runtime','settings.json')),true);
});

test('setup names another program or another Magarr on the port and stops neither',windows,async t=>{
 const {root,port,start}=await install(t),other=await install(t);
 const refused=`try{Assert-MagarrInstallTarget ${quote(root)} Magarr 8786;'allowed'}catch{$_.Exception.Message};Stop-MagarrFolderServers ${quote(root)} 1`;
 const listener=createServer().listen(port,'127.0.0.1');await once(listener,'listening');
 assert.match(await powershell(refused),new RegExp(`^Port ${port} is already in use by node\\.exe \\(process ${process.pid}\\)\\. Close it, then run Setup again\\. No application was stopped\\.\\s+0$`));
 listener.close();await once(listener,'close');
 const child=await start('yes',other.root);
 const text=await powershell(refused);assert.match(text,/another Magarr that runs from/);assert.ok(text.includes(path.basename(other.root)));
 assert.equal(child.exitCode,null);
});

test('only a stopped service whose program folder is gone counts as a leftover',windows,async t=>{
 const {root}=await install(t),gone=path.join(root,'deleted');
 const image=folder=>`"${folder}\\runtime\\dotnet\\dotnet.exe" "${folder}\\runtime\\service-host\\ServiceHost.dll" "${folder}" "${folder}\\runtime\\service-node\\node.exe" "--service-name=Magarr"`;
 const services=(folder,status='Stopped',start='Automatic')=>`function Get-Service { [pscustomobject]@{Name='Magarr';Status='${status}';StartType='${start}'} };function Get-ItemProperty { [pscustomobject]@{ImagePath=${quote(image(folder))}} }`;
 const target=path.join(root,'new'),plan=`@(Get-MagarrDeadServices).Count;(Get-MagarrInstallPlan ${quote(target)}).Mode`;
 assert.equal(await powershell(plan,services(gone)),'1\r\ninstall');
 assert.equal(await powershell(plan,services(target)),'1\r\ninstall'); // The same folder, deleted by hand.
 assert.equal(await powershell(plan,services(gone,'Running')),'0\r\nconflict');
 assert.equal(await powershell(plan,services(gone,'Stopped','Manual')),'0\r\nconflict');
 assert.equal(await powershell(plan,services(root)),'0\r\nsource-service'); // Settings are still there.
 await mkdir(path.join(root,'.magarr-installer'));await writeFile(path.join(root,'.magarr-installer','receipt.json'),'{}');
 assert.equal(await powershell(plan,services(root)),'0\r\nadopt');
});
