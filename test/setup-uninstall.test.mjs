import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {installSourcePackage} from '../src/package-install.mjs';
import {windows,repo,helper,quote,text,names,freePort,scratch,powershell,miniPackage,runSetup} from './setup-fixture.mjs';

// Stand-ins for the Windows Firewall commands. The rules are a list, and a removal is a line in a file.
const firewall=(app,log)=>`$global:fwLog=${quote(log)};$global:fwRules=@(
 [pscustomobject]@{Name='{1}';DisplayName='Magarr LAN TCP 8786';Program='Any'},
 [pscustomobject]@{Name='{2}';DisplayName='Magarr HTTPS TCP 9443';Program=${quote(path.join(app,'runtime','service-node','node.exe'))}},
 [pscustomobject]@{Name='{3}';DisplayName='Magarr HTTPS TCP 9444';Program='C:\\Somewhere else\\node.exe'},
 [pscustomobject]@{Name='{4}';DisplayName='Magarr LAN TCP notes';Program='Any'},
 [pscustomobject]@{Name='Relay-XDCC-Passive-DCC';DisplayName='Relay passive DCC transfers';Program=${quote(path.join(app,'runtime','service-node','node.exe'))}},
 [pscustomobject]@{Name='{5}';DisplayName='Another program';Program='C:\\Another\\program.exe'});
function Get-NetFirewallRule { param([string]$DisplayName,[string]$Name,$ErrorAction) $global:fwRules | Where-Object { ($DisplayName -and $_.DisplayName -like $DisplayName) -or ($Name -and $_.Name -eq $Name) } };
function Get-NetFirewallApplicationFilter { param([Parameter(ValueFromPipeline=$true)]$Rule) process{ [pscustomobject]@{Program=$Rule.Program} } };
function Remove-NetFirewallRule { param([Parameter(ValueFromPipeline=$true)]$Rule) process{ Add-Content -LiteralPath $global:fwLog -Value $Rule.DisplayName } };`;
const answers=async port=>{try{return (await fetch(`http://127.0.0.1:${port}/api/v1/system-status`)).ok;}catch{return false;}};
const until=async(check,tries=120)=>{for(let n=0;n<tries;n++){if(await check())return true;await new Promise(resolve=>setTimeout(resolve,500));}return false;};

test('uninstall removes the firewall rules Magarr made and no other rule',windows,async()=>{
 const root=await scratch('setup firewall'),app=path.join(root,'Magarr app'),log=path.join(root,'removed.txt');
 const {out}=await powershell(`${firewall(app,log)}. ${quote(helper)};(Remove-MagarrFirewallRules ${quote(app)}) -join '|'`);
 // The LAN rule has no program. The HTTPS and DCC rules name one, and only this folder's count.
 assert.equal(out,'Magarr LAN TCP 8786|Magarr HTTPS TCP 9443|Relay passive DCC transfers');
 assert.deepEqual((await text(log)).trim().split(/\r?\n/),['Magarr LAN TCP 8786','Magarr HTTPS TCP 9443','Relay passive DCC transfers']);
 const installer=await text(path.join(repo,'distribution','Magarr.iss'));
 assert.match(installer,/Extra := '-RemoveInstallDirectory -RemoveFirewallRules';/);
 // Same as Sonarr: the uninstaller does not offer to delete the data.
 assert.doesNotMatch(installer,/-RemoveData|Remove the magazine library/);
});

