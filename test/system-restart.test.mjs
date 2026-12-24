import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {createApi} from '../src/api.mjs';
import {scheduleProcessRestart,serviceRestartExitCode} from '../src/process-restart.mjs';

test('system restart route requires the same authentication as shutdown and is not a 404',async()=>{
  let restarted=0,stopped=0;
  const token='local-test-token-'.repeat(4);
  const server=createApi({token,shutdown(){stopped++;},restart(){restarted++;}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  try{
    const anonymous=await fetch(base+'/api/v1/system/restart',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    assert.equal(anonymous.status,401);
    assert.notEqual(anonymous.status,404);
    assert.equal(restarted,0);
    assert.equal(stopped,0);
    const response=await fetch(base+'/api/v1/system/restart',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'});
    assert.notEqual(response.status,404);
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{restarting:true});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(restarted,1);
    assert.equal(stopped,0);
    const shutdown=await fetch(base+'/api/v1/shutdown',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'});
    assert.equal(shutdown.status,200);
    assert.deepEqual(await shutdown.json(),{stopping:true});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(stopped,1);
    assert.equal(restarted,1);
  }finally{
    await new Promise(resolve=>server.close(resolve));
  }
});

test('process restart comes back through this server only',()=>{
  const calls=[];
  const spawnImpl=(file,args,options)=>{calls.push({file,args,options});return {unref(){}};};
  const root='C:\\Magarr';
  const service=scheduleProcessRestart({applicationRoot:root,env:{MAGARR_SERVICE:'1',SystemRoot:'C:\\Windows'},platform:'win32',pid:42,spawnImpl});
  assert.equal(serviceRestartExitCode,75);
  assert.deepEqual(service,{action:'service-exit',code:serviceRestartExitCode});
  assert.equal(calls.length,0);
  const supervised=scheduleProcessRestart({applicationRoot:'/opt/magarr',env:{INVOCATION_ID:'abc'},platform:'linux',pid:7,execPath:'/usr/bin/node',spawnImpl,supervised:true});
  assert.deepEqual(supervised,{action:'supervisor-exit',code:1});
  assert.equal(calls.length,0);
  const background=scheduleProcessRestart({applicationRoot:root,env:{SystemRoot:'C:\\Windows'},platform:'win32',pid:42,spawnImpl});
  assert.equal(background.action,'background-start');
  assert.equal(calls.length,1);
  const command=calls[0].args.at(-1);
  assert.match(command,/Wait-Process -Id 42 -Timeout 30/);
  assert.doesNotMatch(command,/Stop-Process|taskkill|\/F|qbittorrent|sabnzbd/i);
  assert.match(command,/Start-MagarrBackground\.ps1/);
  assert.equal(calls[0].options.detached,true);
  assert.equal(calls[0].options.stdio,'ignore');
  const manual=scheduleProcessRestart({applicationRoot:'/opt/magarr',env:{},platform:'linux',pid:7,execPath:'/usr/bin/node',spawnImpl});
  assert.equal(manual.action,'reexec');
  assert.equal(calls[1].file,'/usr/bin/node');
  assert.deepEqual(calls[1].args,[path.join('/opt/magarr','scripts','start-server.mjs')]);
  assert.equal(calls[1].options.detached,true);
});

test('service host restarts only its own node process after the graceful restart code',async()=>{
  const host=await readFile(new URL('../dotnet/ServiceHost/Program.cs',import.meta.url),'utf8');
  assert.match(host,/RestartExitCode = 75/);
  assert.match(host,/exited\.ExitCode != RestartExitCode/);
  assert.match(host,/start-server\.mjs/);
  assert.match(host,/api\/v1\/shutdown/);
  assert.doesNotMatch(host,/taskkill|qbittorrent|SABnzbd|Stop-Process/i);
});

// PowerShell started without any console exits at once without running its command, so check the real helper.
test('restart really runs the start script on Windows, from a folder with a space',{skip:process.platform!=='win32'},async()=>{
  const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{spawn}=await import('node:child_process'),{setTimeout:wait}=await import('node:timers/promises');
  const root=await mkdtemp(path.join(tmpdir(),'magarr restart '));
  try{
    await mkdir(path.join(root,'scripts'));
    await writeFile(path.join(root,'scripts','Start-MagarrBackground.ps1'),"Set-Content -LiteralPath (Join-Path (Split-Path $PSScriptRoot -Parent) 'started.txt') -Value 'yes'");
    const old=spawn(process.execPath,['-e',''],{stdio:'ignore',windowsHide:true}),pid=old.pid;
    await new Promise(resolve=>old.on('exit',resolve));
    scheduleProcessRestart({pid,applicationRoot:root,env:{SystemRoot:process.env.SystemRoot}});
    let started='';
    for(let attempt=0;attempt<100&&!started.trim();attempt++){await wait(200);started=await readFile(path.join(root,'started.txt'),'utf8').catch(()=>'');}
    assert.equal(started.trim(),'yes');
  }finally{await wait(300);await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
});
