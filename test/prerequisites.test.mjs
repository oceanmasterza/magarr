import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {checkPrerequisites} from '../src/prerequisites.mjs';
test('clean install reports missing tools without exposing local settings or inventing readiness',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/install-'));
 const missing=await checkPrerequisites(root,{});assert.equal(missing.ready,false);assert.equal(missing.checks.filter(c=>!c.ready).length,3);
 await mkdir(path.join(root,'runtime'));await writeFile(path.join(root,'runtime/settings.json'),'{"secret":"must-not-appear"}');
 const invalid=await checkPrerequisites(root,{});assert.equal(invalid.ready,false);assert.ok(invalid.checks.some(c=>c.name==='Local settings'&&!c.ready));assert.ok(!JSON.stringify(invalid).includes('must-not-appear'));
});
