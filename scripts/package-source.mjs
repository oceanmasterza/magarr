import {mkdir,readdir,readFile,writeFile,lstat,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
const destination=path.resolve(process.argv[2]||path.join(root,'output','source-'+Date.now()));
const output=path.join(root,'output'),relative=path.relative(output,destination);
if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw new Error('Package destination must be a new folder inside output.');
const directories=['src','web','test','config','data','licenses','schemas'];
const singles=['.gitignore','README.md','package.json','global.json','Start-Magarr.ps1','THIRD-PARTY-NOTICES.txt','assessment/upstream-manifest.json','assessment/bridge-dependencies.json'];
const files=[...singles];
async function collect(directory){for(const entry of await readdir(path.join(root,directory),{withFileTypes:true})){
 const relative=path.posix.join(directory,entry.name);
 if(entry.isSymbolicLink())throw new Error('Package source contains a link');
 if(entry.isDirectory())await collect(relative);else if(entry.isFile())files.push(relative);
}}
for(const directory of directories)await collect(directory);
// Source only: build outputs, runtime state, downloads and local evidence are never traversed.
for(const directory of ['scripts','docs','dotnet/ArrBridge'])for(const entry of await readdir(path.join(root,directory),{withFileTypes:true}))if(entry.isFile()&&/\.(?:mjs|ps1|py|md|cs|csproj)$/.test(entry.name))files.push(directory+'/'+entry.name);
await mkdir(output,{recursive:true});await mkdir(destination,{recursive:false});
const manifest={schemaVersion:1,type:'internal-beta-source',redistributionApproved:false,createdAt:new Date().toISOString(),files:[]};
for(const name of files.sort()){
 const source=path.join(root,name);if(!(await lstat(source)).isFile())throw new Error('Expected regular package source');
 const bytes=await readFile(source),target=path.join(destination,name);await mkdir(path.dirname(target),{recursive:true});await copyFile(source,target,1);
 const hash=createHash('sha256').update(bytes).digest('hex');if(createHash('sha256').update(await readFile(target)).digest('hex')!==hash)throw new Error('Package copy verification failed');
 manifest.files.push({name,size:bytes.length,sha256:hash});
}
await writeFile(path.join(destination,'source-manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
console.log(JSON.stringify({destination,files:manifest.files.length,redistributionApproved:false}));
