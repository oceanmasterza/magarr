import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {removeUnfinishedBackups} from '../src/backup-leftovers.mjs';
import {createBackup} from '../src/backup.mjs';
import {UiSettings} from '../src/ui-settings.mjs';

function workspace(t){const root=mkdtempSync(path.join(os.tmpdir(),'magarr-leftovers-'));t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}));mkdirSync(path.join(root,'runtime','backups'),{recursive:true});mkdirSync(path.join(root,'runtime','connection-secrets'),{recursive:true});return root;}
const folder=(directory,files)=>{mkdirSync(directory,{recursive:true});for(const [name,content] of Object.entries(files))writeFileSync(path.join(directory,name),content);};

test('backups that were cut off are removed at the next start; finished and foreign folders stay',async t=>{
 const root=workspace(t),backups=path.join(root,'runtime','backups'),secrets=path.join(root,'runtime','connection-secrets'),before=1700000005000;
 const database=path.join(root,'runtime','metadata.sqlite'),db=new DatabaseSync(database);db.exec('CREATE TABLE t(a);INSERT INTO t VALUES(1)');db.close();
 await createBackup(path.join(root,'runtime'),path.join(backups,'backup-1700000000000'));
 folder(path.join(backups,'backup-1700000001000'),{'metadata.sqlite':'half','magarr.sqlite':'half','magarr.sqlite-journal':'x'});
 folder(path.join(backups,'backup-1700000002000'),{});
 folder(path.join(backups,'backup-1700000003000'),{'metadata.sqlite':'half','notes.txt':'mine'});
 folder(path.join(backups,'backup-1700000004000','inner'),{'metadata.sqlite':'half'});
 folder(path.join(backups,'backup-1700000009000'),{'metadata.sqlite':'being written now'});
 folder(path.join(backups,'backup-2024'),{'metadata.sqlite':'copied by hand'});
 folder(path.join(backups,'my copies'),{'metadata.sqlite':'copied by hand'});
 writeFileSync(path.join(backups,'secure-backup-1700000000000.magarr'),'{}');
 folder(path.join(secrets,'backup-stage-0b9f3c1e-5a52-4d0b-9a57-2f1c6f0d7e11'),{'metadata.sqlite':'plain copy','telegram-session.sqlite':'plain copy','manifest.json':'{}'});
 folder(path.join(secrets,'restored-runtime-0b9f3c1e-5a52-4d0b-9a57-2f1c6f0d7e11'),{'metadata.sqlite':'staged restore'});
 writeFileSync(path.join(secrets,'login.json'),'{}');
 const lines=[];
 assert.equal(await removeUnfinishedBackups(root,{before,log:line=>lines.push(line)}),3);
 assert.deepEqual(lines,['3 unfinished backups from interrupted runs were removed.']);
 assert.deepEqual(readdirSync(backups).sort(),['backup-1700000000000','backup-1700000003000','backup-1700000004000','backup-1700000009000','backup-2024','my copies','secure-backup-1700000000000.magarr']);
 assert.deepEqual(readdirSync(secrets).sort(),['login.json','restored-runtime-0b9f3c1e-5a52-4d0b-9a57-2f1c6f0d7e11']);
 assert.ok(existsSync(path.join(backups,'backup-1700000000000','manifest.json')));
 assert.deepEqual((await new UiSettings(root).backups()).items.map(item=>item.name),['backup-1700000000000','secure-backup-1700000000000.magarr']);
 assert.equal(await removeUnfinishedBackups(root,{before,log:line=>lines.push(line)}),0);assert.equal(lines.length,1);
});
test('no backup folder is no error',async t=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'magarr-leftovers-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 assert.equal(await removeUnfinishedBackups(root),0);
});
