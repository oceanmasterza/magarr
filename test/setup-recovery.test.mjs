import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdir,writeFile,readdir,rm} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {installSourcePackage} from '../src/package-install.mjs';
import {windows,repo,helper,quote,text,names,freePort,scratch,powershell,miniPackage,runSetup} from './setup-fixture.mjs';

test('a first install accepts what a failed Setup left in the folder and names anything else',windows,async()=>{
 const root=await scratch('setup blocker'),ask=folder=>powershell(`. ${quote(helper)};$found=Get-MagarrFirstInstallBlocker ${quote(folder)};if($found){Split-Path $found -Leaf}else{'none'}`).then(result=>result.out);
 const app=path.join(root,'never made');assert.equal(await ask(app),'none');
 const state=path.join(app,'.magarr-installer'),failed=path.join(state,'transaction-'+randomUUID()),cut=path.join(state,'transaction-'+randomUUID());
 await mkdir(failed,{recursive:true});await writeFile(path.join(failed,'plan.json'),'{}');await writeFile(path.join(failed,'result.json'),'{"installed":false}');
 for(const name of ['lock','setup-20261224101112.log','last-install.json','unins000.dat'])await writeFile(path.join(state,name),'');
 await writeFile(path.join(app,'unins000.exe'),'');await mkdir(path.join(app,'node_modules/megajs/dist'),{recursive:true});
 assert.equal(await ask(app),'none');
 // Files a Setup that was ended put there are named in its plan.
 await mkdir(path.join(app,'src'));await writeFile(path.join(app,'src/main.mjs'),'ours');await writeFile(path.join(app,'LICENSE'),'ours');
 assert.match(await ask(app),/^(?:src|LICENSE)$/);
 await mkdir(cut);await writeFile(path.join(cut,'plan.json'),JSON.stringify({previous:null,manifest:{files:[{name:'src/main.mjs'},{name:'LICENSE'},{name:'runtime/dotnet/dotnet.exe'}]}}));
 assert.equal(await ask(app),'none');
 await writeFile(path.join(app,'holiday.jpg'),'theirs');assert.equal(await ask(app),'holiday.jpg');await rm(path.join(app,'holiday.jpg'));
 await mkdir(path.join(app,'library'));await writeFile(path.join(app,'library/issue.pdf'),'a magazine');assert.equal(await ask(app),'library');await rm(path.join(app,'library'),{recursive:true});
 // Settings without a receipt are somebody's running copy, not a leftover.
 await mkdir(path.join(app,'runtime'));await writeFile(path.join(app,'runtime/settings.json'),'{}');assert.equal(await ask(app),'settings.json');await rm(path.join(app,'runtime'),{recursive:true});
 await mkdir(path.join(state,'state-backup-'+randomUUID()));assert.match(await ask(app),/^state-backup-/);
 // Setup says which entry is in the way, before it changes anything.
 const foreign=path.join(root,'somebody else'),progress=path.join(root,'progress');await mkdir(foreign);await writeFile(path.join(foreign,'holiday.jpg'),'theirs');
 const refused=await powershell(`& ${quote(path.join(repo,'scripts','Setup-Package.ps1'))} -PreflightOnly -ApplicationRoot ${quote(foreign)} -ProgressFile ${quote(progress)}`,{expect:1});
 assert.equal(await text(progress+'.error'),`Choose an empty folder. ${foreign} already contains holiday.jpg, which Setup did not put there.`,refused.err);
 assert.deepEqual(await names(foreign),['holiday.jpg']);
 // A linked folder is named too.
 const real=path.join(root,'real'),door=path.join(root,'door');await mkdir(real);
 await powershell(`cmd.exe /d /c mklink /J ${quote(door)} ${quote(real)} | Out-Null`);
 await powershell(`& ${quote(path.join(repo,'scripts','Setup-Package.ps1'))} -PreflightOnly -ApplicationRoot ${quote(path.join(door,'Magarr'))} -ProgressFile ${quote(progress)}`,{expect:1});
 assert.equal(await text(progress+'.error'),`Linked installation paths are not allowed: ${door} is a link or a OneDrive folder. Choose a normal folder on a local drive.`);
 assert.deepEqual(await names(real),[]);
});

