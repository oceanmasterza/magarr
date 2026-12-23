import {readFile,writeFile,mkdir,lstat,copyFile,rename,readdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {loadRuntimeConfig} from './config.mjs';
import {writeFileAtomic} from './private-json.mjs';
import {secureBackupAllowedFiles} from './secure-backup.mjs';
const allowed=new Set(secureBackupAllowedFiles);
const databaseSidecars=new Set([...allowed,'sessions.sqlite'].filter(name=>name.endsWith('.sqlite')||name==='telegram/account.session').flatMap(name=>[name+'-wal',name+'-shm']));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const idValid=id=>/^restored-runtime-[a-f0-9-]{36}$/.test(id);
async function noLinks(target){for(let current=path.resolve(target);;current=path.dirname(current)){try{if((await lstat(current)).isSymbolicLink())throw Error('Linked restore path');}catch(error){if(error.code!=='ENOENT')throw error;}if(current===path.dirname(current))break;}}
async function replace(target,bytes){await noLinks(target);await mkdir(path.dirname(target),{recursive:true});const temporary=path.join(path.basename(target)==='api-token'?path.join(path.dirname(target),'connection-secrets'):path.dirname(target),'.restore-'+randomUUID());await writeFileAtomic(target,bytes,{temporary});}
export async function sealRestore(root,destination){
 const id=path.basename(destination),expected=path.join(root,'runtime/connection-secrets',id);if(!idValid(id)||path.resolve(destination)!==path.resolve(expected))throw Error('Invalid restore destination');await noLinks(destination);const files=[];
 const walk=async(directory,prefix='')=>{for(const item of await readdir(directory,{withFileTypes:true})){const name=prefix+item.name,target=path.join(directory,item.name);if(item.isSymbolicLink())throw Error('Linked restore file');if(item.isDirectory()){if(prefix.split('/').length>3)throw Error('Invalid restore tree');await walk(target,name+'/');}else{
   // Restore opens SQLite databases for disable-automation transforms and can leave -wal/-shm sidecars.
   if(name.endsWith('-wal')||name.endsWith('-shm')||databaseSidecars.has(name))continue;
   if(!allowed.has(name))throw Error('Invalid restored file');const bytes=await readFile(target);files.push({name,sha256:digest(bytes)});
  }}};await walk(destination);if(!files.length)throw Error('Empty restore');const manifest={id,createdAt:Date.now(),files};await writeFile(path.join(destination,'restore-manifest.json'),JSON.stringify(manifest),{flag:'wx',mode:0o600});return {id,files:files.length};
}
async function verifiedStage(root,id){if(!idValid(id))throw Error('Invalid restore ID');const directory=path.join(root,'runtime/connection-secrets',id);await noLinks(directory);const manifest=JSON.parse(await readFile(path.join(directory,'restore-manifest.json'),'utf8'));if(manifest.id!==id||!Number.isSafeInteger(manifest.createdAt)||Date.now()-manifest.createdAt>86400000||!Array.isArray(manifest.files)||manifest.files.length>allowed.size||new Set(manifest.files.map(f=>f.name)).size!==manifest.files.length)throw Error('Invalid or expired restore');for(const file of manifest.files){if(!allowed.has(file.name))throw Error('Invalid restored file');const target=path.join(directory,file.name);await noLinks(target);if((await lstat(target)).size>67108864||digest(await readFile(target))!==file.sha256)throw Error('Restored file changed');}return {directory,manifest};}
export async function queueRestore(root,{id,confirmed}){if(confirmed!==true)throw Error('Invalid restore confirmation');const stage=await verifiedStage(root,id),file=path.join(root,'runtime/connection-secrets/pending-restore.json');await noLinks(file);await writeFile(file,JSON.stringify({id,manifestHash:digest(JSON.stringify(stage.manifest))}),{flag:'wx',mode:0o600});return {queued:true,restartRequired:true,automationEnabled:false};}

// Called only while holding the instance lock, before any application database opens.
// Every overwritten file has a protected rollback copy. Originals/media are outside
// the fixed allowlist. An interrupted transaction rolls back on the next startup.
export async function applyPendingRestore(root,{afterWrite=async()=>{}}={}){
 const runtime=path.join(root,'runtime'),privateRoot=path.join(runtime,'connection-secrets'),pending=path.join(privateRoot,'pending-restore.json'),journalFile=path.join(privateRoot,'restore-journal.json');await noLinks(privateRoot);
 const readOptional=async file=>{try{await noLinks(file);return JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw error;}};
 const rollback=async journal=>{if(!/^restore-rollback-[a-f0-9-]{36}$/.test(journal.backup)||!Array.isArray(journal.files)||journal.files.some(file=>!allowed.has(file.name)&&file.name!=='sessions.sqlite'&&!/^(?:metadata|magarr|profiles|monitors|telegram|sessions)\.sqlite-(?:wal|shm)$/.test(file.name)&&!databaseSidecars.has(file.name)))throw Error('Invalid restore journal');const backup=path.join(privateRoot,journal.backup);await noLinks(backup);for(const file of journal.files){const target=path.join(runtime,file.name),saved=path.join(backup,file.name);await noLinks(target);await noLinks(saved);if(file.existed){const bytes=await readFile(saved);if(digest(bytes)!==file.sha256)throw Error('Restore rollback checksum mismatch');await replace(target,bytes);}else try{await rename(target,path.join(backup,'new-'+randomUUID()));}catch(error){if(error.code!=='ENOENT')throw error;}}await replace(journalFile,JSON.stringify({...journal,state:'rolled-back',completedAt:Date.now()}));};
 const previous=await readOptional(journalFile);if(['applying','awaiting-startup'].includes(previous?.state)){await rollback(previous);try{await rename(pending,path.join(privateRoot,'failed-restore-'+randomUUID()+'.json'));}catch(error){if(error.code!=='ENOENT')throw error;}return {state:'rolled-back'};}
 const request=await readOptional(pending);if(!request)return {state:'none'};const {directory,manifest}=await verifiedStage(root,request.id);if(request.manifestHash!==digest(JSON.stringify(manifest)))throw Error('Restore manifest changed');
 const contents=new Map();for(const file of manifest.files)contents.set(file.name,await readFile(path.join(directory,file.name)));
 if(contents.has('settings.json')){const settings=JSON.parse(contents.get('settings.json'));for(const [key,name]of [['sslCertificatePath','connection-secrets/tls/certificate.pem'],['sslKeyPath','connection-secrets/tls/private-key.pem']])if(contents.has(name))settings[key]=path.join(runtime,name);await loadRuntimeConfig(root,{},settings);contents.set('settings.json',Buffer.from(JSON.stringify(settings)));}
 // Invalidate existing browser cookies without restoring any old browser session.
 contents.set('sessions.sqlite',Buffer.alloc(0));
 for(const name of [...contents.keys()].filter(name=>name.endsWith('.sqlite')||name==='telegram/account.session'))for(const suffix of ['-wal','-shm'])contents.set(name+suffix,null);
 const backupName='restore-rollback-'+randomUUID(),backup=path.join(privateRoot,backupName);await mkdir(backup,{mode:0o700});const files=[];
 for(const [name]of contents){const target=path.join(runtime,name);await noLinks(target);let bytes;try{bytes=await readFile(target);}catch(error){if(error.code!=='ENOENT')throw error;}const file={name,existed:bytes!==undefined};if(bytes!==undefined){await mkdir(path.dirname(path.join(backup,name)),{recursive:true});await writeFile(path.join(backup,name),bytes,{flag:'wx',mode:0o600});file.sha256=digest(bytes);}files.push(file);}
 const journal={state:'applying',id:request.id,backup:backupName,files,startedAt:Date.now()};await replace(journalFile,JSON.stringify(journal));
 try{for(const [name,bytes]of contents){if(bytes===null){try{await rename(path.join(runtime,name),path.join(backup,'retained-'+randomUUID()));}catch(error){if(error.code!=='ENOENT')throw error;}}else await replace(path.join(runtime,name),bytes);await afterWrite(name);}await replace(journalFile,JSON.stringify({...journal,state:'awaiting-startup',completedAt:Date.now()}));await rename(pending,path.join(privateRoot,'applied-restore-'+randomUUID()+'.json'));return {state:'applied',files:files.length};}
 catch(error){await rollback(journal);await rename(pending,path.join(privateRoot,'failed-restore-'+randomUUID()+'.json'));throw Object.assign(Error('Restore failed and previous files were restored',{cause:error}),{code:'restore_rolled_back'});}
}

export async function markRestoreHealthy(root){const file=path.join(root,'runtime/connection-secrets/restore-journal.json');await noLinks(file);let journal;try{journal=JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT')return;throw error;}if(journal.state==='awaiting-startup')await replace(file,JSON.stringify({...journal,state:'applied',healthyAt:Date.now()}));}
