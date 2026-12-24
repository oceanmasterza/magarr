import {createCipheriv,createDecipheriv,randomBytes,scrypt,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {readFile,writeFile,mkdir,lstat,readdir,unlink,rmdir} from 'node:fs/promises';
import {DatabaseSync,backup} from 'node:sqlite';
import path from 'node:path';
import {createBackup,restoreBackup} from './backup.mjs';
const derive=promisify(scrypt),maximum=64*1024*1024;
const databases=['metadata.sqlite','magarr.sqlite','profiles.sqlite','monitors.sqlite','telegram.sqlite','magazine-metadata.sqlite','magazine-add.sqlite','metadata-cache.sqlite'];
const privateFiles=['settings.json','connections.json','api-token','connection-secrets/values.json','connection-secrets/login.json','connection-secrets/root-folders.json','connection-secrets/download-clients.json','connection-secrets/indexers.json','connection-secrets/connect.json','connection-secrets/import-lists.json','connection-secrets/proxy.json','connection-secrets/discovery-providers.json','connection-secrets/publication-discovery.json','connection-secrets/direct-downloads.json','connection-secrets/direct-sources.json','connection-secrets/irc-downloads.json','connection-secrets/irc-sources.json','connection-secrets/direct-feeds.json','connection-secrets/direct-feed-state.json','connection-secrets/opds.json','telegram/secret.json'];
const tlsFiles=['connection-secrets/tls/certificate.pem','connection-secrets/tls/private-key.pem'];
export const secureBackupAllowedFiles=Object.freeze([...databases,...privateFiles,...tlsFiles,'telegram/account.session']);
const allowed=new Set(secureBackupAllowedFiles);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function password(value){if(typeof value!=='string'||value.length<12||value.length>1024)throw Error('Invalid backup password');}
async function noLinks(file,root){for(let current=file;;current=path.dirname(current)){try{if((await lstat(current)).isSymbolicLink())throw Error('Linked backup path');}catch(error){if(error.code!=='ENOENT')throw error;}if(current===root)return;if(current===path.dirname(current))throw Error('Invalid backup boundary');}}
async function cleanup(stage){
 const owned=new Set(['manifest.json',...[...databases,'telegram-session.sqlite'].flatMap(name=>[name,name+'-wal',name+'-shm'])]);
 for(const name of await readdir(stage)){if(!owned.has(name))throw Error('Unexpected backup staging file');const file=path.join(stage,name),info=await lstat(file);if(!info.isFile()||info.isSymbolicLink())throw Error('Unsafe backup staging file');await unlink(file);}await rmdir(stage);
}
export async function createSecureBackup(runtime,staging,passwordValue){
 password(passwordValue);runtime=path.resolve(runtime);staging=path.resolve(staging);
 await noLinks(runtime,path.parse(runtime).root);await noLinks(staging,path.parse(staging).root);
 await createBackup(runtime,staging);const files=[];let total=0;
 async function capture(source,name){await noLinks(source,path.parse(source).root);let info;try{info=await lstat(source);}catch(error){if(error.code==='ENOENT')return;throw error;}if(!info.isFile()||info.size>maximum||total+info.size>maximum)throw Error('Backup exceeds supported size');const bytes=await readFile(source);total+=bytes.length;files.push({name,sha256:hash(bytes),data:bytes.toString('base64')});}
 try{
  for(const name of databases)await capture(path.join(staging,name),name);
  for(const name of privateFiles)await capture(path.join(runtime,name),name);
  const settingsFile=files.find(file=>file.name==='settings.json');
  if(settingsFile){const settings=JSON.parse(Buffer.from(settingsFile.data,'base64'));
   for(const [key,name]of [['sslCertificatePath',tlsFiles[0]],['sslKeyPath',tlsFiles[1]]])if(settings[key]){
    if(typeof settings[key]!=='string'||!path.isAbsolute(settings[key]))throw Error('Invalid TLS backup path');
    await noLinks(settings[key],path.parse(settings[key]).root);const info=await lstat(settings[key]);if(!info.isFile()||info.size<1||info.size>1048576)throw Error('Invalid TLS backup file');await capture(settings[key],name);
   }
  }
  const session=path.join(runtime,'telegram/account.session');await noLinks(session,runtime);
  try{await lstat(session);const db=new DatabaseSync(session,{readOnly:true});try{await backup(db,path.join(staging,'telegram-session.sqlite'));}finally{db.close();}await capture(path.join(staging,'telegram-session.sqlite'),'telegram/account.session');}catch(error){if(error.code!=='ENOENT')throw error;}
  const salt=randomBytes(16),iv=randomBytes(12),key=await derive(passwordValue,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});
  try{const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from('Magarr secure backup v1'));const plaintext=Buffer.from(JSON.stringify({schemaVersion:1,files}));const encrypted=Buffer.concat([cipher.update(plaintext),cipher.final()]);plaintext.fill(0);return {schemaVersion:1,type:'magarr-encrypted-backup',algorithm:'scrypt-32768-aes-256-gcm',createdAt:new Date().toISOString(),salt:salt.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:encrypted.toString('base64')};}finally{key.fill(0);}
 }finally{await cleanup(staging);}
}
export async function restoreSecureBackup(envelope,passwordValue,staging,destination){
 password(passwordValue);if(envelope?.type==='magarr-encrypted-backup'&&Number.isSafeInteger(envelope.schemaVersion)&&envelope.schemaVersion>1)throw Error('Backup made by a newer version');if(!envelope||envelope.schemaVersion!==1||envelope.type!=='magarr-encrypted-backup'||envelope.algorithm!=='scrypt-32768-aes-256-gcm'||typeof envelope.data!=='string'||envelope.data.length>maximum*2)throw Error('Invalid encrypted backup');
 const decode=(value,length)=>{if(typeof value!=='string')throw Error('Invalid backup encoding');const bytes=Buffer.from(value,'base64');if(bytes.toString('base64')!==value||length&&bytes.length!==length)throw Error('Invalid backup encoding');return bytes;};
 const salt=decode(envelope.salt,16),iv=decode(envelope.iv,12),tag=decode(envelope.tag,16),encrypted=decode(envelope.data),key=await derive(passwordValue,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});let bundle;
 try{const decipher=createDecipheriv('aes-256-gcm',key,iv);decipher.setAAD(Buffer.from('Magarr secure backup v1'));decipher.setAuthTag(tag);const plain=Buffer.concat([decipher.update(encrypted),decipher.final()]);try{bundle=JSON.parse(plain.toString('utf8'));}finally{plain.fill(0);}}catch{throw Error('Backup password or authentication failed');}finally{key.fill(0);}
 if(bundle.schemaVersion!==1||!Array.isArray(bundle.files)||bundle.files.length>allowed.size)throw Error('Invalid backup inventory');const names=new Set(),files=[];let total=0;
 for(const entry of bundle.files){if(!entry||!allowed.has(entry.name)||names.has(entry.name))throw Error('Invalid backup file');names.add(entry.name);const bytes=decode(entry.data);total+=bytes.length;if(total>maximum||hash(bytes)!==entry.sha256)throw Error('Invalid backup checksum');files.push({name:entry.name,bytes,sha256:entry.sha256});}
 staging=path.resolve(staging);destination=path.resolve(destination);for(const target of [staging,destination]){await noLinks(target,path.parse(target).root);try{await lstat(target);throw Error('Restore destination must not exist');}catch(error){if(error.code!=='ENOENT')throw error;}}
 await mkdir(staging,{recursive:false,mode:0o700});
 try{
  const manifest={schemaVersion:1,files:[]};for(const file of files.filter(file=>databases.includes(file.name))){await writeFile(path.join(staging,file.name),file.bytes,{flag:'wx',mode:0o600});manifest.files.push({name:file.name,size:file.bytes.length,sha256:file.sha256});}await writeFile(path.join(staging,'manifest.json'),JSON.stringify(manifest),{flag:'wx',mode:0o600});await restoreBackup(staging,destination);
  for(const file of files.filter(file=>!databases.includes(file.name))){let bytes=file.bytes;
   if(file.name==='settings.json'){const settings=JSON.parse(bytes);bytes=Buffer.from(JSON.stringify({...settings,bindAddress:'127.0.0.1',publicUrl:null,trustedProxies:[],sslEnabled:false,backupIntervalDays:0,...(names.has(tlsFiles[0])?{sslCertificatePath:path.join(destination,tlsFiles[0])}:{}),...(names.has(tlsFiles[1])?{sslKeyPath:path.join(destination,tlsFiles[1])}:{})}));}
   if(file.name==='connection-secrets/opds.json'){const record=JSON.parse(bytes);bytes=Buffer.from(JSON.stringify({...record,enabled:false}));}
   if(['connection-secrets/direct-downloads.json','connection-secrets/irc-downloads.json'].includes(file.name)){const record=JSON.parse(bytes);bytes=Buffer.from(JSON.stringify({...record,enabled:false}));}
   if(file.name==='connection-secrets/discovery-providers.json'){const record=JSON.parse(bytes);bytes=Buffer.from(JSON.stringify({...record,settings:{...record.settings,archiveEnabled:false,openbooksEnabled:false,annasEnabled:false,libgenEnabled:false}}));}
   if(file.name==='connection-secrets/proxy.json'){const proxy=JSON.parse(bytes);bytes=Buffer.from(JSON.stringify({...proxy,enabled:false}));}
   if(['connection-secrets/connect.json','connection-secrets/import-lists.json','connection-secrets/direct-feeds.json'].includes(file.name)){const connect=JSON.parse(bytes);connect.items=connect.items.map(item=>({...item,enabled:false,...(file.name==='connection-secrets/direct-feeds.json'?{autoQueue:false}:{}),...(file.name==='connection-secrets/import-lists.json'?{autoImport:false}:{})}));bytes=Buffer.from(JSON.stringify(connect));}
   const target=path.join(destination,file.name);await mkdir(path.dirname(target),{recursive:true,mode:0o700});await writeFile(target,bytes,{flag:'wx',mode:0o600});
  }
  const jobFile=path.join(destination,'magarr.sqlite');if(names.has('magarr.sqlite')){const db=new DatabaseSync(jobFile);try{for(const row of db.prepare('SELECT id,document FROM jobs').all()){let job;try{job=JSON.parse(row.document);}catch{/* Restored as it was; Magarr reports damaged jobs itself. */continue;}if(['direct','irc'].includes(job.protocol)&&['queued','downloading'].includes(job.state)){job.state='failed';job.workerError='restored_transfer_requires_review';db.prepare('UPDATE jobs SET document=? WHERE id=?').run(JSON.stringify(job),row.id);}else if(['prepared','submitting','downloading','importing'].includes(job.state)){job.resumeState=job.state==='prepared'?'submitting':job.state;job.state='attention';job.workerError='Restored backup; review before reconciliation';db.prepare('UPDATE jobs SET document=? WHERE id=?').run(JSON.stringify(job),row.id);}}}finally{db.close();}}
  return {restored:files.map(file=>file.name),credentialsRestored:true,browserSessionsRestored:false,automationEnabled:false,networkAccess:'localhost only',destination};
 }finally{await cleanup(staging);for(const file of files)file.bytes.fill(0);}
}
