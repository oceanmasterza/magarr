import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {acquireInstanceLock,acquireInstanceLockOrExit,instanceOwnedExitCode,readInstanceOwner} from '../src/instance-lock.mjs';

const moduleUrl=new URL('../src/instance-lock.mjs',import.meta.url).href;
async function workspace(t){
 const root=await mkdtemp(path.join(os.tmpdir(),'magarr-lock-'));
 const children=[];
 // Only the holders this test started are ended, and before their folder is removed.
 t.after(async()=>{
  for(const child of children){if(child.exitCode===null&&child.signalCode===null){const gone=once(child,'exit');child.kill('SIGKILL');await gone;}}
  await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});
 });
 const holder=path.join(root,'holder.mjs');
 // Stands in for scripts/start-server.mjs, which takes the same guard before anything else.
 await writeFile(holder,`import {acquireInstanceLockOrExit} from ${JSON.stringify(moduleUrl)};\nacquireInstanceLockOrExit(process.argv[2],{owner:{mode:process.argv[3]}});\nconsole.log('owned');\nsetInterval(()=>{},1000);\n`);
 return {root,holder,children,filename:path.join(root,'instance.sqlite')};
}
function start({holder,filename,children},mode){
 const child=spawn(process.execPath,[holder,filename,mode],{windowsHide:true});
 children.push(child);
 child.out='';child.err='';
 child.stdout.on('data',d=>{child.out+=d;});child.stderr.on('data',d=>{child.err+=d;});
 return child;
}
async function owned(child){while(!child.out.includes('owned')){if(child.exitCode!==null)throw Error('holder exited: '+child.err);await new Promise(r=>setTimeout(r,25));}}

test('one runtime owner at a time; release permits clean restart',async t=>{
 const {filename}=await workspace(t);
 const release=acquireInstanceLock(filename,{owner:{mode:'user'}});
 assert.deepEqual({pid:readInstanceOwner(filename).pid,mode:readInstanceOwner(filename).mode},{pid:process.pid,mode:'user'});
 assert.throws(()=>acquireInstanceLock(filename),error=>error.code==='instance_locked'&&/Another Magarr instance owns this runtime \(PID \d+, user, started /.test(error.message)&&error.owner.pid===process.pid);
 release();release();
 assert.equal(existsSync(filename+'.owner.json'),false);
 const next=acquireInstanceLock(filename);next();
});

test('a second process finds the live owner, says who it is and exits with the owned code',async t=>{
 const space=await workspace(t),{filename}=space;
 const first=start(space,'service');
 await owned(first);
 const second=start(space,'user');
 const [code]=await once(second,'exit');
 assert.equal(code,instanceOwnedExitCode);
 assert.equal(instanceOwnedExitCode,76);
 assert.equal(second.out,'');
 assert.equal(second.err.trim(),`Another Magarr instance owns this runtime (PID ${first.pid}, service, started ${readInstanceOwner(filename).startedAt}). This second copy is exiting. Nothing was stopped or changed.`);
 assert.doesNotMatch(second.err,/\n\s+at |Node\.js v/);
 // The refused copy did not disturb the owner or its record.
 assert.equal(first.exitCode,null);
 assert.equal(readInstanceOwner(filename).pid,first.pid);
 assert.throws(()=>acquireInstanceLock(filename),{code:'instance_locked'});
});

test('a lock left by a killed process is recovered by the next start',async t=>{
 const space=await workspace(t),{filename}=space;
 const dead=start(space,'user');
 await owned(dead);
 dead.kill('SIGKILL');await once(dead,'exit');
 // The crashed owner could not clean up: its lock file and record are still on disk.
 assert.equal(existsSync(filename),true);
 assert.equal(JSON.parse(await readFile(filename+'.owner.json','utf8')).pid,dead.pid);
 assert.equal(readInstanceOwner(filename),null);
 const next=start(space,'service');
 await owned(next);
 assert.deepEqual({pid:readInstanceOwner(filename).pid,mode:readInstanceOwner(filename).mode},{pid:next.pid,mode:'service'});
});

test('an unusable lock is an error, not a refusal that looks like a running instance',async t=>{
 const {root}=await workspace(t);
 const filename=path.join(root,'not-a-file');await mkdir(filename);
 assert.throws(()=>acquireInstanceLock(filename),{code:'instance_lock_unavailable'});
 let exited=false;
 assert.throws(()=>acquireInstanceLockOrExit(filename,{exit:()=>{exited=true;},log:()=>{}}),{code:'instance_lock_unavailable'});
 assert.equal(exited,false);
});

test('the guard exits only for a live owner and returns the release otherwise',async t=>{
 const {filename}=await workspace(t);
 const lines=[],codes=[];
 const release=acquireInstanceLockOrExit(filename,{owner:{mode:'user'},log:l=>lines.push(l),exit:c=>codes.push(c)});
 assert.equal(typeof release,'function');assert.deepEqual(codes,[]);
 acquireInstanceLockOrExit(filename,{log:l=>lines.push(l),exit:c=>codes.push(c)});
 assert.deepEqual(codes,[76]);assert.equal(lines.length,1);assert.match(lines[0],/^Another Magarr instance owns this runtime \(PID \d+, user, /);
 release();
});
