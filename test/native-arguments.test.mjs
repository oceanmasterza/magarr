import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
test('Windows PowerShell 5 preserves service arguments including spaces and nested quotes',{skip:process.platform!=='win32'},async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/native args ')),output=path.join(root,'output.json');
 const values=['"C:\\Program Files\\Magarr\\dotnet.exe" "C:\\Program Files\\Magarr\\ServiceHost.dll"','', 'trailing slash\\','embedded"quote','backslash\\"quote'];
 const script=path.join(root,'echo args.mjs');await writeFile(script,'import {writeFileSync} from "node:fs";writeFileSync(process.argv[2],JSON.stringify(process.argv.slice(3)));');
 const literal=s=>"'"+s.replaceAll("'","''")+"'";
 const ps=path.join(root,'verify.ps1');await writeFile(ps,`. ${literal(path.resolve('scripts/Native-Arguments.ps1'))}\nInvoke-NativeChecked ${literal(process.execPath)} @(${[script,output,...values].map(literal).join(',')})\n`);
 await promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',ps],{windowsHide:true});
 assert.deepEqual(JSON.parse(await readFile(output,'utf8')),values);
});
test('a failed native command includes the child error text',{skip:process.platform!=='win32'},async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/native fail '));
 const script=path.join(root,'fail.mjs');
 await writeFile(script,"console.error('Package checksum mismatch: src/example.mjs');process.exit(1);");
 const literal=s=>"'"+s.replaceAll("'","''")+"'";
 const ps=path.join(root,'verify.ps1');
 await writeFile(ps,`. ${literal(path.resolve('scripts/Native-Arguments.ps1'))}\ntry{Invoke-NativeChecked ${literal(process.execPath)} @(${literal(script)})}catch{Set-Content -LiteralPath ${literal(path.join(root,'error.txt'))} -Value $_.Exception.Message -Encoding utf8;exit 1}\n`);
 await assert.rejects(promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',ps],{windowsHide:true}));
 const message=await readFile(path.join(root,'error.txt'),'utf8');
 assert.match(message,/Native command failed with exit code 1\. Package checksum mismatch: src\/example\.mjs/);
});