test('uninstall stops a running Magarr, removes the program and keeps the data',{...windows,timeout:240000},async t=>{
 const root=await scratch('setup remove'),target=path.join(root,'Magarr app'),state=path.join(target,'.magarr-installer'),progress=path.join(root,'progress'),port=await freePort();
 const shortcuts=path.join(root,'shortcuts'),log=path.join(root,'removed.txt'),errorFile=path.join(root,'uninstall.error'),script=path.join(target,'scripts','Uninstall-Package.ps1');
 t.after(async()=>{await fetch(`http://127.0.0.1:${port}/api/v1/shutdown`,{method:'POST'}).catch(()=>{});await new Promise(resolve=>setTimeout(resolve,300));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});});
 await installSourcePackage({source:await miniPackage(path.join(root,'one'),1,'starts'),target});
 await mkdir(path.join(target,'runtime'),{recursive:true});await writeFile(path.join(target,'runtime/settings.json'),JSON.stringify({port}));await writeFile(path.join(target,'runtime/api-token'),'test-token');
 const installed=await runSetup(await miniPackage(path.join(root,'two'),2,'starts'),target,progress);
 assert.deepEqual([installed.code,installed.error],[0,'']);assert.equal(await until(()=>answers(port)),true);
 // The data, what Setup downloaded, and what an upgrade kept.
 const lay={'library/issue.pdf':'a magazine','downloads/magazines/queued.pdf':'a download','runtime/logs/magarr.txt':'log','runtime/magarr.sqlite':'database',
  'runtime/pdf-tools-26.09.0/poppler-26.09.0/Library/bin/pdfinfo.exe':'program','runtime/telegram-python/python.exe':'program','runtime/telegram-python-stage-0a1b/python.exe':'program','runtime/telegram/account.session':'a Telegram sign-in','runtime/service-node/node.exe':'program',
  ['.magarr-installer/transaction-'+randomUUID()+'/before/src/main.mjs']:'an older program',['.magarr-installer/state-backup-'+randomUUID()+'/magarr.sqlite']:'snapshot'};
 for(const [name,body]of Object.entries(lay)){await mkdir(path.dirname(path.join(target,name)),{recursive:true});await writeFile(path.join(target,name),body);}
 await mkdir(shortcuts);
 await powershell(`$sh=New-Object -ComObject WScript.Shell
  $own=$sh.CreateShortcut(${quote(path.join(shortcuts,'Magarr.lnk'))});$own.TargetPath=${quote(path.join(target,'runtime','launcher','Magarr.exe'))};$own.Arguments='-File "'+${quote(path.join(target,'scripts','Open-Magarr.ps1'))}+'" -AlsoTray';$own.WorkingDirectory=${quote(target)};$own.Save()
  $other=$sh.CreateShortcut(${quote(path.join(shortcuts,'Other.lnk'))});$other.TargetPath=${quote(path.join(root,'elsewhere','program.exe'))};$other.WorkingDirectory=${quote(root)};$other.Save()`);
 // The uninstaller first stops Magarr. Nothing is removed yet.
 const stopped=await powershell(`& ${quote(script)} -ApplicationRoot ${quote(target)} -ServiceOnly -ErrorFile ${quote(errorFile)}`);
 assert.match(stopped.out,/No Magarr service was registered for this folder/);
 assert.equal(await answers(port),false);assert.equal(await text(path.join(target,'src/main.mjs')),'version 2');assert.equal(existsSync(errorFile),false);
 // A Magarr that was started again in between, with no record of it, does not stop the removal.
 spawn(process.execPath,[path.join(target,'scripts','start-server.mjs'),String(port)],{cwd:root,detached:true,stdio:'ignore',windowsHide:true}).unref();
 assert.equal(await until(()=>answers(port)),true);
 const removed=await powershell(`${firewall(target,log)}& ${quote(script)} -ApplicationRoot ${quote(target)} -RemoveInstallDirectory -RemoveFirewallRules -ShortcutDirectory ${quote(shortcuts)} -StartupRegistryKey 'HKCU:\\Software\\Magarr-no-such-key-${randomUUID()}' -ErrorFile ${quote(errorFile)}`);
 assert.match(removed.out,/Settings, databases, logs and magazines were kept/);
 assert.equal(await answers(port),false);assert.equal(existsSync(errorFile),false);
 assert.deepEqual(await names(target),['.magarr-installer','downloads','library','runtime']);
 assert.deepEqual((await names(path.join(target,'runtime'))).filter(name=>!/\.log$|^background-|^setup-result/.test(name)),['api-token','logs','magarr.sqlite','settings.json','telegram']);
 assert.equal(await text(path.join(target,'runtime/telegram/account.session')),'a Telegram sign-in');
 assert.equal(await text(path.join(target,'library/issue.pdf')),'a magazine');assert.equal(await text(path.join(target,'downloads/magazines/queued.pdf')),'a download');
 assert.equal(await text(path.join(target,'runtime/magarr.sqlite')),'database');
 const kept=await names(state);
 assert.equal(kept.includes('receipt.json'),true);assert.equal(kept.some(name=>name.startsWith('state-backup-')),true);assert.equal(kept.some(name=>name.startsWith('transaction-')),false);
 assert.deepEqual(await names(shortcuts),['Other.lnk']);
 assert.deepEqual((await text(log)).trim().split(/\r?\n/),['Magarr LAN TCP 8786','Magarr HTTPS TCP 9443','Relay passive DCC transfers']);
 // Setup can install into what is left, and finds the settings again.
 const again=await runSetup(await miniPackage(path.join(root,'three'),3,'starts'),target,progress);
 assert.deepEqual([again.code,again.error],[0,'']);
 assert.equal(JSON.parse(await text(path.join(target,'runtime/settings.json'))).port,port);assert.equal(await text(path.join(target,'src/main.mjs')),'version 3');
});

