import {mkdir,readdir,readFile,writeFile,lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
const destination=path.join(root,'output','public-source-candidate-'+Date.now());
const names=[];
const excluded=new Set(['test/usefultrash-results.test.mjs','test/fixtures/usefultrash-negative-releases.json']);
const upstreamDirectory=/^(NzbDrone(\..+)?|Sonarr\..+|ServiceHelpers|Libraries|Targets)$/;
const upstreamFile=/^(Sonarr\.sln(\.DotSettings)?|stylecop\.json|NuGet\.Config|Directory\.Build\.(props|targets)|\.globalconfig|omnisharp\.json|postgres\.runsettings|coverlet\.runsettings)$/;
async function collect(directory){for(const entry of await readdir(path.join(root,directory),{withFileTypes:true})){if(directory==='src'&&(entry.isDirectory()?upstreamDirectory:upstreamFile).test(entry.name))continue;const name=directory+'/'+entry.name;if(excluded.has(name))continue;if(entry.isSymbolicLink())throw Error('Source links are not allowed');if(entry.isDirectory())await collect(name);else if(entry.isFile())names.push(name);}}
for(const directory of ['src','web','test','schemas','licenses','config'])await collect(directory);
for(const directory of ['dotnet/ArrBridge','dotnet/ServiceHost'])for(const file of await readdir(path.join(root,directory),{withFileTypes:true}))if(file.isFile()&&/\.(cs|csproj|Config)$/.test(file.name))names.push(directory+'/'+file.name);
const scripts=['start-server.mjs','initialize-install.mjs','check-install.mjs','service-paths.mjs','read-startup-config.mjs','telegram_bridge.py','install-telegram-packages.py','telegram_public_search.py','backup.mjs','Native-Arguments.ps1','Background-Process.ps1','Start-MagarrBackground.ps1','Stop-MagarrBackground.ps1','Start-MagarrTray.ps1','Open-Magarr.ps1','Install-MagarrService.ps1','Restart-MagarrService.ps1','Build-ServiceHost.ps1','Install-DotnetSdk.ps1','Prepare-ArrSource.ps1','Build-ArrBridge.ps1','Install-TelegramSupport.ps1','Protect-ApiToken.ps1','Protect-RotatedToken.ps1','Protect-ConnectionSecrets.ps1','Protect-ServiceSecrets.ps1','Protect-SessionStore.ps1','Protect-TelegramSecrets.ps1','Enable-Lan.ps1','Enable-PublicHttps.ps1','stage-public-source.mjs','acceptance-fresh-install.mjs','install-package.mjs','setup-progress.mjs','upgrade-state.mjs','initialize-package.mjs','Setup-Package.ps1','Uninstall-Package.ps1','Prepare-InstallerPdf.ps1','build-windows-payload.mjs','build-mainstream-catalogue.mjs','Verify-BundledRuntimes.ps1','Build-MagarrIcon.ps1','Build-WindowsInstaller.ps1'];
names.push(...scripts.map(n=>'scripts/'+n),'.gitignore','LICENSE','package.json','package-lock.json','global.json','Start-Magarr.ps1','THIRD-PARTY-NOTICES.txt','assessment/upstream-manifest.json','assessment/bridge-dependencies.json','data/verified-issues.json','data/mainstream-catalogue.json','distribution/README.md','distribution/Magarr.iss','distribution/magarr.ico','scripts/Build-MagarrIcon.ps1');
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
const manifest={schemaVersion:1,type:'public-source-candidate',redistributionApproved:false,credentialAudit:process.argv.includes('--audit-local'),createdAt:new Date().toISOString(),files:[]};
const sources=[];
for(const name of [...new Set(names)].sort()){
 if(name.startsWith('runtime/'))throw Error('Private runtime files cannot enter the source package');
 if(!(await lstat(path.join(root,name))).isFile())throw Error('Expected regular source file');
 const bytes=await readFile(path.join(root,name)),text=bytes.toString('utf8');
 if(secrets.filter(s=>s.length>=8).some(s=>text.includes(s)))throw Error('Private credential detected in source candidate');
 if(process.env.USERNAME&&text.toLowerCase().includes('c:\\users\\'+process.env.USERNAME.toLowerCase()+'\\'))throw Error('Personal home path detected');
 sources.push({name,bytes});
}
await mkdir(destination,{recursive:false});
for(const {name,bytes}of sources){const target=path.join(destination,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes,{flag:'wx'});manifest.files.push({name,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});}
await writeFile(path.join(destination,'README.md'),await readFile(path.join(root,'distribution/README.md')),{flag:'wx'});
manifest.files.push({name:'README.md',sha256:createHash('sha256').update(await readFile(path.join(destination,'README.md'))).digest('hex')});
await writeFile(path.join(destination,'source-manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({destination,files:manifest.files.length,credentialAudit:manifest.credentialAudit,redistributionApproved:false}));
