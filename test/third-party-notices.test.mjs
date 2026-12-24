import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fixedInputs} from '../scripts/windows-package-policy.mjs';

const read=name=>readFile(new URL('../'+name,import.meta.url),'utf8');

test('every program and library in the Windows package is named with its licence',async()=>{
 const notices=await read('THIRD-PARTY-NOTICES.txt'),lock=JSON.parse(await read('package-lock.json'));
 // The npm packages Setup installs are exactly the ones in the lock file.
 const packages=Object.entries(lock.packages).filter(([key,value])=>key.startsWith('node_modules/')&&!value.dev).map(([key,value])=>key.slice('node_modules/'.length)+' '+value.version);
 assert.ok(packages.length>=2);
 const missing=packages.filter(name=>!new RegExp('^'+name.replace(/[.*+?^${}()|[\]\\/]/g,'\\$&')+': \\S','m').test(notices));
 assert.deepEqual(missing,[]);
 // The two runtimes are copied with the licence files their publishers ship.
 const build=await read('scripts/build-windows-payload.mjs'),node=/runtime\/node-v(\d+\.\d+\.\d+)-win-x64\/LICENSE'\),'runtime\/service-node\/LICENSE'/.exec(build);
 assert.ok(node);assert.ok(notices.includes(`Node.js ${node[1]} (MIT`));assert.match(notices,/runtime\/service-node\/LICENSE\./);
 assert.match(notices,/Microsoft \.NET runtime \d+\.\d+\.\d+: runtime\/dotnet\. Licence terms: runtime\/dotnet\/LICENSE\.txt\./);
 assert.match(notices,/Inno Setup License: https:\/\/jrsoftware\.org\/files\/is\/license\.txt/);
 // The notices file and the licence texts are part of the package.
 assert.ok(fixedInputs.includes('THIRD-PARTY-NOTICES.txt'));assert.ok(fixedInputs.includes('LICENSE'));
});

test('what Setup downloads is named with the version and checksum Setup uses',async()=>{
 const notices=await read('THIRD-PARTY-NOTICES.txt'),pdf=await read('scripts/Prepare-InstallerPdf.ps1'),telegram=JSON.parse(await read('config/telegram-runtime.json'));
 const release=/releases\/download\/v([\d.]+-\d+)\/Release-([\d.]+-\d+)\.zip/.exec(pdf),sha=/-ne '([a-f0-9]{64})'/.exec(pdf);
 assert.ok(release&&sha);
 const poppler=notices.split(/\r?\n/).find(line=>line.startsWith('PDF tools: Poppler '));
 assert.ok(poppler);
 assert.ok(poppler.includes(`Release-${release[2]}.zip`)&&poppler.includes(`/releases/tag/v${release[1]}`)&&poppler.includes(sha[1]));
 assert.ok(poppler.includes('Poppler '+release[2].split('-')[0]+' (GPL-2.0 or GPL-3.0)'));
 assert.match(poppler,/not part|uses it only when/);
 assert.ok(notices.includes(`Python ${telegram.python.version} (PSF-2.0)`));
 for(const name of ['Telethon','pyaes','pyasn1','rsa'])assert.match(await read('licenses/telegram/dependencies.json'),new RegExp('"name": "'+name+'"'));
});
