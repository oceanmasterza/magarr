import {execFileSync} from 'node:child_process';
import {isBuiltin} from 'node:module';
import {readFile, lstat, mkdtemp, copyFile, rm} from 'node:fs/promises';
import {readFileSync,statSync} from 'node:fs';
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
 'Verify-BundledRuntimes.ps1','Build-MagarrIcon.ps1','Build-MagarrLauncher.ps1','Build-WindowsInstaller.ps1','windows-package-policy.mjs'
];
const relayFiles=['engine.mjs','store.mjs','validation.mjs','credentials.mjs','dcc-settings.mjs','dcc-listener.mjs',
 'create-dcc-certificate.ps1','configure-dcc-firewall.ps1','request-dcc-firewall.ps1','LICENSE','THIRD-PARTY-NOTICES.md',
 ...['services/dcc','services/dccPaths','services/dccReceiver','services/dccTls','utils/capUtf8','utils/diskSpace','utils/ipGuard'].map(n=>'vendor/lurker/'+n+'.js')];
export const fixedInputs=[...relayFiles.map(n=>'src/relay/'+n),...scripts.map(n=>'scripts/'+n),'.gitignore','LICENSE','package.json','package-lock.json','global.json',
 'Start-Magarr.ps1','THIRD-PARTY-NOTICES.txt','assessment/upstream-manifest.json','assessment/bridge-dependencies.json',
 'data/verified-issues.json','data/mainstream-catalogue.json','data/title-database.sqlite','site/catalogue/mainstream-v1.json','distribution/README.md','distribution/Magarr.iss','distribution/Launcher.cs','distribution/QuietTasks.ps1','distribution/magarr.ico'];
const tracked=/^(?:src\/[\w-]+\.mjs|web\/[\w-]+\.(?:m?js|css|html|png|ico)|test\/arr-bridge\.test\.mjs|schemas\/[\w.-]+\.json|licenses\/[\w./-]+|config\/(?:connections\.example\.json|dotnet-sdk\.json|pilot-policy\.json|telegram-requirements\.txt|telegram-runtime\.json|metadata-server\.json)|dotnet\/(?:ServiceHost|ArrBridge)\/[\w.-]+\.(?:cs|csproj|Config))$/;

const approvedName=name=>tracked.test(name)&&!/(?:support-review|^src\/metadata-server\.mjs$|^src\/(?:NzbDrone|Sonarr)|\/(?:private|\.env|credentials|secrets)(?:[./]|$))/i.test(name);

