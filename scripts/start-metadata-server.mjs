// Starts the Magarr metadata server. Set it up first with scripts/Setup-MetadataServer.ps1.
// Everything private (settings, TLS key, client list) is in runtime/metadata-server.
import {copyFile,readFile,readdir,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url)),directory=path.join(root,'runtime','metadata-server');
const settings=JSON.parse((await readFile(path.join(directory,'settings.json'),'utf8')).replace(/^\uFEFF/,''));
if(!Number.isInteger(settings.port)||settings.port<1024||settings.port>65535)throw Error('runtime/metadata-server/settings.json needs a port');
// Read by gpu-hub.mjs when it loads, so it is set before the import below.
if(settings.gpuHubUrl)process.env.MAGARR_GPU_HUB_URL=settings.gpuHubUrl;
const {createMetadataServer,ClientStore,CoverJobs}=await import('../src/metadata-server.mjs');
const {TitleDatabase,TITLE_DATABASE_FILE}=await import('../src/mainstream-database.mjs');
const {readHubCover,testGpuHub}=await import('../src/gpu-hub.mjs');
const {readConnectionSecrets}=await import('../src/connection-secrets.mjs');

// The server reads its own copy, so a rebuilt title database can replace the original at any time.
const source=path.join(root,settings.titleDatabase||TITLE_DATABASE_FILE);
let titles=null,loaded='';
async function loadTitles(){
 const info=await stat(source),version=Math.round(info.mtimeMs)+'-'+info.size;
 if(version===loaded)return;
 const copy=path.join(directory,'titles-'+version+'.sqlite');
 await copyFile(source,copy);
 const next=new TitleDatabase(copy),details=next.info();
 if(!details)throw Error('The title database cannot be read');
 titles?.close();titles=next;loaded=version;
 for(const name of await readdir(directory))if(/^titles-.*\.sqlite$/.test(name)&&name!==path.basename(copy))await rm(path.join(directory,name),{force:true}).catch(()=>{});
 console.log(`Titles loaded: ${details.titles}`);
}
await loadTitles();
setInterval(()=>loadTitles().catch(error=>console.error('Title reload failed: '+error.message)),60000).unref();

let hub={at:0,status:'not-configured'};
async function coverStatus(){
 if(Date.now()-hub.at<60000)return hub.status;
 hub={at:Date.now(),status:hub.status};
 try{
  if(!settings.gpuHubUrl||!(await readConnectionSecrets(root)).GPU_HUB_KEY)hub.status='not-configured';
  else{await testGpuHub(root);hub.status='ready';}
 }catch(error){if(hub.status!=='unavailable')console.error('Cover checks unavailable: '+error.message);hub.status='unavailable';}
 return hub.status;
}

const covers=new CoverJobs({identify:bytes=>readHubCover(root,bytes),active:settings.limits?.coversActive,waiting:settings.limits?.coversWaiting});
const clients=new ClientStore(path.join(directory,'clients.sqlite'));
const server=createMetadataServer({key:await readFile(path.join(directory,'server-key.pem')),cert:await readFile(path.join(directory,'server-cert.pem')),titles:()=>titles,clients,covers,coverStatus,limits:settings.limits||{}});
server.on('error',error=>{console.error('Metadata server could not start: '+error.code);process.exit(1);});
server.listen(settings.port,settings.bindAddress||'0.0.0.0',async()=>console.log(`Magarr metadata server listening on port ${settings.port}; cover checks: ${await coverStatus()}`));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{server.close();server.closeAllConnections();clients.close();titles?.close();process.exit(0);});
