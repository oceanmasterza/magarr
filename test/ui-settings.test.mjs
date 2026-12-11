import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,readdir,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {UiSettings} from '../src/ui-settings.mjs';
import {loadConnections} from '../src/connections.mjs';
import {readConnectionSecrets} from '../src/connection-secrets.mjs';
test('web settings validate before writing, reject stale revisions and retain a backup',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/ui-settings-'));await mkdir(path.join(root,'runtime'));const store=new UiSettings(root),initial=await store.get();
 const document={libraryRoot:path.join(root,'library'),downloadRoot:path.join(root,'downloads'),port:8787};
 const first=await store.save({kind:'settings',document,expectedRevision:initial.settings.revision});
 await assert.rejects(store.save({kind:'settings',document:{...document,libraryRoot:document.downloadRoot},expectedRevision:first.revision}),/separate/);
 assert.deepEqual(JSON.parse(await readFile(path.join(root,'runtime/settings.json'),'utf8')),document);
 await assert.rejects(store.save({kind:'settings',document,expectedRevision:initial.settings.revision}),/Changed/);
 await store.save({kind:'settings',document:{...document,port:8788},expectedRevision:first.revision});assert.ok((await readdir(path.join(root,'runtime'))).some(n=>n.startsWith('settings.json.backup-')));
 await assert.rejects(store.save({kind:'connections',document:{qbittorrent:{baseUrl:'file:///secret'}},expectedRevision:initial.connections.revision}),/URL/);
});
test('web connection credentials are stored privately and are not returned with settings',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/web-credentials-'));await mkdir(path.join(root,'runtime'));await mkdir(path.join(root,'scripts'));await copyFile('scripts/Protect-ConnectionSecrets.ps1',path.join(root,'scripts/Protect-ConnectionSecrets.ps1'));await copyFile('scripts/Background-Process.ps1',path.join(root,'scripts/Background-Process.ps1'));
 const store=new UiSettings(root),initial=await store.get(),secret='isolated-test-key-not-a-real-credential';
 const saved=await store.save({kind:'connections',document:{sabnzbd:{baseUrl:'http://127.0.0.1:19999'}},credentials:{sabnzbd:{apiKey:secret}},expectedRevision:initial.connections.revision});
 assert.equal(JSON.stringify(await store.get()).includes(secret),false);assert.match(saved.document.sabnzbd.apiKeyEnv,/^MAGARR_UI_/);assert.equal((await loadConnections(root)).sab().apiKey,secret);
 const before=await readConnectionSecrets(root);await assert.rejects(store.save({kind:'connections',document:saved.document,credentials:{sabnzbd:{apiKey:secret}},expectedRevision:initial.connections.revision}),/Changed/);assert.deepEqual(await readConnectionSecrets(root),before);
 await assert.rejects(store.save({kind:'connections',document:{sabnzbd:{baseUrl:'file:///invalid'}},credentials:{sabnzbd:{apiKey:'should-not-save'}},expectedRevision:saved.revision}),/URL/);assert.deepEqual(await readConnectionSecrets(root),before);
});
