import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,readFile,readdir,realpath,rm,symlink,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import net from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const project=fileURLToPath(new URL('../',import.meta.url));
// The real application, started from a temporary folder that only borrows the program files (as in lifecycle.test.mjs).
const borrowed=['src','scripts','web','config','site','schemas','node_modules'];
async function application(t){
 const root=await realpath(await mkdtemp(path.join(tmpdir(),'magarr-recover-')));await mkdir(path.join(root,'runtime/connection-secrets'),{recursive:true});
 for(const name of borrowed)await symlink(path.join(project,name),path.join(root,name),'junction');
 await writeFile(path.join(root,'package.json'),'{"type":"module"}');
 const port=await new Promise(resolve=>{const probe=net.createServer().listen(0,'127.0.0.1',()=>{const {port}=probe.address();probe.close(()=>resolve(port));});});
 let child,output='';t.after(async()=>{if(child?.exitCode===null){child.kill('SIGKILL');await new Promise(resolve=>child.once('exit',resolve));}
  for(const name of borrowed)await rm(path.join(root,name));await rm(root,{recursive:true,force:true,maxRetries:5});});
 const app={root,port,runtime:path.join(root,'runtime'),output:()=>output,start(){
  output='';child=spawn(process.execPath,['--preserve-symlinks','--preserve-symlinks-main',path.join(root,'scripts/start-server.mjs')],{cwd:root,env:{...process.env,MAGARR_PORT:String(port),MAGARR_SERVICE:''},windowsHide:true});
  child.stdout.on('data',data=>{output+=data;});child.stderr.on('data',data=>{output+=data;});return child;
 },async request(route,options={}){const token=(await readFile(path.join(root,'runtime/api-token'),'utf8')).trim();return fetch(`http://127.0.0.1:${port}/api/v1/${route}`,{...options,headers:{authorization:'Bearer '+token,'content-type':'application/json'}});},
 async ready(){for(const end=Date.now()+150000;Date.now()<end&&child.exitCode===null;){try{if((await this.request('status')).ok)return;}catch{}await new Promise(resolve=>setTimeout(resolve,50));}throw Error('Not ready: '+output);},
 async stop(){const gone=child.exitCode!==null?child.exitCode:new Promise(resolve=>child.once('exit',resolve));await this.request('shutdown',{method:'POST',body:'{}'});return gone;},
 async health(){return (await this.request('health')).json();}};
 return app;
}
const optional=['magazine-catalogue','magazine-identities','magazine-metadata','magazine-add','telegram'];

test('Magarr starts with every optional database damaged, keeps the library and says what it did',{timeout:300000},async t=>{
 const app=await application(t);
 await writeFile(path.join(app.runtime,'settings.json'),JSON.stringify({instanceName:'Recovery test'}));
 app.start();await app.ready();
 const added=await app.request('publications',{method:'POST',body:JSON.stringify({title:'Kept Monthly',label:'UK',language:'en'})});assert.equal(added.status,201);
 assert.deepEqual((await app.health()).items.filter(item=>item.id.startsWith('file:')),[],'a clean start reports nothing');
 assert.equal(await app.stop(),0);
 const oldKey=(await readFile(path.join(app.runtime,'api-token'),'utf8')).trim();

 for(const name of [...optional,'sessions'])await writeFile(path.join(app.runtime,name+'.sqlite'),randomBytes(16384));
 await writeFile(path.join(app.runtime,'instance.sqlite'),randomBytes(8192));
 await writeFile(path.join(app.runtime,'api-token'),'');
 await writeFile(path.join(app.runtime,'settings.json'),'{"instanceName":"Reco');
 // Settings of optional features that read as JSON and are refused.
 const refused={'import-lists.json':'{"schema":999}','opds.json':'null','connect.json':'[1,2,3]'};
 for(const [name,content] of Object.entries(refused))await writeFile(path.join(app.runtime,'connection-secrets',name),content);
 app.start();await app.ready();

 const publications=await (await app.request('publications')).json();
 assert.deepEqual(publications.items.map(item=>item.document.title),['Kept Monthly'],'the library is untouched');
 const names=await readdir(app.runtime);
 for(const name of optional)assert.ok(names.some(entry=>new RegExp('^'+name+'\\.sqlite\\.damaged-\\d+$').test(entry)),name+' is kept');
 const newKey=(await readFile(path.join(app.runtime,'api-token'),'utf8')).trim();
 assert.match(newKey,/^[a-f0-9]{64}$/);assert.notEqual(newKey,oldKey);
 assert.equal(JSON.parse(await readFile(path.join(app.runtime,'settings.json'),'utf8')).instanceName,'Recovery test','the last settings that loaded are back');
 const report=await app.health(),messages=report.items.map(item=>item.message).join('\n');
 for(const name of optional)assert.match(messages,new RegExp(name+'\\.sqlite was damaged and a new one was started\\. The damaged file is kept as '+name+'\\.sqlite\\.damaged-\\d+\\.'));
 assert.match(messages,/settings\.json was damaged\. The copy saved at \S+ is in use; the damaged file is kept as settings\.json\.damaged-\d+\./);
 assert.match(messages,/The API key file was damaged and a new API key was made\./);
 assert.match(messages,/sessions\.sqlite was damaged and was emptied\. Sign-in starts without its saved data\./);
 assert.ok(!names.some(entry=>entry.startsWith('sessions.sqlite.damaged')),'no readable copy of the sign-in sessions is left');
 const secrets=await readdir(path.join(app.runtime,'connection-secrets'));
 for(const [name,content] of Object.entries(refused)){
  const kept=secrets.find(entry=>entry.startsWith(name+'.damaged-'));assert.ok(kept,name+' is kept');
  assert.equal(await readFile(path.join(app.runtime,'connection-secrets',kept),'utf8'),content);
  assert.ok(messages.includes(name+' was damaged and a new one was started. The damaged file is kept as '+kept+'.'));
 }
 assert.equal((await app.request('import-lists')).status,200);
 assert.deepEqual([...new Set(report.items.filter(item=>item.id.startsWith('file:')).map(item=>item.severity))],['warning']);
 assert.equal(report.items.filter(item=>item.id.startsWith('file:')).length,optional.length+3+Object.keys(refused).length);
 assert.match(app.output(),/The ownership lock file was damaged and has been made again\./);
 // Features that lost their file work again from an empty one.
 assert.equal((await app.request('metadata-sources/status')).status,200);
 assert.equal((await app.request('magazine-add/status')).status,200);
 assert.equal((await app.request('cover-recognition')).status,200);
 assert.equal(await app.stop(),0);

 // After the restart that follows, the files that were set aside are still named.
 app.start();await app.ready();
 const later=(await app.health()).items.map(item=>item.message).join('\n');
 for(const name of optional)assert.match(later,new RegExp(name+'\\.sqlite was damaged and a new one was started'));
 assert.match(later,/settings\.json was damaged\. The last saved copy is in use; the damaged file is kept as settings\.json\.damaged-\d+\./);
 assert.doesNotMatch(later,/API key file/);
 assert.equal(await app.stop(),0);
});

