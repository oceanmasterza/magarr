import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {initializeInstall} from '../src/initialize-install.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';
import {TelegramStore} from '../src/telegram-store.mjs';
test('fresh installation contains no pilot catalogue, connections, credentials or enabled automation',async()=>{
 await mkdir('runtime/test',{recursive:true});
 const root=await mkdtemp(path.resolve('runtime/test/fresh install '));const result=await initializeInstall(root);
 assert.equal(result.publications,0);assert.equal(result.automationEnabled,false);assert.equal(result.bindAddress,'127.0.0.1');
 assert.equal(result.importLists,1);
 assert.deepEqual(JSON.parse(await readFile(path.join(root,'runtime/connections.json'),'utf8')),{});
 const lists=JSON.parse(await readFile(path.join(root,'runtime/connection-secrets/import-lists.json'),'utf8'));
 assert.equal(lists.items.length,1);
 assert.equal(lists.items[0].id,'magarr-mainstream');
 assert.equal(lists.items[0].enabled,false);
 assert.equal(lists.items[0].autoImport,false);
 assert.equal(lists.items[0].url,'https://magarr.media/catalogue/mainstream-v1.json');
 const metadata=new MetadataStore(path.join(root,'runtime/metadata.sqlite'));assert.deepEqual(metadata.list('publication'),[]);metadata.close();
 const telegram=new TelegramStore(path.join(root,'runtime/telegram.sqlite'),{defaultRoot:path.join(root,'telegram-downloads')});assert.equal(telegram.settings().enabled,false);telegram.close();
 await writeFile(path.join(root,'runtime/api-token'),'existing-test-secret');
 await assert.rejects(initializeInstall(root),/Existing installation retained/);assert.equal(await readFile(path.join(root,'runtime/api-token'),'utf8'),'existing-test-secret');
});
test('fresh install validates overlapping roots before writing settings',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/invalid fresh install '));
 await assert.rejects(initializeInstall(root,{libraryRoot:path.join(root,'telegram-downloads')}),/must be separate/);
 await assert.rejects(readFile(path.join(root,'runtime/settings.json')),error=>error.code==='ENOENT');
});
