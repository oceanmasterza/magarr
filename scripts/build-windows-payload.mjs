import {readFile,writeFile,mkdir,readdir,copyFile,lstat} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {validateManifest} from '../src/package-install.mjs';
import {checkWindowsInventory,checkModuleGraph,sourceBytes,withWindowsDependencies} from './windows-package-policy.mjs';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const generated=/^(?:runtime\/(?:dotnet|service-node|service-host|arr-bridge|launcher)\/|node_modules\/|assets\/magarr\.ico$|licenses\/(?:corresponding-source\/|Inno-Setup\.txt$))/;
async function verifySource(base,files,packaged=false){
 const inputs=files.filter(({name})=>!packaged||!generated.test(name));
 checkWindowsInventory(inputs.map(file=>file.name));
 for(const {name,sha256} of inputs){
  const file=path.join(base,name);
  if(!(await lstat(file)).isFile()||digest(await readFile(file))!==sha256)throw Error('Corrupt Windows input: '+name);
  if(packaged&&name==='package.json')continue;
  if(digest(await sourceBytes(name==='README.md'?'distribution/README.md':name))!==sha256)throw Error('Windows source changed; rebuild the candidate: '+name);
 }
 checkModuleGraph(base);
}
if(process.argv[2]==='--verify'){
 const base=path.resolve(process.argv[3]||'');
 if(!base.startsWith(path.resolve('output')+path.sep))throw Error('Select a staged payload in output');
 for(let dir=base;dir!==process.cwd();dir=path.dirname(dir)){
  if(!(await lstat(dir)).isDirectory())throw Error('Linked payload root');
 }
 const bytes=await readFile(path.join(base,'source-manifest.json'));
 const manifest=JSON.parse(bytes);
 if(manifest.schemaVersion!==1||manifest.type!=='windows-package-candidate'||manifest.sourceCredentialAudit!==true||!manifest.npmBundled||!manifest.isolatedDependencies)throw Error('Expected an audited Windows package with isolated dependencies');
 validateManifest(manifest);
 const expected=new Map(manifest.files.map(file=>[file.name,file.sha256]));
 if(expected.size!==manifest.files.length)throw Error('Duplicate manifest entry');
 // Inno copies a wildcard, so also reject any files *outside* the manifest.
 async function verify(dir,prefix=''){
  for(const entry of await readdir(dir,{withFileTypes:true})){
   const name=prefix+entry.name,file=path.join(dir,entry.name);
   if(entry.isDirectory()){await verify(file,name+'/');continue}
   if(!entry.isFile())throw Error('Non-regular payload entry');
   if(name==='source-manifest.json')continue;
   if(!expected.has(name)||expected.get(name)!==digest(await readFile(file)))throw Error('Unlisted or modified payload file: '+name);
   expected.delete(name);
  }
 }
 await verify(base);
 if(expected.size)throw Error('Missing payload files');
 await verifySource(base,manifest.files,true);
 console.log(digest(bytes));
 process.exit(0);
}
const checkOnly=process.argv[2]==='--check-source';
const root=process.cwd(),source=path.resolve(process.argv[checkOnly?3:2]||''),output=path.join(root,'output','windows-payload-'+Date.now());
if(!source.startsWith(path.join(root,'output')+path.sep))throw Error('Select an audited source candidate inside output');
const sourceManifest=JSON.parse(await readFile(path.join(source,'source-manifest.json'),'utf8'));
if(sourceManifest.type!=='public-source-candidate'||sourceManifest.credentialAudit!==true||sourceManifest.windows!==true)throw Error('A credential-audited Windows source candidate is required');
await verifySource(source,sourceManifest.files);
const verification=JSON.parse((await readFile(path.join(root,'runtime/bundled-dependency-verification.json'),'utf8')).replace(/^\uFEFF/,''));
if(verification.schemaVersion!==1||!Array.isArray(verification.files)||verification.files.length<100)throw Error('Run Verify-BundledRuntimes.ps1 before packaging');
const verifiedDependencies=new Map(verification.files.map(file=>[path.resolve(root,file.name),file.sha256]));
const sourcePackage=JSON.parse(await readFile(path.join(source,'package.json'),'utf8'));
const lockfile=JSON.parse(await readFile(path.join(source,'package-lock.json'),'utf8'));
if(lockfile.lockfileVersion!==3||lockfile.name!=='magarr')throw Error('Unexpected package-lock.json');
const expectedDeps=sourcePackage.dependencies||{};
for(const [name,version] of Object.entries(expectedDeps)){
 const locked=lockfile.packages?.['node_modules/'+name];
 if(!locked||locked.version!==version)throw Error('package-lock does not pin '+name+'@'+version);
}
const npmPackages=Object.keys(lockfile.packages||{}).filter(key=>key.startsWith('node_modules/'));
if(!npmPackages.length)throw Error('package-lock has no node_modules entries to bundle');
for(const key of npmPackages){
 const meta=lockfile.packages[key];
 if(!/^sha512-[A-Za-z0-9+/]+=*$/.test(meta.integrity)||!meta.resolved?.startsWith('https://registry.npmjs.org/')||meta.link)throw Error('Expected an integrity-pinned registry package');
}
if(checkOnly){
 await withWindowsDependencies(source,async modules=>{
  for(const key of npmPackages){
   const installed=JSON.parse(await readFile(path.join(path.dirname(modules),key,'package.json'),'utf8'));
   if(installed.version!==lockfile.packages[key].version)throw Error('Dependency version mismatch');
  }
 });
 console.log(JSON.stringify({sourceFiles:sourceManifest.files.length,npmPackages:npmPackages.length,verified:true}));
 process.exit(0);
}
const files=[];await mkdir(output);
async function add(from,name,expected){
 if(name.includes('..')||path.isAbsolute(name)||name.includes('\\'))throw Error('Unsafe payload path');
 if(!(await lstat(from)).isFile()||(await lstat(from)).isSymbolicLink())throw Error('Payload must contain regular files');
 const bytes=await readFile(from);
 if(name.startsWith('runtime/dotnet/')||name.startsWith('runtime/service-node/')){expected=verifiedDependencies.get(path.resolve(from));if(!expected)throw Error('Runtime file has no verified vendor provenance');}
 if(expected&&digest(bytes)!==expected)throw Error('Payload checksum mismatch: '+name);
 const destination=path.join(output,name);await mkdir(path.dirname(destination),{recursive:true});await copyFile(from,destination,1);files.push({name,size:bytes.length,sha256:digest(bytes)});
}
async function tree(from,prefix){for(const item of await readdir(from,{withFileTypes:true})){if(item.isSymbolicLink())throw Error('Linked payload dependency');if(item.name.endsWith('.pdb')||item.name==='.package-lock.json')continue;const file=path.join(from,item.name),name=prefix+'/'+item.name;if(item.isDirectory())await tree(file,name);else await add(file,name);}}
for(const file of sourceManifest.files){
 if(file.name==='package.json')continue;
 await add(path.join(source,file.name),file.name,file.sha256);
}
// Offline installer: ship lockfile-pinned node_modules and empty package dependencies.
await withWindowsDependencies(source,modules=>tree(modules,'node_modules'));
const offlinePackage={...sourcePackage,dependencies:{},optionalDependencies:undefined,devDependencies:undefined};
const packageBytes=Buffer.from(JSON.stringify(offlinePackage,null,2)+'\n');
const packageDest=path.join(output,'package.json');
await writeFile(packageDest,packageBytes,{flag:'wx'});
files.push({name:'package.json',size:packageBytes.length,sha256:digest(packageBytes)});
await add(path.join(root,'runtime/node-v24.22.3-win-x64/node.exe'),'runtime/service-node/node.exe');
await add(path.join(root,'runtime/node-v24.22.3-win-x64/LICENSE'),'runtime/service-node/LICENSE');
await tree(path.join(root,'runtime/distribution-core-runtime-10.0.15'),'runtime/dotnet');
for(const [directory,target]of [['service-host-installer-stage','service-host'],['arr-bridge','arr-bridge']]){
 const manifest=JSON.parse((await readFile(path.join(root,'runtime',directory,'files.sha256.json'),'utf8')).replace(/^\uFEFF/,''));
 for(const item of manifest){if(item.path.endsWith('.pdb'))continue;await add(path.join(root,'runtime',directory,item.path),'runtime/'+target+'/'+item.path.replaceAll('\\','/'),item.sha256);}
}
const commit='03f822c78293981e6e1459fbce59d11476b2107f';
await add(path.join(root,'output','Sonarr-'+commit+'-source.zip'),'licenses/corresponding-source/Sonarr-'+commit+'.zip','d0bd2f3f1d716c12571c63e040ba9aebbf1f6edbc881365f1ace93ecc1c84b6f');
await add(path.join(root,'runtime/ipaddressrange-source.zip'),'licenses/corresponding-source/IPAddressRange-db32a5642023b27c26af6ebd3b678271724a2fc5.zip','16c045a3009beecdf3bbb0d4aee0902d196f31f6785b3191ded8cfb16f9e05ce');
await add(path.join(root,'runtime/inno-setup/License.txt'),'licenses/Inno-Setup.txt');
await add(path.join(root,'distribution/magarr.ico'),'assets/magarr.ico');
await add(path.join(root,'runtime/launcher/Magarr.exe'),'runtime/launcher/Magarr.exe');
const manifest={schemaVersion:1,type:'windows-package-candidate',version:'0.1.0',redistributionApproved:false,sourceCredentialAudit:true,npmBundled:true,isolatedDependencies:true,createdAt:new Date().toISOString(),files};
validateManifest(manifest);
await writeFile(path.join(output,'source-manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({output,files:files.length,bytes:files.reduce((n,f)=>n+f.size,0),npmPackages:npmPackages.length,redistributionApproved:false}));
