import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdir,mkdtemp,writeFile,readdir} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {createApi} from '../src/api.mjs';
import {PasswordAuth} from '../src/password-auth.mjs';
import {SessionStore} from '../src/sessions.mjs';
import {createBackup,restoreBackup} from '../src/backup.mjs';
import {MagazineAddWorkflow} from '../src/magazine-add-workflow.mjs';

test('public reverse proxy cannot claim localhost authority for first account setup',async()=>{
 const token='fixture-token-'.repeat(4),auth=new PasswordAuth(),sessions=new SessionStore(':memory:'),server=createApi({token,passwordAuth:auth,sessions,settings:{publicUrl:'https://magarr.example',trustedProxies:['127.0.0.1']}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const post=(bearer,rewritten=false)=>new Promise((resolve,reject)=>{const host=rewritten?'127.0.0.1:'+server.address().port:'magarr.example',request=http.request({host:'127.0.0.1',port:server.address().port,path:'/api/v1/auth/setup',method:'POST',headers:{Host:host,Origin:'https://'+host,'X-Forwarded-Proto':'https','Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+token}:{})}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});request.on('error',reject);request.end(JSON.stringify({username:'reader',password:'fixture-password',passwordConfirmation:'fixture-password'}));});
 try{assert.equal(await post(false),403);assert.equal(await post(false,true),403);assert.equal(auth.settings().enabled,false);assert.equal(await post(true),200);}finally{await new Promise(r=>server.close(r));sessions.close();}
});

test('restored pending add journal cannot resume metadata automation and excludes authentication secrets',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/core-review-')),source=path.join(root,'source'),archive=path.join(root,'backup'),restored=path.join(root,'restored');await mkdir(source);
 const add=new DatabaseSync(path.join(source,'magazine-add.sqlite')),sources=new DatabaseSync(path.join(source,'magazine-metadata.sqlite'));
 try{
  add.exec('CREATE TABLE add_operations(id TEXT PRIMARY KEY,document TEXT NOT NULL)');add.prepare('INSERT INTO add_operations VALUES(?,?)').run('pending',JSON.stringify({input:{draftId:'pending',confirmed:true},plan:{publication:{title:'Fixture'},monitor:{enabled:true},enableMetadataRefresh:true},done:false}));
  sources.exec('CREATE TABLE magazine_state(id INTEGER PRIMARY KEY,document TEXT NOT NULL)');sources.prepare('INSERT INTO magazine_state VALUES(1,?)').run(JSON.stringify({revision:1,settings:{enabled:true},mappings:[{id:'mapping',scheduled:true,autoApply:true,followNewIssues:true,pending:{secret:'not-credentials'}}]}));
 }finally{add.close();sources.close();}
 await mkdir(path.join(source,'connection-secrets'));for(const name of ['login.json','password-recovery.json','root-folders.json'])await writeFile(path.join(source,'connection-secrets',name),JSON.stringify({token:'synthetic-secret-never-export'}));await writeFile(path.join(source,'sessions.sqlite'),'synthetic-session');await writeFile(path.join(source,'api-token'),'synthetic-api-token');
 const manifest=await createBackup(source,archive);assert.deepEqual(manifest.files.map(f=>f.name).sort(),['magazine-add.sqlite','magazine-metadata.sqlite']);await restoreBackup(archive,restored);assert.deepEqual((await readdir(restored)).sort(),['magazine-add.sqlite','magazine-metadata.sqlite']);
 const restoredSources=new DatabaseSync(path.join(restored,'magazine-metadata.sqlite'));try{const state=JSON.parse(restoredSources.prepare('SELECT document FROM magazine_state').get().document);assert.equal(state.settings.enabled,false);assert.equal(state.mappings[0].scheduled,false);assert.equal(state.mappings[0].autoApply,false);assert.equal(state.mappings[0].pending,null);}finally{restoredSources.close();}
 const workflow=new MagazineAddWorkflow({filename:path.join(restored,'magazine-add.sqlite'),drafts:{resolve:()=>assert.fail('Restored workflow must not resume')},metadata:{},profiles:{},jobs:{}});try{assert.equal(workflow.status().items[0].suspended,true);assert.deepEqual(await workflow.resume(),[]);await assert.rejects(workflow.add({draftId:'pending',confirmed:true}),{code:'add_recovery_suspended'});}finally{workflow.close();}
});
