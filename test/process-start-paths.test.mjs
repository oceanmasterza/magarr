import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';

async function sources(directory){
 const found=[];
 for(const entry of await readdir(directory,{withFileTypes:true})){
  const target=path.join(directory,entry.name);
  if(entry.isDirectory()){if(entry.name!=='vendor')found.push(...await sources(target));}
  else if(/\.m?js$/.test(entry.name))found.push(target);
 }
 return found;
}

// A bare name such as 'powershell.exe' is looked up along PATH (and, on older runtimes, in the working folder first),
// so a program of the same name placed there would run with Magarr's rights.
test('the app starts programs by full path, never by bare name',async()=>{
 const starts=/\b(?:execFile|execFileSync|execFileAsync|spawn|spawnSync)\(\s*(['"`])([^'"`]+)\1/g,bare=[];
 for(const file of [...await sources('src'),'scripts/start-server.mjs']){
  const source=await readFile(file,'utf8');
  for(const match of source.matchAll(starts))if(!/[\\/]/.test(match[2]))bare.push(file+': '+match[2]);
 }
 assert.deepEqual(bare,[]);
});

test('the folder window lists drives with the Windows programs in System32',async()=>{
 const source=await readFile('src/manual-import.mjs','utf8');
 assert.match(source,/execFileAsync\(systemProgram\('WindowsPowerShell','v1\.0','powershell\.exe'\)/);
 assert.match(source,/execFileAsync\(systemProgram\('fsutil\.exe'\)/);
 assert.match(source,/const systemProgram=\(\.\.\.parts\)=>path\.join\(process\.env\.SystemRoot\|\|'C:\\\\Windows','System32',\.\.\.parts\);/);
});
