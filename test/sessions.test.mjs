import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {SessionStore,sessionLifetimeMs,readSessionCookie,sessionCookieName} from '../src/sessions.mjs';
import {createApi} from '../src/api.mjs';
const token='test-current-api-token-'.repeat(3);
test('browser sessions last exactly 30 days without sliding renewal and store only hashes',async()=>{
 let now=1000000;const sessions=new SessionStore(':memory:',{clock:()=>now});try{
  const issued=sessions.create(token);assert.equal(issued.expiresAt,now+30*24*60*60*1000);assert.equal(issued.value.length,43);
  const records=JSON.stringify(sessions.db.prepare('SELECT * FROM browser_sessions').all());assert.ok(!records.includes(issued.value));assert.ok(!JSON.stringify(sessions.db.prepare('SELECT * FROM session_key').all()).includes(token));
  now+=sessionLifetimeMs-1;assert.deepEqual(sessions.validate(issued.value,token),{expiresAt:issued.expiresAt});now++;assert.equal(sessions.validate(issued.value,token),null);
 }finally{sessions.close();}
});
test('browser sessions survive database reopen, revoke individually and all invalidate on token rotation',async()=>{
 await mkdir('runtime/test',{recursive:true});const folder=await mkdtemp(path.resolve('runtime/test/sessions-')),filename=path.join(folder,'sessions.sqlite');let sessions=new SessionStore(filename);const first=sessions.create(token),second=sessions.create(token);sessions.close();sessions=new SessionStore(filename);try{
  assert.ok(sessions.validate(first.value,token));sessions.revoke(first.value);assert.equal(sessions.validate(first.value,token),null);assert.ok(sessions.validate(second.value,token));
  sessions.bindToken('a-new-rotated-token-'.repeat(4));assert.equal(sessions.validate(second.value,token),null);assert.equal(sessions.db.prepare('SELECT count(*) AS count FROM browser_sessions').get().count,0);
 }finally{sessions.close();}
});
test('session cookies reject ambiguous duplicates and isolate cookie names by port',()=>{
 assert.equal(readSessionCookie('magarr_session_8787=one; other=value',8787),'one');assert.equal(readSessionCookie('magarr_session_8787=one; magarr_session_8787=two',8787),null);assert.equal(readSessionCookie('magarr_session_8787=one',8788),null);
});
async function fixture(run){let now=Date.now();const sessions=new SessionStore(':memory:',{clock:()=>now});let mutations=0;const server=createApi({token,sessions,telegram:{route:async()=>{mutations++;return {changed:true};}}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port,base='http://127.0.0.1:'+port;try{await run({sessions,base,port,advance:ms=>{now+=ms;},mutations:()=>mutations});}finally{await new Promise(resolve=>server.close(resolve));sessions.close();}}
test('login exchanges a valid bearer for a persistent HttpOnly Strict host-only cookie; bearer API remains valid',()=>fixture(async({base,port})=>{
 assert.equal((await fetch(base+'/api/v1/session',{method:'POST'})).status,401);
 const login=await fetch(base+'/api/v1/session',{method:'POST',headers:{Authorization:'Bearer '+token}});assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie');assert.match(cookie,new RegExp('^'+sessionCookieName(port)+'=[A-Za-z0-9_-]{43};'));assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Strict/);assert.match(cookie,/Max-Age=2592000/);assert.match(cookie,/Path=\/api\/v1/);assert.match(cookie,/Expires=/);assert.doesNotMatch(cookie,/Domain=/i);
 const payload=await login.json();assert.equal(payload.authenticated,true);assert.equal(Object.keys(payload).sort().join(','),'authenticated,expiresAt');assert.doesNotMatch(JSON.stringify(payload),new RegExp(cookie.split('=')[1].split(';')[0]));
 const authCookie=cookie.split(';')[0];const restored=await fetch(base+'/api/v1/session',{headers:{Cookie:authCookie}});assert.equal(restored.status,200);assert.equal((await restored.json()).expiresAt,payload.expiresAt);assert.equal(restored.headers.get('set-cookie'),null);
 assert.equal((await fetch(base+'/api/v1/status',{headers:{Authorization:'Bearer '+token}})).status,200);
 assert.equal((await fetch(base+'/api/v1/session',{method:'POST',headers:{Cookie:authCookie}})).status,401);
}));
test('cookie mutations require exact Origin; cross-site, wrong-host and other localhost ports remain rejected',()=>fixture(async({base,mutations})=>{
 const login=await fetch(base+'/api/v1/session',{method:'POST',headers:{Authorization:'Bearer '+token}}),cookie=login.headers.get('set-cookie').split(';')[0];
 for(const origin of [null,'http://127.0.0.1:9999','https://evil.example']){const headers={Cookie:cookie};if(origin)headers.Origin=origin;assert.equal((await fetch(base+'/api/v1/telegram/settings',{method:'PUT',headers})).status,403);}
 assert.equal((await fetch(base+'/api/v1/status',{headers:{Cookie:cookie,'Sec-Fetch-Site':'cross-site'}})).status,403);
 const valid=await fetch(base+'/api/v1/telegram/settings',{method:'PUT',headers:{Cookie:cookie,Origin:base,'Content-Type':'application/json'},body:'{}'});assert.equal(valid.status,200);assert.equal(mutations(),1);
 const bearer=await fetch(base+'/api/v1/telegram/settings',{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'});assert.equal(bearer.status,200);assert.equal(mutations(),2);
}));
test('explicit Lock revokes the browser session and expires its cookie; 30-day expiry rejects restoration',()=>fixture(async({base,advance})=>{
 const login=async()=>{const response=await fetch(base+'/api/v1/session',{method:'POST',headers:{Authorization:'Bearer '+token}});return response.headers.get('set-cookie').split(';')[0];};
 let cookie=await login();const logout=await fetch(base+'/api/v1/session',{method:'DELETE',headers:{Cookie:cookie,Origin:base}});assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);assert.equal((await fetch(base+'/api/v1/status',{headers:{Cookie:cookie}})).status,401);
 cookie=await login();advance(sessionLifetimeMs);assert.equal((await fetch(base+'/api/v1/session',{headers:{Cookie:cookie}})).status,401);
}));
