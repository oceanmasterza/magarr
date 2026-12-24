import test from 'node:test';
import assert from 'node:assert/strict';
import {PasswordAuth} from '../src/password-auth.mjs';
import {SessionStore} from '../src/sessions.mjs';
import {createApi} from '../src/api.mjs';
const password='fixture password 123!',token='fixture-api-token-'.repeat(4);
test('password login stores salted scrypt hashes, bounds attempts, and retains configuration across reopen',async()=>{
 let saved,now=1000000;const auth=new PasswordAuth({save:async value=>{saved=structuredClone(value);},clock:()=>now});
 await assert.rejects(auth.configure({username:'admin',password:'short'}));await auth.configure({username:'admin',password});assert.ok(!JSON.stringify(saved).includes(password));
 assert.equal(await auth.verify({username:'admin',password},'local'),true);assert.equal(await auth.verify({username:'other',password},'local'),false);
 for(let i=0;i<4;i++)assert.equal(await auth.verify({username:'admin',password:'wrong'},'local'),false);
 await assert.rejects(auth.verify({username:'admin',password},'local'),e=>e.status===429);now+=900001;assert.equal(await auth.verify({username:'admin',password},'local'),true);
 const reopened=new PasswordAuth({record:saved});assert.equal(await reopened.verify({username:'admin',password},'local'),true);assert.equal(reopened.sessionKey(token),auth.sessionKey(token));
 const oldKey=auth.sessionKey(token);await auth.configure({username:'admin',password:password+'changed'});assert.notEqual(auth.sessionKey(token),oldKey);
});
test('password API requires existing authority to configure, blocks login CSRF and revokes old sessions on credential change',async()=>{
 const auth=new PasswordAuth(),sessions=new SessionStore(':memory:'),server=createApi({token,passwordAuth:auth,sessions});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const post=(route,data,headers={},method='POST')=>fetch(base+'/api/v1/'+route,{method,headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 try{
  assert.deepEqual(await(await fetch(base+'/api/v1/auth/options')).json(),{passwordEnabled:false,setupRequired:true,sessionDays:30,recoveryAvailable:false});
  assert.equal((await post('auth/settings',{username:'admin',password},{},'PUT')).status,401);
  const setup=await post('auth/settings',{username:'admin',password},{Authorization:'Bearer '+token},'PUT');assert.equal(setup.status,200);const oldCookie=setup.headers.get('set-cookie').split(';')[0];
  assert.equal((await post('auth/login',{username:'admin',password})).status,403);
  assert.equal((await post('auth/login',{username:'admin',password},{Origin:'https://evil.invalid'})).status,403);
  assert.equal((await post('auth/login',{username:'wrong',password},{Origin:base})).status,401);
  const login=await post('auth/login',{username:'admin',password},{Origin:base});assert.equal(login.status,200);assert.match(login.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Max-Age=2592000/);
  const newLogin=await post('auth/settings',{username:'admin',currentPassword:password,password:password+'changed',passwordConfirmation:password+'changed'},{Cookie:oldCookie,Origin:base},'PUT');assert.equal(newLogin.status,200);
  assert.equal((await fetch(base+'/api/v1/status',{headers:{Cookie:oldCookie}})).status,401);
  const settings=await(await fetch(base+'/api/v1/auth/settings',{headers:{Authorization:'Bearer '+token}})).json();assert.deepEqual(settings,{enabled:true,username:'admin'});
 }finally{await new Promise(r=>server.close(r));sessions.close();}
});
test('local onboarding and protected-file recovery API require exact origin and invalidate previous sessions',async()=>{
 let recoveryFile;const auth=new PasswordAuth({writeRecovery:async value=>{recoveryFile=structuredClone(value);}}),sessions=new SessionStore(':memory:'),server=createApi({token,passwordAuth:auth,sessions});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const post=(route,data,headers={})=>fetch(base+'/api/v1/'+route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 try{
  const input={username:'admin',password,passwordConfirmation:password};assert.equal((await post('auth/setup',input)).status,403);assert.equal((await post('auth/setup',input,{Origin:'https://evil.invalid'})).status,403);
  const setup=await post('auth/setup',input,{Origin:base});assert.equal(setup.status,200);const cookie=setup.headers.get('set-cookie').split(';')[0];assert.match(setup.headers.get('set-cookie'),/Max-Age=2592000/);assert.equal((await post('auth/setup',input,{Origin:base})).status,409);
  assert.equal((await post('auth/recovery/request',{})).status,403);assert.equal((await post('auth/recovery/request',{}, {Origin:base,'Sec-Fetch-Site':'cross-site'})).status,403);
  const request=await post('auth/recovery/request',{}, {Origin:base});assert.equal(request.status,200);const response=await request.json(),resetToken=recoveryFile.token;assert.ok(resetToken);assert.ok(!JSON.stringify(response).includes(resetToken));
  const reset={token:resetToken,username:'Recovered',password:password+'new',passwordConfirmation:password+'new'};assert.equal((await post('auth/recovery/complete',reset,{Origin:'https://evil.invalid'})).status,403);
  const complete=await post('auth/recovery/complete',reset,{Origin:base});assert.equal(complete.status,200);const fresh=complete.headers.get('set-cookie').split(';')[0];assert.equal((await fetch(base+'/api/v1/status',{headers:{Cookie:cookie}})).status,401);assert.equal((await fetch(base+'/api/v1/status',{headers:{Cookie:fresh}})).status,200);assert.equal((await post('auth/recovery/complete',reset,{Origin:base})).status,401);assert.equal(recoveryFile.active,false);
 }finally{await new Promise(r=>server.close(r));sessions.close();}
});

test('each rejected account field has its own reason and nothing is saved',async()=>{
 let saved=0;const auth=new PasswordAuth({save:async()=>{saved++;}});
 const refusal=async(run,code)=>assert.rejects(run,error=>{assert.equal(error.status,400);assert.equal(error.code,code);return true;});
 await refusal(()=>auth.setup({username:'reader',password:'short',passwordConfirmation:'short'}),'password_too_short');
 await refusal(()=>auth.setup({username:'reader',password:'x'.repeat(11),passwordConfirmation:'x'.repeat(11)}),'password_too_short');
 await refusal(()=>auth.setup({username:'reader',password:'x'.repeat(1025),passwordConfirmation:'x'.repeat(1025)}),'password_too_long');
 await refusal(()=>auth.setup({username:'reader',password:'long-enough-password',passwordConfirmation:'another-password'}),'password_confirmation_mismatch');
 await refusal(()=>auth.setup({username:'reader',password:'long-enough-password'}),'password_confirmation_mismatch');
 await refusal(()=>auth.setup({username:'   ',password:'long-enough-password',passwordConfirmation:'long-enough-password'}),'username_required');
 await refusal(()=>auth.setup({username:'a'.repeat(101),password:'long-enough-password',passwordConfirmation:'long-enough-password'}),'invalid_username');
 await refusal(()=>auth.setup({username:'line\nbreak',password:'long-enough-password',passwordConfirmation:'long-enough-password'}),'invalid_username');
 await refusal(()=>auth.setup({username:'reader',password:'',passwordConfirmation:''}),'password_required');
 await refusal(()=>auth.setup({username:'reader',password:12345678901234,passwordConfirmation:12345678901234}),'password_required');
 await refusal(()=>auth.setup({username:{$ne:''},password:'long-enough-password',passwordConfirmation:'long-enough-password'}),'username_required');
 await refusal(()=>auth.setup({username:'reader',password:'long-enough-password',passwordConfirmation:'long-enough-password',admin:true}),'invalid_login_settings');
 await refusal(()=>auth.setup(null),'invalid_login_settings');
 assert.equal(saved,0);assert.equal(auth.settings().enabled,false);
 await auth.setup({username:"reader'; DROP TABLE users;--",password:'x'.repeat(12),passwordConfirmation:'x'.repeat(12)});
 assert.equal(saved,1);assert.equal(auth.settings().username,"reader'; DROP TABLE users;--");
 await refusal(()=>auth.change({username:'reader',currentPassword:'',password:'',passwordConfirmation:''},'a'),'current_password_required');
 await refusal(()=>auth.change({username:'reader',currentPassword:'x'.repeat(12),password:'short',passwordConfirmation:'short'},'a'),'password_too_short');
 await refusal(()=>auth.change({username:'',currentPassword:'x'.repeat(12),password:'',passwordConfirmation:''},'a'),'username_required');
 await refusal(()=>auth.completeRecovery({token:'',username:'reader',password:'long-enough-password',passwordConfirmation:'long-enough-password'},'a'),'recovery_token_required');
 await refusal(()=>auth.completeRecovery({token:'t',username:'reader',password:'short',passwordConfirmation:'short'},'a'),'password_too_short');
 assert.equal(saved,1);
});
test('behind a trusted proxy, wrong passwords of one visitor do not lock out the others',async()=>{
 const auth=new PasswordAuth(),sessions=new SessionStore(':memory:'),server=createApi({token,passwordAuth:auth,sessions,settings:{trustedProxies:['127.0.0.1']}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const login=(input,forwarded)=>fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:base,...(forwarded?{'X-Forwarded-For':forwarded}:{})},body:JSON.stringify(input)});
 try{
  await auth.configure({username:'admin',password});
  for(let i=0;i<5;i++)assert.equal((await login({username:'admin',password:'wrong password '+i},'203.0.113.5, 198.51.100.7')).status,401);
  assert.equal((await login({username:'admin',password},'198.51.100.7')).status,429,'that visitor waits');
  assert.equal((await login({username:'admin',password},'198.51.100.8')).status,200,'another visitor signs in');
  assert.equal((await login({username:'admin',password},'198.51.100.8, 198.51.100.7')).status,429,'an address the visitor sent does not help');
 }finally{await new Promise(r=>server.close(r));sessions.close();}
});
