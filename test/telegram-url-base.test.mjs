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
import {telegramPhone} from '../web/telegram.js';
test('Telegram sign-in normalizes international phone formats and rejects incomplete local numbers',()=>{
 for(const value of ['27820000000','+27 82 000 0000','0027 (82) 000-0000'])assert.equal(telegramPhone(value),'+27820000000');
 for(const value of ['','0820000000','27abc','++27820000000'])assert.throws(()=>telegramPhone(value));
});
import {telegramErrorText,telegramJobSummary} from '../web/telegram.js';
test('Telegram page explains a non-JSON answer under a URL base instead of surfacing a parser error',async()=>{
 const before={document:globalThis.document,fetch:globalThis.fetch};
 const element=()=>({append(){},setAttribute(){}});
 globalThis.document={querySelector:()=>({content:'/apps/magarr'}),createElement:element};
 globalThis.fetch=async()=>({ok:false,status:502,json:async()=>{throw new SyntaxError('Unexpected token <');}});
 try{await assert.rejects(renderTelegram(element(),null),error=>/Telegram request failed \(502\)/.test(error.message)&&!/Unexpected token/.test(error.message));}
 finally{globalThis.document=before.document;globalThis.fetch=before.fetch;}
});
test('every adapter and download failure code has a plain reason and job rows show progress',()=>{
 for(const code of ['telegram_python_missing','telegram_dependency_missing','telegram_bridge_crashed','telegram_bridge_unavailable','telegram_invalid_response','telegram_timeout','telegram_channel_not_found','telegram_channel_private','telegram_invalid_api_credentials','telegram_type_mismatch','telegram_size_mismatch','telegram_media_changed','telegram_media_unavailable','telegram_destination_exists','telegram_download_failed','telegram_session_unavailable','telegram_plugin_disabled','interrupted']){
  const text=telegramErrorText(code,502);assert.ok(text.length>20&&!text.includes(code)&&!/request failed/.test(text),code);
 }
 assert.equal(telegramErrorText('telegram_new_code',502),'Telegram request failed: new code.');
 assert.equal(telegramErrorText(undefined,500),'Telegram request failed (500).');
 assert.equal(telegramJobSummary({state:'downloading',bytes:1048576,size:4194304,attempts:0}),'downloading · 1.0 / 4.0 MiB · 25%');
 assert.equal(telegramJobSummary({state:'retry',bytes:9e9,size:2097152,attempts:2}),'retry · 2.0 / 2.0 MiB · 100% · attempt 3');
 assert.equal(telegramJobSummary({state:'completed',bytes:2097152,size:2097152,attempts:1}),'completed · 2.0 / 2.0 MiB');
 assert.equal(telegramJobSummary({state:'queued'}),'queued · 0.0 / 0.0 MiB · 0%');
});
