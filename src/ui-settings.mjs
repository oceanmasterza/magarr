import {sealRestore,queueRestore} from './restore-application.mjs';
import {inPrivateFolder,writeFileAtomic} from './private-json.mjs';
import {readFile,writeFile,copyFile,mkdir,readdir,lstat} from 'node:fs/promises';
import {folderSpace} from './folder-space.mjs';
import {createSecureBackup,restoreSecureBackup} from './secure-backup.mjs';
import {createBackup,deleteBackup,snapshotArchive} from './backup.mjs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {loadRuntimeConfig} from './config.mjs';
import {loadConnections,legacyClientConfigs} from './connections.mjs';
import {readConnectionSecretsSync,writeConnectionSecrets} from './connection-secrets.mjs';
import {readFileSync,copyFileSync} from 'node:fs';
export class UiSettings {
 constructor(root){this.root=root;this.busy=false;}
 async system(){const settings=await loadRuntimeConfig(this.root),disks=await Promise.all([['Downloads',settings.downloadRoot],['Library',settings.libraryRoot]].map(async([label,directory])=>({label,path:directory,...(await folderSpace(directory)||{unavailable:true})})));return {version:'0.1.0',node:process.version,uptimeSeconds:Math.floor(process.uptime()),processId:process.pid,mode:process.env.MAGARR_SERVICE==='1'?'Windows service':'Background process',disks};}
 async backups(){const directory=path.join(this.root,'runtime','backups');let entries=[];try{entries=await readdir(directory);}catch(e){if(e.code!=='ENOENT')throw e;}const items=[];for(const name of entries.filter(n=>/^backup-[\d-]+$/.test(n))){try{const manifest=JSON.parse(await readFile(path.join(directory,name,'manifest.json'),'utf8'));items.push({name,createdAt:manifest.createdAt,files:manifest.files.length,size:manifest.files.reduce((sum,file)=>sum+(Number.isFinite(file.size)?file.size:0),0),scope:manifest.scope});}catch{}}for(const name of entries.filter(n=>/^secure-backup-\d+\.magarr$/.test(n)))items.push({name,createdAt:new Date(Number(name.match(/\d+/)[0])).toISOString(),encrypted:true,size:(await lstat(path.join(directory,name)).catch(()=>null))?.size??null,scope:'Encrypted databases, configuration and credentials'});return {items};}
 async backup(){if(this.backupBusy)throw Object.assign(Error('Backup running'),{status:409,code:'backup_running'});this.backupBusy=true;try{const directory=path.join(this.root,'runtime','backups');await mkdir(directory,{recursive:true});const name='backup-'+Date.now();const manifest=await createBackup(path.join(this.root,'runtime'),path.join(directory,name));return {name,...manifest};}finally{this.backupBusy=false;}}
 async privateBackupDirectory(){
  const directory=path.join(this.root,'runtime/connection-secrets');await mkdir(directory,{recursive:true,mode:0o700});
  for(const target of [path.join(this.root,'runtime'),directory])if((await lstat(target)).isSymbolicLink())throw Error('Linked private state');
  await inPrivateFolder(this.root);
  return directory;
 }
 async secureBackup(password){
  if(this.backupBusy)throw Object.assign(Error('Backup running'),{status:409,code:'backup_running'});this.backupBusy=true;
  try{const privateDirectory=await this.privateBackupDirectory(),envelope=await createSecureBackup(path.join(this.root,'runtime'),path.join(privateDirectory,'backup-stage-'+randomUUID()),password),directory=path.join(this.root,'runtime/backups');await mkdir(directory,{recursive:true});if((await lstat(directory)).isSymbolicLink())throw Error('Linked backup directory');const name='secure-backup-'+Date.now()+'.magarr';await writeFile(path.join(directory,name),JSON.stringify(envelope),{flag:'wx',mode:0o600});return {name,encrypted:true,createdAt:envelope.createdAt};}
  finally{this.backupBusy=false;}
 }
 async secureBackupFile(name){
  if(!/^secure-backup-\d+\.magarr$/.test(name))throw Error('Invalid backup name');const directory=path.join(this.root,'runtime/backups'),file=path.join(directory,name);for(const target of [directory,file])if((await lstat(target)).isSymbolicLink())throw Error('Linked backup file');if((await lstat(file)).size>128*1024*1024)throw Error('Backup too large');return readFile(file);
 }
 async deleteBackup(name){if(this.backupBusy)throw Object.assign(Error('Backup running'),{status:409,code:'backup_running'});return deleteBackup(path.join(this.root,'runtime','backups'),name);}
 async backupArchive(name){return snapshotArchive(path.join(this.root,'runtime','backups'),name);}
 async stageSecureRestore({envelope,password}){
  if(this.backupBusy)throw Object.assign(Error('Backup running'),{status:409,code:'backup_running'});this.backupBusy=true;
  try{const directory=await this.privateBackupDirectory();const restored=await restoreSecureBackup(envelope,password,path.join(directory,'restore-stage-'+randomUUID()),path.join(directory,'restored-runtime-'+randomUUID()));return {...restored,...await sealRestore(this.root,restored.destination)};}
  catch(error){if(error.message==='Backup password or authentication failed')throw Object.assign(Error('Backup authentication failed'),{status:400,code:'backup_authentication_failed'});throw error;}
  finally{this.backupBusy=false;}
 }
 async queueRestore(input){await this.privateBackupDirectory();return queueRestore(this.root,input);}
 async read(kind){const filename=path.join(this.root,'runtime',kind+'.json');let raw='{}';try{raw=await readFile(filename,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}return {document:JSON.parse(raw.replace(/^\uFEFF/,'')),revision:createHash('sha256').update(raw).digest('hex')};}
 readNow(kind){const filename=path.join(this.root,'runtime',kind+'.json');let raw='{}';try{raw=readFileSync(filename,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}return {document:JSON.parse(raw.replace(/^\uFEFF/,'')),revision:createHash('sha256').update(raw).digest('hex')};}
 async get(){return {settings:await this.read('settings'),connections:await this.read('connections'),effective:await loadRuntimeConfig(this.root),restartRequired:true};}
 async save({kind,document,expectedRevision,credentials={}}){
  if(!['settings','connections'].includes(kind)||this.busy)throw Object.assign(Error('Settings unavailable'),{status:409,code:'settings_busy_or_invalid'});
  const registry=kind==='connections'?this.downloadClients:null;if(registry?.busy)throw Object.assign(Error('Client settings busy'),{status:409,code:'client_registry_busy'});if(registry)registry.busy=true;
  this.busy=true;try{
   // Synchronous reads and writes below: see writeFileAtomic in private-json.mjs.
   const before=this.readNow(kind);if(before.revision!==expectedRevision)throw Object.assign(Error('Changed'),{status:409,code:'settings_changed'});
   const secrets=readConnectionSecretsSync(this.root);let newSecrets=false;
   if(!credentials||typeof credentials!=='object'||Array.isArray(credentials))throw Object.assign(Error('Invalid credentials'),{status:400,code:'Invalid credential fields'});
   document=structuredClone(document);
   for(const [service,values] of Object.entries(credentials)){
    const allowed=service==='qbittorrent'?['username','password','cookie']:['prowlarr','sabnzbd','newznab'].includes(service)?['apiKey']:[];
    if(kind!=='connections'||!document?.[service]||!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(key=>!allowed.includes(key)))throw Object.assign(Error('Invalid credentials'),{status:400,code:'Invalid credential fields'});
    for(const [key,value]of Object.entries(values)){if(typeof value!=='string'||!value||value.length>4096||/[\r\n]/.test(value))throw Object.assign(Error('Invalid credential value'),{status:400,code:'Invalid credential value'});const name='MAGARR_UI_'+randomUUID().replaceAll('-','').toUpperCase();document[service][key+'Env']=name;secrets[name]=value;newSecrets=true;}
   }
   let loaded=null;try{if(kind==='settings')await loadRuntimeConfig(this.root,process.env,document);else loaded=await loadConnections(this.root,{...process.env,...secrets},document,secrets);}catch(e){throw Object.assign(Error(e.message),{status:400,code:e.message});}
   if(registry)for(const name of ['qbittorrent','sabnzbd'])if(before.document[name]?.baseUrl!==document[name]?.baseUrl)registry.assertLegacyChange(name,before.document[name],document[name]);
   if(newSecrets)await writeConnectionSecrets(this.root,secrets);
   const filename=path.join(this.root,'runtime',kind+'.json');
   try{copyFileSync(filename,filename+'.backup-'+Date.now());}catch(e){if(e.code!=='ENOENT')throw e;}
   await writeFileAtomic(filename,JSON.stringify(document,null,2)+'\n');
   // With the live holder attached (start-server.mjs), saved connections apply now: the next
   // indexer or client call reads them. Without it they wait for a restart as before.
   const live=kind==='connections'&&typeof this.connections?.apply==='function';
   if(live){this.connections.apply(loaded);registry?.applyLegacy(await legacyClientConfigs(loaded));}
   else if(registry)for(const name of ['qbittorrent','sabnzbd'])if(JSON.stringify(before.document[name])!==JSON.stringify(document[name])||Object.keys(credentials[name]||{}).length)registry.markLegacyPending(name);
   return {...this.readNow(kind),restartRequired:!live};
  }finally{this.busy=false;if(registry)registry.busy=false;}
 }
}
