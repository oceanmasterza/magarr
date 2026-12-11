import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,cp,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadRuntimeConfig} from '../src/config.mjs';
const exec=promisify(execFile),root=fileURLToPath(new URL('../',import.meta.url));
const target=path.resolve(process.argv[2]||'');
const provision=process.argv.includes('--provision');
const relative=path.relative(path.join(root,'output'),target);
if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error('Select a new source bundle inside output');
const manifest=JSON.parse(await readFile(path.join(target,'source-manifest.json'),'utf8'));
for(const item of manifest.files){
 const name=path.resolve(target,item.name),rel=path.relative(target,name);
 assert.ok(rel&&!rel.startsWith('..')&&!path.isAbsolute(rel));
 assert.equal(createHash('sha256').update(await readFile(name)).digest('hex'),item.sha256);
}
// Never copy credentials, live state or payloads. Fail if this bundle was already booted.
await mkdir(path.join(target,'runtime'));
const report={observedAt:new Date().toISOString(),passed:false,scope:provision?'Isolated source bundle with downloaded SDK and freshly built parser; host Node/Git/PDF inspector retained, not a second-machine test':'Isolated source bundle with copied local runtime dependencies; not a clean-machine installer test',checks:[]};
const settings=await loadRuntimeConfig(root),hits=[];
const stub=http.createServer((req,res)=>{hits.push(req.url);res.writeHead(503);res.end('isolated acceptance endpoint');});
await new Promise(resolve=>stub.listen(0,'127.0.0.1',resolve));
const stubUrl='http://127.0.0.1:'+stub.address().port;
const probe=http.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const env={...process.env,MAGARR_PORT:String(port),MAGARR_PDFINFO:settings.pdfinfo,MAGARR_ACCEPTANCE_KEY:'isolated-test-only'};
let child;
async function stop(){if(!child)return;const running=child;child=null;if(running.exitCode!==null)return;const closed=new Promise(resolve=>running.once('exit',resolve));running.kill();await closed;}
async function start(){
 child=spawn(process.execPath,['scripts/start-server.mjs'],{cwd:target,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{let output='';const timer=setTimeout(()=>reject(new Error('Isolated startup timed out')),30000);
 child.stdout.on('data',bytes=>{output+=bytes.toString();if(output.includes('Magarr API listening')){clearTimeout(timer);resolve();}});
 child.stderr.on('data',()=>{});child.once('error',error=>{clearTimeout(timer);reject(error);});child.once('exit',()=>{clearTimeout(timer);reject(new Error('Isolated app exited before readiness'));});
 });
}
try{
 const missing=await exec(process.execPath,['scripts/check-install.mjs'],{cwd:target,env}).then(()=>null,error=>error.stdout);
 assert.ok(missing?.includes('MISSING: Private .NET runtime'));report.checks.push('Clean bundle reports absent dependencies');
 if(provision){
  const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  for(const [script,args] of [['Install-DotnetSdk.ps1',[]],['Prepare-ArrSource.ps1',[]],['Build-ArrBridge.ps1',['-Publish']]]){
   console.log(JSON.stringify({stage:script,target}));
   const shellEnv={...env,PSModulePath:[path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/Modules'),path.join(process.env.ProgramFiles,'WindowsPowerShell/Modules')].join(';')};
   const result=await exec(shell,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(target,'scripts',script),...args],{cwd:target,env:shellEnv,windowsHide:true,maxBuffer:16*1024*1024,timeout:900000});
   await writeFile(path.join(target,'runtime',script+'.log'),result.stdout+'\n'+result.stderr,{flag:'wx'});
  }
  report.checks.push('Official SDK SHA-512 verified; pinned Sonarr fetched and Release parser built with an isolated NuGet cache');
 }else{
 await mkdir(path.join(target,'runtime/dotnet'));
 for(const item of ['dotnet.exe','host','shared','LICENSE.txt','ThirdPartyNotices.txt'])await cp(path.join(root,'runtime/dotnet',item),path.join(target,'runtime/dotnet',item),{recursive:true,errorOnExist:true,force:false});
 await cp(path.join(root,'runtime/arr-bridge'),path.join(target,'runtime/arr-bridge'),{recursive:true,errorOnExist:true,force:false});
 }
 const bridgeManifest=JSON.parse((await readFile(path.join(target,'runtime/arr-bridge/files.sha256.json'),'utf8')).replace(/^\uFEFF/,''));
 for(const file of bridgeManifest){const bytes=await readFile(path.join(target,'runtime/arr-bridge',file.path));assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);}
 await writeFile(path.join(target,'runtime/connections.json'),JSON.stringify({prowlarr:{baseUrl:stubUrl,apiKeyEnv:'MAGARR_ACCEPTANCE_KEY',indexerId:49},qbittorrent:{baseUrl:stubUrl},sabnzbd:{baseUrl:stubUrl+'/api',apiKeyEnv:'MAGARR_ACCEPTANCE_KEY'},newznab:{baseUrl:stubUrl,apiKeyEnv:'MAGARR_ACCEPTANCE_KEY'}}));
 await exec(process.execPath,['scripts/check-install.mjs'],{cwd:target,env});
 await exec(process.execPath,['scripts/seed-metadata.mjs'],{cwd:target,env});
 await exec(process.execPath,['--test','test/arr-bridge.test.mjs'],{cwd:target,env});report.checks.push('Release bridge hashes and actual parser tests pass');
 await start();const token=(await readFile(path.join(target,'runtime/api-token'),'utf8')).trim();
 const base='http://127.0.0.1:'+port,call=route=>fetch(base+'/api/v1/'+route,{headers:{Authorization:'Bearer '+token}});
 assert.equal((await fetch(base+'/api/v1/status')).status,401);assert.equal((await call('status')).status,200);
 const issueResponse=await call('issues');assert.equal(issueResponse.status,200);const count=(await issueResponse.json()).items.length;assert.equal(count,JSON.parse(await readFile(path.join(target,'data/verified-issues.json'))).issues.length);
 const originalToken=await readFile(path.join(target,'runtime/api-token'));
 const login=await fetch(base+'/api/v1/session',{method:'POST',headers:{Authorization:'Bearer '+token}});assert.equal(login.status,200);
 const setCookie=login.headers.get('set-cookie');assert.match(setCookie,/Max-Age=2592000/);assert.match(setCookie,/HttpOnly/);
 const cookie=setCookie.split(';')[0],sessionExpiry=(await login.json()).expiresAt;
 await stop();await start();assert.deepEqual(await readFile(path.join(target,'runtime/api-token')),originalToken);assert.equal((await (await call('issues')).json()).items.length,count);
 const restoredSession=await fetch(base+'/api/v1/session',{headers:{Cookie:cookie}});assert.equal(restoredSession.status,200);assert.equal((await restoredSession.json()).expiresAt,sessionExpiry);
 assert.equal((await fetch(base+'/api/v1/session',{method:'DELETE',headers:{Cookie:cookie}})).status,403);
 assert.equal((await fetch(base+'/api/v1/session',{method:'DELETE',headers:{Cookie:cookie,Origin:base}})).status,200);
 assert.equal((await fetch(base+'/api/v1/session',{headers:{Cookie:cookie}})).status,401);
 report.checks.push('30-day browser session survives process restart with unchanged expiry; logout revokes it and requires exact Origin');
 assert.equal(hits.length,0,'Fresh opt-in installation must not contact any download service');
 report.checks.push('Fresh app requires authentication and preserves catalogue/token after restart');report.checks.push('No download service requests on either startup');report.issueCount=count;report.passed=true;
}catch(error){report.failure=error.message;process.exitCode=1;}
finally{await stop();await new Promise(resolve=>stub.close(resolve));await writeFile(path.join(target,'runtime/package-acceptance.json'),JSON.stringify(report,null,2));}
console.log(JSON.stringify({target,...report}));