test('the tray waits through a restart and an upgrade, and ends when nothing has run for two minutes',windows,async()=>{
 const step=`function Step($up,$alive,$setup,$misses,$gone,$changed){$s=Get-MagarrTrayStep $up $alive $setup $misses $gone $changed;$s.Action+' '+$s.Misses+' '+$s.Gone}`;
 const {out}=await powershell(`. ${quote(helper)};${step}
  Step $true $false $false 5 9 $false
  Step $true $false $false 0 0 $true
  Step $false $false $false 0 0 $false
  Step $false $false $false 1 1 $false
  Step $false $true $false 7 7 $false
  Step $false $false $true 30 0 $false
  Step $false $false $false 22 22 $false
  Step $false $false $false 23 23 $false
  $state=[pscustomobject]@{Misses=0;Gone=0};$seen=@()
  foreach($look in 1..30){$state=Get-MagarrTrayStep $false $false $false $state.Misses $state.Gone $false;$seen+=$state.Action;if($state.Action -eq 'exit'){break}}
  $seen.Count;($seen | Select-Object -Unique) -join ','`);
 assert.deepEqual(out.split(/\r?\n/),['show 0 0','relaunch 0 0','wait 1 1','hide 2 2','hide 8 0','hide 31 0','hide 23 23','exit 24 24','24','wait,hide,exit']);
 const tray=await text(path.join(repo,'scripts','Start-MagarrTray.ps1')),timer=tray.slice(tray.indexOf('$script:trayOnTimer={'),tray.indexOf('$timer.Interval=5000'));
 assert.match(timer,/Get-MagarrTrayStep \$up \$alive \$setup \$script:trayMisses \$script:trayGone \$changed/);
 assert.match(timer,/\.magarr-installer\\lock/);
 // The new tray starts only after the old one has given up its name.
 assert.ok(tray.indexOf('$mutex.ReleaseMutex()')<tray.indexOf('if($script:trayRelaunch){'));
 // Restart asks the running Magarr first, which needs no administrator rights for a service.
 const restart=tray.slice(tray.indexOf('$script:trayOnRestart={'),tray.indexOf('$script:trayOnStop={'));
 assert.ok(restart.indexOf('Restart-MagarrFromTray')<restart.indexOf('Stop-MagarrForTray'));
 assert.match(tray,/\/api\/v1\/system\/restart/);
});

test('the PDF tools download says what went wrong and leaves nothing half-done',windows,async t=>{
 const root=await scratch('setup pdf'),runtime=path.join(root,'runtime'),script=path.join(repo,'scripts','Prepare-InstallerPdf.ps1');
 await mkdir(runtime);
 const stale=['pdf-tools-'+randomUUID().replaceAll('-','')+'.zip','pdf-tools-stage-'+randomUUID().replaceAll('-','')];
 await writeFile(path.join(runtime,stale[0]),'half a download');await mkdir(path.join(runtime,stale[1]));await writeFile(path.join(runtime,'settings.json'),'{}');
 let answer=(req,res)=>{res.statusCode=404;res.end('not here');};
 const server=http.createServer((req,res)=>answer(req,res)).listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
 const url=`http://127.0.0.1:${server.address().port}/Release.zip`;
 const run=extra=>powershell(`try{& ${quote(script)} -ApplicationRoot ${quote(root)} ${extra}}catch{$_.Exception.Message}`).then(result=>result.out);
 const missing=await run(`-DownloadUrl ${quote(url)} -Attempts 1`);
 assert.match(missing,/^Setup could not download the PDF tools \(Poppler\) from 127\.0\.0\.1: .*404.* Connect this PC to the internet, then run Setup again\.$/s);
 assert.deepEqual(await names(runtime),['settings.json']);
 // Something else than the pinned file is never unpacked.
 answer=(req,res)=>res.end('a page from a hotel network');
 assert.equal(await run(`-DownloadUrl ${quote(url)} -Attempts 1`),'PDF tools checksum mismatch; downloaded file was not executed.');
 const cached=path.join(root,'cached.zip');await writeFile(cached,'not the archive');
 assert.equal(await run(`-CachedArchive ${quote(cached)}`),'PDF tools checksum mismatch; downloaded file was not executed.');
 assert.deepEqual(await names(runtime),['settings.json']);
 // Tools that are already there are used as they are, without a download.
 const tool=path.join(runtime,'pdf-tools-26.09.0/poppler-26.09.0/Library/bin/pdfinfo.exe');await mkdir(path.dirname(tool),{recursive:true});await writeFile(tool,'');
 answer=()=>{throw Error('no request expected');};
 assert.equal(path.resolve(await run(`-DownloadUrl ${quote(url)}`)),tool);
});

