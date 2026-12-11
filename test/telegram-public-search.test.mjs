import test from 'node:test';
import assert from 'node:assert/strict';
import {TelegramPublicSearch} from '../src/telegram-public-search.mjs';
const fixture=(handler=async()=>({items:[]}))=>{const calls=[];const bridge={request:async(action,data)=>{calls.push({action,data});return handler(data);}};const search=new TelegramPublicSearch({bridge,store:{searchGroup:id=>id==='g'?{terms:['Science','History']}:null}});return {search,calls};};
test('public search manually rotates saved group terms, deduplicates and keeps offsets private',async()=>{
 const {search,calls}=fixture(async({query,offset})=>({items:[{id:'same'},{id:query+(offset?'2':'1')}],nextOffset:offset?null:{accessHash:'secret',rate:1},quota:{remaining:2}}));
 let result=await search.search({groupId:'g'});assert.equal(calls.length,1);assert.equal(result.term,'Science');assert.equal(result.items.length,2);assert.ok(result.cursor);assert.ok(!JSON.stringify(result).includes('secret'));
 result=await search.search({cursor:result.cursor});assert.equal(result.term,'History');assert.equal(result.items.length,1);
 result=await search.search({cursor:result.cursor});assert.equal(result.term,'Science');assert.deepEqual(calls[2].data.offset,{accessHash:'secret',rate:1});
 result=await search.search({cursor:result.cursor});assert.equal(result.cursor,null);assert.equal(calls.length,4);
});
test('public quota block preserves continuation without advancing page',async()=>{
 let blocked=true;const {search,calls}=fixture(async()=>blocked?{items:[],blocked:'telegram_public_quota_exhausted',quota:{remaining:0}}:{items:[]});
 const first=await search.search({query:'Magazine'});assert.equal(first.blocked,'telegram_public_quota_exhausted');blocked=false;
 const second=await search.search({cursor:first.cursor});assert.equal(second.cursor,null);assert.equal(calls[1].data.offset,null);
});
test('public cursors expire and invalid mixed inputs make no Telegram calls',async()=>{
 const {search,calls}=fixture(async()=>({items:[],nextOffset:{rate:1}}));let now=1000;search.clock=()=>now;
 for(const input of [{},{query:''},{query:'x',cursor:'y'},{query:'x',allow_paid_stars:1},{groupId:'unknown'},{cursor:'forged'}])await assert.rejects(search.search(input));
 assert.equal(calls.length,0);const first=await search.search({query:'Magazine'});now+=30*60000;await assert.rejects(search.search({cursor:first.cursor}),/cursor_expired/);
});
test('public search enforces manual page bounds and rejects concurrent cursor consumption',async()=>{
 const {search,calls}=fixture(async()=>({items:[],nextOffset:{rate:1}}));let result=await search.search({query:'Magazine'});
 for(let i=1;i<10;i++)result=await search.search({cursor:result.cursor});assert.equal(result.cursor,null);assert.equal(result.limitReached,true);assert.equal(calls.length,10);
 let release;const f=fixture(()=>new Promise(resolve=>{release=resolve;}));const pending=f.search.search({query:'A'});await assert.rejects(f.search.search({query:'B'}),/telegram_busy/);release({items:[]});await pending;
});
test('public flood waits block every query and continuation until the shared deadline',async()=>{
 let failing=true;const {search,calls}=fixture(async()=>{if(failing)throw Object.assign(new Error('wait'),{code:'telegram_flood_wait',retryAfter:90000});return {items:[]};});
 let now=1000;search.clock=()=>now;let result=await search.search({query:'Science'});assert.equal(result.blocked,'telegram_flood_wait');assert.equal(result.quota.waitTill,90001);
 result=await search.search({cursor:result.cursor});assert.equal(result.blocked,'telegram_flood_wait');await search.search({query:'Different query'});assert.equal(calls.length,1);
 now+=90000*1000;failing=false;result=await search.search({query:'Science'});assert.equal(result.blocked,null);assert.equal(calls.length,2);
});