test('uninstall names what another program holds open, and the data stays',{...windows,timeout:120000},async t=>{
 const root=await scratch('setup held'),target=path.join(root,'Magarr app'),errorFile=path.join(root,'uninstall.error'),script=path.join(repo,'scripts','Uninstall-Package.ps1');
 const ready=path.join(root,'ready'),release=path.join(root,'release'),held=path.join(target,'src','main.mjs');
 await installSourcePackage({source:await miniPackage(path.join(root,'one'),1,'starts'),target});
 await mkdir(path.join(target,'library'));await writeFile(path.join(target,'library/issue.pdf'),'a magazine');
 const locker=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',`$fs=[IO.File]::Open(${quote(held)},[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);Set-Content -LiteralPath ${quote(ready)} -Value 1;while(!(Test-Path -LiteralPath ${quote(release)})){Start-Sleep -Milliseconds 20};$fs.Dispose()`],{windowsHide:true,stdio:'ignore'});
 t.after(async()=>{await writeFile(release,'1').catch(()=>{});if(locker.exitCode===null)await once(locker,'exit');await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});});
 assert.equal(await until(()=>existsSync(ready),200),true);
 const run=()=>powershell(`& ${quote(script)} -ApplicationRoot ${quote(target)} -RemoveInstallDirectory -ShortcutDirectory ${quote(path.join(root,'none'))} -StartupRegistryKey 'HKCU:\\Software\\Magarr-no-such-key-${randomUUID()}' -ErrorFile ${quote(errorFile)}`,{expect:null});
 const refused=await run();
 assert.equal(refused.code,1);
 assert.equal(await text(errorFile),`Magarr could not remove ${path.join(target,'src')}. A program still has a file in it open. Close that program, then remove the folder.`);
 assert.equal(await text(held),'version 1');assert.equal(await text(path.join(target,'library/issue.pdf')),'a magazine');
 await writeFile(release,'1');await once(locker,'exit');
 assert.equal((await run()).code,0);
 assert.deepEqual(await names(target),['.magarr-installer','library']);
});

test('Setup into a folder that was uninstalled gets back what the uninstall removed',windows,async()=>{
 const root=await scratch('setup again'),app=path.join(root,'Magarr app'),other=path.join(root,'tools','pdfinfo.exe'),inside=path.join(app,'runtime','pdf-tools-26.09.0','poppler-26.09.0','Library','bin','pdfinfo.exe');
 const ask=()=>powershell(`. ${quote(helper)};Test-MagarrPdfToolsMissing ${quote(app)}`).then(result=>result.out);
 await mkdir(path.join(app,'runtime'),{recursive:true});
 assert.equal(await ask(),'False');
 await writeFile(path.join(app,'runtime','settings.json'),JSON.stringify({port:8786}));assert.equal(await ask(),'False');
 // The tools Setup downloaded are gone, and the settings still name them.
 await writeFile(path.join(app,'runtime','settings.json'),JSON.stringify({port:8786,pdfinfo:inside}));assert.equal(await ask(),'True');
 await mkdir(path.dirname(inside),{recursive:true});await writeFile(inside,'');assert.equal(await ask(),'False');
 // A pdfinfo the user chose elsewhere is theirs, there or not.
 await writeFile(path.join(app,'runtime','settings.json'),JSON.stringify({port:8786,pdfinfo:other}));assert.equal(await ask(),'False');
 const setup=await text(path.join(repo,'scripts','Setup-Package.ps1'));
 assert.match(setup,/elseif\(Test-MagarrPdfToolsMissing \$ApplicationRoot\)\{[^}]*Prepare-InstallerPdf\.ps1/s);
 // The wizard proposes Telegram support again when a Telegram sign-in was kept and its runtime was removed.
 const installer=await text(path.join(repo,'distribution','Magarr.iss'));
 assert.match(installer,/'runtime\\telegram'\) and\s+\(not DirExists\(AddBackslash\(SelectedInstallDir\) \+ 'runtime\\telegram-python'\)\)[^;]*then\s+WizardSelectTasks\('telegram'\);/);
});