test('a failed upgrade puts the old version back, says why it failed, and a good one tidies up',{...windows,timeout:240000},async t=>{
 const root=await scratch('setup undo'),target=path.join(root,'Magarr app'),state=path.join(target,'.magarr-installer'),progress=path.join(root,'progress'),port=await freePort();
 const one=await miniPackage(path.join(root,'one'),1,'starts');
 await installSourcePackage({source:one,target});
 await mkdir(path.join(target,'runtime'),{recursive:true});await writeFile(path.join(target,'runtime/settings.json'),JSON.stringify({port}));await writeFile(path.join(target,'runtime/api-token'),'test-token');
 await mkdir(path.join(target,'library'));await writeFile(path.join(target,'library/issue.pdf'),'a magazine');
 t.after(async()=>{
  try{const record=JSON.parse((await text(path.join(target,'runtime/background-process.json'))).replace(/^\uFEFF/,''));await fetch(`http://127.0.0.1:${record.port}/api/v1/shutdown`,{method:'POST'}).catch(()=>{});}catch{}
  await new Promise(resolve=>setTimeout(resolve,300));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});
 });
 // The new version does not start.
 let result=await runSetup(await miniPackage(path.join(root,'two'),2,'fails'),target,progress);
 assert.deepEqual([result.code,result.done],[1,'1']);
 assert.equal(result.error,'Magarr exited during startup. Inspect the log. The version that was installed before is still in place.');
 assert.equal(await text(path.join(target,'src/main.mjs')),'version 1');assert.equal(await text(path.join(target,'data/title-database.sqlite')),'eleven megabytes');
 assert.equal(JSON.parse(await text(path.join(state,'receipt.json'))).files.some(file=>file.name==='data/title-database.sqlite'),true);
 assert.equal(existsSync(path.join(state,'lock')),false);
 // Undoing fails as well: the reason stays first and what could not be undone follows it.
 result=await runSetup(await miniPackage(path.join(root,'three'),3,'damages'),target,progress);
 assert.equal(result.code,1);
 assert.equal(result.error,'Magarr exited during startup. Inspect the log. Setup could not put the previous program files back (Modified file retained during rollback: src/main.mjs).');
 await writeFile(path.join(target,'src/main.mjs'),'version 3');
 // The same Setup again, this time with a version that starts: it repairs the folder and removes the old copies.
 result=await runSetup(await miniPackage(path.join(root,'four'),4,'starts'),target,progress);
 assert.deepEqual([result.code,result.done,result.error],[0,'0','']);
 assert.equal(await text(path.join(target,'src/main.mjs')),'version 4');
 assert.equal(JSON.parse((await text(path.join(target,'runtime/setup-result.json'))).replace(/^\uFEFF/,'')).passed,true);
 const kept=(await names(state)).filter(name=>name.startsWith('transaction-'));
 assert.equal(kept.length,1);assert.deepEqual(await names(path.join(state,kept[0])),['result.json']);
 assert.equal((await readdir(target,{recursive:true})).some(name=>name.includes('title-database')),false);
 assert.equal(await text(path.join(target,'library/issue.pdf')),'a magazine');assert.equal(JSON.parse(await text(path.join(target,'runtime/settings.json'))).port,port);
 const status=await (await fetch(`http://127.0.0.1:${port}/api/v1/system-status`)).json();assert.ok(status.processId>0);
 // An upgrade while that version runs: Setup stops it, replaces it and starts the new one.
 result=await runSetup(await miniPackage(path.join(root,'five'),5,'starts'),target,progress);
 assert.deepEqual([result.code,result.error],[0,'']);
 const after=await (await fetch(`http://127.0.0.1:${port}/api/v1/system-status`)).json();assert.notEqual(after.processId,status.processId);
 assert.equal(await text(path.join(target,'src/main.mjs')),'version 5');
 assert.equal((await names(state)).filter(name=>name.startsWith('transaction-')).length,1);
 // The new version does not start while the old one was running: the old one runs again afterwards.
 result=await runSetup(await miniPackage(path.join(root,'six'),6,'fails'),target,progress);
 assert.equal(result.code,1);assert.match(result.error,/^Magarr exited during startup\. Inspect the log\. The version that was installed before is still in place\.$/);
 assert.equal(await text(path.join(target,'src/main.mjs')),'version 5');
 // The stand-in start script does not wait for its server, so ask until it answers.
 let back=null;for(let tries=0;!back&&tries<120;tries++){try{back=await (await fetch(`http://127.0.0.1:${port}/api/v1/system-status`)).json();}catch{await new Promise(resolve=>setTimeout(resolve,500));}}
 assert.ok(back?.processId>0);assert.notEqual(back.processId,after.processId);
});
