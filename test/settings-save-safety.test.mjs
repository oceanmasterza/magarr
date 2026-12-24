import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,readdir,writeFile,copyFile,rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {UiSettings,backupFailure} from '../src/ui-settings.mjs';
import {restoreBackup} from '../src/backup.mjs';
import {restoreSecureBackup} from '../src/secure-backup.mjs';
import {settingsErrorCode,keptSettingsCopies} from '../src/settings-errors.mjs';
import {loadRuntimeConfig} from '../src/config.mjs';
import {proxyConfig,OutboundProxy} from '../src/outbound-proxy.mjs';
import {TagStore} from '../src/tags.mjs';
import {DelayProfiles} from '../src/delay-profiles.mjs';

async function fixture(prefix,{scripts=false}={}){
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/'+prefix+'-'));await mkdir(path.join(root,'runtime'));
 if(scripts){await mkdir(path.join(root,'scripts'));for(const name of ['Protect-ConnectionSecrets.ps1','Background-Process.ps1'])await copyFile('scripts/'+name,path.join(root,'scripts',name));}
 const store=new UiSettings(root),document={libraryRoot:path.join(root,'library'),downloadRoot:path.join(root,'downloads'),port:8786};
 const saved=await store.save({kind:'settings',document,expectedRevision:(await store.get()).settings.revision});
 return {root,store,document,revision:saved.revision};
}
const refused=(run,status,code)=>assert.rejects(run,error=>{assert.equal(error.status,status,error.message);assert.equal(error.code,code,error.message);return true;});

test('a save without a settings document is refused and the file on disk is untouched',async()=>{
 const f=await fixture('settings-shape'),file=path.join(f.root,'runtime/settings.json'),before=await readFile(file,'utf8');
 for(const document of [undefined,null,'text',7,[],true])for(const kind of ['settings','connections'])
  await refused(()=>f.store.save({kind,document,expectedRevision:f.revision}),400,'invalid_settings_document');
 await refused(()=>f.store.save({kind:'settings',document:f.document,expectedRevision:5}),400,'invalid_settings_document');
 await refused(()=>f.store.save({kind:'settings',document:f.document}),400,'invalid_settings_document');
 assert.equal(await readFile(file,'utf8'),before);
 assert.deepEqual((await f.store.get()).settings.document,f.document);
 await assert.rejects(readFile(path.join(f.root,'runtime/connections.json')),{code:'ENOENT'});
});

test('each refused general setting has its own code and leaves the saved settings as they were',async()=>{
 const f=await fixture('settings-codes'),file=path.join(f.root,'runtime/settings.json'),before=await readFile(file,'utf8');
 const cases=[[{port:80},'invalid_port'],[{port:'8787'},'invalid_port'],[{port:[8787]},'invalid_port'],[{port:70000},'invalid_port'],[{port:8787.5},'invalid_port'],
  [{bindAddress:'10.0.0.5'},'invalid_bind_address'],[{bindAddress:'::'},'invalid_bind_address'],
  [{urlBase:'magarr'},'invalid_url_base'],[{urlBase:'/magarr/'},'invalid_url_base'],[{urlBase:'/../etc'},'invalid_url_base'],[{urlBase:'/<script>'},'invalid_url_base'],[{urlBase:'/'+'a'.repeat(100)},'invalid_url_base'],
  [{instanceName:''},'invalid_instance_name'],[{instanceName:'a'.repeat(61)},'invalid_instance_name'],[{instanceName:'two\nlines'},'invalid_instance_name'],
  [{logLevel:'trace'},'invalid_log_level'],[{logLevel:5},'invalid_log_level'],[{logRetentionDays:0},'invalid_log_retention'],[{logRetentionDays:91},'invalid_log_retention'],[{logRetentionDays:'7'},'invalid_log_retention'],
  [{backupIntervalDays:-1},'invalid_backup_interval'],[{backupIntervalDays:366},'invalid_backup_interval'],[{backupIntervalDays:'1'},'invalid_backup_interval'],
  [{backupRetentionDays:-1},'invalid_backup_retention'],[{backupRetentionDays:3651},'invalid_backup_retention'],
  [{backupFolder:'relative/folder'},'invalid_backup_folder'],[{backupFolder:5},'invalid_backup_folder'],[{backupFolder:path.parse(f.root).root},'invalid_backup_folder'],
  [{backupFolder:path.join(f.root,'library','backups')},'backup_folder_overlaps_content'],[{backupFolder:path.join(f.root,'missing-folder')},'backup_folder_not_found'],
  [{publicUrl:'http://example.test'},'invalid_public_url'],[{publicUrl:'https://example.test/path'},'invalid_public_url'],
  [{trustedProxies:['not-an-address']},'invalid_trusted_proxies'],[{allowedHosts:['*.example.test']},'invalid_allowed_hosts'],[{allowedHosts:['same','same']},'duplicate_allowed_host'],
  [{sslPort:80},'invalid_https_settings'],[{sslEnabled:true},'invalid_https_certificate'],[{sslCertificatePath:'relative.pem'},'invalid_https_file_path'],
  [{unknownSetting:1},'invalid_settings_fields']];
 for(const [patch,code] of cases)await refused(()=>f.store.save({kind:'settings',document:{...f.document,...patch},expectedRevision:f.revision}),400,code);
 assert.equal(await readFile(file,'utf8'),before);
 assert.equal(settingsErrorCode('Download and library roots must be separate'),'Download and library roots must be separate');
});

