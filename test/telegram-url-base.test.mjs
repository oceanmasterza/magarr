import test from 'node:test';
import assert from 'node:assert/strict';
import {renderTelegram} from '../web/telegram.js';
test('Telegram browser requests use the configured URL base and preserve session expiry handling',async()=>{
 const before={document:globalThis.document,fetch:globalThis.fetch},calls=[];let unauthorized=0;
 const element=()=>({append(){},setAttribute(){}});
 globalThis.document={querySelector:()=>({content:'/apps/magarr'}),createElement:element};
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return {ok:false,status:401,json:async()=>({})};};
 try{await assert.rejects(renderTelegram(element(),null,()=>unauthorized++),/401/);assert.deepEqual(calls.map(c=>c.url),['/apps/magarr/api/v1/telegram/status','/apps/magarr/api/v1/telegram/channels','/apps/magarr/api/v1/telegram/search-groups']);assert.ok(calls.every(c=>c.options.credentials==='same-origin'&&!c.options.headers.Authorization));assert.equal(unauthorized,3);}finally{globalThis.document=before.document;globalThis.fetch=before.fetch;}
});
