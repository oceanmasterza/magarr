import test from 'node:test';
import assert from 'node:assert/strict';
import {readBoundedResponse} from '../src/bounded-response.mjs';
test('streaming response limit works without Content-Length and cancels the provider stream',async()=>{
 let cancelled=false,pulls=0;const response=new Response(new ReadableStream({pull(controller){pulls++;controller.enqueue(new Uint8Array(8));},cancel(){cancelled=true;}}));
 await assert.rejects(readBoundedResponse(response,10),/exceeded limit/);assert.equal(cancelled,true);assert.ok(pulls<=3);
});
test('declared oversized responses are cancelled before reading; exact boundary is accepted',async()=>{
 let cancelled=false;const response=new Response(new ReadableStream({cancel(){cancelled=true;}}),{headers:{'Content-Length':'100'}});
 await assert.rejects(readBoundedResponse(response,10),/exceeded limit/);assert.equal(cancelled,true);assert.equal((await readBoundedResponse(new Response('1234567890'),10)).toString(),'1234567890');
});
