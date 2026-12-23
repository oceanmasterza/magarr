import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {windowsInputs,fixedInputs,runtimeNeeds,checkRuntimeNeeds,unpackagedHelpers,privateReference} from '../scripts/windows-package-policy.mjs';

const windows={skip:process.platform!=='win32'};

// The installed copy holds only what the package rules name. This walks what the
// server opens in the working tree and compares the two lists.
test('the Windows package rules cover every file the server opens at run time',windows,async()=>{
 const needs=runtimeNeeds();
 const packaged=new Set([...windowsInputs(),...fixedInputs]);
 assert.deepEqual(needs.broken,[],'an import or page reference names a file that does not exist');
 assert.deepEqual(needs.unserved,[],'the page loads a file that src/api.mjs does not serve');
 assert.deepEqual(needs.files.filter(name=>!packaged.has(name)&&!unpackagedHelpers.includes(name)),[],
  'add these files to scripts/windows-package-policy.mjs');
 // The walk must reach each kind of file, or an empty result would pass.
 assert.ok(needs.files.length>150);
 for(const name of ['scripts/start-server.mjs','src/api.mjs','src/relay/engine.mjs','web/index.html','web/app.js','web/style.css',
  'scripts/Protect-ApiToken.ps1','scripts/telegram_bridge.py','src/relay/create-dcc-certificate.ps1','site/catalogue/mainstream-v1.json']){
  assert.ok(needs.files.includes(name),name);
 }
 const dependencies=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).dependencies;
 const locked=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8')).packages;
 assert.ok(needs.packages.length>0);
 for(const name of needs.packages){
  assert.equal(locked['node_modules/'+name]?.version,dependencies[name],name+' must be a pinned dependency');
 }
 checkRuntimeNeeds([...packaged]);
});

test('a file the server opens outside the package rules fails by name',async()=>{
 await mkdir('output',{recursive:true});
 const base=await mkdtemp(path.resolve('output/runtime-needs-'));
 const write=async(name,text)=>{await mkdir(path.dirname(path.join(base,name)),{recursive:true});await writeFile(path.join(base,name),text)};
 try{
  await write('package.json',JSON.stringify({dependencies:{megajs:'1.3.10'}}));
  await write('scripts/start-server.mjs',`import {a} from '../src/app.mjs';import 'megajs';`);
  await write('scripts/Helper.ps1','');
  await write('src/app.mjs',`import path from 'node:path';import './api.mjs';export const a=path.join(root,'scripts','Helper.ps1');const label='import from (MiB)';`);
  await write('src/api.mjs',`const assets={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css']};`);
  await write('web/index.html','<link rel="stylesheet" href="/style.css?v=2"><script type="module" src="/app.js"></script><a href="https://example.org/x.js">x</a>');
  await write('web/app.js',`import {b} from './part.js';`);
  await write('web/part.js','export const b=1;');
  await write('web/style.css','body{background:url(/logo.png)}');
  await write('web/logo.png','');
  const names=['scripts/start-server.mjs','scripts/Helper.ps1','src/app.mjs','src/api.mjs','web/index.html','web/app.js','web/part.js','web/style.css','web/logo.png'];
  // web/part.js and web/logo.png are loaded by the page and have no route.
  assert.throws(()=>checkRuntimeNeeds(names,base),/no route in src\/api\.mjs: web\/logo\.png/);
  await write('src/api.mjs',`const assets={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/part.js':['part.js','text/javascript'],'/style.css':['style.css','text/css'],'/logo.png':['logo.png','image/png']};`);
  assert.deepEqual(checkRuntimeNeeds(names,base).files,[...names].sort());
  for(const name of names){
   assert.throws(()=>checkRuntimeNeeds(names.filter(other=>other!==name),base),new RegExp('missing from the Windows package: '+name.replace('.','\\.')));
  }
  await write('src/app.mjs',`export const a=1;const load=()=>import('./relay/new.mjs');`);
  assert.throws(()=>checkRuntimeNeeds(names,base),/does not exist: src\/relay\/new\.mjs/);
  await write('src/relay/new.mjs',`import 'left-pad';`);
  assert.throws(()=>checkRuntimeNeeds(names,base),/missing from the Windows package: src\/relay\/new\.mjs/);
  assert.throws(()=>checkRuntimeNeeds([...names,'src/relay/new.mjs'],base),/missing from package\.json dependencies: left-pad/);
 }finally{await rm(base,{recursive:true,force:true})}
});

test('staging recognises a listed private host or a LAN address and accepts a network range',()=>{
 assert.equal(privateReference(`fetch('https://gpu.internal.example:8767')`,'internal.example, other.example'),'internal.example');
 assert.equal(privateReference('endpoint https://192.168.1.98:11440',''),'192.168.1.98');
 for(const text of ['bind 127.0.0.1','private range 192.168.0.0/16','version 10.0.15','https://magarr.media/','https://gpu.internal.example:8767'])assert.equal(privateReference(text,''),null,text);
 assert.equal(privateReference('https://magarr.media/','a,,..'),null);
});
