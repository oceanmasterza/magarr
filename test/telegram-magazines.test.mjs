import test from 'node:test';
import assert from 'node:assert/strict';
import {TelegramStore} from '../src/telegram-store.mjs';
import {TelegramService} from '../src/telegram-service.mjs';
import {SourceSearch} from '../src/source-search.mjs';
import path from 'node:path';

test('magazine index refuses unapproved history and searches without Telegram calls',async()=>{
 const store=new TelegramStore(':memory:',{defaultRoot:path.resolve('test-output'),magazinesOnly:true});
 const item={messageId:1,type:'document',name:'Sample magazine.pdf',size:123,extension:'pdf'};
 const calls=[];
 let now=100000;
 const bridge={available:async()=>true,secrets:async()=>({apiId:1}),request:async(action,input)=>{
  calls.push(action);
  if(action==='resolve'){assert.equal(input.broadcastOnly,true);return {id:'-100123',title:'Selected',latestId:10};}
  assert.equal(action,'history');assert.equal(input.channel,'-100123');
  return {items:[item],nextOffset:1,complete:false};
 }};
 const service=new TelegramService({store,bridge,clock:()=>now});
 try{
  store.saveChannel({id:'-100999',historyScanning:true});
  store.upsertMedia('-100999',item);
  await assert.rejects(service.sync('-100999',true),/unknown_channel/);
  await assert.rejects(service.addChannel({channel:'@other'}),/approval_required/);
  for(const route of ['dialogs','public-search'])await assert.rejects(service.route('GET',route,new URLSearchParams(),{}),/magazines_only/);
  assert.deepEqual(calls,[]);
  const selected=await service.addChannel({channel:'@magazines',magazineApproved:true});
  store.saveChannel({...selected,historyScanning:true});
  await service.tick();now+=2000;await service.tick();
  assert.deepEqual(calls,['resolve','history']);
  assert.equal(store.listMedia({query:'Sample'}).total,1);
  const search=new SourceSearch({telegram:service,fetcher:async()=>new Response('')});
  const result=await search.run({query:'Sample'});
  assert.equal(result.total,1);
  assert.deepEqual(calls,['resolve','history']);
  assert.equal(store.jobs().length,0);
 }finally{store.close();}
});
