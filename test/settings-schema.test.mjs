import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {ProfileStore} from '../src/profile-store.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {defaultProfile} from '../src/quality.mjs';
async function filename(){await mkdir('runtime/test',{recursive:true});return path.join(await mkdtemp(path.resolve('runtime/test/schema-')),'state.sqlite');}
test('legacy profile migration preserves custom settings and revisions across reopen',async()=>{
 const file=await filename(),db=new DatabaseSync(file),document={...defaultProfile,name:'User profile',allowUpgrades:false};
 db.exec('CREATE TABLE profiles(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,document TEXT NOT NULL)');db.prepare('INSERT INTO profiles VALUES(?,?,?)').run(document.id,8,JSON.stringify(document));db.close();
 for(let i=0;i<2;i++){const store=new ProfileStore(file);try{assert.equal(store.db.prepare('PRAGMA user_version').get().user_version,1);assert.deepEqual(store.list(),[{revision:8,document}]);}finally{store.close();}}
});
test('legacy monitor migration preserves enabled states and adds edition monitoring tables',async()=>{
 const file=await filename(),db=new DatabaseSync(file),document={issueId:'137',enabled:false,revision:7,status:'attention'};
 db.exec('CREATE TABLE monitors(issue_id TEXT PRIMARY KEY,document TEXT NOT NULL)');db.prepare('INSERT INTO monitors VALUES(?,?)').run('137',JSON.stringify(document));db.close();
 const store=new MonitorStore(file);try{assert.deepEqual(store.get('137'),document);assert.deepEqual(store.publications(),[]);assert.equal(store.db.prepare('PRAGMA user_version').get().user_version,1);}finally{store.close();}
});
test('future profile and monitor schemas are rejected without creating or modifying tables',async()=>{
 for(const Store of [ProfileStore,MonitorStore]){const file=await filename(),db=new DatabaseSync(file);db.exec('PRAGMA user_version=99; CREATE TABLE marker(value TEXT); INSERT INTO marker VALUES (\'retained\')');db.close();
 assert.throws(()=>new Store(file),/Unsupported future/);const check=new DatabaseSync(file);try{assert.equal(check.prepare('PRAGMA user_version').get().user_version,99);assert.deepEqual(check.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name),['marker']);assert.equal(check.prepare('SELECT value FROM marker').get().value,'retained');}finally{check.close();}}
});
