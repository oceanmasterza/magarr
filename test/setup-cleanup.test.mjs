import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,writeFile,readFile,readdir,stat,utimes,symlink,rm} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installSourcePackage,rollbackPackage,pruneInstallerState} from '../src/package-install.mjs';

const windows={skip:process.platform!=='win32'};
const moduleUrl=pathToFileURL(fileURLToPath(new URL('../src/package-install.mjs',import.meta.url))).href;
const cli=fileURLToPath(new URL('../scripts/install-package.mjs',import.meta.url));
async function fixture(){await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/setup cleanup '));return {root,target:path.join(root,'installed app'),state:path.join(root,'installed app','.magarr-installer')};}
async function packageAt(folder,files){
 await mkdir(folder,{recursive:true});const manifest={schemaVersion:1,type:'windows-package-candidate',files:[]};
 for(const [name,text]of Object.entries(files)){await mkdir(path.dirname(path.join(folder,name)),{recursive:true});await writeFile(path.join(folder,name),text);manifest.files.push({name,sha256:createHash('sha256').update(text).digest('hex')});}
 await writeFile(path.join(folder,'source-manifest.json'),JSON.stringify(manifest));return folder;
}
const text=file=>readFile(file,'utf8');
const names=async folder=>(await readdir(folder)).sort();
const run=(args,options={})=>new Promise((resolve,reject)=>{const child=spawn(process.execPath,args,{windowsHide:true,...options});let out='',err='';child.stdout.on('data',data=>out+=data);child.stderr.on('data',data=>err+=data);child.on('error',reject);child.on('close',code=>resolve({code,out,err}));});

test('an upgrade copies only the files that changed and removes what the new package no longer has',async()=>{
 const {root,target,state}=await fixture();
 const first=await packageAt(path.join(root,'one'),{'src/main.mjs':'one','src/same.mjs':'same','data/title-database.sqlite':'eleven megabytes','data/old/deep/list.json':'old','web/edited.css':'packaged','runtime/dotnet/dotnet.exe':'runtime'});
 const second=await packageAt(path.join(root,'two'),{'src/main.mjs':'two','src/same.mjs':'same','src/new.mjs':'new','runtime/dotnet/dotnet.exe':'runtime'});
 await installSourcePackage({source:first,target});
 await writeFile(path.join(target,'web/edited.css'),'changed by the user');
 await mkdir(path.join(target,'data/mine'));await writeFile(path.join(target,'data/mine/notes.txt'),'not from Setup');
 const untouched=(await stat(path.join(target,'runtime/dotnet/dotnet.exe'))).mtimeMs;
 const result=await installSourcePackage({source:second,target});
 assert.deepEqual([result.upgraded,result.replaced,result.removed,result.unchanged,result.retained],[true,2,2,2,['web/edited.css']]);
 assert.equal(await text(path.join(target,'src/main.mjs')),'two');assert.equal(await text(path.join(target,'src/new.mjs')),'new');
 assert.equal((await stat(path.join(target,'runtime/dotnet/dotnet.exe'))).mtimeMs,untouched);
 // The database and the folder that only held packaged files are gone; the user's own files are not.
 assert.equal(existsSync(path.join(target,'data/title-database.sqlite')),false);assert.equal(existsSync(path.join(target,'data/old')),false);
 assert.equal(await text(path.join(target,'data/mine/notes.txt')),'not from Setup');assert.equal(await text(path.join(target,'web/edited.css')),'changed by the user');
 // Only what was replaced or removed has a copy.
 assert.deepEqual(await names(path.join(result.transaction,'before')),['data','src']);
 assert.deepEqual(await names(path.join(result.transaction,'before/src')),['main.mjs']);
 assert.equal((await rollbackPackage(target,path.basename(result.transaction))).rolledBack,true);
 assert.equal(await text(path.join(target,'src/main.mjs')),'one');assert.equal(existsSync(path.join(target,'src/new.mjs')),false);
 assert.equal(await text(path.join(target,'data/title-database.sqlite')),'eleven megabytes');assert.equal(await text(path.join(target,'data/old/deep/list.json')),'old');
 assert.equal(await text(path.join(target,'web/edited.css')),'changed by the user');
 assert.equal(JSON.parse(await text(path.join(state,'receipt.json'))).files.length,6);
});

test('after the new version has started, only the last record and the newest database snapshot remain',async()=>{
 const {root,target,state}=await fixture();
 await installSourcePackage({source:await packageAt(path.join(root,'one'),{'src/main.mjs':'one','data/title-database.sqlite':'database'}),target});
 const kept=[];
 for(const version of ['two','three']){const result=await installSourcePackage({source:await packageAt(path.join(root,version),{'src/main.mjs':version}),target});await writeFile(path.join(state,'last-install.json'),JSON.stringify(result));kept.push(path.basename(result.transaction));}
 const backups=['state-backup-'+randomUUID(),'state-backup-'+randomUUID()],restore='state-restore-'+randomUUID(),oldFailed='failed-state-'+randomUUID(),newFailed='failed-state-'+randomUUID();
 for(const name of [...backups,restore,oldFailed,newFailed]){await mkdir(path.join(state,name));await writeFile(path.join(state,name,'magarr.sqlite'),'x'.repeat(100));}
 await writeFile(path.join(state,'last-state-backup.json'),JSON.stringify({name:backups[1]}));
 const now=Date.now();await utimes(path.join(state,oldFailed),new Date(now-31*86400000),new Date(now-31*86400000));
 for(let hour=10;hour<24;hour++)await writeFile(path.join(state,`setup-202612${hour}000000.log`),'log');
 await writeFile(path.join(state,'receipt-'+randomUUID()+'.json'),'{}');
 await writeFile(path.join(state,'unins000.dat'),'not ours to judge');await mkdir(path.join(state,'my notes'));
 for(const file of ['runtime/settings.json','runtime/magarr.sqlite','library/issue.pdf']){await mkdir(path.dirname(path.join(target,file)),{recursive:true});await writeFile(path.join(target,file),'kept '+file);}
 const result=await pruneInstallerState(target,{now});
 assert.equal(result.pruned,true);assert.ok(result.freedBytes>0);
 const left=await names(state);
 assert.deepEqual(left.filter(name=>name.startsWith('transaction-')),[kept[1]]);
 assert.deepEqual(await names(path.join(state,kept[1])),['result.json']);
 // A Setup that has been tidied up cannot be undone, and says so.
 await assert.rejects(rollbackPackage(target,kept[1]),/That Setup finished and its copies of the previous files were removed\. It cannot be undone\./);
 assert.deepEqual(left.filter(name=>name.startsWith('state-')),[backups[1]]);
 assert.deepEqual(left.filter(name=>name.startsWith('failed-state-')),[newFailed]);
 assert.deepEqual(left.filter(name=>name.startsWith('setup-')),Array.from({length:10},(_,index)=>`setup-202612${index+14}000000.log`));
 assert.deepEqual(left.filter(name=>!/^(?:transaction|state|failed-state|setup)-/.test(name)),['last-install.json','last-state-backup.json','my notes','receipt.json','unins000.dat']);
 // No copy of the removed database is left anywhere in the folder.
 const everything=await readdir(target,{recursive:true});assert.equal(everything.some(name=>name.includes('title-database')),false);
 for(const file of ['runtime/settings.json','runtime/magarr.sqlite','library/issue.pdf'])assert.equal(await text(path.join(target,file)),'kept '+file);
 assert.equal(await text(path.join(target,'src/main.mjs')),'three');
 // A transaction that was undone keeps its copies: only an installed one is trimmed.
 const failed=await installSourcePackage({source:await packageAt(path.join(root,'four'),{'src/main.mjs':'four'}),target});
 await writeFile(path.join(state,'last-install.json'),JSON.stringify(failed));await rollbackPackage(target,path.basename(failed.transaction));
 await pruneInstallerState(target);assert.equal(await text(path.join(failed.transaction,'before/src/main.mjs')),'three');
});

test('a Setup that was ended half-way does not block the next one',async()=>{
 const {root,target,state}=await fixture();
 const source=await packageAt(path.join(root,'one'),{'src/a.mjs':'a','src/b.mjs':'b','src/c.mjs':'c','web/app.js':'app'});
 const killed=await run(['--input-type=module','-e',`import {installSourcePackage} from ${JSON.stringify(moduleUrl)};let count=0;await installSourcePackage({source:${JSON.stringify(source)},target:${JSON.stringify(target)},afterWrite:()=>{if(++count===2)process.exit(9);}});`]);
 assert.equal(killed.code,9,killed.err);
 assert.equal(existsSync(path.join(state,'lock')),true);assert.equal(existsSync(path.join(state,'receipt.json')),false);
 assert.equal(existsSync(path.join(target,'src/a.mjs')),true);assert.equal(existsSync(path.join(target,'web/app.js')),false);
 const stray=path.join(target,'src','c.mjs.install-'+randomUUID());await writeFile(stray,'half a file');
 // A file nobody packaged is still refused, and nothing is changed for it.
 await writeFile(path.join(target,'src/c.mjs'),'somebody else');
 await assert.rejects(installSourcePackage({source,target}),/Existing or modified application file retained: src\/c\.mjs/);
 await rm(path.join(target,'src/c.mjs'));
 // A different version finishes the job: files of the first attempt that it does not ship are removed.
 const next=await packageAt(path.join(root,'two'),{'src/a.mjs':'a','src/b.mjs':'b2','web/app.js':'app'});
 const result=await installSourcePackage({source:next,target});
 assert.deepEqual([result.upgraded,result.unchanged],[false,1]);
 assert.equal(await text(path.join(target,'src/b.mjs')),'b2');assert.equal(existsSync(stray),false);assert.equal(existsSync(path.join(state,'lock')),false);
 assert.deepEqual((await names(state)).filter(name=>name.startsWith('transaction-')),[path.basename(result.transaction)]);
 assert.deepEqual(await names(path.join(target,'src')),['a.mjs','b.mjs']);
});

test('the Setup lock tells a running Setup from one that died',async()=>{
 const {root,target,state}=await fixture();
 const source=await packageAt(path.join(root,'one'),{'src/main.mjs':'one'});
 await installSourcePackage({source,target});
 const lock=path.join(state,'lock'),next=await packageAt(path.join(root,'two'),{'src/main.mjs':'two'});
 // This process is alive, so it counts as a Setup that still runs.
 await writeFile(lock,JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));
 await assert.rejects(installSourcePackage({source:next,target}),/Another Magarr Setup is working in this folder/);
 await assert.rejects(pruneInstallerState(target),{code:'MAGARR_SETUP_BUSY'});
 assert.equal(await text(path.join(target,'src/main.mjs')),'one');
 // The empty lock of an older Setup: recent means running, older than any Setup run means dead.
 await writeFile(lock,'');await assert.rejects(installSourcePackage({source:next,target}),/Another Magarr Setup/);
 const longAgo=new Date(Date.now()-46*60000);await utimes(lock,longAgo,longAgo);
 assert.equal((await installSourcePackage({source:next,target})).upgraded,true);assert.equal(existsSync(lock),false);
 // A process that no longer exists.
 const gone=spawn(process.execPath,['-e',''],{windowsHide:true});await once(gone,'exit');
 await writeFile(lock,JSON.stringify({pid:gone.pid,startedAt:new Date().toISOString()}));
 assert.equal((await installSourcePackage({source,target})).upgraded,true);assert.equal(await text(path.join(target,'src/main.mjs')),'one');
 // A lock from before this PC was started.
 await writeFile(lock,JSON.stringify({pid:process.pid,startedAt:'2020-01-01T00:00:00.000Z'}));
 assert.equal((await pruneInstallerState(target)).pruned,true);
});

