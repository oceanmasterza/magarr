import {mkdir,readdir,readFile,writeFile,lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {windowsInputs,fixedInputs,sourceBytes,checkModuleGraph,checkRuntimeNeeds,privateReference,serverAddressFile} from './windows-package-policy.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const destination=path.join(root,'output','public-source-candidate-'+Date.now());
const windows=process.argv.includes('--windows');
const names=[...fixedInputs];
const excluded=new Set(['src/support-review.mjs','test/support-review.test.mjs','test/usefultrash-results.test.mjs','test/fixtures/usefultrash-negative-releases.json',serverAddressFile]);
const upstreamDirectory=/^(NzbDrone(\..+)?|Sonarr\..+|ServiceHelpers|Libraries|Targets)$/;
const upstreamFile=/^(Sonarr\.sln(\.DotSettings)?|stylecop\.json|NuGet\.Config|Directory\.Build\.(props|targets)|\.globalconfig|omnisharp\.json|postgres\.runsettings|coverlet\.runsettings)$/;
async function collect(directory){for(const entry of await readdir(path.join(root,directory),{withFileTypes:true})){if(directory==='src'&&(entry.isDirectory()?upstreamDirectory:upstreamFile).test(entry.name))continue;const name=directory+'/'+entry.name;if(excluded.has(name))continue;if(entry.isSymbolicLink())throw Error('Source links are not allowed');if(entry.isDirectory())await collect(name);else if(entry.isFile())names.push(name);}}
if(windows){
 names.push(...windowsInputs());
 // Titles come from our server, so an installer without its address could not find any.
 if(!names.includes(serverAddressFile))throw Error('Run scripts/Setup-MetadataServer.ps1 first: '+serverAddressFile+' is missing');
}else{
 for(const directory of ['src','web','test','schemas','licenses','config'])await collect(directory);
 for(const directory of ['dotnet/ArrBridge','dotnet/ServiceHost'])for(const file of await readdir(path.join(root,directory),{withFileTypes:true}))if(file.isFile()&&/\.(cs|csproj|Config)$/.test(file.name))names.push(directory+'/'+file.name);
 names.push('scripts/acceptance-fresh-install.mjs');
}
const secrets=[];
if(process.argv.includes('--audit-local')){
 // Read the local key ONLY as a forbidden-content fingerprint. This path is
 // never added to names/sources, which exclusively determine packaged files.
 try{const privateSettings=JSON.parse(await readFile(path.join(root,'runtime/connection-secrets/publication-discovery.json'),'utf8'));if(typeof privateSettings.googleBooksApiKey==='string'&&privateSettings.googleBooksApiKey.length>=8)secrets.push(privateSettings.googleBooksApiKey);}catch(error){if(error.code!=='ENOENT')throw Error('Cannot complete Google credential exclusion audit');}
 for(const file of ['runtime/api-token','runtime/connection-secrets/values.json','runtime/telegram/secret.json','runtime/connection-secrets/proxy.json','runtime/connection-secrets/direct-downloads.json','runtime/connection-secrets/direct-sources.json']){
  try{const raw=await readFile(path.join(root,file),'utf8');if(file.endsWith('api-token'))secrets.push(raw.trim());else{const walk=v=>{if(typeof v==='string'&&v.length>=8)secrets.push(v);else if(v&&typeof v==='object')Object.values(v).forEach(walk);};walk(JSON.parse(raw));}}catch(error){if(error.code!=='ENOENT')throw Error('Cannot complete local credential audit');}
 }
 try{const discovery=JSON.parse(await readFile(path.join(root,'runtime/connection-secrets/discovery-providers.json'),'utf8'));for(const key of ['annasMirror','libgenMirror']){const value=discovery.settings?.[key];if(typeof value==='string'&&value.length>=8)secrets.push(value);}}catch(error){if(error.code!=='ENOENT')throw Error('Cannot complete discovery endpoint audit');}
 for(const name of ['direct-feeds.json','direct-feed-state.json']){try{const raw=JSON.parse(await readFile(path.join(root,'runtime/connection-secrets',name),'utf8'));const walk=value=>{if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){if(key==='url'&&typeof item==='string')secrets.push(item);else if(typeof item==='object')walk(item);}};walk(raw);}catch(error){if(error.code!=='ENOENT')throw Error('Cannot complete direct feed endpoint audit');}}
 for(const privateFile of ['connect.json','import-lists.json']){try{const config=JSON.parse(await readFile(path.join(root,'runtime/connection-secrets',privateFile),'utf8'));for(const item of config.items||[])if(typeof item.url==='string')secrets.push(item.url);}catch(error){if(error.code!=='ENOENT')throw Error('Cannot complete endpoint credential audit');}}
}
const manifest={schemaVersion:1,type:'public-source-candidate',windows,redistributionApproved:false,credentialAudit:process.argv.includes('--audit-local'),createdAt:new Date().toISOString(),files:[]};
const sources=[];
for(const name of [...new Set(names)].sort()){
 if(name.startsWith('runtime/'))throw Error('Private runtime files cannot enter the source package');
 if(!(await lstat(path.join(root,name))).isFile())throw Error('Expected regular source file');
 const bytes=windows?await sourceBytes(name):await readFile(path.join(root,name)),text=bytes.toString('utf8');
 if(secrets.filter(s=>s.length>=8).some(s=>text.includes(s)))throw Error('Private credential detected in source candidate');
 if(process.env.USERNAME&&text.toLowerCase().includes('c:\\users\\'+process.env.USERNAME.toLowerCase()+'\\'))throw Error('Personal home path detected');
 if(windows&&name!==serverAddressFile&&privateReference(text))throw Error('Company host or LAN address in '+name);
 sources.push({name,bytes});
}
await mkdir(destination,{recursive:false});
for(const {name,bytes}of sources){const target=path.join(destination,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes,{flag:'wx'});manifest.files.push({name,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});}
await writeFile(path.join(destination,'README.md'),sources.find(file=>file.name==='distribution/README.md').bytes,{flag:'wx'});
manifest.files.push({name:'README.md',sha256:createHash('sha256').update(await readFile(path.join(destination,'README.md'))).digest('hex')});
await writeFile(path.join(destination,'source-manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
if(windows){checkModuleGraph(destination);checkRuntimeNeeds(manifest.files.map(file=>file.name));}
console.log(JSON.stringify({destination,files:manifest.files.length,credentialAudit:manifest.credentialAudit,redistributionApproved:false}));
