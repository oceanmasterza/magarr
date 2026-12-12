import {readFile,writeFile,mkdir,readdir,copyFile,lstat} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd(),source=path.resolve(process.argv[2]||''),output=path.join(root,'output','windows-payload-'+Date.now());
if(!source.startsWith(path.join(root,'output')+path.sep))throw Error('Select an audited source candidate inside output');
const sourceManifest=JSON.parse(await readFile(path.join(source,'source-manifest.json'),'utf8'));
if(sourceManifest.type!=='public-source-candidate'||!sourceManifest.credentialAudit)throw Error('A credential-audited source candidate is required');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const verification=JSON.parse((await readFile(path.join(root,'runtime/bundled-dependency-verification.json'),'utf8')).replace(/^\uFEFF/,''));
if(verification.schemaVersion!==1||!Array.isArray(verification.files)||verification.files.length<100)throw Error('Run Verify-BundledRuntimes.ps1 before packaging');
const verifiedDependencies=new Map(verification.files.map(file=>[path.resolve(root,file.name),file.sha256]));
const sourcePackage=JSON.parse(await readFile(path.join(source,'package.json'),'utf8'));
const lockfile=JSON.parse(await readFile(path.join(root,'package-lock.json'),'utf8'));
if(lockfile.lockfileVersion!==3||lockfile.name!=='magarr')throw Error('Unexpected package-lock.json');
const expectedDeps=sourcePackage.dependencies||{};
for(const [name,version] of Object.entries(expectedDeps)){
 const locked=lockfile.packages?.['node_modules/'+name];
 if(!locked||locked.version!==version)throw Error('package-lock does not pin '+name+'@'+version);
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
async function tree(from,prefix){for(const item of await readdir(from,{withFileTypes:true})){if(item.isSymbolicLink())throw Error('Linked payload dependency');if(item.name.endsWith('.pdb'))continue;const file=path.join(from,item.name),name=prefix+'/'+item.name;if(item.isDirectory())await tree(file,name);else await add(file,name);}}
for(const file of sourceManifest.files){
 if(file.name==='package.json')continue;
 await add(path.join(source,file.name),file.name,file.sha256);
}
// Offline installer: ship lockfile-pinned node_modules and empty package dependencies.
const npmPackages=Object.keys(lockfile.packages||{}).filter(key=>key.startsWith('node_modules/'));
if(!npmPackages.length)throw Error('package-lock has no node_modules entries to bundle');
for(const key of npmPackages){
 const meta=lockfile.packages[key];
 const packageJsonPath=path.join(root,key,'package.json');
 const installed=JSON.parse(await readFile(packageJsonPath,'utf8'));
 if(meta.version&&installed.version!==meta.version)throw Error('Installed npm package version mismatch: '+key);
 if(meta.name&&installed.name!==meta.name)throw Error('Installed npm package name mismatch: '+key);
}
await tree(path.join(root,'node_modules'),'node_modules');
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
const manifest={schemaVersion:1,type:'windows-package-candidate',version:'0.1.0',redistributionApproved:false,sourceCredentialAudit:true,npmBundled:true,createdAt:new Date().toISOString(),files};
await writeFile(path.join(output,'source-manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({output,files:files.length,bytes:files.reduce((n,f)=>n+f.size,0),npmPackages:npmPackages.length,redistributionApproved:false}));
