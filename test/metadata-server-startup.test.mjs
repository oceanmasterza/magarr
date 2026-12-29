import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

test('saved Hub URL is applied before metadata server dependencies load',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-startup-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 for(const dir of ['scripts','src','runtime/metadata-server'])await mkdir(path.join(root,dir),{recursive:true});
 await writeFile(path.join(root,'scripts/start-metadata-server.mjs'),await readFile(new URL('../scripts/start-metadata-server.mjs',import.meta.url)));
 await writeFile(path.join(root,'runtime/metadata-server/settings.json'),JSON.stringify({port:8790,gpuHubUrl:'https://saved-hub.example:8767'}));
 // A transitive Hub import captures the URL during module evaluation. Stop before any server is opened.
 await writeFile(path.join(root,'src/metadata-server.mjs'),`import {writeFileSync} from 'node:fs';
 writeFileSync(new URL('../observed.json',import.meta.url),JSON.stringify({endpoint:process.env.MAGARR_GPU_HUB_URL||null}));
 export const fileLog=()=>()=>{},startProblem=()=>'',createMetadataServer=()=>{},ClientStore=class{},CoverJobs=class{},TITLE_DATABASE_FILE='unused';
 export class TitleSource { async refresh(){throw Error('fixture stop')} }
 `);
 await writeFile(path.join(root,'src/mainstream-database.mjs'),'export class TitleDatabase {}');
 await writeFile(path.join(root,'src/gpu-hub.mjs'),'export const readHubCover=()=>{},testGpuHub=()=>{};');
 await writeFile(path.join(root,'src/connection-secrets.mjs'),'export const readConnectionSecrets=()=>({});');
 const env={...process.env};delete env.MAGARR_GPU_HUB_URL;
 const result=spawnSync(process.execPath,[path.join(root,'scripts/start-metadata-server.mjs')],{env,encoding:'utf8',timeout:10000,windowsHide:true});
 assert.equal(result.status,1,'fixture must stop before network startup');
 assert.deepEqual(JSON.parse(await readFile(path.join(root,'observed.json'),'utf8')),{endpoint:'https://saved-hub.example:8767'});
});
