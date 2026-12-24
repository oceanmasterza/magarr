import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readdirSync,rmSync,utimesSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pruneRunFiles} from '../src/runtime-leftovers.mjs';

const hex=number=>number.toString(16).padStart(32,'0');
test('old output files of earlier runs and cut-off saves are removed; the newest and everything else stay',async t=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'magarr-runfiles-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const runtime=path.join(root,'runtime'),secrets=path.join(runtime,'connection-secrets');mkdirSync(secrets,{recursive:true});
 const now=1800000000000,put=(directory,name,ageMinutes)=>{const file=path.join(directory,name);writeFileSync(file,'x');const at=(now-ageMinutes*60000)/1000;utimesSync(file,at,at);};
 for(let i=0;i<8;i++){put(runtime,`service-20261201-0101${String(i).padStart(2,'0')}-${hex(i)}.log`,i+1);put(runtime,`background-${hex(i)}.stdout.log`,i+1);put(runtime,`background-${hex(i)}.stderr.log`,i+1);put(runtime,`background-stopped-${hex(i)}.json`,i+1);}
 put(runtime,'settings.json.0b9f3c1e-5a52-4d0b-9a57-2f1c6f0d7e11.tmp',90);put(runtime,'settings.json.1b9f3c1e-5a52-4d0b-9a57-2f1c6f0d7e11.tmp',5);
 put(secrets,'values.json.2b9f3c1e-5a52-4d0b-9a57-2f1c6f0d7e11.tmp',600);
 for(const name of ['settings.json','magarr.sqlite','background-process.json','notes.tmp','service-notes.log','my.log'])put(runtime,name,100000);
 put(secrets,'login.json',100000);mkdirSync(path.join(runtime,'background-'+hex(99)+'.stdout.log'));
 assert.equal(await pruneRunFiles(root,{keep:3,clock:()=>now}),4*5+2);
 const left=readdirSync(runtime);
 for(const kind of [/^service-.*\.log$/,/\.stdout\.log$/,/\.stderr\.log$/,/^background-stopped-/])assert.equal(left.filter(name=>kind.test(name)&&!name.includes(hex(99))&&name!=='service-notes.log').length,3);
 assert.ok(left.includes('background-'+hex(0)+'.stderr.log')&&!left.includes('background-'+hex(3)+'.stderr.log'),'the newest stay');
 for(const name of ['settings.json','magarr.sqlite','background-process.json','notes.tmp','service-notes.log','my.log','settings.json.1b9f3c1e-5a52-4d0b-9a57-2f1c6f0d7e11.tmp','background-'+hex(99)+'.stdout.log'])assert.ok(left.includes(name),name);
 assert.ok(!left.includes('settings.json.0b9f3c1e-5a52-4d0b-9a57-2f1c6f0d7e11.tmp'));assert.deepEqual(readdirSync(secrets),['login.json']);
 assert.equal(await pruneRunFiles(root,{keep:3,clock:()=>now}),0);
 assert.equal(await pruneRunFiles(path.join(root,'missing')),0);
});
