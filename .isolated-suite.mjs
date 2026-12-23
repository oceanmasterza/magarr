import {mkdtempSync,rmSync,existsSync,copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {execFileSync,spawnSync} from 'node:child_process';
import path from 'node:path';
const dir=mkdtempSync(path.resolve('.suite-'));
const git='C:\\Program Files\\Git\\cmd\\git.exe';
const maxBuffer=128*1024*1024;
const mode=process.argv[2]||'primary';
try{
 const tar=execFileSync(git,['archive','--format=tar','HEAD'],{maxBuffer});
 execFileSync('tar.exe',['-xf','-','-C',dir],{input:tar,maxBuffer});
 const files=execFileSync(git,['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
 const own=/^(?:web\/|src\/(?:api|arr-bridge|importer|search|worker|client-routing|upgrade-plan|manual-import|client-registry)\.mjs$|src\/backlog\.mjs$|test\/(?:app-navigation|magazine-search|static-deployment|table-preferences|wanted-issues-ui|worker|search|arr-bridge|path-mapping|usenet-clients|client-routing|download-client-settings-ui)\.test\.mjs$|scripts\/start-server\.mjs$)/;
 const additional=['scripts/check-app-browser.mjs','test/app-fixture.mjs','test/app-flows.test.mjs','test/search-import-restart.test.mjs','test/arr-parser-stream.test.mjs'];
 const siteAssets=mode==='app'?[]:execFileSync(git,['ls-files','--others','--exclude-standard','-z','--','site/img/'],{encoding:'utf8'}).split('\0').filter(name=>/^site\/img\/[\w.-]+\.(webp|png)$/.test(name));
 const integrated=mode==='app'?[]:['scripts/windows-package-policy.mjs','scripts/check-linux-health.mjs','scripts/install-linux-node.sh','scripts/stage-linux-app.sh','test/linux-packaging.test.mjs','scripts/Acceptance-WindowsPayload.ps1','scripts/Windows-InstallState.ps1','scripts/Test-WindowsInstallation.ps1'];
 for(const name of [...files,...additional,...siteAssets,...integrated]){
  if(!existsSync(name)||name.startsWith('dotnet/')||name.includes('support-review')||name.startsWith('runtime/'))continue;
  if(mode==='app'&&!own.test(name)&&!additional.includes(name))continue;
  mkdirSync(path.dirname(path.join(dir,name)),{recursive:true});
  if(name.endsWith('.sh'))writeFileSync(path.join(dir,name),readFileSync(name,'utf8').replaceAll('\r\n','\n'));
  else copyFileSync(name,path.join(dir,name));
 }
 const env={SystemRoot:process.env.SystemRoot,Path:process.env.Path,ComSpec:process.env.ComSpec,USERPROFILE:process.env.USERPROFILE,TEMP:process.env.TEMP,TMP:process.env.TMP,LOCALAPPDATA:process.env.LOCALAPPDATA};
 if(mode==='windows'){
  env.ProgramFiles=process.env.ProgramFiles;
  const args=['--test','--test-concurrency=2','test/setup-progress.test.mjs','test/native-arguments.test.mjs','test/public-site.test.mjs','test/support-surface.test.mjs','test/path-mapping.test.mjs','test/usenet-clients.test.mjs','test/search-import-restart.test.mjs','test/download-client-settings-ui.test.mjs','test/manual-import.test.mjs','test/worker.test.mjs'];
  const run=spawnSync(process.execPath,args,{env,cwd:dir,encoding:'utf8',timeout:60000,maxBuffer});
  console.log(run.stdout.slice(-1600),run.stderr.slice(-500));process.exitCode=run.status??1;
 }else{
  const input=execFileSync('tar.exe',['-cf','-','-C',dir,'.'],{maxBuffer});
  const cmd=`set -eu
    unset MAGARR_PORT MAGARR_PDFINFO
    cd /tmp
    mkdir isolated
    cd isolated
    tar -xf -
    ln -s /opt/magarr/node_modules node_modules
    mkdir -p runtime
    for seed in /opt/magarr-seed/runtime /opt/magarr-seed /opt/magarr/runtime;do
      if [ -x "$seed/dotnet/dotnet" ] && [ -f "$seed/arr-bridge/ArrBridge.dll" ];then
        ln -s "$seed/dotnet" runtime/dotnet
        ln -s "$seed/arr-bridge" runtime/arr-bridge
        echo "Offline parser fixture available"
        break
      fi
    done
    node -v
    node --test --test-concurrency=3 --test-reporter=spec test/*.test.mjs`;
  const run=spawnSync('wsl.exe',['-d','Ubuntu-24.04','--exec','docker','run','--rm','--network','none','--no-healthcheck','--pull','never','--cpus','2','--memory','2g','--tmpfs','/tmp:rw,exec,size=1536m','-i','--entrypoint','/bin/sh','magarr-linux-fly-smoke:local','-c',cmd],{input,encoding:'utf8',maxBuffer,timeout:180000});
  const out=run.stdout||'';
  console.log('snapshot',mode,files.length,'tracked paths +',additional.filter(existsSync));
  console.log(out.split('\n').filter(line=>/^([ℹ✖﹣]|v24|Offline|⚠)/.test(line)||line.includes('SKIP')||line.includes('✖')).map(line=>line.slice(0,180)).join('\n').slice(-5500));
  if(run.status!==0){
   console.log((run.stderr||'').slice(-1300));
   console.log(out.slice(-2700));
   if(run.error)console.log(run.error.code);
   process.exitCode=1;
  }
 }
}finally{rmSync(dir,{recursive:true,force:true});}
