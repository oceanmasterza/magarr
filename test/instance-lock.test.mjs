import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {acquireInstanceLock} from '../src/instance-lock.mjs';
test('one runtime owner at a time; release permits clean restart',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/lock-')),filename=path.join(root,'instance.sqlite');
 const release=acquireInstanceLock(filename);assert.throws(()=>acquireInstanceLock(filename),/Another Magarr/);release();release();const next=acquireInstanceLock(filename);next();
});
