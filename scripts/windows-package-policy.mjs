import {execFileSync} from 'node:child_process';
import {isBuiltin} from 'node:module';
import {readFile, lstat, mkdtemp, copyFile, rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const root=fileURLToPath(new URL('../',import.meta.url));
const git=process.platform==='win32'?path.join(process.env.ProgramFiles,'Git/cmd/git.exe'):'git';
const gitRead=(...args)=>execFileSync(git,['--no-optional-locks',...args],{cwd:root,windowsHide:true});
const project='dotnet/ArrBridge/ArrBridge.csproj';
const scripts=[
 'start-server.mjs','initialize-install.mjs','check-install.mjs','service-paths.mjs','read-startup-config.mjs',
 'telegram_bridge.py','install-telegram-packages.py','telegram_public_search.py','backup.mjs','Native-Arguments.ps1',
 'Background-Process.ps1','Windows-InstallState.ps1','Test-WindowsInstallation.ps1',
 'Start-MagarrBackground.ps1','Stop-MagarrBackground.ps1','Start-MagarrTray.ps1','Open-Magarr.ps1',
 'Install-MagarrService.ps1','Restart-MagarrService.ps1','Build-ServiceHost.ps1','Install-DotnetSdk.ps1','Prepare-ArrSource.ps1',
 'Build-ArrBridge.ps1','Install-TelegramSupport.ps1','Protect-ApiToken.ps1','Protect-RotatedToken.ps1','Protect-ConnectionSecrets.ps1',
 'Protect-ServiceSecrets.ps1','Protect-SessionStore.ps1','Protect-TelegramSecrets.ps1','Enable-Lan.ps1','Enable-PublicHttps.ps1',
 'stage-public-source.mjs','install-package.mjs','setup-progress.mjs','upgrade-state.mjs','initialize-package.mjs','Setup-Package.ps1',
 'Uninstall-Package.ps1','Prepare-InstallerPdf.ps1','build-windows-payload.mjs','build-mainstream-catalogue.mjs',
 'Verify-BundledRuntimes.ps1','Build-MagarrIcon.ps1','Build-WindowsInstaller.ps1','windows-package-policy.mjs'
];
export const fixedInputs=[...scripts.map(n=>'scripts/'+n),'.gitignore','LICENSE','package.json','package-lock.json','global.json',
 'Start-Magarr.ps1','THIRD-PARTY-NOTICES.txt','assessment/upstream-manifest.json','assessment/bridge-dependencies.json',
 'data/verified-issues.json','data/mainstream-catalogue.json','distribution/README.md','distribution/Magarr.iss','distribution/magarr.ico'];
const tracked=/^(?:src\/[\w-]+\.mjs|web\/[\w-]+\.(?:m?js|css|html|png|ico)|test\/arr-bridge\.test\.mjs|schemas\/[\w.-]+\.json|licenses\/[\w./-]+|config\/(?:connections\.example\.json|dotnet-sdk\.json|pilot-policy\.json|telegram-requirements\.txt|telegram-runtime\.json)|dotnet\/(?:ServiceHost|ArrBridge)\/[\w.-]+\.(?:cs|csproj|Config))$/;

export function windowsInputs(){
 // Only tracked names, never a recursive enumeration of the developer's src,
 // tests, config or dependency directories. Use current edits for app files.
 return gitRead('ls-tree','-rz','--name-only','HEAD','--','src','web','config','schemas','licenses','dotnet','test')
  .toString().split('\0').filter(name=>tracked.test(name)&&!/(?:support-review|^src\/(?:NzbDrone|Sonarr)|\/(?:private|\.env|credentials|secrets)(?:[./]|$))/i.test(name));
}
export async function sourceBytes(name){
 for(let file=path.join(root,name);file!==path.resolve(root);file=path.dirname(file)){
  if((await lstat(file)).isSymbolicLink())throw Error('Linked Windows staging input');
 }
 // This published bridge is the pinned parser subset, not the developer's
 // experimental full Core project. Never change the working project file.
 if(name===project){
  const bytes=gitRead('show','HEAD:'+project);
  if(!bytes.includes('../../runtime/sonarr-spike/src/NzbDrone.Common/Sonarr.Common.csproj')||
     /\.\.[\\/]\.\.[\\/]src[\\/]/i.test(bytes.toString()))throw Error('Expected the pinned Sonarr parser project');
  return bytes;
 }
 return readFile(path.join(root,name));
}
export function checkWindowsInventory(names){
 const approved=new Set([...windowsInputs(),...fixedInputs,'README.md']);
 for(const name of names){
  if(!approved.delete(name))throw Error('Unexpected or duplicate Windows source entry: '+name);
 }
 if(approved.size)throw Error('Incomplete Windows source inventory: '+approved.values().next().value);
}

// Parse import tables without evaluating any app module or starting the server.
export function checkModuleGraph(base){
 execFileSync(process.execPath,['--experimental-vm-modules','--no-warnings',fileURLToPath(import.meta.url),'--graph',base],{windowsHide:true,stdio:'pipe'});
}
if(process.argv[1]===fileURLToPath(import.meta.url)&&process.argv[2]==='--graph'){
 const base=process.argv[3];
 const inventory=new Set(JSON.parse(await readFile(path.join(base,'source-manifest.json'),'utf8')).files.map(f=>f.name));
 for(const name of inventory){
  if(!/^(?:src|scripts|web|test)\/.*\.m?js$/.test(name))continue;
  const text=await readFile(path.join(base,name),'utf8');
  const imports=new vm.SourceTextModule(text,{identifier:name}).moduleRequests.map(r=>r.specifier);
  // VM moduleRequests contains static imports and re-exports. Also check
  // literal dynamic imports without confusing UI strings like "import (MiB)".
  for(const match of text.matchAll(/(?<![.\w])import\s*\(\s*(['"`])([^'"`]+)\1/g))imports.push(match[2]);
  for(const request of imports){
   if(isBuiltin(request)||request==='megajs')continue;
   if(!request.startsWith('.')||!inventory.has(path.posix.join(path.posix.dirname(name),request)))throw Error('Unpackaged dependency in '+name);
  }
 }
}

export async function withWindowsDependencies(source,consume){
 const temp=await mkdtemp(path.join(root,'output','windows-npm-'));
 try{
  for(const name of ['package.json','package-lock.json'])await copyFile(path.join(source,name),path.join(temp,name));
  const npm=path.join(root,'runtime/node-v24.22.3-win-x64/node_modules/npm/bin/npm-cli.js');
  // npm checks the integrity of every archive. Never copy a developer's
  // node_modules (including extra packages, local edits and private files).
  const cache=path.join(process.env.LOCALAPPDATA,'npm-cache');
  execFileSync(process.execPath,[npm,'ci','--offline','--cache',cache,'--logs-dir',temp,'--no-update-notifier',
   '--ignore-scripts','--no-audit','--no-fund','--omit=dev','--no-bin-links'],{cwd:temp,windowsHide:true,stdio:'pipe'});
  await consume(path.join(temp,'node_modules'));
 }finally{await rm(temp,{recursive:true,force:true})}
}
