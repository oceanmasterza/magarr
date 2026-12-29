import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,readdir,rename,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {inPrivateFolder,privateJson,writeFileAtomic} from '../src/private-json.mjs';

const folder=async t=>{const root=await mkdtemp(path.join(tmpdir(),'magarr-private-'));t.after(()=>rm(root,{recursive:true,force:true}));return root;};

test('a settings file held open for a moment by a virus scanner is still replaced',{skip:process.platform!=='win32'},async t=>{
 const root=await folder(t),file=path.join(root,'settings.json');await writeFile(file,'old');let calls=0;
 const renameFile=async(...args)=>{if(++calls<4)throw Object.assign(Error('held'),{code:calls%2?'EPERM':'EBUSY'});return rename(...args);};
 await writeFileAtomic(file,'new',{renameFile});
 assert.equal(await readFile(file,'utf8'),'new');assert.equal(calls,4);assert.deepEqual(await readdir(root),['settings.json']);
});
test('a write that cannot finish keeps the previous file and leaves no temporary copy',async t=>{
 const root=await folder(t),file=path.join(root,'settings.json');await writeFile(file,'old');
 await assert.rejects(writeFileAtomic(file,'new',{renameFile:async()=>{throw Object.assign(Error('full'),{code:'ENOSPC'});}}),{code:'ENOSPC'});
 assert.equal(await readFile(file,'utf8'),'old');assert.deepEqual(await readdir(root),['settings.json']);
});
test('a damaged file of an optional feature is kept aside and reported, not fatal and not discarded',async t=>{
 const root=await folder(t),directory=path.join(root,'runtime/connection-secrets'),lines=[];await mkdir(directory,{recursive:true});
 await writeFile(path.join(directory,'import-lists.json'),'{"revision":3,"items":[{"url":"https://secret.example/k');
 assert.equal(await privateJson(root,'import-lists.json',{log:line=>lines.push(line)}).read(),undefined);
 const names=await readdir(directory);assert.equal(names.length,1);assert.match(names[0],/^import-lists\.json\.damaged-\d+$/);
 assert.match(await readFile(path.join(directory,names[0]),'utf8'),/secret\.example/);
 assert.equal(lines.length,1);assert.match(lines[0],/import-lists\.json/);assert.doesNotMatch(lines[0],/secret/);
});
test('damaged settings that decide where files or traffic go stop the start and name the file',async t=>{
 const root=await folder(t),directory=path.join(root,'runtime/connection-secrets');await mkdir(directory,{recursive:true});
 for(const name of ['root-folders.json','download-clients.json','proxy.json']){
  await writeFile(path.join(directory,name),'\0\0\0');await assert.rejects(privateJson(root,name).read(),error=>error.message.includes(name));
  assert.equal(await readFile(path.join(directory,name),'utf8'),'\0\0\0');
 }
});

test('the private folder is checked again only after something else touched it',{skip:process.platform!=='win32'},async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-private-')),directory=path.join(root,'runtime/connection-secrets');t.after(()=>rm(root,{recursive:true,force:true}));
 let checks=0;const run=async()=>{checks++;},save=(name='a.json')=>inPrivateFolder(root,folder=>writeFileAtomic(path.join(folder,name),'{}'),{run});
 await save();assert.equal(checks,1);await save();await Promise.all([save('b.json'),save('c.json'),save('d.json')]);assert.equal(checks,1,'our own writes');
 execFileSync('icacls',[directory,'/grant','*S-1-1-0:(OI)(CI)R'],{windowsHide:true});await save();assert.equal(checks,2,'changed permissions');
 await new Promise(resolve=>setTimeout(resolve,50));await writeFile(path.join(directory,'other.txt'),'');await save();assert.equal(checks,3,'a file from elsewhere');
 await rm(directory,{recursive:true});await save();assert.equal(checks,4,'a new folder');
});

test('nothing is written to a private folder that could not be protected, and the next save checks again',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-private-'));t.after(()=>rm(root,{recursive:true,force:true}));
 let checks=0,refuse=true,written=0;const save=()=>inPrivateFolder(root,()=>{written++;},{platform:'win32',run:async()=>{checks++;if(refuse)throw Error('refused');}});
 await assert.rejects(save(),/refused/);await assert.rejects(save(),/refused/);assert.deepEqual([checks,written],[2,0]);
 refuse=false;await save();await save();assert.deepEqual([checks,written],[3,2]);
 await assert.rejects(inPrivateFolder(root,()=>{throw Error('disk full');},{platform:'win32'}),/disk full/);await save();assert.equal(written,3);
});

test('a protection step stopped for taking too long is tried once more with more time',async()=>{
 const {patientExecFile}=await import('../src/private-json.mjs');
 const seen=[],slow=Object.assign(Error('Command failed'),{killed:true,signal:'SIGTERM'});
 const answer=await patientExecFile('powershell.exe',['-File','x.ps1'],{windowsHide:true,run:async(file,args,options)=>{seen.push(options.timeout);if(seen.length===1)throw slow;return {stdout:'done'};}});
 assert.deepEqual(seen,[60000,180000]);assert.equal(answer.stdout,'done');
 await assert.rejects(patientExecFile('powershell.exe',[],{run:async()=>{throw slow;}}),/Command failed/,'still too slow the second time');
 let runs=0;
 await assert.rejects(patientExecFile('powershell.exe',[],{run:async()=>{runs++;throw Object.assign(Error('exit 1'),{code:1});}}),/exit 1/);
 assert.equal(runs,1,'a script that failed by itself is not run again');
});
