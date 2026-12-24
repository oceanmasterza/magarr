import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {loadRuntimeConfig} from '../src/config.mjs';
import {defaultMediaManagement} from '../src/media-management.mjs';
test('explicit zero port is rejected rather than silently using the default',async()=>{const root=path.resolve('runtime/test/port-validation');await assert.rejects(()=>loadRuntimeConfig(root,{}, {port:0}),/Invalid application port/);assert.equal((await loadRuntimeConfig(root,{},{})).port,8786);assert.equal((await loadRuntimeConfig(root,{MAGARR_PORT:'8790'},{port:0})).port,8790);});
test('local startup settings persist and environment overrides are validated',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/config-'));await mkdir(path.join(root,'runtime'));const inspector=path.join(root,'inspector.exe');await writeFile(inspector,'fixture');
 await writeFile(path.join(root,'runtime/settings.json'),JSON.stringify({port:8788,pdfinfo:inspector}));
 assert.deepEqual(await loadRuntimeConfig(root,{}),{rarInspector:null,metadataSidecars:false,libraryWatch:{watchLibrary:false,rescan:'afterManual'},extraFiles:{enabled:false,extensions:[]},mediaManagement:defaultMediaManagement(),autoRedownloadFailed:false,maximumFailedReplacements:3,logLevel:'info',logRetentionDays:7,usenetMinimumAgeMinutes:0,usenetRetentionDays:0,maximumSizeMiB:0,minimumFreeSpaceMiB:1024,urlBase:"",instanceName:"Magarr",sslEnabled:false,sslPort:8788,sslCertificatePath:null,sslKeyPath:null,backupIntervalDays:0,backupRetentionDays:28,backupFolder:null,port:8788,pdfinfo:inspector,downloadRoot:path.join(root,'downloads','magazines'),libraryRoot:path.join(root,'library'),namingTemplate:null,sourceMappings:[],bindAddress:"127.0.0.1",publicUrl:null,trustedProxies:[],allowedHosts:[]});assert.equal((await loadRuntimeConfig(root,{MAGARR_PORT:'8789'})).port,8789);
 await assert.rejects(loadRuntimeConfig(root,{MAGARR_PORT:'22'}));await assert.rejects(loadRuntimeConfig(root,{MAGARR_PDFINFO:'relative.exe'}));
 await writeFile(path.join(root,'runtime/settings.json'),'{invalid');await assert.rejects(loadRuntimeConfig(root,{}),/Invalid runtime/);
});
test('configured roots cannot overlap seeded downloads or application state',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/roots-'));await mkdir(path.join(root,'runtime'));
 for(const config of [{downloadRoot:path.join(root,'files'),libraryRoot:path.join(root,'files','library')},{libraryRoot:path.join(root,'runtime','files')},{downloadRoot:'relative'},{libraryRoot:path.parse(root).root}]){await writeFile(path.join(root,'runtime/settings.json'),JSON.stringify(config));await assert.rejects(loadRuntimeConfig(root,{}));}
 const valid={downloadRoot:path.join(root,'incoming'),libraryRoot:path.join(root,'collection')};await writeFile(path.join(root,'runtime/settings.json'),JSON.stringify(valid));const result=await loadRuntimeConfig(root,{});assert.equal(result.downloadRoot,valid.downloadRoot);assert.equal(result.libraryRoot,valid.libraryRoot);
});


