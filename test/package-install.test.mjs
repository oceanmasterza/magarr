import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,access,symlink} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {installSourcePackage,uninstallSourcePackage,rollbackPackage} from '../src/package-install.mjs';
async function fixture(){await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/package install '));return {root,target:path.join(root,'installed app'),source:path.join(root,'source')};}
async function sourceAt(source,files){await mkdir(source,{recursive:true});const manifest={schemaVersion:1,type:'public-source-candidate',files:[]};for(const [name,text]of Object.entries(files)){await mkdir(path.dirname(path.join(source,name)),{recursive:true});await writeFile(path.join(source,name),text);manifest.files.push({name,sha256:createHash('sha256').update(text).digest('hex')});}await writeFile(path.join(source,'source-manifest.json'),JSON.stringify(manifest));return manifest;}
test('source install, upgrade, rollback and uninstall preserve credentials and originals',async()=>{
 const {root,source,target}=await fixture();await sourceAt(source,{'src/main.mjs':'first','web/old.css':'old'});
 assert.equal((await installSourcePackage({source,target})).upgraded,false);
 const protectedFiles=['runtime/api-token','runtime/settings.json','runtime/telegram/session','downloads/magazines/original.pdf','library/issue.pdf','telegram-downloads/document.pdf'];
 for(const name of protectedFiles){await mkdir(path.dirname(path.join(target,name)),{recursive:true});await writeFile(path.join(target,name),'preserved '+name);}
 const second=path.join(root,'second');await sourceAt(second,{'src/main.mjs':'second','web/new.css':'new'});
 await assert.rejects(installSourcePackage({source:second,target,afterWrite:()=>{throw Error('simulated write failure');}}),/simulated/);
 assert.equal(await readFile(path.join(target,'src/main.mjs'),'utf8'),'first');assert.equal(await readFile(path.join(target,'web/old.css'),'utf8'),'old');
 assert.equal((await installSourcePackage({source:second,target})).upgraded,true);await assert.rejects(access(path.join(target,'web/old.css')));
 await writeFile(path.join(target,'web/new.css'),'local modification');
 const result=await uninstallSourcePackage(target);assert.deepEqual(result.retained,['web/new.css']);await assert.rejects(access(path.join(target,'src/main.mjs')));
 for(const name of protectedFiles)assert.equal(await readFile(path.join(target,name),'utf8'),'preserved '+name);
});
test('installer refuses unsafe paths, corrupt payloads and unmanaged file collisions',async()=>{
 const {source,target}=await fixture();const manifest=await sourceAt(source,{'src/main.mjs':'good'});
 await writeFile(path.join(source,'src/main.mjs'),'corrupt');await assert.rejects(installSourcePackage({source,target}),/checksum/);
 for(const name of ['../outside','runtime/api-token','library/issue.pdf','src/AUX.txt','src/a:stream','src/a.','src\\bad']){await writeFile(path.join(source,'source-manifest.json'),JSON.stringify({...manifest,files:[{...manifest.files[0],name}]}));await assert.rejects(installSourcePackage({source,target}),/path|allowlist/i);}
 await sourceAt(source,{'src/main.mjs':'good'});await mkdir(path.join(target,'src'),{recursive:true});await writeFile(path.join(target,'src/main.mjs'),'unmanaged');await assert.rejects(installSourcePackage({source,target}),/retained/);assert.equal(await readFile(path.join(target,'src/main.mjs'),'utf8'),'unmanaged');
});
test('upgrade replaces a modified packaged script and preserves user data',async()=>{
 const {root,source,target}=await fixture();
 await sourceAt(source,{'scripts/Background-Process.ps1':'packaged-v1','src/main.mjs':'app'});
 await installSourcePackage({source,target});
 await writeFile(path.join(target,'scripts/Background-Process.ps1'),'local edit of packaged script');
 const protectedFiles=['runtime/settings.json','runtime/api-token','library/issue.pdf','downloads/magazines/original.pdf'];
 for(const name of protectedFiles){await mkdir(path.dirname(path.join(target,name)),{recursive:true});await writeFile(path.join(target,name),'preserved '+name);}
 const second=path.join(root,'second');
 await sourceAt(second,{'scripts/Background-Process.ps1':'packaged-v2','src/main.mjs':'app'});
 const upgraded=await installSourcePackage({source:second,target});
 assert.equal(upgraded.upgraded,true);
 assert.equal(await readFile(path.join(target,'scripts/Background-Process.ps1'),'utf8'),'packaged-v2');
 for(const name of protectedFiles)assert.equal(await readFile(path.join(target,name),'utf8'),'preserved '+name);
 const rolled=await rollbackPackage(target,path.basename(upgraded.transaction));
 assert.equal(rolled.rolledBack,true);
 assert.equal(await readFile(path.join(target,'scripts/Background-Process.ps1'),'utf8'),'local edit of packaged script');
 for(const name of protectedFiles)assert.equal(await readFile(path.join(target,name),'utf8'),'preserved '+name);
 const replaced=await installSourcePackage({source:second,target});
 await writeFile(path.join(replaced.transaction,'before/scripts/Background-Process.ps1'),'tampered');
 await assert.rejects(rollbackPackage(target,path.basename(replaced.transaction)),/checksum/);
 assert.equal(await readFile(path.join(target,'scripts/Background-Process.ps1'),'utf8'),'packaged-v2');
});
test('installer refuses linked content in destination ancestors',async()=>{
 const {root,source,target}=await fixture();await sourceAt(source,{'src/main.mjs':'good'});await mkdir(target);const elsewhere=path.join(root,'elsewhere');await mkdir(elsewhere);await symlink(elsewhere,path.join(target,'src'),'junction');await assert.rejects(installSourcePackage({source,target}),/Linked/);await assert.rejects(access(path.join(elsewhere,'main.mjs')));
});
test('health-check rollback restores a completed upgrade and refuses tampered rollback bytes',async()=>{
 const {root,source,target}=await fixture();await sourceAt(source,{'src/main.mjs':'version one'});await installSourcePackage({source,target});
 const second=path.join(root,'second');await sourceAt(second,{'src/main.mjs':'version two','web/added.css':'new'});let result=await installSourcePackage({source:second,target});
 assert.equal((await rollbackPackage(target,path.basename(result.transaction))).rolledBack,true);assert.equal(await readFile(path.join(target,'src/main.mjs'),'utf8'),'version one');await assert.rejects(access(path.join(target,'web/added.css')));
 result=await installSourcePackage({source:second,target});await writeFile(path.join(result.transaction,'before/src/main.mjs'),'tampered');await assert.rejects(rollbackPackage(target,path.basename(result.transaction)),/checksum/);assert.equal(await readFile(path.join(target,'src/main.mjs'),'utf8'),'version two');
});

test('Setup accepts every file the Windows package contains, and still refuses the rest of the website',async()=>{
 const {fixedInputs,windowsInputs}=await import('../scripts/windows-package-policy.mjs'),{validateManifest}=await import('../src/package-install.mjs');
 const manifest=names=>({schemaVersion:1,type:'windows-package-candidate',files:names.map(name=>({name,sha256:'a'.repeat(64)}))});
 const names=[...new Set([...windowsInputs(),...fixedInputs,'README.md','assets/magarr.ico','licenses/Inno-Setup.txt','runtime/service-node/node.exe'])];
 assert.ok(names.includes('site/catalogue/mainstream-v1.json'));
 for(const name of names)assert.doesNotThrow(()=>validateManifest(manifest([name])),name);
 for(const name of ['site/index.html','site/catalogue/../index.html','runtime/settings.json','library/a.pdf'])assert.throws(()=>validateManifest(manifest([name])),name);
});
