import {readFile,mkdir,copyFile,writeFile} from 'node:fs/promises';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
const root=path.resolve('.'),source=path.resolve(process.argv[2]||'');
if(!source.startsWith(path.join(root,'output')+path.sep))throw Error('Choose an output source candidate');
const manifest=JSON.parse(await readFile(path.join(source,'source-manifest.json'),'utf8'));
const target=path.join(root,'output','fresh install acceptance '+Date.now());await mkdir(target);
for(const file of manifest.files){
 const name=path.resolve(source,file.name),relative=path.relative(source,name);if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('Invalid package path');
 const bytes=await readFile(name);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);
 const destination=path.join(target,file.name);await mkdir(path.dirname(destination),{recursive:true});await copyFile(name,destination,1);
}
await promisify(execFile)(process.execPath,['scripts/initialize-install.mjs'],{cwd:target,windowsHide:true});
const probe=http.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const child=spawn(process.execPath,['scripts/start-server.mjs'],{cwd:target,env:{...process.env,MAGARR_PORT:String(port)},windowsHide:true,stdio:['ignore','pipe','pipe']});
let token,closed=false;const exited=new Promise(resolve=>child.once('exit',()=>{closed=true;resolve();}));
const base=`http://127.0.0.1:${port}`;
try{
 await new Promise((resolve,reject)=>{let output='';const timer=setTimeout(()=>reject(Error('Fresh install startup timeout')),30000);child.stdout.on('data',part=>{output+=part;if(output.includes('Magarr API listening')){clearTimeout(timer);resolve();}});child.stderr.on('data',()=>{});child.once('error',error=>{clearTimeout(timer);reject(error);});child.once('exit',()=>{clearTimeout(timer);reject(Error('Fresh install startup failed'));});});
 token=(await readFile(path.join(target,'runtime/api-token'),'utf8')).trim();assert.match(token,/^[a-f0-9]{64}$/);
 const request=route=>fetch(base+'/api/v1/'+route,{headers:{Authorization:'Bearer '+token}});
 assert.equal((await fetch(base+'/api/v1/status')).status,401);
 assert.equal((await fetch(base+'/')).status,200);
 for(const kind of ['publications','editions','issues','jobs','monitors','publication-monitors'])assert.deepEqual((await (await request(kind)).json()).items,[]);
 assert.deepEqual((await (await request('ui-settings')).json()).connections.document,{});
 const info=await (await request('system-status')).json();assert.equal(info.processId,child.pid);
 const options=await (await fetch(base+'/api/v1/auth/options')).json();assert.equal(options.passwordEnabled,false);
 const updates=await (await request('updates')).json();assert.ok(JSON.stringify(updates).includes('https://magarr.media'));
 console.log(JSON.stringify({passed:true,target,checks:['verified source manifest','path containing spaces','empty catalogue and jobs','no client connections','authentication required','static UI available','owned process identity','new update domain'],limitations:['Host Node used; not a clean-machine binary installer test','PDF/parser/Telegram binary dependencies not provisioned in this test']}));
}finally{
 if(!closed&&token)await fetch(base+'/api/v1/shutdown',{method:'POST',headers:{Authorization:'Bearer '+token}}).catch(()=>{});
 const timer=setTimeout(()=>{if(!closed)child.kill();},20000);await exited;clearTimeout(timer);
}
