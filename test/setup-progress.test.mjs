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
  if((Get-MagarrListenerOwner $root 8787) -ne 200){throw 'owned listener rejected'}
  $parent=101
  if(Get-MagarrListenerOwner $root 8787){throw 'unrelated process accepted'}
  $image=$image.Replace(' "C:\\Magarr Windows test" ',' "C:\\Other" ')
  if(Get-MagarrInstalledService $root){throw 'foreign application accepted'}
  try{Assert-MagarrInstallTarget $root Magarr 8787;throw 'missing conflict'}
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
 await writeFile(path.join(source,'runtime','settings.json'),'{"port":8787}');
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
