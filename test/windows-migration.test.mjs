import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {windowsInputs,sourceBytes,fixedInputs,checkWindowsInventory,checkModuleGraph} from '../scripts/windows-package-policy.mjs';

const windows={skip:process.platform!=='win32'};
function powershell(command){
 const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference='Stop'; ${command}\nexit 0`],{encoding:'utf8',windowsHide:true,timeout:15000});
 assert.equal(run.status,0,run.stderr);
}
test('acceptance rejects every individual sign of an existing installation',windows,()=>{
 powershell(String.raw`
 . .\scripts\Windows-InstallState.ps1
 $clean=@{Services=@();Registrations=@();Shortcuts=@();SourceConfigured=$false;DefaultRootExists=$false;SetupOrApp=0;DownloadClients=0;Occupied=$false}
 Assert-MagarrCleanMachine $clean
 foreach($field in $clean.Keys){
   $candidate=$clean.Clone();$candidate[$field]=@(1)
   try{Assert-MagarrCleanMachine $candidate;throw ('accepted '+$field)}catch{if($_.Exception.Message -notlike 'Full acceptance refused*'){throw}}
 }
 $target='C:\Program Files\Magarr'
 $existing=@{Services=@('Magarr');Registrations=@(@{Root=$target;Uninstaller=$target+'\unins000.exe'})}
 Assert-MagarrRegistration $existing $target
 $existing.Registrations[0].Root='C:\Dev\Magarr\output\installer-acceptance-123'
 try{Assert-MagarrRegistration $existing $target;throw 'accepted wrong directory'}catch{if($_.Exception.Message -notlike 'Service and Windows registration*'){throw}}
 `);
});
test('read-only shortcut checks reject a stale link even if the uninstaller and service match',windows,()=>{
 powershell(String.raw`
 . .\scripts\Windows-InstallState.ps1
 $target='C:\Program Files\Magarr'
 $desktop=Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Magarr.lnk'
 $menu=Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Magarr\Magarr.lnk'
 $inventory=@{Shortcuts=@($desktop,$menu)}
 $fake=[pscustomobject]@{Folder=$target}
 $fake | Add-Member ScriptMethod CreateShortcut {
   param($file)
   [pscustomobject]@{WorkingDirectory=$this.Folder;Arguments=('-NoProfile -File "'+$this.Folder+'\scripts\Open-Magarr.ps1" -AlsoTray')}
 }
 function New-Object {return $fake}
 Assert-MagarrShortcuts $inventory $target
 $fake.Folder='C:\Dev\Magarr\output\installer-acceptance-123'
 try{Assert-MagarrShortcuts $inventory $target;throw 'accepted stale shortcut'}catch{if($_.Exception.Message -notlike 'A Magarr shortcut*'){throw}}
 `);
});
test('only a stopped manual Magarr virtual account with the exact destination command qualifies for handoff',windows,()=>{
 powershell(String.raw`
 . .\scripts\Background-Process.ps1
 $destination='C:\Program Files\Magarr'
 $image=Get-MagarrServiceImage $destination
 if($image -ne '"C:\Program Files\Magarr\runtime\dotnet\dotnet.exe" "C:\Program Files\Magarr\runtime\service-host\ServiceHost.dll" "C:\Program Files\Magarr" "C:\Program Files\Magarr\runtime\service-node\node.exe" "--service-name=Magarr"'){throw 'incorrectly quoted image'}
 $valid=@{Name='Magarr';State='Stopped';ProcessId=0;StartMode='Manual';StartName='NT SERVICE\Magarr';PathName=$image}
 function Get-CimInstance {return $mock}
 $mock=$valid.Clone()
 Assert-MagarrPreparedService $destination
 $invalid=@{Name='Magarr-other';State='Running';ProcessId=243;StartMode='Auto';StartName='LocalSystem';PathName=(Get-MagarrServiceImage 'C:\Dev\Magarr')}
 foreach($key in $invalid.Keys){
   $mock=$valid.Clone();$mock[$key]=$invalid[$key]
   try{Assert-MagarrPreparedService $destination;throw ('accepted '+$key)}catch{if($_.Exception.Message -notlike 'The existing Magarr service is not prepared*'){throw}}
 }
 `);
});
test('retired acceptance commands cannot invoke old services, setup or uninstallers',async()=>{
 for(const name of ['InstallService','FailedUpgrade','Uninstall']){
  const script=await readFile(new URL('../scripts/Acceptance-'+name+'.ps1',import.meta.url),'utf8');
  assert.match(script,/^throw 'Retired:/m);
  assert.doesNotMatch(script,/Invoke-|Start-Process|Start-Service|Stop-Service|&\s*\(|18787/);
 }
 const full=await readFile(new URL('../scripts/Acceptance-FullInstaller.ps1',import.meta.url),'utf8');
 assert.ok(full.indexOf('Assert-MagarrCleanMachine (')>=0&&full.indexOf('Assert-MagarrCleanMachine (')<full.indexOf('Invoke-NativeChecked $installer'));
 assert.doesNotMatch(full,/ResumeTarget|\/SERVICENAME|\/PORT/);
});
test('Windows module graph rejects missing static and dynamic dependencies without evaluating code',async()=>{
 await mkdir('output',{recursive:true});
 const base=await mkdtemp(path.resolve('output/graph-check-'));
 try{
  await mkdir(path.join(base,'src'));
  await writeFile(path.join(base,'source-manifest.json'),JSON.stringify({files:[{name:'src/app.mjs'}]}));
  await writeFile(path.join(base,'src/app.mjs'),`import 'node:path'; const label='Minimum free space after import (MiB)'; throw Error('must never execute');`);
  checkModuleGraph(base);
  for(const statement of [`import './support-review.mjs';`,`export * from '../frontend/app.js';`,`await import('./NzbDrone.Core/index.js');`]){
   await writeFile(path.join(base,'src/app.mjs'),statement);
   assert.throws(()=>checkModuleGraph(base),/Unpackaged dependency/);
  }
 }finally{await rm(base,{recursive:true,force:true})}
});
test('only approved Windows sources and the pinned parser project can be packaged',windows,async()=>{
 const inputs=[...windowsInputs(),...fixedInputs,'README.md'];
 checkWindowsInventory(inputs);
 assert.ok(inputs.includes('scripts/setup-progress.mjs'));
 for(const unwanted of ['src/support-review.mjs','test/support-review.test.mjs','scripts/support-review.mjs','frontend/app.js','src/NzbDrone.Core/file.cs','src/Sonarr.Core/file.cs','config/connections.json','runtime/api-token','assessment/private/report.json','deploy.local.json']){
  assert.ok(!inputs.includes(unwanted));
  assert.throws(()=>checkWindowsInventory([...inputs,unwanted]),/Unexpected/);
 }
 const project=String(await sourceBytes('dotnet/ArrBridge/ArrBridge.csproj'));
 assert.match(project,/runtime\/sonarr-spike\/src\/NzbDrone.Common/);
 assert.doesNotMatch(project,/\.\.\/\.\.\/src\//);
});