test('only the newest copies made before a save are kept',async()=>{
 const f=await fixture('settings-copies');let revision=f.revision;
 for(let index=0;index<keptSettingsCopies+4;index++){await new Promise(resolve=>setTimeout(resolve,3));revision=(await f.store.save({kind:'settings',document:{...f.document,instanceName:'Copy '+index},expectedRevision:revision})).revision;}
 const names=(await readdir(path.join(f.root,'runtime'))).filter(name=>name.startsWith('settings.json.backup-'));
 assert.equal(names.length,keptSettingsCopies);
 // The newest copy is what the last save wrote, so a damaged file is restored to the latest settings.
 const newest=names.sort().at(-1);assert.equal(JSON.parse(await readFile(path.join(f.root,'runtime',newest),'utf8')).instanceName,'Copy '+(keptSettingsCopies+3));
 // A file that only looks similar is not one of the copies and stays.
 await writeFile(path.join(f.root,'runtime','settings.json.backup-keep.txt'),'mine');
 await f.store.save({kind:'settings',document:f.document,expectedRevision:revision});
 assert.equal(await readFile(path.join(f.root,'runtime','settings.json.backup-keep.txt'),'utf8'),'mine');
});

test('a chosen backup folder receives new backups and is the one that is listed',async()=>{
 const f=await fixture('backup-folder'),folder=path.join(f.root,'my backups');await mkdir(folder);
 new DatabaseSync(path.join(f.root,'runtime/metadata.sqlite')).exec('CREATE TABLE t(x); INSERT INTO t VALUES(1);');
 const first=await f.store.backup();assert.deepEqual((await readdir(path.join(f.root,'runtime/backups'))),[first.name]);
 const saved=await f.store.save({kind:'settings',document:{...f.document,backupFolder:folder},expectedRevision:f.revision});
 assert.equal((await loadRuntimeConfig(f.root)).backupFolder,folder);assert.equal(await f.store.backupDirectory(),folder);
 await new Promise(resolve=>setTimeout(resolve,5));const second=await f.store.backup(),listed=await f.store.backups();
 assert.deepEqual(await readdir(folder),[second.name]);assert.equal(listed.folder,folder);assert.deepEqual(listed.items.map(item=>item.name),[second.name]);
 assert.ok(listed.items[0].size>0);assert.equal(listed.items[0].files,1);assert.equal(listed.limitBytes,64*1024*1024);
 assert.ok((await f.store.backupArchive(second.name)).length>listed.items[0].size);
 await f.store.deleteBackup(second.name);assert.deepEqual(await readdir(folder),[]);
 // The folder disappears (an unplugged disk): listing says so, a backup is refused with a reason, settings still load.
 await rm(folder,{recursive:true});await writeFile(folder,'not a folder');
 assert.equal((await f.store.backups()).unavailable,true);assert.equal((await loadRuntimeConfig(f.root)).backupFolder,folder);
 await refused(()=>f.store.backup(),409,'backup_folder_unavailable');
 const back=await f.store.save({kind:'settings',document:f.document,expectedRevision:saved.revision});assert.equal(back.document.backupFolder,undefined);
 assert.deepEqual((await f.store.backups()).items.map(item=>item.name),[first.name]);
});

