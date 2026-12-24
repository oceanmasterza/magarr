import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8').replaceAll('\r\n','\n');
const helper=fileURLToPath(new URL('../scripts/Background-Process.ps1',import.meta.url));

// [service status, start mode, last exit code, user process running] -> decision.
// No service, process or registry key is read or changed: the function is pure.
const cases=[
 ['Running','Auto',0,false,'service'],
 ['StartPending','Auto',0,false,'service'],
 ['Running','Auto',0,true,'service'],
 ['Stopped','Auto',1067,true,'background'],
 ['','',0,true,'background'],
 // Sign-in can run before Windows has started the automatic service in this boot.
 ['Stopped','Auto',1077,false,'wait'],
 ['Stopped','Automatic',1077,false,'wait'],
 ['StopPending','Auto',0,false,'wait'],
 // A service that failed or was stopped stays installed; the signed-in user runs Magarr.
 ['Stopped','Auto',1067,false,'user'],
 ['Stopped','Auto',0,false,'user'],
 ['Stopped','Manual',1077,false,'user'],
 ['Stopped','Disabled',1077,false,'user'],
 ['','',0,false,'user']
];

test('a signed-in launcher never starts a second copy beside the service that owns the folder',{skip:process.platform!=='win32'},()=>{
 const rows=cases.map(c=>`(Get-MagarrUserStartDecision '${c[0]}' '${c[1]}' ${c[2]} $${c[3]})`).join(',');
 const run=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',`$ErrorActionPreference='Stop'; . '${helper.replaceAll("'","''")}'; @(${rows}) -join ','`],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(run.status,0,run.stderr);
 assert.deepEqual(run.stdout.trim().split(','),cases.map(c=>c[4]));
});

test('the background launcher follows that decision and never controls a service or kills a process',()=>{
 const source=read('scripts/Start-MagarrBackground.ps1');
 const decide=source.indexOf('Get-MagarrUserStartDecision'),launch=source.indexOf('Start-Process -FilePath $node');
 assert.ok(decide>=0&&decide<launch);
 const guard=source.slice(decide,launch);
 assert.match(guard,/if\(\$decision -eq 'service'\)\{[^}]*exit 0\}/);
 assert.match(guard,/if\(\$decision -eq 'background'\)\{[^}]*exit 0\}/);
 assert.match(guard,/still stopping\. No second copy was started/);
 assert.doesNotMatch(source,/Start-Service|Stop-Service|Restart-Service|sc\.exe|Set-Service|Stop-Process|taskkill/);
 // A copy that lost the race for the runtime lock is reported as already running, not as a failure.
 assert.match(source,/\$null=\$process\.Handle/);
 assert.match(source,/if\(\$process\.ExitCode -eq 76\)\{[^}]*exit 0\}/);
});

