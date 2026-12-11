import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {reserveCopySpace,verifiedCopy} from '../src/importer.mjs';
import {loadRuntimeConfig} from '../src/config.mjs';
test('concurrent copies share a volume reserve and release capacity only once',async()=>{
 const space=async()=>({bavail:2*1048576,bsize:1}),release=await reserveCopySpace('.',600000,1,space);
 try{await assert.rejects(reserveCopySpace('.',600000,1,space),/insufficient/);}finally{release();release();}
 const again=await reserveCopySpace('.',900000,1,space);again();
 await assert.rejects(reserveCopySpace('.',1,0,async()=>({bavail:0,bsize:1})),/insufficient/);
 await assert.rejects(reserveCopySpace('.',1,0,async()=>({bavail:NaN,bsize:1})),/insufficient/);
 await assert.rejects(reserveCopySpace('.',1,-1,space),/Invalid/);
});
test('a low-space import retains its source and creates no partial file',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/space-')),source=path.join(root,'source.pdf'),libraryRoot=path.join(root,'library');await writeFile(source,'fixture');
 await assert.rejects(verifiedCopy({source,destination:path.join(libraryRoot,'copy.pdf'),libraryRoot,minimumFreeSpaceMiB:1,getSpace:async()=>({bavail:0,bsize:1}),inspect:async()=>({pages:1})}),/insufficient/);
 assert.equal(await readFile(source,'utf8'),'fixture');assert.deepEqual(await readdir(libraryRoot),[]);
 for(const minimumFreeSpaceMiB of [-1,0.5,1048577,'1024'])await assert.rejects(loadRuntimeConfig(root,{}, {minimumFreeSpaceMiB}),/minimum free space/);
 assert.equal((await loadRuntimeConfig(root,{}, {minimumFreeSpaceMiB:500})).minimumFreeSpaceMiB,500);
});
