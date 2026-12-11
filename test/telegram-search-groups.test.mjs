import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {TelegramStore} from '../src/telegram-store.mjs';
import {TelegramService} from '../src/telegram-service.mjs';
import {createApi} from '../src/api.mjs';
async function fixture(){await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/telegram-groups-')),filename=path.join(root,'telegram.sqlite'),options={defaultRoot:path.join(root,'downloads')};return {root,filename,options,store:new TelegramStore(filename,options)};}
const item=(id,name,type='document',extension='pdf')=>({messageId:id,name,type,extension,size:100});
test('saved Telegram groups OR their terms across channels and combine other filters with AND',async()=>{
 const f=await fixture();try{
  f.store.upsertMedia('-1',item(1,'New Scientist January 2026.pdf'));f.store.upsertMedia('-2',item(2,'The MagPi January 2026.pdf'));f.store.upsertMedia('-2',item(3,'BBC History January 2026.pdf'));f.store.upsertMedia('-3',item(4,'New Scientist cover.jpg','photo','jpg'));
  const group=f.store.saveSearchGroup(null,{name:'Science and technology',terms:['New Scientist','The MagPi'],expectedRevision:0});
  const all=f.store.listMedia({groupId:group.id});assert.equal(all.total,3);assert.equal(new Set(all.items.map(x=>x.channelId)).size,3);assert.deepEqual(all.group.terms,['New Scientist','The MagPi']);
  assert.equal(f.store.listMedia({groupId:group.id,type:'document',extension:'pdf'}).total,2);
  assert.equal(f.store.listMedia({groupId:group.id,channelId:'-2'}).total,1);
  assert.equal(f.store.listMedia({groupId:group.id,query:'January',limit:1,offset:1}).items.length,1);
  assert.equal(f.store.listMedia({groupId:group.id,query:'History'}).total,0);
  assert.equal(f.store.jobs().length,0);assert.equal(f.store.settings().enabled,false);
 }finally{f.store.close();}
});
test('saved group validation normalizes duplicate terms, persists edits and rejects stale writes',async()=>{
 const f=await fixture();try{
  const group=f.store.saveSearchGroup(null,{name:'  Computing  ',terms:[' The MagPi ','the magpi','PC Gamer'],expectedRevision:0});assert.equal(group.name,'Computing');assert.deepEqual(group.terms,['The MagPi','PC Gamer']);
  const edited=f.store.saveSearchGroup(group.id,{name:'Computing magazines',terms:['The MagPi'],expectedRevision:1});assert.equal(edited.revision,2);
  assert.throws(()=>f.store.saveSearchGroup(group.id,{name:'Stale',terms:['Wrong'],expectedRevision:1}),error=>error.status===409);
  assert.equal(f.store.searchGroup(group.id).name,'Computing magazines');
  for(const terms of [[],[' '],Array(51).fill('a'),['x'.repeat(201)]])assert.throws(()=>f.store.saveSearchGroup(null,{name:'Invalid',terms,expectedRevision:0}),/invalid_search_group/);
  f.store.close();f.store=new TelegramStore(f.filename,f.options);assert.deepEqual(f.store.searchGroup(group.id),edited);assert.equal(f.store.searchGroups().length,1);
 }finally{f.store.close();}
});
test('search groups treat punctuation and SQL-like terms literally',async()=>{
 const f=await fixture();try{
  f.store.upsertMedia('-1',item(1,'100% Digital.pdf'));f.store.upsertMedia('-1',item(2,'1000 Digital.pdf'));
  const group=f.store.saveSearchGroup(null,{name:'Literal terms',terms:['100%',"' OR 1=1 --"],expectedRevision:0});
  assert.equal(f.store.listMedia({groupId:group.id}).total,1);assert.equal(f.store.listMedia({groupId:group.id}).items[0].messageId,1);
  assert.throws(()=>f.store.listMedia({groupId:'missing'}),/unknown_search_group/);
 }finally{f.store.close();}
});
test('Telegram v1 migrates additively to v2 preserving settings, media, jobs and channel checkpoints',async()=>{
 const f=await fixture();f.store.saveSettings({...f.store.settings(),maxFileMiB:123});f.store.saveChannel({id:'-1001',title:'Existing',lastSeenId:500,historyOffset:100,historyComplete:false,historyScanning:false,autoDownload:false,types:['document'],nameFilter:'MagPi'});f.store.upsertMedia('-1001',item(200,'The MagPi.pdf'));f.store.saveJob({id:'existing',state:'completed',destination:'retained-path',sha256:'retained-hash'});
 const before={settings:f.store.settings(),channel:f.store.channel('-1001'),media:f.store.media('-1001:200'),job:f.store.job('existing')};f.store.close();
 const legacy=new DatabaseSync(f.filename);legacy.exec('DROP TABLE telegram_search_groups; PRAGMA user_version=1;');legacy.close();f.store=new TelegramStore(f.filename,f.options);try{
  assert.equal(f.store.db.prepare('PRAGMA user_version').get().user_version,2);assert.deepEqual(f.store.searchGroups(),[]);
  assert.deepEqual({settings:f.store.settings(),channel:f.store.channel('-1001'),media:f.store.media('-1001:200'),job:f.store.job('existing')},before);
 }finally{f.store.close();}
});
test('future Telegram schema is refused without creating group tables or changing its version',async()=>{
 const f=await fixture();f.store.close();const future=new DatabaseSync(f.filename);future.exec('DROP TABLE telegram_search_groups; PRAGMA user_version=3;');future.close();
 assert.throws(()=>new TelegramStore(f.filename,f.options),/Unsupported Telegram schema/);const db=new DatabaseSync(f.filename,{readOnly:true});try{assert.equal(db.prepare('PRAGMA user_version').get().user_version,3);assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='telegram_search_groups'").get(),undefined);}finally{db.close();}
});
test('saved-group API stays authenticated, performs no Telegram calls and returns OR search results',async()=>{
 const f=await fixture();let calls=0;const service=new TelegramService({store:f.store,bridge:{request:()=>{calls++;throw new Error('Unexpected network call');}}}),token='telegram-group-api-token-'.repeat(3),server=createApi({token,telegram:service});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port+'/api/v1/telegram/';const call=(route,method='GET',body)=>fetch(base+route,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});try{
  assert.equal((await fetch(base+'search-groups')).status,401);
  const created=await call('search-groups','POST',{name:'Pilot magazines',terms:['MagPi','History'],expectedRevision:0});assert.equal(created.status,200);const group=await created.json();
  assert.equal((await(await call('search-groups')).json()).items.length,1);
  f.store.upsertMedia('-1',item(1,'MagPi.pdf'));f.store.upsertMedia('-2',item(2,'History.pdf'));f.store.upsertMedia('-2',item(3,'Cooking.pdf'));
  assert.equal((await(await call('media?groupId='+group.id)).json()).total,2);
  assert.equal((await call('search-groups/'+group.id,'PUT',{name:'One magazine',terms:['MagPi'],expectedRevision:1})).status,200);
  assert.equal((await(await call('media?groupId='+group.id)).json()).total,1);assert.equal(calls,0);assert.equal(f.store.jobs().length,0);
 }finally{await new Promise(resolve=>server.close(resolve));f.store.close();}
});
