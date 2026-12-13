import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {writeSetupProgress} from '../scripts/setup-progress.mjs';

test('a progress file locked the way the installer wizard locks it does not fail setup',{skip:process.platform!=='win32'},async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/setup-progress-'));
 const progress=path.join(root,'magarr-setup.progress');
 const ready=path.join(root,'ready');
 const release=path.join(root,'release');
 await writeFile(progress,'files|0|1|start');
 const command=[
  `$fs=[IO.File]::Open('${progress.replaceAll("'","''")}',[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)`,
  `Set-Content -LiteralPath '${ready.replaceAll("'","''")}' -Value 1`,
  `while(!(Test-Path -LiteralPath '${release.replaceAll("'","''")}')){Start-Sleep -Milliseconds 20}`,
  '$fs.Dispose()'
 ].join(';');
 const locker=spawn(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true});
 try{
  const deadline=Date.now()+5000;
  while(!(await readFile(ready,'utf8').catch(()=>''))){
   if(Date.now()>deadline)throw Error('Progress lock was not acquired');
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  await writeSetupProgress(progress,'files|1|1|Copying application files (1%)…');
  assert.equal(await readFile(progress,'utf8'),'files|0|1|start');
 }finally{
  await writeFile(release,'1');
  await new Promise((resolve,reject)=>locker.on('exit',code=>code===0?resolve():reject(Error('Progress lock exited '+code))));
 }
 await writeSetupProgress(progress,'files|1|1|Copying application files (100%)…');
 assert.equal(await readFile(progress,'utf8'),'files|1|1|Copying application files (100%)…');
});

test('public source staging skips Arr project directories',async()=>{
 const source=await readFile(new URL('../scripts/stage-public-source.mjs',import.meta.url),'utf8');
 const found=source.match(/const upstreamDirectory=\/(.+)\/;/);
 assert.ok(found);
 const upstreamDirectory=new RegExp(found[1]);
 for(const name of ['NzbDrone','NzbDrone.Core','NzbDrone.Common','Sonarr.Api.V3','Sonarr.Http','ServiceHelpers','Libraries','Targets'])assert.equal(upstreamDirectory.test(name),true,name);
 assert.equal(upstreamDirectory.test('connect'),false);
 assert.match(source,/setup-progress\.mjs/);
});

test('the Windows installer does not delete the service before the new files are in place',async()=>{
 const installer=await readFile(new URL('../distribution/Magarr.iss',import.meta.url),'utf8');
 const prepare=installer.slice(installer.indexOf('function PrepareToInstall'),installer.indexOf('function ParseProgressField'));
 assert.doesNotMatch(prepare,/Exec\('sc'|Exec\('net'/);
 const service=await readFile(new URL('../scripts/Install-MagarrService.ps1',import.meta.url),'utf8');
 assert.match(service,/sc\.exe'\) 'delete'/);
});
