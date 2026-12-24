import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,statSync,truncateSync,writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {openReplaceable,checkDatabase,damagedDatabase,restoreSavedCopy,recoveryNotices,clearRecoveryNotices,emptiedStores,setAside} from '../src/store-recovery.mjs';
import {acquireInstanceLock} from '../src/instance-lock.mjs';
import {MagazineMetadata} from '../src/magazine-metadata.mjs';
import {CatalogueService} from '../src/catalogue-service.mjs';
import {MagazineAddWorkflow} from '../src/magazine-add-workflow.mjs';
import {IdentityStore} from '../src/identity-store.mjs';
import {SessionStore} from '../src/sessions.mjs';
import {systemHealth} from '../src/system-health.mjs';

function workspace(t){
 const root=mkdtempSync(path.join(os.tmpdir(),'magarr-recovery-'));mkdirSync(path.join(root,'runtime','connection-secrets'),{recursive:true});
 t.after(()=>{for(const close of (t.closers||[]).reverse())try{close();}catch{/* already closed */}clearRecoveryNotices();rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
 clearRecoveryNotices();
 return root;
}
// A small store in the shape of the real ones: it creates its table and keeps the handle.
class Notes{
 constructor(filename){this.filename=filename;this.db=new DatabaseSync(filename);try{this.db.exec('CREATE TABLE IF NOT EXISTS notes(text TEXT NOT NULL)');}catch(error){this.db.close();throw error;}}
 add(text){this.db.prepare('INSERT INTO notes VALUES(?)').run(text);}
 all(){return this.db.prepare('SELECT text FROM notes').all().map(row=>row.text);}
 close(){this.db.close();}
}
function seeded(filename,rows=400){const notes=new Notes(filename);notes.db.exec('BEGIN');for(let i=0;i<rows;i++)notes.add('note '+i+' '+'x'.repeat(200));notes.db.exec('COMMIT');notes.close();}
const quiet=()=>{};
// Handles are closed before the folder is removed: Windows keeps an open file in place.
const later=(t,close)=>{(t.closers??=[]).push(close);};

test('a database that is intact opens as it is and nothing is reported',t=>{
 const root=workspace(t),file=path.join(root,'runtime','notes.sqlite');seeded(file,3);
 const notes=openReplaceable(file,name=>new Notes(name),{log:quiet});later(t,()=>notes.close());
 assert.equal(notes.all().length,3);assert.deepEqual(recoveryNotices(root),[]);
});

for(const [name,harm] of [
 ['overwritten with other bytes',file=>writeFileSync(file,randomBytes(8192))],
 ['cut in half',file=>truncateSync(file,Math.floor(statSync(file).size/2))],
 ['filled with zeros',file=>writeFileSync(file,Buffer.alloc(statSync(file).size))],
 ['damaged in the middle of its pages',file=>{const bytes=readFileSync(file);randomBytes(4096).copy(bytes,4096*3);randomBytes(4096).copy(bytes,4096*6);writeFileSync(file,bytes);}],
])test('a database '+name+' is set aside and a new one started',t=>{
 const root=workspace(t),file=path.join(root,'runtime','notes.sqlite');seeded(file);harm(file);const before=readFileSync(file);
 const lines=[],notes=openReplaceable(file,target=>new Notes(target),{label:'Notes',log:line=>lines.push(line),clock:()=>1700000000000});later(t,()=>notes.close());
 assert.equal(notes.filename,file);assert.deepEqual(notes.all(),[]);notes.add('after');
 const kept=path.join(root,'runtime','notes.sqlite.damaged-1700000000000');
 assert.deepEqual(readFileSync(kept),before,'the damaged bytes are kept unchanged');
 assert.match(lines[0],/^notes\.sqlite was damaged\. It was kept as notes\.sqlite\.damaged-1700000000000 and a new one was started\.$/);
 const [notice]=recoveryNotices(root,{clock:()=>1700000000000});
 assert.deepEqual({kind:notice.kind,file:notice.file,keptAs:notice.keptAs},{kind:'replaced',file:'notes.sqlite',keptAs:'notes.sqlite.damaged-1700000000000'});
});

test('a stored addition that is not JSON is passed over and the other additions are kept',t=>{
 const root=workspace(t),file=path.join(root,'runtime','magazine-add.sqlite');
 const db=new DatabaseSync(file);db.exec("CREATE TABLE add_operations(id TEXT PRIMARY KEY, document TEXT NOT NULL); INSERT INTO add_operations VALUES('a','{not json'),('b','{\"done\":true,\"version\":2}')");db.close();
 return MagazineAddWorkflow.fromRoot(root,{}).then(workflow=>{
  later(t,()=>workflow.db.close());
  assert.deepEqual([...workflow.operations.keys()],['b']);
  assert.deepEqual(recoveryNotices(root),[]);
  assert.equal(readdirSync(path.join(root,'runtime')).filter(name=>/^magazine-add\.sqlite\.damaged-\d+$/.test(name)).length,0);
 });
});

test('a database held by another program is left alone and the feature runs from memory',t=>{
 const root=workspace(t),file=path.join(root,'runtime','notes.sqlite');seeded(file,5);
 const holder=new DatabaseSync(file);holder.exec('BEGIN EXCLUSIVE');later(t,()=>{try{holder.exec('ROLLBACK');}catch{}holder.close();});
 const before=readFileSync(file),lines=[];
 const notes=openReplaceable(file,target=>new Notes(target),{label:'Notes',log:line=>lines.push(line)});later(t,()=>notes.close());
 assert.equal(notes.filename,':memory:');notes.add('kept only for this run');
 assert.deepEqual(readFileSync(file),before);assert.deepEqual(readdirSync(path.join(root,'runtime')).filter(name=>name.includes('damaged')),[]);
 assert.match(lines[0],/^notes\.sqlite could not be opened \(in use by another program\)\. It was not changed\. Notes runs without its saved data until Magarr restarts\.$/);
 const [notice]=recoveryNotices(root);assert.deepEqual({kind:notice.kind,reason:notice.reason,label:notice.label},{kind:'unavailable',reason:'in use by another program',label:'Notes'});
});

test('a database written by a newer version is left alone',t=>{
 const root=workspace(t),file=path.join(root,'runtime','sessions.sqlite');
 const db=new DatabaseSync(file);db.exec('CREATE TABLE future(x); PRAGMA user_version=999');db.close();const before=readFileSync(file);
 const sessions=openReplaceable(file,target=>new SessionStore(target),{label:'Sign-in',inPlace:true,log:quiet});later(t,()=>sessions.close());
 const created=sessions.create('t'.repeat(64));assert.ok(sessions.validate(created.value,'t'.repeat(64)));
 assert.deepEqual(readFileSync(file),before);
 assert.equal(recoveryNotices(root)[0].reason,'written by a newer Magarr');
});

test('a read-only database is left alone',{skip:process.platform!=='win32'&&process.getuid?.()===0},t=>{
 const root=workspace(t),file=path.join(root,'runtime','notes.sqlite');seeded(file,2);chmodSync(file,0o444);later(t,()=>chmodSync(file,0o666));
 const before=readFileSync(file);
 // Like the real stores, this one writes when it opens.
 const notes=openReplaceable(file,target=>{const store=new Notes(target);try{store.add('opened');}catch(error){store.close();throw error;}return store;},{label:'Notes',log:quiet});later(t,()=>notes.close());
 assert.equal(notes.filename,':memory:');assert.deepEqual(readFileSync(file),before);
 assert.equal(recoveryNotices(root)[0].reason,'read-only');
});

test('the session store is emptied in place, so the file keeps its permissions, and no copy is kept',t=>{
 const root=workspace(t),file=path.join(root,'runtime','sessions.sqlite');writeFileSync(file,randomBytes(16384));const identity=statSync(file,{bigint:true}).ino;
 const sessions=openReplaceable(file,target=>new SessionStore(target),{label:'Sign-in',inPlace:true,log:quiet,clock:()=>1700000000001});later(t,()=>sessions.close());
 assert.equal(statSync(file,{bigint:true}).ino,identity,'still the same file');
 assert.deepEqual(readdirSync(path.join(root,'runtime')).filter(name=>name.includes('damaged')),[]);
 const [notice]=recoveryNotices(root);assert.deepEqual({kind:notice.kind,file:notice.file},{kind:'cleared',file:'sessions.sqlite'});
 assert.deepEqual(systemHealth({profileCount:1,recovered:[notice]}).items.filter(item=>item.id.startsWith('file:')).map(item=>[item.severity,item.message]),[['warning','sessions.sqlite was damaged and was emptied. Sign-in starts without its saved data.']]);
 const created=sessions.create('k'.repeat(64));assert.ok(sessions.validate(created.value,'k'.repeat(64)));
});

test('the real optional stores start again from a damaged file',async t=>{
 const root=workspace(t),runtime=path.join(root,'runtime');
 for(const name of ['magazine-metadata','magazine-catalogue','magazine-identities'])writeFileSync(path.join(runtime,name+'.sqlite'),randomBytes(12288));
 const issueMetadata=await MagazineMetadata.fromRoot({root,metadata:null});later(t,()=>issueMetadata.db.close());
 assert.equal(issueMetadata.record.revision,0);
 const catalogue=await CatalogueService.fromRoot(root,{});later(t,()=>catalogue.catalogue.db.close());
 assert.equal(catalogue.catalogue.db.prepare('SELECT count(*) AS n FROM catalogue_titles').get().n,0);
 const identities=openReplaceable(path.join(runtime,'magazine-identities.sqlite'),target=>new IdentityStore(target),{label:'Cover recognition',log:quiet});later(t,()=>identities.close());
 assert.deepEqual(identities.counts(),{});
 assert.deepEqual(recoveryNotices(root).map(notice=>notice.file).sort(),['magazine-catalogue.sqlite','magazine-identities.sqlite','magazine-metadata.sqlite']);
 assert.equal(readdirSync(runtime).filter(name=>/\.damaged-\d+$/.test(name)).length,3);
});

test('checkDatabase accepts a missing or empty file and names damage the way SQLite does',t=>{
 const root=workspace(t),file=path.join(root,'runtime','x.sqlite');
 checkDatabase(file);writeFileSync(file,'');checkDatabase(file);
 writeFileSync(file,'not a database at all, but long enough to be read as one '.repeat(100));
 assert.throws(()=>checkDatabase(file),damagedDatabase);
 assert.equal(damagedDatabase(Object.assign(Error('database is locked'),{code:'ERR_SQLITE_ERROR',errcode:5})),false);
});

test('a damaged settings file is replaced by the newest saved copy that can be read',t=>{
 const root=workspace(t),runtime=path.join(root,'runtime');
 writeFileSync(path.join(runtime,'settings.json'),'{"port": 87');
 writeFileSync(path.join(runtime,'settings.json.backup-1700000003000'),'also broken');
 writeFileSync(path.join(runtime,'settings.json.backup-1700000002000'),'{"port":19000}');
 writeFileSync(path.join(runtime,'settings.json.backup-1700000001000'),'{"port":18000}');
 const lines=[],result=restoreSavedCopy(root,'settings',{log:line=>lines.push(line),clock:()=>1700000009000});
 assert.deepEqual(JSON.parse(readFileSync(path.join(runtime,'settings.json'),'utf8')),{port:19000});
 assert.equal(readFileSync(path.join(runtime,'settings.json.damaged-1700000009000'),'utf8'),'{"port": 87');
 assert.equal(result.kind,'restored');assert.equal(result.savedAt,'2023-11-14T22:13:22.000Z');
 assert.match(lines[0],/^settings\.json was damaged\. It was kept as settings\.json\.damaged-1700000009000 and the copy saved at 2023-11-14T22:13:22\.000Z is in use\.$/);
 // A file that reads, a file that is absent and a damaged file without any copy are all left as they are.
 assert.equal(restoreSavedCopy(root,'settings',{log:quiet}),null);
 assert.equal(restoreSavedCopy(root,'connections',{log:quiet}),null);
 writeFileSync(path.join(runtime,'connections.json'),'');assert.equal(restoreSavedCopy(root,'connections',{log:quiet}),null);
 assert.equal(readFileSync(path.join(runtime,'connections.json'),'utf8'),'');
});

test('files set aside in the last week are reported after a restart, older ones are not',t=>{
 const root=workspace(t),runtime=path.join(root,'runtime'),now=1800000000000;
 writeFileSync(path.join(runtime,'metadata-cache.sqlite.damaged-'+(now-3600000)),'x');
 writeFileSync(path.join(runtime,'metadata-cache.sqlite.damaged-'+(now-3600000)+'-wal'),'x');
 writeFileSync(path.join(runtime,'connection-secrets','opds.json.damaged-'+(now-2*86400000)),'x');
 writeFileSync(path.join(runtime,'magazine-catalogue.sqlite.damaged-'+(now-8*86400000)),'x');
 writeFileSync(path.join(runtime,'unrelated.damaged-'+now),'x');
 assert.deepEqual(recoveryNotices(root,{clock:()=>now}).map(notice=>[notice.kind,notice.file,notice.keptAs]),[
  ['replaced','metadata-cache.sqlite','metadata-cache.sqlite.damaged-'+(now-3600000)],
  ['replaced','opds.json','opds.json.damaged-'+(now-2*86400000)]]);
});

test('main databases that are empty files are named; missing ones are not',t=>{
 const root=workspace(t),runtime=path.join(root,'runtime');
 writeFileSync(path.join(runtime,'magarr.sqlite'),'');seeded(path.join(runtime,'metadata.sqlite'),1);
 assert.deepEqual(emptiedStores(runtime,['metadata','magarr','profiles','monitors']),['magarr']);
});

test('setAside moves the write-ahead files with the database',t=>{
 const root=workspace(t),file=path.join(root,'runtime','notes.sqlite');
 for(const part of ['','-wal','-shm'])writeFileSync(file+part,'bytes'+part);
 assert.equal(setAside(file,{clock:()=>5}),'notes.sqlite.damaged-5');
 assert.deepEqual(readdirSync(path.join(root,'runtime')).filter(name=>name.startsWith('notes')).sort(),['notes.sqlite.damaged-5','notes.sqlite.damaged-5-shm','notes.sqlite.damaged-5-wal']);
});

test('a damaged ownership lock file is made again; a held one still refuses',t=>{
 const root=workspace(t),file=path.join(root,'runtime','instance.sqlite');
 writeFileSync(file,randomBytes(8192));
 const lines=[],release=acquireInstanceLock(file,{log:line=>lines.push(line)});
 assert.deepEqual(lines,['The ownership lock file was damaged and has been made again.']);
 assert.throws(()=>acquireInstanceLock(file,{log:quiet}),{code:'instance_locked'});
 release();
 assert.ok(existsSync(file));
 acquireInstanceLock(file,{log:quiet})();
});

test('the health page says what happened to each file',()=>{
 const report=systemHealth({profileCount:1,recovered:[
  {kind:'replaced',file:'magazine-catalogue.sqlite',keptAs:'magazine-catalogue.sqlite.damaged-17'},
  {kind:'restored',file:'settings.json',keptAs:'settings.json.damaged-18',savedAt:'2026-01-02T03:04:05.000Z'},
  {kind:'unavailable',file:'telegram.sqlite',label:'Telegram',reason:'in use by another program'},
  {kind:'api-key',file:'api-token'},
  {kind:'emptied',file:'magarr.sqlite',searchesOff:true},{kind:'emptied',file:'profiles.sqlite',searchesOff:false}]});
 assert.equal(report.status,'error');
 assert.deepEqual(report.items.map(item=>[item.severity,item.message,item.target]),[
  ['warning','magazine-catalogue.sqlite was damaged and a new one was started. The damaged file is kept as magazine-catalogue.sqlite.damaged-17.','#backups'],
  ['warning','settings.json was damaged. The copy saved at 2026-01-02T03:04:05.000Z is in use; the damaged file is kept as settings.json.damaged-18.','#settings/general'],
  ['error','telegram.sqlite could not be opened (in use by another program) and was not changed. Telegram runs without its saved data until Magarr restarts.','#system'],
  ['warning','The API key file was damaged and a new API key was made. Programs that used the old key need the new one.','#settings/general'],
  ['error','magarr.sqlite was an empty file when Magarr started. The download history is gone, so automatic searches are off until the next start. Restore a backup.','#backups'],
  ['error','profiles.sqlite was an empty file when Magarr started. Restore a backup.','#backups']]);
 assert.equal(new Set(report.items.map(item=>item.id)).size,6);
 assert.equal(systemHealth({profileCount:1}).status,'healthy');
});

test('a copy of the loaded settings is kept, once per content, and only the newest ten stay',async t=>{
 const {keepSavedCopy}=await import('../src/store-recovery.mjs');
 const root=workspace(t),runtime=path.join(root,'runtime'),copies=()=>readdirSync(runtime).filter(name=>name.startsWith('settings.json.backup-')).sort();
 keepSavedCopy(root,'settings',{clock:()=>1700000000000});assert.deepEqual(copies(),[],'no file, no copy');
 writeFileSync(path.join(runtime,'settings.json'),'{"port":19001}');
 keepSavedCopy(root,'settings',{clock:()=>1700000000001});keepSavedCopy(root,'settings',{clock:()=>1700000000002});
 assert.deepEqual(copies(),['settings.json.backup-1700000000001'],'the same content is not copied twice');
 for(let i=0;i<14;i++){writeFileSync(path.join(runtime,'settings.json'),JSON.stringify({port:19002+i}));keepSavedCopy(root,'settings',{clock:()=>1700000000010+i});}
 assert.equal(copies().length,10);assert.equal(copies().at(-1),'settings.json.backup-1700000000023');assert.equal(copies()[0],'settings.json.backup-1700000000014');
 // The file is damaged after that: the start goes back to exactly the last content that loaded.
 writeFileSync(path.join(runtime,'settings.json'),Buffer.alloc(64));
 assert.equal(restoreSavedCopy(root,'settings',{log:quiet}).kind,'restored');
 assert.deepEqual(JSON.parse(readFileSync(path.join(runtime,'settings.json'),'utf8')),{port:19015});
});

test('a file held by another program for a moment is waited for; held for longer, it is named and left alone',async t=>{
 const {waitForFile}=await import('../src/store-recovery.mjs');
 const root=workspace(t),filename=path.join(root,'runtime','settings.json'),busy=Object.assign(Error('busy'),{code:'EBUSY'});
 await waitForFile(filename);
 writeFileSync(filename,'{"port":19001}');await waitForFile(filename);
 let now=0,refusals=3;const sleeps=[],sleep=async ms=>{sleeps.push(ms);now+=ms;},clock=()=>now,open=()=>{if(refusals-->0)throw busy;};
 await waitForFile(filename,{sleep,clock,open});assert.deepEqual(sleeps,[250,250,250]);
 refusals=Infinity;now=0;
 await assert.rejects(waitForFile(filename,{ms:1000,sleep,clock,open}),error=>error.code==='EBUSY'&&/runtime\/settings\.json could not be read \(in use by another program\)\. It was not changed\. Free it and start Magarr again\./.test(error.message));
 assert.equal(now,1000);assert.equal(readFileSync(filename,'utf8'),'{"port":19001}');
 await assert.rejects(waitForFile(filename,{sleep,clock,open:()=>{throw Object.assign(Error('io'),{code:'EIO'});}}),{code:'EIO'},'another kind of failure is not waited for');
});
test('a settings file that cannot be read at all is not taken for a damaged one',t=>{
 const root=workspace(t),runtime=path.join(root,'runtime');
 writeFileSync(path.join(runtime,'settings.json.backup-1700000000000'),'{"port":19000}');mkdirSync(path.join(runtime,'settings.json'));
 assert.throws(()=>restoreSavedCopy(root,'settings',{log:quiet}),error=>error.code==='EISDIR'||error.code==='EPERM'||error.code==='EACCES');
 assert.deepEqual(readdirSync(runtime).filter(name=>name.startsWith('settings')).sort(),['settings.json','settings.json.backup-1700000000000']);
});

test('an overwritten header is damage too: the database is set aside and the lock file is made again',t=>{
 const root=workspace(t),runtime=path.join(root,'runtime');
 const spoil=filename=>{const bytes=readFileSync(filename);bytes.fill(0xab,18,100);writeFileSync(filename,bytes);};
 const filename=path.join(runtime,'magazine-identities.sqlite');seeded(filename);spoil(filename);
 const store=openReplaceable(filename,target=>new IdentityStore(target),{log:quiet,clock:()=>1700000000000});later(t,()=>store.close());
 assert.ok(existsSync(filename+'.damaged-1700000000000'));
 const lock=path.join(runtime,'instance.sqlite');acquireInstanceLock(lock)();spoil(lock);
 const lines=[],release=acquireInstanceLock(lock,{log:line=>lines.push(line)});later(t,release);
 assert.deepEqual(lines,['The ownership lock file was damaged and has been made again.']);
});

test('a read-only library database is found at the start and named on the health page',async t=>{
 const {readOnlyStores}=await import('../src/store-recovery.mjs');
 const root=workspace(t),runtime=path.join(root,'runtime');clearRecoveryNotices();
 for(const name of ['metadata','profiles'])seeded(path.join(runtime,name+'.sqlite'));
 chmodSync(path.join(runtime,'profiles.sqlite'),0o444);later(t,()=>chmodSync(path.join(runtime,'profiles.sqlite'),0o666));
 const lines=[];
 assert.deepEqual(readOnlyStores(runtime,['metadata','magarr','profiles'],{log:line=>lines.push(line)}),['profiles']);
 assert.deepEqual(lines,['profiles.sqlite is read-only, so changes cannot be saved.']);
 const report=systemHealth({profileCount:1,recovered:recoveryNotices(root)});
 assert.deepEqual(report.items.filter(item=>item.id.startsWith('file:')).map(item=>[item.severity,item.message]),[['error','profiles.sqlite is read-only, so changes cannot be saved. Allow Magarr to write to it and restart Magarr.']]);
 clearRecoveryNotices();
});

test('an optional feature whose settings are refused starts with default settings; another failure is passed on',async t=>{
 const {startOptional}=await import('../src/store-recovery.mjs');
 const root=workspace(t),secrets=path.join(root,'runtime','connection-secrets'),file=path.join(secrets,'import-lists.json');clearRecoveryNotices();
 const load=async()=>{let record;try{record=JSON.parse(readFileSync(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;return {items:[]};}if(!Array.isArray(record.items))throw Object.assign(Error('invalid_import_lists'),{code:'invalid_import_lists'});return record;};
 writeFileSync(file,'{"items":[{"id":1}]}');
 assert.deepEqual(await startOptional(root,'import-lists.json',load,{log:quiet}),{items:[{id:1}]});
 writeFileSync(file,'{"schema":999}');const lines=[];
 assert.deepEqual(await startOptional(root,'import-lists.json',load,{log:line=>lines.push(line),clock:()=>1700000000000}),{items:[]});
 assert.deepEqual(lines,['import-lists.json holds settings Magarr cannot use. It was kept as import-lists.json.damaged-1700000000000 and this feature uses its default settings.']);
 assert.equal(readFileSync(file+'.damaged-1700000000000','utf8'),'{"schema":999}');
 assert.deepEqual(recoveryNotices(root,{clock:()=>1700000001000}).map(notice=>[notice.kind,notice.file,notice.keptAs]),[['replaced','import-lists.json','import-lists.json.damaged-1700000000000']]);
 clearRecoveryNotices();rmSync(file+'.damaged-1700000000000');
 // No file: the failure is not about the settings.
 await assert.rejects(startOptional(root,'import-lists.json',async()=>{throw Error('no database');},{log:quiet}),/no database/);
 // A file, but the feature fails without it as well: the file goes back.
 writeFileSync(file,'{"items":[]}');
 await assert.rejects(startOptional(root,'import-lists.json',async()=>{throw Error('no database');},{log:quiet}),/no database/);
 assert.deepEqual(readdirSync(secrets),['import-lists.json']);assert.equal(readFileSync(file,'utf8'),'{"items":[]}');
});
test('a large database is only checked for its length',t=>{
 const root=workspace(t),filename=path.join(root,'runtime','metadata-cache.sqlite');seeded(filename);
 const size=statSync(filename).size;checkDatabase(filename,{maxBytes:0});
 truncateSync(filename,size-4096);
 assert.throws(()=>checkDatabase(filename,{maxBytes:0}),damagedDatabase);
});