test('a file that another program holds open is named, and the old version stays whole',windows,async()=>{
 const {root,target}=await fixture();
 await installSourcePackage({source:await packageAt(path.join(root,'one'),{'src/a.mjs':'a1','src/held.mjs':'held1','src/z.mjs':'z1'}),target});
 const next=await packageAt(path.join(root,'two'),{'src/a.mjs':'a2','src/held.mjs':'held2','src/z.mjs':'z2'});
 const held=path.join(target,'src/held.mjs'),ready=path.join(root,'ready'),release=path.join(root,'release'),quote=value=>"'"+value.replaceAll("'","''")+"'";
 const locker=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',`$fs=[IO.File]::Open(${quote(held)},[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);Set-Content -LiteralPath ${quote(ready)} -Value 1;while(!(Test-Path -LiteralPath ${quote(release)})){Start-Sleep -Milliseconds 20};$fs.Dispose()`],{windowsHide:true});
 try{
  for(let waited=0;!existsSync(ready);waited+=20){if(waited>20000)throw Error('The file was not opened');await new Promise(resolve=>setTimeout(resolve,20));}
  await assert.rejects(installSourcePackage({source:next,target,retry:{attempts:3,delayMs:30}}),error=>error.code==='MAGARR_FILE_IN_USE'&&/Setup could not replace src\/held\.mjs because another program has it open/.test(error.message));
  for(const [name,value]of [['a','a1'],['held','held1'],['z','z1']])assert.equal(await text(path.join(target,`src/${name}.mjs`)),value);
  assert.deepEqual(await names(path.join(target,'src')),['a.mjs','held.mjs','z.mjs']);
  // Antivirus lets go after a moment: the same Setup run then succeeds.
  setTimeout(()=>writeFile(release,'1'),300);
  assert.equal((await installSourcePackage({source:next,target,retry:{attempts:200,delayMs:50}})).replaced,3);
  assert.equal(await text(held),'held2');
 }finally{await writeFile(release,'1');if(locker.exitCode===null)await once(locker,'exit');}
});