test('the server takes the runtime lock through the exit guard before it opens anything else',()=>{
 const source=read('scripts/start-server.mjs');
 const guard=source.indexOf("acquireInstanceLockOrExit('runtime/instance.sqlite'");
 assert.ok(guard>=0);
 assert.doesNotMatch(source,/acquireInstanceLock\(/);
 for(const later of ['applyPendingRestore(applicationRoot)','loadRuntimeConfig(applicationRoot)',"new SessionStore(","new JobStore(",'server.listen('])assert.ok(source.indexOf(later)>guard,later);
 assert.match(source,/mode:process\.env\.MAGARR_SERVICE==='1'\?'service':'user'/);
});

test('a service restart is refused while the signed-in user process owns the folder',()=>{
 const source=read('scripts/Restart-MagarrService.ps1');
 const guard=source.indexOf('if(Get-MagarrBackgroundProcess $applicationRoot){throw');
 assert.ok(guard>=0);
 assert.ok(guard<source.indexOf('Stop-Service')&&guard<source.indexOf('Start-Service'));
});

test('the tray and the shortcut do not start a user copy while the service is running or starting',()=>{
 const open=read('scripts/Open-Magarr.ps1');
 const needed=open.slice(open.indexOf('function Start-MagarrIfNeeded'),open.indexOf('try {',open.indexOf('function Start-MagarrIfNeeded')+400));
 assert.ok(needed.indexOf("$service.Status -eq 'Running'")<needed.indexOf('Start-UserMagarr'));
 const tray=read('scripts/Start-MagarrTray.ps1');
 const launch=tray.slice(tray.indexOf('Never register or start a Windows service from tray launch'),tray.indexOf('[System.Windows.Forms.Application]::Run'));
 assert.ok(launch.indexOf("$installed.Status -eq 'Running' -or $installed.Status -eq 'StartPending'")<launch.indexOf("Invoke-MagarrControl 'Start-MagarrBackground.ps1'"));
 // Both hand the stopped-service case to Start-MagarrBackground.ps1, which waits for a pending automatic start.
 assert.match(open,/Start-MagarrBackground\.ps1/);
});

test('the installer creates one owner: the service or the Startup shortcut, never both',()=>{
 const installer=read('distribution/Magarr.iss');
 // The entries of the [Icons] and [InstallDelete] sections that touch the Startup folder.
 const startup=installer.split(/\r?\n/).filter(line=>/^(?:Name|Type): /.test(line)&&line.includes('{commonstartup}'));
 assert.equal(startup.length,3);
 assert.match(startup[0],/^Name: "\{commonstartup\}\\Magarr";.*Start-MagarrTray\.ps1.*; Tasks: not nostartup; Check: not ServiceOwnsMagarr$/);
 assert.match(startup[1],/^Type: files; Name: "\{commonstartup\}\\Magarr\.lnk"; Check: ServiceOwnsMagarr$/);
 // "Do not start automatically" removes the entry an earlier Setup made.
 assert.match(startup[2],/^Type: files; Name: "\{commonstartup\}\\Magarr\.lnk"; Tasks: nostartup$/);
 // Sonarr's three ways to start. One is chosen, and a registered service leaves only the first.
 const tasks=installer.slice(installer.indexOf('[Tasks]'),installer.indexOf('[Icons]')).split(/\r?\n/).filter(line=>line.includes('GroupDescription: "Start automatically"'));
 assert.deepEqual(tasks.map(line=>/^Name: "([a-z]+)"/.exec(line)[1]),['service','startupshortcut','nostartup']);
 assert.ok(tasks.every(line=>/Flags: exclusive/.test(line)));
 assert.deepEqual(tasks.map(line=>/Check: not MagarrServiceRegistered$/.test(line)),[false,true,true]);
 // An upgrade keeps how the installation starts now unless the person chooses otherwise.
 assert.match(installer,/if CurPageID = wpSelectTasks then ApplyInstalledStartChoice;/);
 assert.match(installer,/UsePreviousTasks=no/);
 assert.ok(installer.indexOf('[InstallDelete]')>installer.indexOf('[Icons]')&&installer.indexOf('[InstallDelete]')<installer.indexOf('[Run]'));
 const owns=installer.slice(installer.indexOf('function ServiceOwnsMagarr: Boolean;'),installer.indexOf('function ShouldOpenMagarr'));
 assert.match(owns,/WizardIsTaskSelected\('service'\) or\s+RegKeyExists\(HKLM, 'SYSTEM\\CurrentControlSet\\Services\\Magarr'\)/);
 // No other entry starts Magarr at sign-in, and Setup still registers no second service.
 assert.doesNotMatch(installer,/\{userstartup\}|CurrentVersion\\Run\b/);
 assert.doesNotMatch(installer,/\bsc\.exe\b/);
});

test('the service host reports a deliberate child exit as a stop, not a crash',()=>{
 const host=read('dotnet/ServiceHost/Program.cs');
 assert.match(host,/OwnedExitCode = 76/);
 assert.match(host,/if \(exited\.ExitCode is 0 or OwnedExitCode\) \{ StopOnPurpose\(exited\.ExitCode\); return; \}/);
 const stop=host.slice(host.indexOf('private void StopOnPurpose'),host.indexOf('private void StopOwnChild'));
 assert.match(stop,/stopping = true;/);assert.match(stop,/ExitCode = 0;\s+Stop\(\);/);
 assert.doesNotMatch(stop.replace(/if \(verifying\)[^\n]*/,''),/Environment\.Exit/);
 // During startup the failure is reported by OnStart with a reason, never by killing the host.
 assert.ok(host.indexOf('if (starting) return;')<host.indexOf('Environment.Exit(1); return; }'));
 assert.match(host,/ExitCode = AlreadyRunningError;/);assert.match(host,/AlreadyRunningError = 1056/);
 assert.doesNotMatch(host,/taskkill|Stop-Process/i);
});

test('an upgrade names itself as the lock owner and does not snapshot a runtime that is in use',async t=>{
 const {acquireInstanceLock}=await import('../src/instance-lock.mjs');
 const {mkdtemp,mkdir,rm,readdir}=await import('node:fs/promises');
 const os=await import('node:os'),path=await import('node:path');
 assert.match(read('scripts/upgrade-state.mjs'),/acquireInstanceLock\(path\.join\(runtime,'instance\.sqlite'\),\{owner:\{mode:'upgrade'\}\}\)/);
 const target=await mkdtemp(path.join(os.tmpdir(),'magarr-upgrade-'));
 t.after(()=>rm(target,{recursive:true,force:true,maxRetries:10,retryDelay:200}));
 await mkdir(path.join(target,'runtime'));await mkdir(path.join(target,'.magarr-installer'));
 const script=fileURLToPath(new URL('../scripts/upgrade-state.mjs',import.meta.url));
 const release=acquireInstanceLock(path.join(target,'runtime','instance.sqlite'),{owner:{mode:'service'}});
 const busy=spawnSync(process.execPath,[script,'backup',target],{encoding:'utf8',windowsHide:true,timeout:30000});
 release();
 assert.notEqual(busy.status,0);
 assert.match(busy.stderr,new RegExp('Another Magarr instance owns this runtime \\(PID '+process.pid+', service, '));
 assert.deepEqual(await readdir(path.join(target,'.magarr-installer')),[]);
 const free=spawnSync(process.execPath,[script,'backup',target],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(free.status,0,free.stderr);
 assert.match(free.stdout,/No application databases yet/);
 assert.equal((await readdir(path.join(target,'runtime'))).includes('instance.sqlite.owner.json'),false);
});

test('the service host starts on the last saved settings when the settings file is damaged',()=>{
 const host=read('dotnet/ServiceHost/Program.cs'),settings=host.slice(host.indexOf('private void ReadSettings'),host.indexOf('private void LaunchChild'));
 assert.match(settings,/catch \(Exception e\) when \(e is JsonException or IOException or UnauthorizedAccessException\) \{ text = RestoredSettings\(\); \}/);
 assert.match(settings,/read-startup-config\.mjs/);
 // The log is open before the settings are read, so the restore is on record.
 assert.ok(host.indexOf('log = new StreamWriter')<host.indexOf('ReadSettings();'));
 // A slow first start is given two minutes before the service reports a failure.
 assert.match(host,/RequestAdditionalTime\(150000\)/);assert.match(host,/TimeSpan\.FromSeconds\(120\)/);
});

test('the installer build makes the service host from the current source before the payload takes it',()=>{
 const build=read('scripts/Build-WindowsInstaller.ps1');
 const host=build.indexOf("Build-ServiceHost.ps1') -OutputDirectory (Join-Path $root 'runtime\\service-host-installer-stage')"),payload=build.indexOf("'build-windows-payload.mjs') $SourceCandidate");
 assert.ok(host>0&&host<payload);
});