test('backups are listed newest first with their size',async()=>{
 const f=await fixture('backup-list');new DatabaseSync(path.join(f.root,'runtime/metadata.sqlite')).exec('CREATE TABLE t(x);');
 const names=[];for(let index=0;index<3;index++){names.push((await f.store.backup()).name);await new Promise(resolve=>setTimeout(resolve,5));}
 await writeFile(path.join(f.root,'runtime/backups','secure-backup-'+(Date.now()+60000)+'.magarr'),'x'.repeat(321));
 const {items}=await f.store.backups();
 assert.equal(items[0].encrypted,true);assert.equal(items[0].size,321);assert.deepEqual(items.slice(1).map(item=>item.name),names.reverse());
});

test('a snapshot from the list is checked, staged for restore and a damaged one is refused',async()=>{
 const f=await fixture('snapshot-restore',{scripts:true});
 const db=new DatabaseSync(path.join(f.root,'runtime/metadata.sqlite'));db.exec("CREATE TABLE t(x); INSERT INTO t VALUES('kept');");db.close();
 const backup=await f.store.backup(),staged=await f.store.stageSnapshotRestore(backup.name);
 assert.match(staged.id,/^restored-runtime-[a-f0-9-]{36}$/);assert.deepEqual(staged.restored,['metadata.sqlite']);assert.equal(staged.credentialsRestored,false);
 const copy=new DatabaseSync(path.join(staged.destination,'metadata.sqlite'),{readOnly:true});assert.equal(copy.prepare('SELECT x FROM t').get().x,'kept');copy.close();
 assert.deepEqual(await f.store.queueRestore({id:staged.id,confirmed:true}),{queued:true,restartRequired:true,automationEnabled:false});
 await refused(()=>f.store.queueRestore({id:staged.id,confirmed:true}),409,'restore_already_queued');
 await refused(()=>f.store.queueRestore({id:staged.id}),400,'restore_confirmation_required');
 await refused(()=>f.store.queueRestore({id:'restored-runtime-00000000-0000-0000-0000-000000000000',confirmed:true}),400,'restore_not_found');
 await refused(()=>f.store.queueRestore({id:'../../settings.json',confirmed:true}),400,'restore_not_found');
 await refused(()=>f.store.queueRestore(undefined),400,'restore_confirmation_required');
 for(const name of ['secure-backup-1.magarr','..','backup-1/../..','',5,undefined])await refused(()=>f.store.stageSnapshotRestore(name),400,'invalid_backup_name');
 await refused(()=>f.store.stageSnapshotRestore('backup-1'),404,'backup_not_found');
 // One changed byte in the database, a manifest that is not JSON, a manifest from a newer version.
 await new Promise(resolve=>setTimeout(resolve,5));const second=await f.store.backup(),folder=path.join(f.root,'runtime/backups',second.name),file=path.join(folder,'metadata.sqlite'),bytes=await readFile(file);
 bytes[bytes.length-1]^=255;await writeFile(file,bytes);await refused(()=>f.store.stageSnapshotRestore(second.name),400,'backup_file_damaged');
 const manifest=await readFile(path.join(folder,'manifest.json'),'utf8');
 await writeFile(path.join(folder,'manifest.json'),manifest.slice(0,40));await refused(()=>f.store.stageSnapshotRestore(second.name),400,'backup_file_damaged');
 await writeFile(path.join(folder,'manifest.json'),manifest.replace('"schemaVersion": 1','"schemaVersion": 2'));await refused(()=>f.store.stageSnapshotRestore(second.name),400,'backup_version_unsupported');
 // Nothing of the running copy was replaced by any of this.
 const live=new DatabaseSync(path.join(f.root,'runtime/metadata.sqlite'),{readOnly:true});assert.equal(live.prepare('SELECT x FROM t').get().x,'kept');live.close();
});

