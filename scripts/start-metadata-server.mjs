// Starts the Magarr metadata server. Set it up first with scripts/Setup-MetadataServer.ps1.
// Everything private (settings, TLS key, client list, log) is in runtime/metadata-server.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {X509Certificate} from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url)),directory=path.join(root,'runtime','metadata-server');
// Apply the saved Hub address before loading server dependencies: metadata-server
// imports gpu-hub, which captures this setting when its module is evaluated.
let settings,settingsError;
try{
 settings=JSON.parse((await readFile(path.join(directory,'settings.json'),'utf8')).replace(/^\uFEFF/,''));
 if(!Number.isInteger(settings?.port)||settings.port<1024||settings.port>65535)throw Error('"port" must be a number from 1024 to 65535.');
}catch(error){settingsError=error;}
if(settings?.gpuHubUrl)process.env.MAGARR_GPU_HUB_URL=settings.gpuHubUrl;
const {fileLog,startProblem}=await import('../src/metadata-server.mjs');
// The server runs without a window, so its lines go to runtime/metadata-server/server.log as well.
// No line holds a search, an address or an image.
const log=fileLog(path.join(directory,'server.log'),{echo:text=>process.stdout.write(text)});
const stop=(error,step)=>{log('Metadata server could not start. '+startProblem(error,step));process.exit(1);};
if(settingsError)stop(settingsError,'settings');

const {createMetadataServer,ClientStore,CoverJobs,TitleSource,TITLE_DATABASE_FILE,keptAnswer}=await import('../src/metadata-server.mjs');
const {TitleDatabase}=await import('../src/mainstream-database.mjs');
const {readHubCover,testGpuHub}=await import('../src/gpu-hub.mjs');
const {readConnectionSecrets}=await import('../src/connection-secrets.mjs');

// The whole title database is held in memory. A rebuilt file is picked up within a minute;
// a file that cannot be read is refused and the titles already loaded stay in use.
const source=new TitleSource({file:path.join(root,settings.titleDatabase||TITLE_DATABASE_FILE),open:bytes=>TitleDatabase.inMemory(bytes),log});
try{await source.refresh();}catch(error){stop(error,'titles');}
setInterval(()=>source.refresh().catch(error=>log('The title database file could not be read ('+(error.code||error.message)+'); the titles already loaded stay in use.')),60000).unref();

// GPU Hub can take seconds to answer. A health check never waits for it: it gets the last known
// state, and a state older than a minute is checked again in the background.
let hubStatus='not-configured';
const coverStatus=keptAnswer(async()=>{
 try{
  if(!settings.gpuHubUrl||!(await readConnectionSecrets(root)).GPU_HUB_KEY)hubStatus='not-configured';
  else{await testGpuHub(root);if(hubStatus==='unavailable')log('Cover checks are available again.');hubStatus='ready';}
 }catch(error){if(hubStatus!=='unavailable')log('Cover checks unavailable: '+error.message);hubStatus='unavailable';}
 return hubStatus;
});

let key,cert;
try{key=await readFile(path.join(directory,'server-key.pem'));cert=await readFile(path.join(directory,'server-cert.pem'));}catch(error){stop(error,'certificate');}
const limits=settings.limits||{};
const covers=new CoverJobs({identify:bytes=>readHubCover(root,bytes),active:limits.coversActive,waiting:limits.coversWaiting,waitingPerClient:limits.coversWaitingPerClient});
const clients=new ClientStore(path.join(directory,'clients.sqlite'));
// Apps trust this exact certificate, so the day it ends is the day every app is cut off.
let server,certificateExpires=null;
try{
 certificateExpires=new Date(new X509Certificate(cert).validTo).toISOString();
 const days=Math.floor((Date.parse(certificateExpires)-Date.now())/86400000);
 if(days<180)log(days<0?'The certificate has expired. Apps refuse it until a new one is made and they are upgraded.':'The certificate ends in '+days+' days. Plan a new one with Setup-MetadataServer.ps1 -NewCertificate and a new installer.');
 server=createMetadataServer({key,cert,titles:()=>source.titles(),clients,covers,coverStatus,limits,log,details:()=>({...source.status(),certificateExpires})});
}catch(error){stop(error,'certificate');}
server.on('error',error=>stop(error,'listen'));
server.listen(settings.port,settings.bindAddress||'0.0.0.0',async()=>log(`Magarr metadata server listening on port ${settings.port}; cover checks: ${await coverStatus()}`));

// Once an hour, what the server did: counts only.
let last={...server.counts};
setInterval(()=>{
 const now={...server.counts},since=name=>now[name]-last[name];last=now;
 if(since('requests'))log(`Last hour: ${since('requests')} requests, ${since('searches')} title searches, ${since('covers')} covers, ${since('limited')} over a limit, ${since('failed')} failed.`);
},3600000).unref();

let stopping=false;
for(const signal of ['SIGINT','SIGTERM','SIGBREAK'])process.on(signal,()=>{
 if(stopping)return;stopping=true;
 log('Metadata server stopping.');
 // Answers in progress get a moment to finish; then every connection is closed.
 server.close(()=>{clients.close();source.close();process.exit(0);});
 server.closeIdleConnections();
 setTimeout(()=>{server.closeAllConnections();clients.close();source.close();process.exit(0);},3000).unref();
});
// An error nothing handled: where it happened is logged, never its message (a message can repeat a search).
// The server then stops, and Windows starts it again within a minute.
const unexpected=error=>{
 const where=/\(?([^()\s]+:\d+):\d+\)?/.exec(String(error?.stack||'').split('\n')[1]||'')?.[1]||'';
 log('Unexpected error: '+(error?.code||error?.name||'error')+(where?' at '+path.basename(where):'')+'. The server is stopping.');
 process.exit(1);
};
process.on('uncaughtException',unexpected);
process.on('unhandledRejection',unexpected);
