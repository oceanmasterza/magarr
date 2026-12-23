import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {spawn} from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import {mkdtemp,mkdir,readFile,readdir,writeFile,symlink,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {closeServer,describeFailure,stopAll,watchProcess} from '../src/lifecycle.mjs';

const project=fileURLToPath(new URL('../',import.meta.url));
test('a recorded failure names the error and its place, not keys, addresses or the install folder',()=>{
 const error=Object.assign(TypeError('Failed to parse URL from https://indexer.test/api?apikey=topsecret with 0123456789abcdef0123456789abcdef',{cause:Object.assign(Error('refused'),{code:'ECONNREFUSED'})}),{code:'ERR_INVALID_URL'});
 const text=describeFailure(error,project);
 assert.match(text,/TypeError ERR_INVALID_URL: Failed to parse URL from \[address\] with \[redacted\], caused by Error ECONNREFUSED: refused/);
 assert.match(text,/test\/lifecycle\.test\.mjs/);assert.doesNotMatch(text,/topsecret|indexer\.test|0123456789abcdef|AppData|file:/);
 assert.equal(describeFailure('token=abc'),'a value that is not an error');
});
test('a background rejection is recorded and survived; an uncaught exception ends the process with a failure code',()=>{
 const target=new EventEmitter(),lines=[],codes=[];watchProcess({target,write:line=>lines.push(line),exit:code=>codes.push(code)});
 for(let i=0;i<50;i++)target.emit('unhandledRejection',Error('task'));assert.deepEqual(codes,[]);assert.ok(lines.length>=1&&lines.length<=20);
 target.emit('uncaughtException',Error('broken'));assert.deepEqual(codes,[1]);assert.match(lines.at(-1),/stopped because of an unexpected error/);
});
test('a part that hangs or fails neither delays the others nor the shutdown',async()=>{
 const stopped=[];const late=await stopAll([['hung',()=>new Promise(()=>{})],['broken',()=>{throw Error('x');}],['fine',async()=>{stopped.push('fine');}]],{deadlineMs:50});
 assert.deepEqual(stopped,['fine']);assert.deepEqual(late.sort(),['broken','hung']);assert.deepEqual(await stopAll([['fine',()=>{}]]),[]);
});
test('an endless download is cut off after the grace period and a short request may finish',async()=>{
 const server=http.createServer((request,response)=>{if(request.url==='/short')setTimeout(()=>response.end('done'),50);else response.write('part');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port,endless=await fetch(url+'/endless'),short=fetch(url+'/short').then(response=>response.text());await new Promise(resolve=>setTimeout(resolve,20));
 const started=performance.now();await closeServer(server,{graceMs:200});assert.ok(performance.now()-started<2000);assert.equal(await short,'done');await assert.rejects(endless.text());
});

// The real application, started from a temporary folder that only borrows the program files.
const borrowed=['src','scripts','web','config','site','schemas','node_modules'];
async function application(t){
 const root=await realpath(await mkdtemp(path.join(tmpdir(),'magarr-start-')));await mkdir(path.join(root,'runtime/connection-secrets'),{recursive:true});
 for(const name of borrowed)await symlink(path.join(project,name),path.join(root,name),'junction');
 await writeFile(path.join(root,'package.json'),'{"type":"module"}');
 const port=await new Promise(resolve=>{const probe=net.createServer().listen(0,'127.0.0.1',()=>{const {port}=probe.address();probe.close(()=>resolve(port));});});
 let child,output='';t.after(async()=>{if(child?.exitCode===null){child.kill('SIGKILL');await new Promise(resolve=>child.once('exit',resolve));}
  for(const name of borrowed)await rm(path.join(root,name));await rm(root,{recursive:true,force:true,maxRetries:5});});
 return {root,port,output:()=>output,start(){
  child=spawn(process.execPath,['--preserve-symlinks','--preserve-symlinks-main',path.join(root,'scripts/start-server.mjs')],{cwd:root,env:{...process.env,MAGARR_PORT:String(port),MAGARR_SERVICE:''},windowsHide:true});
  child.stdout.on('data',data=>{output+=data;});child.stderr.on('data',data=>{output+=data;});return child;
 },async request(route,options={}){const token=(await readFile(path.join(root,'runtime/api-token'),'utf8')).trim();return fetch(`http://127.0.0.1:${port}/api/v1/${route}`,{...options,headers:{authorization:'Bearer '+token,'content-type':'application/json'}});},
 async ready(){for(const end=Date.now()+150000;Date.now()<end&&child.exitCode===null;){try{if((await this.request('status')).ok)return;}catch{}await new Promise(resolve=>setTimeout(resolve,50));}throw Error('Not ready: '+output);}};
}
const exited=child=>child.exitCode!==null?child.exitCode:new Promise(resolve=>child.once('exit',resolve));
test('Magarr starts past a damaged cache and damaged optional settings, and stops while a client stalls',{timeout:240000},async t=>{
 const app=await application(t),secrets=path.join(app.root,'runtime/connection-secrets');
 await writeFile(path.join(app.root,'runtime/metadata-cache.sqlite'),'not a database');await writeFile(path.join(secrets,'import-lists.json'),'{"revision":2,"ite');
 const child=app.start();await app.ready();
 assert.ok((await readdir(path.join(app.root,'runtime'))).some(name=>name.startsWith('metadata-cache.sqlite.damaged-')));
 assert.ok((await readdir(secrets)).some(name=>name.startsWith('import-lists.json.damaged-')));
 const token=(await readFile(path.join(app.root,'runtime/api-token'),'utf8')).trim(),stalled=net.connect(app.port,'127.0.0.1');stalled.on('error',()=>{});
 await new Promise(resolve=>stalled.once('connect',resolve));stalled.write(`PUT /api/v1/import-lists HTTP/1.1\r\nHost: 127.0.0.1:${app.port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{`);
 await new Promise(resolve=>setTimeout(resolve,200));const started=performance.now();assert.equal((await app.request('shutdown',{method:'POST',body:'{}'})).status,200);
 assert.equal(await exited(child),0);assert.ok(performance.now()-started<20000,'took '+(performance.now()-started));stalled.destroy();
});
test('a damaged database of the user stops the start, is named and stays as it was',{timeout:240000},async t=>{
 const app=await application(t);await writeFile(path.join(app.root,'runtime/profiles.sqlite'),'my damaged profiles');
 assert.equal(await exited(app.start()),1);assert.match(app.output(),/runtime\/profiles\.sqlite could not be opened/);assert.equal(await readFile(path.join(app.root,'runtime/profiles.sqlite'),'utf8'),'my damaged profiles');
});
