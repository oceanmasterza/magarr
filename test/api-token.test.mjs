import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiToken} from '../src/api-token.mjs';
import {SessionStore} from '../src/sessions.mjs';
import {createApi} from '../src/api.mjs';
test('rotation invalidates old bearer keys and other sessions while retaining the requesting browser',async()=>{
 const old='fixture-token-'.repeat(4);let persisted;const tokenStore=new ApiToken(old,async value=>{persisted=value;}),sessions=new SessionStore(':memory:'),server=createApi({token:old,tokenStore,sessions});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port,base=origin+'/api/v1/';
 try{const session=await fetch(base+'session',{method:'POST',headers:{Authorization:'Bearer '+old}}),cookie=session.headers.get('set-cookie').split(';')[0];
 assert.equal((await fetch(base+'auth/api-key')).status,401);
 assert.equal((await fetch(base+'auth/api-key',{method:'POST',headers:{Authorization:'Bearer '+old,'Content-Type':'application/json'},body:'{}'})).status,400);
 const rotated=await fetch(base+'auth/api-key',{method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:'{"confirmed":true}'});assert.equal(rotated.status,200);const result=await rotated.json();assert.equal(result.apiKey,persisted);assert.notEqual(persisted,old);assert.match(persisted,/^[a-f0-9]{64}$/);const newCookie=rotated.headers.get('set-cookie').split(';')[0];
 for(const headers of [{Authorization:'Bearer '+old},{Cookie:cookie}])assert.equal((await fetch(base+'status',{headers})).status,401);
 for(const headers of [{Authorization:'Bearer '+persisted},{Cookie:newCookie}])assert.equal((await fetch(base+'status',{headers})).status,200);
 }finally{await new Promise(resolve=>server.close(resolve));sessions.close();}
});
test('failed persistence keeps the old key and concurrent rotations are rejected',async()=>{
 const old='fixture-token-'.repeat(4),failed=new ApiToken(old,async()=>{throw Error('disk unavailable');});await assert.rejects(failed.rotate());assert.equal(failed.value,old);
 let release;const blocked=new ApiToken(old,()=>new Promise(resolve=>{release=resolve;})),pending=blocked.rotate();await assert.rejects(blocked.rotate(),error=>error.status===409);release();await pending;assert.notEqual(blocked.value,old);
});
