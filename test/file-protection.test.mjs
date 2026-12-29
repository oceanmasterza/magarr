import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {permissionFingerprints,verifiedProtection} from '../src/file-protection.mjs';

async function folder(t){const root=await mkdtemp(path.join(tmpdir(),'magarr-protection-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(path.join(root,'runtime'));return root;}
const files=['runtime/api-token','runtime/sessions.sqlite'];

test('PowerShell runs on the first start and not again while the permissions stay the same',async t=>{
 const root=await folder(t);let repairs=0,acl={token:'SYSTEM:(F)',sessions:'SYSTEM:(F)'};
 const fingerprints=async list=>Object.fromEntries(list.map(file=>[file,file.includes('api-token')?acl.token:acl.sessions]));
 const start=()=>verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,user:'owner'});
 assert.equal(await start(),'checked');assert.equal(repairs,1);
 assert.equal(await start(),'unchanged');assert.equal(await start(),'unchanged');assert.equal(repairs,1);
 acl.sessions='SYSTEM:(F) Everyone:(R)';
 assert.equal(await start(),'checked','a changed permission is checked again');assert.equal(repairs,2);
 assert.equal(await start(),'unchanged');
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,user:'someone else'}),'checked','another Windows account is checked again');
 assert.equal(repairs,3);
});

test('a failed icacls, a damaged record or a failed repair never skips the check',async t=>{
 const root=await folder(t);let repairs=0;
 const broken=async()=>{throw Error('icacls missing');};
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints:broken,user:'owner'}),'checked');
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints:broken,user:'owner'}),'checked');
 assert.equal(repairs,2);
 const fingerprints=async list=>Object.fromEntries(list.map(file=>[file,'same']));
 await writeFile(path.join(root,'runtime','protection-verified.json'),'{not json');
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,user:'owner'}),'checked');
 assert.equal(JSON.parse(await readFile(path.join(root,'runtime','protection-verified.json'),'utf8')).version,1);
 await rm(path.join(root,'runtime','protection-verified.json'));
 await assert.rejects(verifiedProtection({root,files,repair:async()=>{throw Error('Token still grants broad user access.');},fingerprints,user:'owner'}),/broad user access/);
 await assert.rejects(readFile(path.join(root,'runtime','protection-verified.json')),{code:'ENOENT'},'nothing is recorded when the check failed');
 // A record for fewer files does not cover a new file.
 await writeFile(path.join(root,'runtime','protection-verified.json'),JSON.stringify({version:1,user:'owner',files:{[path.join(root,files[0])]:'same'}}));
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,user:'owner'}),'checked');
});

test('the fingerprint is taken from what icacls prints for each file',async()=>{
 const asked=[];
 const run=async(tool,args)=>{asked.push([path.basename(tool),args[0]]);return {stdout:args[0]+' NT AUTHORITY\\SYSTEM:(F)\r\n'};};
 const prints=await permissionFingerprints(['C:/a/api-token','C:/a/sessions.sqlite'],{run,systemRoot:'C:/Windows'});
 assert.deepEqual(asked,[['icacls.exe','C:/a/api-token'],['icacls.exe','C:/a/sessions.sqlite']]);
 assert.match(prints['C:/a/api-token'],/^[a-f0-9]{64}$/);assert.notEqual(prints['C:/a/api-token'],prints['C:/a/sessions.sqlite']);
 await assert.rejects(permissionFingerprints(['C:/a/x'],{run:async()=>({stdout:'x: The system cannot find the file specified.'}),systemRoot:'C:/Windows'}),/no permissions/);
});