test('backup and restore failures are named',()=>{
 for(const [message,status,code] of [['Backup exceeds supported size',413,'backup_too_large'],['Invalid backup password',400,'invalid_backup_password'],['Backup password or authentication failed',400,'backup_authentication_failed'],['Invalid encrypted backup',400,'backup_file_damaged'],['Invalid backup encoding',400,'backup_file_damaged'],['Invalid backup checksum',400,'backup_file_damaged'],['Unsupported Telegram restore schema',400,'backup_version_unsupported'],['Invalid or expired restore',409,'restore_expired']]){
  const failure=backupFailure(Error(message));assert.equal(failure.status,status);assert.equal(failure.code,code);
 }
 assert.equal(backupFailure(Object.assign(Error('x'),{code:'ENOSPC'})).code,'backup_folder_full');
 const other=Error('Something else');assert.equal(backupFailure(other),other);
 const kept=Object.assign(Error('Backup running'),{status:409,code:'backup_running'});assert.equal(backupFailure(kept),kept);
});

test('proxy refusals say which entry is wrong and keep the saved proxy',async()=>{
 let written=0;const proxy=new OutboundProxy({write:async()=>{written++;}});
 for(const [input,code] of [[{enabled:true},'proxy_url_required'],[{enabled:true,url:'ftp://proxy.test'},'invalid_proxy_url'],[{url:'http://user:secret@proxy.test'},'invalid_proxy_url'],[{url:'http://proxy.test/path'},'invalid_proxy_url'],[{url:5},'invalid_proxy_url'],[{enabled:'yes'},'invalid_proxy_settings'],[{bypass:'a;b'},'invalid_proxy_bypass'],[{bypass:'x'.repeat(4097)},'invalid_proxy_bypass'],[{password:'secret'},'proxy_username_required'],[{username:'a\nb',password:'x'},'invalid_proxy_credentials']])
  await refused(()=>proxy.save({expectedRevision:0,...input}),400,code);
 await refused(()=>proxy.save(null),400,'invalid_proxy_settings');await refused(()=>proxy.save([]),400,'invalid_proxy_settings');
 assert.throws(()=>proxyConfig('text'),{code:'invalid_proxy_settings'});
 assert.equal(written,0);assert.equal(proxy.status().revision,0);assert.equal(proxy.status().enabled,false);
});

test('tag and delay profile refusals have codes the page can explain',()=>{
 const db=new DatabaseSync(':memory:'),tags=new TagStore({db,list:()=>[{id:'pub-1'}]});
 const save=items=>()=>tags.save({expectedRevision:0,items});
 for(const [items,code] of [['text','invalid_tag_list'],[[{id:'x',label:'a',publicationIds:[]}],'invalid_tag_id'],[[{id:'tag-a',label:'',publicationIds:[]}],'invalid_tag_name'],[[{id:'tag-a',label:'a'.repeat(51),publicationIds:[]}],'invalid_tag_name'],[[{id:'tag-a',label:'<b>x</b>',publicationIds:[]}],'invalid_tag_name'],[[{id:'tag-a',label:'News',publicationIds:[]},{id:'tag-b',label:'news',publicationIds:[]}],'duplicate_tag_name'],[[{id:'tag-a',label:'News',publicationIds:['missing']}],'unknown_tagged_publication']])
  assert.throws(save(items),error=>error.status===400&&error.code===code,code);
 assert.throws(()=>tags.save({expectedRevision:3,items:[]}),error=>error.status===409&&error.code==='tags_changed');
 assert.deepEqual(tags.get(),{revision:0,items:[]});
 const delay=new DelayProfiles(db,{list:()=>[{document:{id:'pdf'}}]},Date.now,{tags});
 const row={profileId:'pdf',torrentMinutes:0,usenetMinutes:0,bypassScore:null};
 for(const [items,code] of [[5,'invalid_delay_profiles'],[[{...row,profileId:'missing'}],'unknown_delay_profile'],[[{...row,torrentMinutes:-1}],'invalid_delay_minutes'],[[{...row,usenetMinutes:10081}],'invalid_delay_minutes'],[[{...row,torrentMinutes:'5'}],'invalid_delay_minutes'],[[{...row,bypassScore:1001}],'invalid_delay_bypass_score'],[[{...row,preferredProtocol:'ftp'}],'invalid_delay_profile'],[[row,row],'invalid_delay_profile']])
  assert.throws(()=>delay.configure({expectedRevision:0,items}),error=>error.status===400&&error.code===code,code);
 assert.deepEqual(delay.settings(),{revision:0,items:[]});
});

