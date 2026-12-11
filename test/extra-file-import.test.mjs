import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,lstat,symlink} from 'node:fs/promises';
import path from 'node:path';
import {importExtraFiles} from '../src/extra-file-import.mjs';

test('approved sidecars are copied beside the library document and collisions keep both files',async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/extra-import-'));
 const sourceDir=path.join(root,'download'),libraryDir=path.join(root,'library');
 await mkdir(sourceDir);await mkdir(libraryDir);
 const source=path.join(sourceDir,'Issue.pdf'),destination=path.join(libraryDir,'Issue.pdf');
 await writeFile(source,'%PDF-original');await writeFile(destination,'%PDF-library');
 await writeFile(source+'.nfo','notes');await writeFile(source+'.jpg','cover');
 await writeFile(destination+'.jpg','different-cover');
 const first=await importExtraFiles({policy:{enabled:true,extensions:['nfo','jpg','cue']},sourcePath:source,destinationPath:destination});
 assert.deepEqual(first.results.map(item=>item.status).sort(),['collision','copied']);
 assert.equal(await readFile(source+'.nfo','utf8'),'notes');
 assert.equal(await readFile(destination+'.nfo','utf8'),'notes');
 assert.equal(await readFile(destination+'.jpg','utf8'),'different-cover');
 assert.equal(await readFile(source,'utf8'),'%PDF-original');
 const again=await importExtraFiles({policy:{enabled:true,extensions:['nfo']},sourcePath:source,destinationPath:destination});
 assert.equal(again.results[0].status,'already-present');
 assert.equal(await readFile(destination+'.nfo','utf8'),'notes');
});

test('linked sidecars are skipped and a disabled policy copies nothing',async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/extra-import-link-'));
 const source=path.join(root,'Issue.pdf'),destination=path.join(root,'library','Issue.pdf');
 await mkdir(path.dirname(destination));
 await writeFile(source,'%PDF');await writeFile(destination,'%PDF');
 await writeFile(path.join(root,'real.nfo'),'secret');
 assert.deepEqual(await importExtraFiles({policy:{enabled:false,extensions:['nfo']},sourcePath:source,destinationPath:destination}),{enabled:false,results:[]});
 try{await symlink(path.join(root,'real.nfo'),source+'.nfo');}catch{return;}
 const linked=await importExtraFiles({policy:{enabled:true,extensions:['nfo']},sourcePath:source,destinationPath:destination});
 assert.equal(linked.results[0].status,'link');
 assert.equal(await lstat(destination+'.nfo').then(()=>true,()=>false),false);
});