test('Setup stops before it changes anything when the disk is too full',async()=>{
 const {root,target,state}=await fixture();
 await installSourcePackage({source:await packageAt(path.join(root,'one'),{'src/main.mjs':'one'}),target});
 const next=await packageAt(path.join(root,'two'),{'src/main.mjs':'two'});
 await assert.rejects(installSourcePackage({source:next,target,freeBytes:async()=>1048576}),error=>error.code==='MAGARR_DISK_FULL'&&/Not enough free disk space on drive \w:\. Setup needs 17 MB; 1 MB is free\./.test(error.message));
 assert.equal(await text(path.join(target,'src/main.mjs')),'one');
 assert.deepEqual((await names(state)).filter(name=>name==='lock'||name.startsWith('transaction-')).length,1);
 // A disk that cannot say how much is free does not stop Setup.
 assert.equal((await installSourcePackage({source:next,target,freeBytes:async()=>null})).replaced,1);
});

test('the package may be unpacked behind a link, the installation folder may not',windows,async()=>{
 const {root,target}=await fixture();
 const real=path.join(root,'real temp'),linked=path.join(root,'linked temp');await mkdir(real);await symlink(real,linked,'junction');
 await packageAt(path.join(real,'package'),{'src/main.mjs':'one'});
 assert.equal((await installSourcePackage({source:path.join(linked,'package'),target})).installed,true);
 const elsewhere=path.join(root,'elsewhere'),door=path.join(root,'door');await mkdir(elsewhere);await symlink(elsewhere,door,'junction');
 await assert.rejects(installSourcePackage({source:path.join(linked,'package'),target:path.join(door,'app')}),error=>error.message.startsWith('Linked installation paths are not allowed: ')&&error.message.includes(door+' is a link'));
 assert.deepEqual(await names(elsewhere),[]);
});