// The start script reads this helper only inside a developer's own Python
// environment (runtime/cover-barcode). Setup creates no such environment.
export const unpackagedHelpers=['scripts/cover_barcode.py'];
const staticImport=/(?:^|[;}\n])\s*(?:import|export)\s*(?:[\w$\s,{}*]+?\bfrom\s*)?(['"])([^'"\n]+)\1/g;
const dynamicImport=/(?<![.\w])import\s*\(\s*(['"`])([^'"`\n]+)\1/g;
const importsOf=text=>[...text.matchAll(staticImport),...text.matchAll(dynamicImport)].map(match=>match[2]);
// Every file the installed server opens: the import graph of the start script,
// the helper scripts and data files that graph names, and the page with every
// asset it loads or api.mjs serves. Reads text only; no app module is evaluated.
export function runtimeNeeds(base=root){
 const isFile=name=>{try{return statSync(path.join(base,name)).isFile()}catch{return false}};
 const read=name=>readFileSync(path.join(base,name),'utf8');
 const files=new Set(),packages=new Set(),broken=[];
 const queue=['scripts/start-server.mjs'];
 while(queue.length){
  const name=queue.pop();
  if(files.has(name))continue;
  if(!isFile(name)){broken.push(name);continue}
  files.add(name);
  const text=read(name),dir=path.posix.dirname(name);
  for(const request of importsOf(text)){
   if(isBuiltin(request))continue;
   if(request.startsWith('.'))queue.push(path.posix.join(dir,request));
   else packages.add(request.split('/').slice(0,request.startsWith('@')?2:1).join('/'));
  }
  const helper=candidate=>{
   const file=path.posix.normalize(candidate);
   if(!file.startsWith('..')&&!/^(?:runtime|node_modules|output|test)\//.test(file)&&isFile(file))files.add(file);
  };
  // 'scripts/Protect-ApiToken.ps1', './request-dcc-firewall.ps1', and the
  // path.join(root,'scripts','telegram_bridge.py') form.
  for(const [, ,literal] of text.matchAll(/(['"`])((?:\.{1,2}\/)?(?:[\w.-]+\/)*[\w-][\w.-]*\.(?:ps1|py|json|sql|sqlite|txt))\1/g)){
   if(literal.startsWith('.'))helper(path.posix.join(dir,literal));
   else if(literal.includes('/'))helper(literal);
   else if(/\.(?:ps1|py)$/.test(literal)){helper('scripts/'+literal);helper(literal)}
  }
  for(const match of text.matchAll(/(['"])(config|data|schemas|scripts|assets|site)\1\s*,\s*(['"])([\w./-]+)\3(?:\s*,\s*(['"])([\w./-]+)\5)?/g))helper([match[2],match[4],match[6]].filter(Boolean).join('/'));
 }
 // api.mjs reads every listed asset when it starts: one missing file stops the server.
 const served=new Set([...read('src/api.mjs').matchAll(/\[\s*'([\w.-]+)'\s*,\s*'(?:text|image|application|font)\/[\w.+-]+'\s*\]/g)].map(match=>'web/'+match[1]));
 const page=new Set(),pages=['web/index.html'];
 while(pages.length){
  const name=pages.pop();
  if(page.has(name))continue;
  if(!isFile(name)){broken.push(name);continue}
  page.add(name);
  if(!/\.(?:html|m?js|css)$/.test(name))continue;
  const text=read(name);
  const requests=name.endsWith('.html')?[...text.matchAll(/\b(?:src|href)="([^"#]+)"/g)].map(match=>match[1])
   :name.endsWith('.css')?[...text.matchAll(/url\(\s*['"]?([^'")]+)/g)].map(match=>match[1]):importsOf(text);
  for(const request of requests){
   if(/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(request))continue;
   const file=request.split(/[?#]/)[0];
   if(file)pages.push(file.startsWith('/')?'web'+file:path.posix.join(path.posix.dirname(name),file));
  }
 }
 return {files:[...new Set([...files,...served,...page])].sort(),packages:[...packages].sort(),broken,unserved:[...page].filter(name=>!served.has(name)).sort()};
}

export function windowsInputs(){
 // Only tracked names, never a recursive enumeration of the developer's src,
 // tests, config or dependency directories. Use current edits for app files.
 // A new file the server needs is added by its approved name before its first
 // commit, so a build never lacks a file that the working tree runs with.
 const names=gitRead('ls-tree','-rz','--name-only','HEAD','--','src','web','config','schemas','licenses','dotnet','test').toString().split('\0');
 return [...new Set([...names,...runtimeNeeds().files])].filter(approvedName);
}
// A private LAN address names the developer's own network; a network range
// such as 192.168.0.0/16 is not an address. Host names that must never ship
// are listed, comma-separated, in MAGARR_PRIVATE_HOSTS on the build machine,
// so the names themselves are not written into this repository.
export function privateReference(text,hosts=process.env.MAGARR_PRIVATE_HOSTS){
 const lan=/192\.168\.\d{1,3}\.\d{1,3}(?![\d/])/.exec(text)?.[0];if(lan)return lan;
 const lower=String(text).toLowerCase();
 for(const host of String(hosts||'').toLowerCase().split(',').map(value=>value.trim()).filter(value=>/^[a-z0-9.-]{4,253}$/.test(value)))if(lower.includes(host))return host;
 return null;
}
// The one file that names our own server's address, on purpose. See Setup-MetadataServer.ps1.
export const serverAddressFile='config/metadata-server.json';
// Throws the name of the first file the server needs that the list lacks.
export function checkRuntimeNeeds(names,base=root){
 const packaged=new Set(names),needs=runtimeNeeds(base);
 if(needs.broken.length)throw Error('Run-time file does not exist: '+needs.broken[0]);
 if(needs.unserved.length)throw Error('Page asset has no route in src/api.mjs: '+needs.unserved[0]);
 for(const name of needs.files){
  if(!packaged.has(name)&&!unpackagedHelpers.includes(name))throw Error('Run-time file missing from the Windows package: '+name);
 }
 const dependencies=JSON.parse(readFileSync(path.join(base,'package.json'),'utf8')).dependencies||{};
 for(const name of needs.packages)if(!Object.hasOwn(dependencies,name))throw Error('Run-time package missing from package.json dependencies: '+name);
 return needs;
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
 checkRuntimeNeeds(names);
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
   if(isBuiltin(request)||request==='megajs'||request==='irc-framework')continue;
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
