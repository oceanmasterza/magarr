import test from 'node:test';
import assert from 'node:assert/strict';
import {QbitClient} from '../src/clients.mjs';
import {SabClient} from '../src/usenet.mjs';
test('download clients reject oversized responses before consuming provider bodies',async()=>{
 let cancelled=0;const fetcher=async()=>new Response(new ReadableStream({cancel(){cancelled++;}}),{headers:{'Content-Length':'999999999'}});
 await assert.rejects(new QbitClient({},fetcher).request('app/version'),/limit/);
 await assert.rejects(new SabClient({baseUrl:'http://localhost/api',apiKey:'fixture'},fetcher).request('version'),/limit/);
 assert.equal(cancelled,2);
});
test('SAB rejects malformed top-level responses',async()=>{
 for(const text of ['null','[]','false'])await assert.rejects(new SabClient({baseUrl:'http://localhost/api',apiKey:'fixture'},async()=>new Response(text)).request('version'),/rejected/);
});