test('the command Setup runs reports one plain line, not a stack trace',async()=>{
 const {root,target}=await fixture();
 const source=await packageAt(path.join(root,'one'),{'src/main.mjs':'one'});
 await writeFile(path.join(source,'src/main.mjs'),'damaged');
 const failed=await run([cli,'install',source,target]);
 assert.equal(failed.code,1);assert.equal(failed.err.trim(),'Package checksum mismatch: src/main.mjs');assert.equal(failed.out,'');
 await writeFile(path.join(source,'src/main.mjs'),'one');
 const installed=await run([cli,'install',source,target]);assert.equal(installed.code,0,installed.err);
 const pruned=await run([cli,'prune',target]);assert.equal(pruned.code,0,pruned.err);assert.equal(JSON.parse(pruned.out).pruned,true);
 assert.deepEqual(await names(path.join(JSON.parse(installed.out).transaction)),['result.json']);
 assert.equal((await run([cli,'prune'])).code,1);
});

test('Setup reports the two passes that read files before it copies any',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/setup check ')),source=path.join(root,'package'),target=path.join(root,'app');
 try{
  const files={'src/a.mjs':'a','src/b.mjs':'b','web/c.js':'c'},manifest={schemaVersion:1,type:'windows-package-candidate',files:[]};
  for(const [name,body]of Object.entries(files)){await mkdir(path.dirname(path.join(source,name)),{recursive:true});await writeFile(path.join(source,name),body);manifest.files.push({name,sha256:createHash('sha256').update(body).digest('hex')});}
  await writeFile(path.join(source,'source-manifest.json'),JSON.stringify(manifest));
  const seen=[];
  await installSourcePackage({source,target,onCheck:(step,done,all)=>{seen.push(step+' '+done+'/'+all);},afterWrite:name=>{seen.push('copy '+name);}});
  assert.deepEqual(seen,['package 1/3','package 2/3','package 3/3','installed 1/3','installed 2/3','installed 3/3','copy src/a.mjs','copy src/b.mjs','copy web/c.js']);
  const script=await readFile(cli,'utf8');
  assert.match(script,/writeProgress\('package',done,all,`Checking the installer files \(\$\{pct\}%\)\.\.\.`\)/);
  assert.match(script,/writeProgress\('compare',done,all,`Comparing with the installed files \(\$\{pct\}%\)\.\.\.`\)/);
 }finally{await rm(root,{recursive:true,force:true});}
});
