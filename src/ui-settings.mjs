import {sealRestore,queueRestore} from './restore-application.mjs';
import {keepSavedCopy} from './store-recovery.mjs';
import {inPrivateFolder,writeFileAtomic} from './private-json.mjs';
import {readFile,writeFile,copyFile,mkdir,readdir,lstat} from 'node:fs/promises';
import {folderSpace} from './folder-space.mjs';
import {createSecureBackup,restoreSecureBackup} from './secure-backup.mjs';
import {createBackup,deleteBackup,snapshotArchive,restoreBackup,backupKind} from './backup.mjs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {loadRuntimeConfig} from './config.mjs';
import {loadConnections,legacyClientConfigs} from './connections.mjs';
import {readConnectionSecretsSync,writeConnectionSecrets} from './connection-secrets.mjs';
import {readFileSync,copyFileSync,readdirSync,unlinkSync} from 'node:fs';
import {settingsErrorCode,keptSettingsCopies,liveSettings,restartNeeded} from './settings-errors.mjs';
import {createServer} from 'node:net';
// True when nothing listens on the port yet. A port that is taken would stop Magarr from starting after the restart.
export const portFree=(port,address='127.0.0.1')=>new Promise(resolve=>{const probe=createServer();probe.unref();probe.once('error',error=>resolve(error.code!=='EADDRINUSE'&&error.code!=='EACCES'));probe.listen(port,address,()=>probe.close(()=>resolve(true)));});
// What went wrong with a backup or a restore, as a code the Backup page explains. Unknown failures stay as they are.
const backupFailures={
 'Invalid backup password':[400,'invalid_backup_password'],
 'Backup exceeds supported size':[413,'backup_too_large'],
 'Backup password or authentication failed':[400,'backup_authentication_failed'],
 'Backup database integrity failed':[400,'backup_file_damaged'],'Backup checksum mismatch':[400,'backup_file_damaged'],'Invalid backup manifest':[400,'backup_file_damaged'],
 'Invalid encrypted backup':[400,'backup_file_damaged'],'Invalid backup encoding':[400,'backup_file_damaged'],'Invalid backup inventory':[400,'backup_file_damaged'],'Invalid backup file':[400,'backup_file_damaged'],'Invalid backup checksum':[400,'backup_file_damaged'],
 'Unsupported Telegram restore schema':[400,'backup_version_unsupported'],'Backup made by a newer version':[400,'backup_version_unsupported'],
 'Invalid restore confirmation':[400,'restore_confirmation_required'],'Invalid restore ID':[400,'restore_not_found'],'Invalid or expired restore':[409,'restore_expired'],'Restored file changed':[409,'restore_expired'],
 'No databases found to back up':[409,'nothing_to_back_up']
};
export function backupFailure(error){
 if(error?.status)return error;
 if(error?.code==='ENOENT'&&/restore-manifest\.json/.test(String(error.path||'')))return Object.assign(Error('Invalid restore ID'),{status:400,code:'restore_not_found'});
 if(error?.code==='EEXIST'&&/pending-restore\.json/.test(String(error.path||'')))return Object.assign(Error('Restore already queued'),{status:409,code:'restore_already_queued'});
 if(['ENOSPC','EDQUOT'].includes(error?.code))return Object.assign(Error('Backup folder is full'),{status:507,code:'backup_folder_full'});
 if(['ENOENT','EACCES','EPERM','ENOTDIR'].includes(error?.code))return Object.assign(Error('Backup folder unavailable'),{status:409,code:'backup_folder_unavailable'});
 const known=backupFailures[error?.message];return known?Object.assign(Error(error.message),{status:known[0],code:known[1]}):error;
}
// The most an encrypted backup can hold: it is built and checked in memory.
export const secureBackupLimitBytes=64*1024*1024;
export class UiSettings {
 constructor(root){this.root=root;this.busy=false;}
 async system(){const settings=await loadRuntimeConfig(this.root),disks=await Promise.all([['Downloads',settings.downloadRoot],['Library',settings.libraryRoot]].map(async([label,directory])=>({label,path:directory,...(await folderSpace(directory)||{unavailable:true})})));return {version:'0.1.0',node:process.version,uptimeSeconds:Math.floor(process.uptime()),processId:process.pid,mode:process.env.MAGARR_SERVICE==='1'?'Windows service':'Background process',disks};}
 // Where backups are written: the folder chosen in Settings → General, or runtime/backups.
 async backupDirectory(){let folder=null;try{folder=(await loadRuntimeConfig(this.root)).backupFolder;}catch{/* Damaged settings: the default folder still works. */}return folder||path.join(this.root,'runtime','backups');}
 async openBackupDirectory(){const directory=await this.backupDirectory();try{await mkdir(directory,{recursive:true});if(!(await lstat(directory)).isDirectory())throw Error('Not a folder');}catch{throw Object.assign(Error('Backup folder unavailable'),{status:409,code:'backup_folder_unavailable'});}return directory;}
 async backups(){const directory=await this.backupDirectory();let entries=[];try{entries=await readdir(directory);}catch(e){if(!['ENOENT','EACCES','EPERM','ENOTDIR'].includes(e.code))throw e;return {items:[],folder:directory,unavailable:true,limitBytes:secureBackupLimitBytes};}const items=[];for(const name of entries.filter(n=>/^backup-[\d-]+$/.test(n))){try{const manifest=JSON.parse(await readFile(path.join(directory,name,'manifest.json'),'utf8'));items.push({name,createdAt:manifest.createdAt,files:manifest.files.length,size:manifest.files.reduce((sum,file)=>sum+(Number.isSafeInteger(file.size)?file.size:0),0),scope:manifest.scope});}catch{}}for(const name of entries.filter(n=>/^secure-backup-\d+\.magarr$/.test(n))){let size=null;try{size=(await lstat(path.join(directory,name))).size;}catch{}items.push({name,createdAt:new Date(Number(name.match(/\d+/)[0])).toISOString(),encrypted:true,size,scope:'Encrypted databases, configuration and credentials'});}items.sort((a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));return {items,folder:directory,limitBytes:secureBackupLimitBytes};}
 async backup(){if(this.backupBusy)throw Object.assign(Error('Backup running'),{status:409,code:'backup_running'});this.backupBusy=true;try{const directory=await this.openBackupDirectory();const name='backup-'+Date.now();const manifest=await createBackup(path.join(this.root,'runtime'),path.join(directory,name));return {name,...manifest};}catch(error){throw backupFailure(error);}finally{this.backupBusy=false;}}
 async privateBackupDirectory(){
  const directory=path.join(this.root,'runtime/connection-secrets');await mkdir(directory,{recursive:true,mode:0o700});
  for(const target of [path.join(this.root,'runtime'),directory])if((await lstat(target)).isSymbolicLink())throw Error('Linked private state');
  await inPrivateFolder(this.root);
  return directory;
 }
 async secureBackup(password){
  if(this.backupBusy)throw Object.assign(Error('Backup running'),{status:409,code:'backup_running'});this.backupBusy=true;
  try{const privateDirectory=await this.privateBackupDirectory(),envelope=await createSecureBackup(path.join(this.root,'runtime'),path.join(privateDirectory,'backup-stage-'+randomUUID()),password),directory=await this.openBackupDirectory();if((await lstat(directory)).isSymbolicLink())throw Error('Linked backup directory');const name='secure-backup-'+Date.now()+'.magarr';await writeFile(path.join(directory,name),JSON.stringify(envelope),{flag:'wx',mode:0o600});return {name,encrypted:true,createdAt:envelope.createdAt};}
  catch(error){throw backupFailure(error);}
  finally{this.backupBusy=false;}
 }
 async secureBackupFile(name){
  if(!/^secure-backup-\d+\.magarr$/.test(name))throw Object.assign(Error('Invalid backup name'),{status:400,code:'invalid_backup_name'});const directory=await this.backupDirectory(),file=path.join(directory,name);try{for(const target of [directory,file])if((await lstat(target)).isSymbolicLink())throw Error('Linked backup file');}catch(error){if(error.code==='ENOENT')throw Object.assign(Error('Backup not found'),{status:404,code:'backup_not_found'});throw error;}if((await lstat(file)).size>128*1024*1024)throw Object.assign(Error('Backup too large'),{status:413,code:'backup_too_large'});return readFile(file);
 }
 async deleteBackup(name){if(this.backupBusy)throw Object.assign(Error('Backup running'),{status:409,code:'backup_running'});return deleteBackup(await this.backupDirectory(),name);}
 async backupArchive(name){return snapshotArchive(await this.backupDirectory(),name);}
 // A snapshot from the list is checked and copied to a separate folder, exactly as an encrypted backup is,
 // and replaces the databases only after restore-apply and a restart. Settings and passwords are not in it.
 async stageSnapshotRestore(name){
  if(backupKind(name)!=='snapshot')throw Object.assign(Error('Invalid backup name'),{status:400,code:'invalid_backup_name'});
  if(this.backupBusy)throw Object.assign(Error('Backup running'),{status:409,code:'backup_running'});this.backupBusy=true;
  try{const source=path.join(await this.backupDirectory(),name);try{if(!(await lstat(source)).isDirectory()||(await lstat(source)).isSymbolicLink())throw Object.assign(Error('Invalid backup name'),{status:400,code:'invalid_backup_name'});await lstat(path.join(source,'manifest.json'));}catch(error){if(error.code==='ENOENT')throw Object.assign(Error('Backup not found'),{status:404,code:'backup_not_found'});throw error;}
   const directory=await this.privateBackupDirectory(),destination=path.join(directory,'restored-runtime-'+randomUUID());let restored;
   try{restored=await restoreBackup(source,destination);}catch(error){if(error instanceof SyntaxError)throw Object.assign(Error('Invalid backup manifest'),{status:400,code:'backup_file_damaged'});throw error;}
   return {...restored,destination,...await sealRestore(this.root,destination)};}
  catch(error){throw backupFailure(error);}
  finally{this.backupBusy=false;}
 }
 async stageSecureRestore({envelope,password}){
  if(this.backupBusy)throw Object.assign(Error('Backup running'),{status:409,code:'backup_running'});this.backupBusy=true;
  try{const directory=await this.privateBackupDirectory();const restored=await restoreSecureBackup(envelope,password,path.join(directory,'restore-stage-'+randomUUID()),path.join(directory,'restored-runtime-'+randomUUID()));return {...restored,...await sealRestore(this.root,restored.destination)};}
  catch(error){throw backupFailure(error);}
  finally{this.backupBusy=false;}
 }
 async queueRestore(input){await this.privateBackupDirectory();try{return await queueRestore(this.root,input||{});}catch(error){throw backupFailure(error);}}
 async read(kind){const filename=path.join(this.root,'runtime',kind+'.json');let raw='{}';try{raw=await readFile(filename,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}return {document:JSON.parse(raw.replace(/^\uFEFF/,'')),revision:createHash('sha256').update(raw).digest('hex')};}
 readNow(kind){const filename=path.join(this.root,'runtime',kind+'.json');let raw='{}';try{raw=readFileSync(filename,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}return {document:JSON.parse(raw.replace(/^\uFEFF/,'')),revision:createHash('sha256').update(raw).digest('hex')};}
 async get(){return {settings:await this.read('settings'),connections:await this.read('connections'),effective:await loadRuntimeConfig(this.root),restartRequired:true};}
 async save({kind,document,expectedRevision,credentials={}}){
  if(!['settings','connections'].includes(kind)||this.busy)throw Object.assign(Error('Settings unavailable'),{status:409,code:'settings_busy_or_invalid'});
  // Without this a request that leaves the document out would be written to disk as the text "undefined".
  if(!document||typeof document!=='object'||Array.isArray(document)||typeof expectedRevision!=='string')throw Object.assign(Error('Invalid settings document'),{status:400,code:'invalid_settings_document'});
  const registry=kind==='connections'?this.downloadClients:null;if(registry?.busy)throw Object.assign(Error('Client settings busy'),{status:409,code:'client_registry_busy'});if(registry)registry.busy=true;
  this.busy=true;try{
   // Synchronous reads and writes below: see writeFileAtomic in private-json.mjs.
   const before=this.readNow(kind);if(before.revision!==expectedRevision)throw Object.assign(Error('Changed'),{status:409,code:'settings_changed'});
   const secrets=readConnectionSecretsSync(this.root);let newSecrets=false;
   if(!credentials||typeof credentials!=='object'||Array.isArray(credentials))throw Object.assign(Error('Invalid credentials'),{status:400,code:'Invalid credential fields'});
   document=structuredClone(document);
   // Download clients and Newznab indexers are set up on their own pages. A connection file that still names one
   // is saved without it; a request that tries to set one here is refused.
   if(kind==='connections'&&this.cards&&document&&typeof document==='object')for(const name of ['qbittorrent','sabnzbd','newznab'])if(document[name]!==undefined){if(JSON.stringify(document[name])!==JSON.stringify(before.document[name])||credentials[name])throw Object.assign(Error('Connection moved'),{status:400,code:'connection_moved'});delete document[name];}
   for(const [service,values] of Object.entries(credentials)){
    const allowed=service==='qbittorrent'?['username','password','cookie']:['prowlarr','sabnzbd','newznab'].includes(service)?['apiKey']:[];
    if(kind!=='connections'||!document?.[service]||!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(key=>!allowed.includes(key)))throw Object.assign(Error('Invalid credentials'),{status:400,code:'Invalid credential fields'});
    for(const [key,value]of Object.entries(values)){if(typeof value!=='string'||!value||value.length>4096||/[\r\n]/.test(value))throw Object.assign(Error('Invalid credential value'),{status:400,code:'Invalid credential value'});const name='MAGARR_UI_'+randomUUID().replaceAll('-','').toUpperCase();document[service][key+'Env']=name;secrets[name]=value;newSecrets=true;}
   }
   let loaded=null,effective=null;try{if(kind==='settings')effective=await loadRuntimeConfig(this.root,process.env,document);else loaded=await loadConnections(this.root,{...process.env,...secrets},document,secrets);}catch(e){throw Object.assign(Error(e.message),{status:400,code:/^[a-z]+(?:_[a-z]+)+$/.test(e.code||'')?e.code:settingsErrorCode(e.message)});}
   if(effective&&this.listening){
    // Set by the running server. The ports it listens on are its own; any other port must be free now, or the next start fails.
    const wanted=[...(process.env.MAGARR_PORT?[]:[['port',effective.port]]),...(effective.sslEnabled?[['sslPort',effective.sslPort]]:[])].filter(([,port])=>!this.listening.includes(port));
    for(const [key,port] of wanted)if(!await (this.portFree||portFree)(port,effective.bindAddress))throw Object.assign(Error('Port in use'),{status:409,code:key==='port'?'port_in_use':'https_port_in_use'});
   }
   if(kind==='settings'&&document.backupFolder&&document.backupFolder!==before.document.backupFolder){let info=null;try{info=await lstat(document.backupFolder);}catch{}if(!info?.isDirectory()||info.isSymbolicLink())throw Object.assign(Error('Backup folder does not exist'),{status:400,code:'backup_folder_not_found'});}
   if(registry&&!this.cards)for(const name of ['qbittorrent','sabnzbd'])if(before.document[name]?.baseUrl!==document[name]?.baseUrl)registry.assertLegacyChange(name,before.document[name],document[name]);
   if(newSecrets)await writeConnectionSecrets(this.root,secrets);
   const filename=path.join(this.root,'runtime',kind+'.json');
   try{copyFileSync(filename,filename+'.backup-'+Date.now());}catch(e){if(e.code!=='ENOENT')throw e;}
   try{const prefix=kind+'.json.backup-',copies=readdirSync(path.dirname(filename)).filter(name=>name.startsWith(prefix)&&/^\d+$/.test(name.slice(prefix.length))).sort((a,b)=>Number(b.slice(prefix.length))-Number(a.slice(prefix.length)));for(const name of copies.slice(keptSettingsCopies))unlinkSync(path.join(path.dirname(filename),name));}catch{/* An old copy that cannot be removed does not stop the save. */}
   await writeFileAtomic(filename,JSON.stringify(document,null,2)+'\n');
   // The saved state is the one a damaged file goes back to; older copies beyond the newest ten are removed.
   try{keepSavedCopy(this.root,kind,{keep:keptSettingsCopies});}catch{/* the save itself succeeded */}
   // With the live holder attached (start-server.mjs), saved connections apply now: the next
   // indexer or client call reads them. Without it they wait for a restart as before.
   // Media Management applies now where the running parts can take it (start-server.mjs).
   if(kind==='settings'&&this.onSettingsSaved)try{await this.onSettingsSaved();}catch{/* applies at the next start */}
   const live=kind==='connections'&&typeof this.connections?.apply==='function';
   if(live){this.connections.apply(loaded);registry?.applyLegacy(await legacyClientConfigs(loaded));}
   else if(registry)for(const name of ['qbittorrent','sabnzbd'])if(JSON.stringify(before.document[name])!==JSON.stringify(document[name])||Object.keys(credentials[name]||{}).length)registry.markLegacyPending(name);
   if(effective&&typeof this.applyLive==='function')try{this.applyLive(effective);}catch{/* The saved value applies at the next start. */}
   // Lets the running process take over values that need no restart.
   let applied=[];try{applied=await this.onSaved?.(kind)||[];}catch{}
   return {...this.readNow(kind),restartRequired:kind==='settings'?restartNeeded(before.document,document,typeof this.applyLive==='function'?liveSettings:liveSettings.filter(key=>key.startsWith('backup'))):!live,applied};
  }finally{this.busy=false;if(registry)registry.busy=false;}
 }
}
