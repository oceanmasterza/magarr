import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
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
  // Windows PowerShell can take longer than five seconds to start on a busy PC.
  const deadline=Date.now()+60000;
  while(!(await readFile(ready,'utf8').catch(()=>''))){
   if(Date.now()>deadline)throw Error('Progress lock was not acquired');
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  await writeSetupProgress(progress,'files|1|1|Copying application files (1%)...');
  assert.equal(await readFile(progress,'utf8'),'files|0|1|start');
 }finally{
  await writeFile(release,'1');
  await new Promise((resolve,reject)=>locker.on('exit',code=>code===0?resolve():reject(Error('Progress lock exited '+code))));
 }
 await writeSetupProgress(progress,'files|1|1|Copying application files (100%)...');
 const written=await readFile(progress);
 assert.ok([...written].every(byte=>byte<128));
 assert.equal(new TextDecoder('windows-1252').decode(written),'files|1|1|Copying application files (100%)...');
});

test('installer status lines stay ASCII so the wizard does not garble them',async()=>{
 const files=['distribution/Magarr.iss','scripts/install-package.mjs'];
 const progress=/SetText\('([^']*)'|Write-SetupProgress[^\n]*'([^']*)'|writeProgress\([^\n]*`([^`]*)`/g;
 const setup=await readFile('scripts/Setup-Package.ps1','utf8');
 for(const match of setup.matchAll(/Write-SetupProgress[^\r\n]*'([^']*)'/g))assert.equal([...match[1]].every(char=>char.charCodeAt(0)<128),true,match[1]);
 for(const file of files){
  const text=await readFile(file,'utf8');
  for(const match of text.matchAll(progress)){
   const line=match[1]||match[2]||match[3];
   assert.equal([...line].every(char=>char.charCodeAt(0)<128),true,file+' '+line);
  }
 }
});

test('public source staging skips Arr project directories',async()=>{
 const source=await readFile(new URL('../scripts/stage-public-source.mjs',import.meta.url),'utf8');
 const found=source.match(/const upstreamDirectory=\/(.+)\/;/);
 assert.ok(found);
 const upstreamDirectory=new RegExp(found[1]);
 for(const name of ['NzbDrone','NzbDrone.Core','NzbDrone.Common','Sonarr.Api.V3','Sonarr.Http','ServiceHelpers','Libraries','Targets'])assert.equal(upstreamDirectory.test(name),true,name);
 assert.equal(upstreamDirectory.test('connect'),false);
 const {fixedInputs}=await import('../scripts/windows-package-policy.mjs');
 assert.ok(fixedInputs.includes('scripts/setup-progress.mjs'));
});

test('Windows setup preflights before registration and preserves an existing service',async()=>{
 const installer=await readFile(new URL('../distribution/Magarr.iss',import.meta.url),'utf8');
 const prepare=installer.slice(installer.indexOf('function PrepareToInstall'),installer.indexOf('function ParseProgressField'));
 assert.match(prepare,/-PreflightOnly/);
 assert.match(prepare,/ApplyMagarrInstallPlan/);
 assert.match(installer,/-PlanOnly/);
 assert.match(installer,/source-service/);
 assert.match(installer,/will not register a second service/);
 assert.match(installer,/The Magarr service is registered to:' \+ #13#10 \+ ServiceRoot/);
 assert.match(installer,/Setup was going to use:' \+ #13#10 \+ AppDir/);
 assert.match(installer,/because that would be an empty library/);
 assert.match(installer,/MsgLabel\.AdjustHeight/);
 assert.match(installer,/NextButton\.Visible := False/);
 assert.match(installer,/NextButton\.Enabled := False/);
 assert.match(installer,/NextButton\.Default := False/);
 assert.match(installer,/CancelButton\.Caption := 'Close'/);
 assert.match(installer,/CancelButton\.Default := True/);
 assert.match(installer,/SourceServicePage\.ID\) then Result := False/);
 assert.doesNotMatch(prepare,/Exec\('sc'|Exec\('net'/);
 assert.doesNotMatch(installer,/\bsc\.exe\b|\b(?:TerminateProcess|MsgBox)\(/);
 assert.match(installer,/SuppressibleMsgBox\(Message/);
 const service=await readFile(new URL('../scripts/Install-MagarrService.ps1',import.meta.url),'utf8');
 assert.doesNotMatch(service,/\bStop-Service\b|'delete'/);
 assert.match(service,/Assert-MagarrInstallTarget/);
});

test('Windows preflight rejects alternate service and port without creating a target',{skip:process.platform!=='win32'},async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/setup-preflight-'));
 const progress=path.join(root,'progress'),target=path.join(root,'application folder');
 for(const extra of [['-ServiceName','Magarr-Test'],['-Port','18787']]){
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','scripts/Setup-Package.ps1','-PreflightOnly','-ApplicationRoot',target,'-ProgressFile',progress,...extra],{windowsHide:true,stdio:'ignore'});
  assert.equal(await new Promise((resolve,reject)=>{child.on('exit',resolve);child.on('error',reject)}),1);
  assert.equal(await readFile(progress+'.done','utf8'),'1');
  assert.match(await readFile(progress+'.error','utf8'),/single Magarr service/);
  await assert.rejects(readFile(target),{code:'ENOENT'});
 }
});

test('Windows preflight accepts the matching service only; it never treats an unrelated listener as ready',{skip:process.platform!=='win32'},async()=>{
 const helper=fileURLToPath(new URL('../scripts/Background-Process.ps1',import.meta.url));
 const command=`
  $ErrorActionPreference='Stop'
  . '${helper.replaceAll("'","''")}'
  $root='C:\\Magarr Windows test'
  function Test-Path { return $false }
  function Get-Service { [pscustomobject]@{Name='Magarr';Status='Running'} }
  function Get-ItemProperty { [pscustomobject]@{ImagePath=$image} }
  function Get-CimInstance([string]$ClassName,[string]$Namespace,[string]$Filter) {
   if($ClassName -eq 'MSFT_NetTCPConnection'){return [pscustomobject]@{OwningProcess=200}}
   if($ClassName -eq 'Win32_Service'){return [pscustomobject]@{ProcessId=100}}
   return [pscustomobject]@{ParentProcessId=$parent;Name='node.exe'}
  }
  $image='"C:\\Magarr Windows test\\runtime\\dotnet\\dotnet.exe" "C:\\Magarr Windows test\\runtime\\service-host\\ServiceHost.dll" "C:\\Magarr Windows test" "C:\\node.exe"'
  if(!(Get-MagarrInstalledService $root)){throw 'matching service rejected'}
  $parent=100
  if((Get-MagarrListenerOwner $root 8786) -ne 200){throw 'owned listener rejected'}
  $parent=101
  if(Get-MagarrListenerOwner $root 8786){throw 'unrelated process accepted'}
  $image=$image.Replace(' "C:\\Magarr Windows test" ',' "C:\\Other" ')
  if(Get-MagarrInstalledService $root){throw 'foreign application accepted'}
  try{Assert-MagarrInstallTarget $root Magarr 8786;throw 'missing conflict'}
  catch{if($_.Exception.Message -notmatch 'another installation'){throw}}
  exit 0
 `;
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{windowsHide:true});
 let errors='';
 child.stderr.on('data',chunk=>{errors+=chunk});
 assert.equal(await new Promise((resolve,reject)=>{child.on('exit',resolve);child.on('error',reject)}),0,errors);
});

test('an existing Magarr service upgrades its packaged folder and does not take over a source checkout',{skip:process.platform!=='win32'},async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/setup-service-plan-'));
 const source=path.join(root,'Dev Magarr');
 const packaged=path.join(root,'ProgramData','Magarr');
 const elsewhere=path.join(root,'elsewhere');
 await mkdir(path.join(source,'runtime'),{recursive:true});
 await mkdir(path.join(packaged,'.magarr-installer'),{recursive:true});
 await writeFile(path.join(source,'runtime','settings.json'),'{"port":8786}');
 await writeFile(path.join(packaged,'.magarr-installer','receipt.json'),'{}');
 const helper=fileURLToPath(new URL('../scripts/Background-Process.ps1',import.meta.url));
 const quote=value=>value.replaceAll("'","''");
 const command=`
  $ErrorActionPreference='Stop'
  . '${quote(helper)}'
  $source='${quote(source)}'
  $packaged='${quote(packaged)}'
  $elsewhere='${quote(elsewhere)}'
  function Image([string]$Root){
   $full=(ConvertTo-MagarrComparablePath $Root)
   return '"'+$full+'\\runtime\\dotnet\\dotnet.exe" "'+$full+'\\runtime\\service-host\\ServiceHost.dll" "'+$full+'\\" "'+$full+'\\runtime\\service-node\\node.exe" "--service-name=Magarr"'
  }
  $slash=Image $source
  $slash=$slash.Replace('\\','/')
  if((Get-MagarrServiceRootFromImage (Image $source)) -ne (ConvertTo-MagarrComparablePath $source)){throw 'quoted trailing-slash root rejected'}
  if((Get-MagarrServiceRootFromImage $slash) -ne (ConvertTo-MagarrComparablePath $source)){throw 'forward-slash root rejected'}
  $lower=(Image $source).ToLowerInvariant()
  if(!(Test-MagarrSamePath (Get-MagarrServiceRootFromImage $lower) $source)){throw 'case-different root rejected'}
  $short=New-Object System.Text.StringBuilder 260
  $kernel=Add-Type -Name MagarrPath -Namespace PlanTest -PassThru -MemberDefinition '[DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern int GetShortPathName(string path, System.Text.StringBuilder buffer, int length);'
  [void]$kernel::GetShortPathName($source,$short,$short.Capacity)
  $shortPath=$short.ToString()
  if($shortPath -and ($shortPath -ne $source) -and !(Test-MagarrSamePath $shortPath $source)){throw 'short path rejected'}
  $sourcePlan=Get-MagarrInstallPlan -ApplicationRoot $elsewhere -ServiceImage (Image $source) -ServiceNames @('Magarr')
  if($sourcePlan.Mode -ne 'source-service'){throw ('source service mode '+$sourcePlan.Mode)}
  if(!(Test-MagarrSamePath $sourcePlan.ServiceRoot $source)){throw 'source service root lost'}
  $ownSource=Get-MagarrInstallPlan -ApplicationRoot $source -ServiceImage (Image $source) -ServiceNames @('Magarr')
  if($ownSource.Mode -ne 'source-target'){throw ('source target mode '+$ownSource.Mode)}
  $adopt=Get-MagarrInstallPlan -ApplicationRoot $elsewhere -ServiceImage (Image $packaged) -ServiceNames @('Magarr')
  if($adopt.Mode -ne 'adopt'){throw ('adopt mode '+$adopt.Mode)}
  $upgrade=Get-MagarrInstallPlan -ApplicationRoot ($packaged+'\\') -ServiceImage (Image $packaged) -ServiceNames @('Magarr')
  if($upgrade.Mode -ne 'upgrade'){throw ('upgrade mode '+$upgrade.Mode)}
  $fromCheckout=Get-MagarrLaunchRoot -ApplicationRoot $source -ServiceImage (Image $packaged) -ServiceNames @('Magarr')
  if(!(Test-MagarrSamePath $fromCheckout $packaged)){throw ('checkout launch root '+$fromCheckout)}
  $fromElsewhere=Get-MagarrLaunchRoot -ApplicationRoot $elsewhere -ServiceImage (Image $packaged) -ServiceNames @('Magarr')
  if(!(Test-MagarrSamePath $fromElsewhere $packaged)){throw ('other launch root '+$fromElsewhere)}
  $fromPackage=Get-MagarrLaunchRoot -ApplicationRoot ($packaged+'\\') -ServiceImage (Image $packaged) -ServiceNames @('Magarr')
  if(!(Test-MagarrSamePath $fromPackage $packaged)){throw ('package launch root '+$fromPackage)}
  $fromOwnedSource=Get-MagarrLaunchRoot -ApplicationRoot $source -ServiceImage (Image $source) -ServiceNames @('Magarr')
  if(!(Test-MagarrSamePath $fromOwnedSource $source)){throw ('owned source launch root '+$fromOwnedSource)}
  $fresh=Get-MagarrInstallPlan -ApplicationRoot $elsewhere -ServiceImage '' -ServiceNames @()
  if($fresh.Mode -ne 'install'){throw ('install mode '+$fresh.Mode)}
  $foreign=Get-MagarrInstallPlan -ApplicationRoot $elsewhere -ServiceImage ((Image $packaged).Replace('ServiceHost.dll','Other.dll')) -ServiceNames @('Magarr')
  if($foreign.Mode -ne 'conflict'){throw ('conflict mode '+$foreign.Mode)}
  exit 0
 `;
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{windowsHide:true});
 let errors='';
 child.stderr.on('data',chunk=>{errors+=chunk});
 child.stdout.on('data',chunk=>{errors+=chunk});
 assert.equal(await new Promise((resolve,reject)=>{child.on('exit',resolve);child.on('error',reject)}),0,errors);
});

test('Windows setup registers Add/Remove Programs and uninstall keeps the library',async()=>{
 const installer=await readFile(new URL('../distribution/Magarr.iss',import.meta.url),'utf8');
 const uninstall=await readFile(new URL('../scripts/Uninstall-Package.ps1',import.meta.url),'utf8');
 assert.match(installer,/CreateUninstallRegKey=yes/);
 assert.match(installer,/Uninstallable=yes/);
 assert.match(installer,/UninstallDisplayName=Magarr/);
 assert.match(installer,/AppSupportURL=https:\/\/magarr\.media\/wiki\/installation\.html/);
 assert.match(installer,/AppUpdatesURL=https:\/\/github\.com\/oceanmasterza\/magarr\/releases/);
 assert.match(installer,/CloseApplications=no/);
 assert.match(installer,/EnsureAddRemoveRegistration/);
 assert.match(installer,/QuietUninstallString/);
 assert.match(installer,/ForgetCheckoutUninstallRegistration/);
 assert.match(installer,/Add\/Remove Programs will not list a source checkout/);
 assert.match(installer,/will not register a second service/);
 assert.match(installer,/-ServiceOnly/);
 assert.match(installer,/-RemoveInstallDirectory/);
 assert.doesNotMatch(installer,/-RemoveData|Remove the magazine library/);
 assert.doesNotMatch(installer,/\bsc\.exe\b|\b(?:TerminateProcess|MsgBox)\(/);
 assert.match(uninstall,/Get-MagarrInstalledService/);
 assert.match(uninstall,/Uninstall will not remove a second Magarr service/);
 assert.match(uninstall,/Uninstall will not change qBittorrent/);
 assert.match(uninstall,/source checkout/);
 assert.match(uninstall,/service-node/);
 assert.doesNotMatch(uninstall,/\$RemoveData|RemoveData/);
 assert.doesNotMatch(uninstall,/Stop-Process|qbittorrent\.exe/i);
 if(process.platform!=='win32')return;
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/setup-uninstall-'));
 const app=path.join(root,'ProgramData','Magarr');
 const outside=path.join(root,'outside-library');
 const other=path.join(root,'other-root');
 const qbit=path.join(root,'qBittorrent');
 const checkout=path.join(root,'checkout');
 const shortcuts=path.join(root,'shortcuts');
 const removed=path.join(root,'removed-app');
 const quote=value=>value.replaceAll("'","''");
 async function lay(directory){
  await mkdir(path.join(directory,'.magarr-installer'),{recursive:true});
  await mkdir(path.join(directory,'library'),{recursive:true});
  await mkdir(path.join(directory,'extra-magazines'),{recursive:true});
  await mkdir(path.join(directory,'web'),{recursive:true});
  await mkdir(path.join(directory,'runtime','connection-secrets'),{recursive:true});
  await mkdir(path.join(directory,'runtime','service-node'),{recursive:true});
  await mkdir(path.join(directory,'runtime','logs'),{recursive:true});
  await mkdir(path.join(directory,'downloads','magazines'),{recursive:true});
  await mkdir(path.join(directory,'telegram-downloads'),{recursive:true});
  await writeFile(path.join(directory,'.magarr-installer','receipt.json'),'{}');
  await writeFile(path.join(directory,'library','issue.pdf'),'magazine');
  await writeFile(path.join(directory,'extra-magazines','issue.cbz'),'more-magazines');
  await writeFile(path.join(directory,'downloads','magazines','queued.pdf'),'download');
  await writeFile(path.join(directory,'telegram-downloads','channel.pdf'),'telegram');
  await writeFile(path.join(directory,'web','app.js'),'program');
  await writeFile(path.join(directory,'Start-Magarr.ps1'),'program');
  await writeFile(path.join(directory,'runtime','service-node','node.exe'),'runtime');
  await writeFile(path.join(directory,'runtime','logs','magarr.txt'),'log');
  await writeFile(path.join(directory,'runtime','settings.json'),JSON.stringify({port:8786,libraryRoot:path.join(directory,'library')}));
  await writeFile(path.join(directory,'runtime','connection-secrets','root-folders.json'),JSON.stringify({items:[{id:'root-extra',path:path.join(directory,'extra-magazines'),label:'Extra'}]}));
 }
 await lay(app);
 await lay(removed);
 await mkdir(outside,{recursive:true});
 await writeFile(path.join(outside,'keep.pdf'),'outside-magazine');
 await mkdir(path.join(qbit,'.magarr-installer'),{recursive:true});
 await writeFile(path.join(qbit,'.magarr-installer','receipt.json'),'{}');
 await writeFile(path.join(qbit,'keep.txt'),'qbit');
 await mkdir(path.join(checkout,'.git'),{recursive:true});
 await mkdir(path.join(checkout,'.magarr-installer'),{recursive:true});
 await writeFile(path.join(checkout,'.magarr-installer','receipt.json'),'{}');
 await writeFile(path.join(checkout,'keep.txt'),'checkout');
 await mkdir(other,{recursive:true});
 await mkdir(shortcuts,{recursive:true});
 const runKey='HKCU:\\Software\\MagarrUninstallTest'+path.basename(root).replace(/[^A-Za-z0-9]/g,'');
 const prepare=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',`
  $ErrorActionPreference='Stop'
  $sh=New-Object -ComObject WScript.Shell
  $owned=$sh.CreateShortcut('${quote(path.join(shortcuts,'Magarr.lnk'))}')
  $owned.TargetPath='${quote(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'))}'
  $owned.Arguments='-File "${quote(path.join(app,'scripts','Open-Magarr.ps1'))}"'
  $owned.WorkingDirectory='${quote(app)}'
  $owned.Save()
  $foreign=$sh.CreateShortcut('${quote(path.join(shortcuts,'Other.lnk'))}')
  $foreign.TargetPath=$owned.TargetPath
  $foreign.Arguments='-File "${quote(path.join(other,'scripts','Start-MagarrTray.ps1'))}"'
  $foreign.WorkingDirectory='${quote(other)}'
  $foreign.Save()
  New-Item -Path '${runKey}' -Force | Out-Null
  New-ItemProperty -LiteralPath '${runKey}' -Name Magarr -PropertyType String -Value 'powershell -File "${quote(path.join(app,'scripts','Open-Magarr.ps1'))}"' -Force | Out-Null
  New-ItemProperty -LiteralPath '${runKey}' -Name Dev -PropertyType String -Value 'powershell -File "${quote(path.join(other,'scripts','Start-MagarrTray.ps1'))}"' -Force | Out-Null
  exit 0
 `],{windowsHide:true});
 let errors='';
 prepare.stderr.on('data',chunk=>{errors+=chunk});
 prepare.stdout.on('data',chunk=>{errors+=chunk});
 assert.equal(await new Promise((resolve,reject)=>{prepare.on('exit',resolve);prepare.on('error',reject)}),0,errors);
 const run=args=>new Promise((resolve,reject)=>{
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','scripts/Uninstall-Package.ps1',...args],{windowsHide:true});
  let output='';
  child.stderr.on('data',chunk=>{output+=chunk});
  child.stdout.on('data',chunk=>{output+=chunk});
  child.on('error',reject);
  child.on('exit',code=>resolve({code,output}));
 });
 const serviceBefore=spawn(path.join(process.env.SystemRoot,'System32','sc.exe'),['query','Magarr'],{windowsHide:true});
 const serviceBeforeCode=await new Promise((resolve,reject)=>{serviceBefore.on('exit',resolve);serviceBefore.on('error',reject)});
 try{
  const serviceOnly=await run(['-ApplicationRoot',app,'-ServiceOnly','-ShortcutDirectory',shortcuts,'-StartupRegistryKey',runKey]);
  assert.equal(serviceOnly.code,0,serviceOnly.output);
  assert.equal(await readFile(path.join(app,'web','app.js'),'utf8'),'program');
  const blocked=await run(['-ApplicationRoot',checkout,'-RemoveInstallDirectory']);
  assert.notEqual(blocked.code,0,blocked.output);
  assert.equal(await readFile(path.join(checkout,'keep.txt'),'utf8'),'checkout');
  const client=await run(['-ApplicationRoot',qbit,'-RemoveInstallDirectory']);
  assert.notEqual(client.code,0,client.output);
  assert.equal(await readFile(path.join(qbit,'keep.txt'),'utf8'),'qbit');
  const kept=await run(['-ApplicationRoot',app,'-RemoveInstallDirectory','-ShortcutDirectory',shortcuts,'-StartupRegistryKey',runKey]);
  assert.equal(kept.code,0,kept.output);
  assert.match(kept.output,/Settings, databases, logs and magazines were kept/);
  assert.equal(await readFile(path.join(app,'library','issue.pdf'),'utf8'),'magazine');
  assert.equal(await readFile(path.join(app,'extra-magazines','issue.cbz'),'utf8'),'more-magazines');
  assert.equal(await readFile(path.join(app,'downloads','magazines','queued.pdf'),'utf8'),'download');
  assert.equal(await readFile(path.join(app,'telegram-downloads','channel.pdf'),'utf8'),'telegram');
  assert.equal(await readFile(path.join(app,'runtime','settings.json'),'utf8').then(value=>JSON.parse(value).port),8786);
  assert.equal(await readFile(path.join(app,'runtime','logs','magarr.txt'),'utf8'),'log');
  assert.equal(await readFile(path.join(app,'.magarr-installer','receipt.json'),'utf8'),'{}');
  assert.equal(await readFile(path.join(outside,'keep.pdf'),'utf8'),'outside-magazine');
  await assert.rejects(readFile(path.join(app,'web','app.js')));
  await assert.rejects(readFile(path.join(app,'Start-Magarr.ps1')));
  await assert.rejects(readFile(path.join(app,'runtime','service-node','node.exe')));
  await assert.rejects(readFile(path.join(shortcuts,'Magarr.lnk')));
  assert.equal(await readFile(path.join(shortcuts,'Other.lnk')).then(()=>true),true);
  const again=await run(['-ApplicationRoot',removed,'-RemoveInstallDirectory','-ShortcutDirectory',shortcuts,'-StartupRegistryKey',runKey]);
  assert.equal(again.code,0,again.output);
  assert.equal(await readFile(path.join(removed,'library','issue.pdf'),'utf8'),'magazine');
  assert.equal(await readFile(path.join(removed,'runtime','settings.json'),'utf8').then(value=>JSON.parse(value).port),8786);
  await assert.rejects(readFile(path.join(removed,'web','app.js')));
  assert.equal(await readFile(path.join(outside,'keep.pdf'),'utf8'),'outside-magazine');
  const query=spawn(path.join(process.env.SystemRoot,'System32','sc.exe'),['query','Magarr'],{windowsHide:true});
  assert.equal(await new Promise((resolve,reject)=>{query.on('exit',resolve);query.on('error',reject)}),serviceBeforeCode);
 }finally{
  const cleanup=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Remove-Item -LiteralPath '${runKey}' -Recurse -Force -ErrorAction SilentlyContinue; exit 0`],{windowsHide:true});
  await new Promise(resolve=>cleanup.on('exit',resolve));
 }
});