test('a port another program holds is refused, and the answer says whether a restart is needed',async()=>{
 const {createServer}=await import('node:net'),{portFree}=await import('../src/ui-settings.mjs');
 const other=createServer();await new Promise(resolve=>other.listen(0,'127.0.0.1',resolve));const taken=other.address().port;
 try{
  assert.equal(await portFree(taken),false);
  const f=await fixture('settings-port');f.store.listening=[];
  if(taken>=1024){
   await refused(()=>f.store.save({kind:'settings',document:{...f.document,port:taken},expectedRevision:f.revision}),409,'port_in_use');
   assert.deepEqual((await f.store.get()).settings.document,f.document);
   // The copy that is running may keep, or return to, the ports it listens on itself.
   f.store.listening=[taken];
   const own=await f.store.save({kind:'settings',document:{...f.document,port:taken},expectedRevision:f.revision});assert.equal(own.document.port,taken);assert.equal(own.restartRequired,true);f.revision=own.revision;f.document={...f.document,port:taken};
  }
  f.store.portFree=async()=>true;
  // Backup timing is read each time it is used; the log level only when the running server takes it over.
  let saved=await f.store.save({kind:'settings',document:{...f.document,backupIntervalDays:1,backupRetentionDays:5},expectedRevision:f.revision});assert.equal(saved.restartRequired,false);
  saved=await f.store.save({kind:'settings',document:{...saved.document,logLevel:'debug'},expectedRevision:saved.revision});assert.equal(saved.restartRequired,true);
  const applied=[];f.store.applyLive=effective=>applied.push(effective.logLevel);
  saved=await f.store.save({kind:'settings',document:{...saved.document,logLevel:'warn',logRetentionDays:30},expectedRevision:saved.revision});assert.equal(saved.restartRequired,false);assert.deepEqual(applied,['warn']);
  saved=await f.store.save({kind:'settings',document:{...saved.document,instanceName:'Reading room'},expectedRevision:saved.revision});assert.equal(saved.restartRequired,true);
  saved=await f.store.save({kind:'settings',document:{...saved.document},expectedRevision:saved.revision});assert.equal(saved.restartRequired,false);
  f.store.portFree=async()=>false;
  await refused(()=>f.store.save({kind:'settings',document:{...saved.document,port:8799},expectedRevision:saved.revision}),409,'port_in_use');
 }finally{await new Promise(resolve=>other.close(resolve));}
});
test('a backup made by a newer Magarr is named as such, not called damaged',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/newer-backup-'));
 try{
  await writeFile(path.join(root,'manifest.json'),JSON.stringify({schemaVersion:2,createdAt:new Date().toISOString(),files:[{name:'metadata.sqlite',size:1,sha256:'0'.repeat(64)}]}));
  const snapshot=await restoreBackup(root,path.join(root,'out')).catch(error=>error);assert.equal(backupFailure(snapshot).code,'backup_version_unsupported');
  const file=await restoreSecureBackup({type:'magarr-encrypted-backup',schemaVersion:2,algorithm:'later',data:''},'a-long-backup-password',path.join(root,'stage'),path.join(root,'out2')).catch(error=>error);assert.equal(backupFailure(file).code,'backup_version_unsupported');
  // Anything else that does not read as a backup stays 'damaged'.
  assert.equal(backupFailure(await restoreSecureBackup({type:'something-else',schemaVersion:2},'a-long-backup-password',path.join(root,'stage'),path.join(root,'out3')).catch(error=>error)).code,'backup_file_damaged');
  await writeFile(path.join(root,'manifest.json'),JSON.stringify({schemaVersion:'2',files:[]}));assert.equal(backupFailure(await restoreBackup(root,path.join(root,'out4')).catch(error=>error)).code,'backup_file_damaged');
 }finally{await rm(root,{recursive:true,force:true});}
});
