// Isolated lifecycle probe: no real clients, databases, credentials or media.
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import assert from 'node:assert/strict';
const root=process.cwd(),stage=await mkdtemp(path.join(root,'tmp','service acceptance '));
await mkdir(path.join(stage,'runtime'));await mkdir(path.join(stage,'scripts'));
const port=await new Promise(resolve=>{const server=createServer().listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));});});
await writeFile(path.join(stage,'runtime','settings.json'),JSON.stringify({port,urlBase:process.argv.includes('--url-base')?'/apps/magarr':''}));
await writeFile(path.join(stage,'runtime','api-token'),'fixture-token-not-for-production');
await writeFile(path.join(stage,'scripts','start-server.mjs'),`
import http from 'node:http';import {writeFileSync} from 'node:fs';
const server=http.createServer((req,res)=>{
 if(req.headers.authorization!=='Bearer fixture-token-not-for-production'){res.writeHead(401);res.end();return;}
 if(req.url==='${process.argv.includes('--url-base')?'/apps/magarr':''}/api/v1/system-status'){res.end(JSON.stringify({processId:process.pid}));return;}
 if(req.url==='${process.argv.includes('--url-base')?'/apps/magarr':''}/api/v1/shutdown'&&req.method==='POST'){writeFileSync('runtime/stopped','graceful');res.end('{}');server.close();return;}
 res.writeHead(404);res.end();
});server.listen(Number(process.env.MAGARR_PORT),'127.0.0.1');
`);
const result=await promisify(execFile)(path.join(root,'runtime/dotnet/dotnet.exe'),[path.resolve(process.argv[2]||path.join(root,'runtime/service-host/ServiceHost.dll')),stage,process.execPath,'--verify'],{windowsHide:true,timeout:60000});
assert.match(result.stdout,/readiness verified/);assert.match(result.stdout,/graceful shutdown verified/);
assert.equal(await readFile(path.join(stage,'runtime/stopped'),'utf8'),'graceful');
console.log('Service host isolated readiness, process identity and graceful shutdown passed.');