test('an emptied history database is reported and the automatic searches wait',{timeout:300000},async t=>{
 const app=await application(t);app.start();await app.ready();
 const added=await (await app.request('publications',{method:'POST',body:JSON.stringify({title:'Kept Monthly',label:'UK',language:'en'})})).json();
 assert.equal((await app.request('issues',{method:'POST',body:JSON.stringify({editionId:added.editionId,coverLabel:'January 2026',coverDate:'2026-01',datePrecision:'month',evidence:'test issue'})})).status,201);
 assert.equal(await app.stop(),0);
 for(const part of ['','-wal','-shm'])await rm(path.join(app.runtime,'magarr.sqlite'+part),{force:true});
 await writeFile(path.join(app.runtime,'magarr.sqlite'),'');
 app.start();await app.ready();
 const report=await app.health();
 assert.equal(report.status,'error');
 assert.ok(report.items.some(item=>item.message==='magarr.sqlite was an empty file when Magarr started. The download history is gone, so automatic searches are off until the next start. Restore a backup.'));
 assert.equal((await (await app.request('issues')).json()).items.length,1);
 assert.equal(await app.stop(),0);
});

test('the settings read of the launcher restores the saved copy and prints only the answer',{timeout:120000},async t=>{
 const root=await realpath(await mkdtemp(path.join(tmpdir(),'magarr-startup-config-')));t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5}));
 await mkdir(path.join(root,'runtime'),{recursive:true});
 await writeFile(path.join(root,'runtime','settings.json.backup-1700000000000'),JSON.stringify({port:19011,urlBase:'/magarr'}));
 await writeFile(path.join(root,'runtime','settings.json'),'{"port":190');
 const {stdout,stderr}=await promisify(execFile)(process.execPath,[path.join(project,'scripts','read-startup-config.mjs')],{cwd:root,windowsHide:true});
 assert.deepEqual(JSON.parse(stdout),{port:19011,urlBase:'/magarr'});
 assert.match(stderr,/settings\.json was damaged\. It was kept as settings\.json\.damaged-\d+ and the copy saved at 2023-11-14T22:13:20\.000Z is in use\./);
 assert.equal(await readFile(path.join(root,'runtime','settings.json'),'utf8'),JSON.stringify({port:19011,urlBase:'/magarr'}));
 // Without a copy the file stays as it is and the caller is told that the settings cannot be read.
 await writeFile(path.join(root,'runtime','settings.json'),'{"port":190');await rm(path.join(root,'runtime','settings.json.backup-1700000000000'));
 await assert.rejects(promisify(execFile)(process.execPath,[path.join(project,'scripts','read-startup-config.mjs')],{cwd:root,windowsHide:true}),/Invalid runtime\/settings\.json/);
 assert.equal(await readFile(path.join(root,'runtime','settings.json'),'utf8'),'{"port":190');
});
