import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {bindAuthentication} from '../web/auth-ui.js';
test('repeated submit while authentication is pending sends one request and one callback',async()=>{let release;const f=await fixture({configured:true,respond:call=>call.route==='login'?new Promise(resolve=>{release=resolve;}):undefined});await f.binding.load();const pending=f.submit('password-login-form');await f.submit('password-login-form');assert.equal(f.calls.filter(c=>c.route==='login').length,1);assert.equal(f.attempts,1);release({});await pending;assert.equal(f.authenticated,1);assert.equal(f.nodes.get('password-login-form').button.disabled,false);});

// Derive controls and initial visibility from the shipped page, then exercise its handlers.
async function fixture({configured=false,respond}={}){
 const html=await readFile(new URL('../web/index.html',import.meta.url),'utf8'),nodes=new Map();
 for(const match of html.matchAll(/<(\w+)\b([^>]*\bid="([^"]+)"[^>]*)>/g))nodes.set(match[3],{tag:match[1],hidden:/\bhidden\b/.test(match[2]),open:/\bopen\b/.test(match[2]),value:'',textContent:'',disabled:false});
 for(const id of ['password-login-form','account-setup-form','recovery-form']){
  const form=nodes.get(id),body=html.match(new RegExp('<form id="'+id+'"[^>]*>([\\s\\S]*?)</form>'))[1];
  const passwords=[...body.matchAll(/<input\b([^>]*)>/g)].filter(m=>/type="password"/.test(m[1])).map(m=>nodes.get(m[1].match(/id="([^"]+)"/)[1]));
  form.button={disabled:false};form.querySelector=selector=>{assert.equal(selector,'button[type=submit]');return form.button;};form.querySelectorAll=selector=>{assert.equal(selector,'input[type=password]');return passwords;};
 }
 const calls=[];let authenticated=0,attempts=0;
 const binding=bindAuthentication({document:{getElementById:id=>{assert.ok(nodes.has(id),id);return nodes.get(id);}},onAuthenticated:()=>authenticated++,onAttempt:()=>attempts++,fetcher:async(url,options)=>{
  const call={route:url.split('/auth/')[1],...options,body:options.body?JSON.parse(options.body):undefined};calls.push(call);
  const result=await respond?.(call);
  return {ok:result?.status?result.status<400:true,status:result?.status||200,json:async()=>result?.body??(call.route==='options'?{passwordEnabled:configured,setupRequired:!configured,sessionDays:30,recoveryAvailable:configured}:{})};
 }});
 return {html,nodes,calls,binding,get authenticated(){return authenticated;},get attempts(){return attempts;},submit:async id=>{const form=nodes.get(id);await form.onsubmit({preventDefault(){},currentTarget:form});}};
}

test('new installation opens account setup and keeps API access collapsed',async()=>{
 const f=await fixture();await f.binding.load();
 assert.equal(f.nodes.get('account-setup-form').hidden,false);assert.equal(f.nodes.get('password-login-form').hidden,true);assert.equal(f.nodes.get('account-recovery').hidden,true);
 assert.equal(f.nodes.get('auth-heading').textContent,'Create your Magarr login');assert.equal(f.nodes.get('auth-description').textContent,'');assert.equal(f.nodes.get('auth-description').hidden,true);assert.equal(f.nodes.get('token-login-details').open,false);
 assert.match(f.html,/<input id="token" type="password" autocomplete="off" required>/);
 f.nodes.get('setup-username').value='reader';f.nodes.get('setup-password').value='fixture-password';f.nodes.get('setup-confirm').value='fixture-password';await f.submit('account-setup-form');
 assert.equal(f.calls[1].route,'setup');assert.equal(f.calls[1].credentials,'same-origin');assert.equal(f.authenticated,1);assert.equal(f.nodes.get('setup-password').value,'');assert.equal(f.nodes.get('setup-confirm').value,'');
});

test('configured account displays login and forgot password leads to local recovery and back',async()=>{
 const f=await fixture({configured:true,respond:call=>call.route==='recovery/request'?{body:{recoveryFile:'C:/Fixture/password-recovery.json'}}:undefined});await f.binding.load();
 assert.equal(f.nodes.get('password-login-form').hidden,false);assert.equal(f.nodes.get('account-setup-form').hidden,true);assert.equal(f.nodes.get('auth-description').textContent,'This browser stays signed in for 30 days.');assert.equal(f.nodes.get('auth-description').hidden,false);
 f.nodes.get('forgot-password').onclick();assert.equal(f.nodes.get('account-recovery').hidden,false);assert.equal(f.nodes.get('password-login-form').hidden,true);
 await f.nodes.get('request-recovery').onclick();assert.match(f.nodes.get('recovery-guidance').textContent,/C:\/Fixture\/password-recovery.json/);assert.match(f.nodes.get('recovery-guidance').textContent,/15 minutes/);
 f.nodes.get('cancel-recovery').onclick();assert.equal(f.nodes.get('account-recovery').hidden,true);assert.equal(f.nodes.get('password-login-form').hidden,false);
 f.nodes.get('login-username').value='reader';f.nodes.get('login-password').value='fixture-password';await f.submit('password-login-form');assert.equal(f.calls[2].route,'login');assert.equal(f.authenticated,1);assert.equal(f.nodes.get('login-password').value,'');
});

test('reset submits local proof and clears credentials only after success',async()=>{
 const f=await fixture({configured:true});await f.binding.load();f.nodes.get('forgot-password').onclick();
 for(const [id,value] of Object.entries({'recovery-code':'  fixture-proof  ','recovery-username':'reader','recovery-password':'fixture-password','recovery-confirm':'fixture-password'}))f.nodes.get(id).value=value;
 await f.submit('recovery-form');assert.deepEqual(f.calls[1].body,{token:'fixture-proof',username:'reader',password:'fixture-password',passwordConfirmation:'fixture-password'});assert.equal(f.calls[1].route,'recovery/complete');assert.equal(f.authenticated,1);assert.equal(f.nodes.get('recovery-code').value,'');assert.equal(f.nodes.get('account-recovery').hidden,true);
});

test('failed login and recovery stay visible with retry controls and no authenticated callback',async()=>{
 for(const form of ['password-login-form','recovery-form']){
  const f=await fixture({configured:true,respond:call=>call.route==='options'?undefined:{status:401}});await f.binding.load();if(form==='recovery-form'){f.nodes.get('forgot-password').onclick();f.nodes.get('recovery-password').value=f.nodes.get('recovery-confirm').value='fixture-password';}
  await f.submit(form);await new Promise(r=>setImmediate(r));assert.match(f.nodes.get('auth-message').textContent,form==='recovery-form'?/not accepted/:/username or password is not correct/);assert.equal(f.authenticated,0);assert.equal(f.nodes.get(form).button.disabled,false);
  assert.equal(f.nodes.get(form==='recovery-form'?'account-recovery':form).hidden,false);
 }
});

test('setup and reset confirmation mismatch do not submit or hide forms',async()=>{
 for(const [form,prefix] of [['account-setup-form','setup'],['recovery-form','recovery']]){
  const f=await fixture({configured:prefix==='recovery'});await f.binding.load();if(prefix==='recovery')f.nodes.get('forgot-password').onclick();
  f.nodes.get(prefix+'-password').value='fixture-password';f.nodes.get(prefix+'-confirm').value='different-value';await f.submit(form);
  assert.equal(f.calls.length,1);assert.equal(f.authenticated,0);assert.equal(f.attempts,1);assert.equal(f.nodes.get('auth-message').textContent,'Passwords do not match.');assert.equal(f.nodes.get(form).button.disabled,false);
 }
});

test('a short password is named before anything is sent, on setup and on reset',async()=>{
 for(const [form,prefix] of [['account-setup-form','setup'],['recovery-form','recovery']]){
  const f=await fixture({configured:prefix==='recovery'});await f.binding.load();if(prefix==='recovery'){f.nodes.get('forgot-password').onclick();f.nodes.get('recovery-code').value='proof';}
  f.nodes.get(prefix+'-username').value='reader';f.nodes.get(prefix+'-password').value='short';f.nodes.get(prefix+'-confirm').value='short';await f.submit(form);
  assert.equal(f.calls.length,1);assert.equal(f.nodes.get('auth-message').textContent,'The password needs at least 12 characters.');assert.equal(f.authenticated,0);
 }
});

test('every refusal the server can give has its own sentence',async()=>{
 const {authErrorMessage,authMessages,accountEntryProblem}=await import('../web/auth-ui.js');
 for(const [code,status] of [['password_too_short',400],['password_too_long',400],['username_required',400],['invalid_username',400],['password_required',400],['password_confirmation_mismatch',400],['recovery_token_invalid',401],['recovery_token_required',400],['login_rate_limited',429],['recovery_rate_limited',429],['authentication_busy',429],['login_already_configured',409],['local_setup_required',403],['invalid_origin',403],['recovery_unavailable',409],['current_password_incorrect',401]]){
  assert.equal(authErrorMessage(status,code),authMessages[code],code);assert.doesNotMatch(authMessages[code],/Could not complete/);
 }
 assert.match(authErrorMessage(400,'password_too_short','setup'),/at least 12 characters/);
 assert.match(authErrorMessage(401,'authentication_required','login'),/username or password is not correct/);
 assert.match(authErrorMessage(500,undefined,'login'),/could not complete the request/);
 assert.equal(accountEntryProblem({username:'a',password:'',passwordConfirmation:''}),'Enter a password.');
 assert.equal(accountEntryProblem({username:'a',password:'x'.repeat(1025),passwordConfirmation:'x'.repeat(1025)}),'The password can have at most 1024 characters.');
 assert.equal(accountEntryProblem({username:'a',password:'long-enough-pass',passwordConfirmation:'long-enough-pass'}),'');
 assert.equal(accountEntryProblem({username:'a',password:'anything'}),'');
});

test('the server refusal for a short password reaches the form as written',async()=>{
 const f=await fixture({respond:call=>call.route==='setup'?{status:400,body:{error:'invalid_username'}}:undefined});await f.binding.load();
 f.nodes.get('setup-username').value='reader';f.nodes.get('setup-password').value='fixture-password';f.nodes.get('setup-confirm').value='fixture-password';await f.submit('account-setup-form');
 assert.equal(f.nodes.get('auth-message').textContent,'The username can have at most 100 characters and no line breaks.');assert.equal(f.authenticated,0);
});

test('the first-login card says how recovery works and nothing about Windows',async()=>{
 const f=await fixture();
 assert.match(f.html,/A forgotten password is reset with a recovery code from the computer that runs Magarr\./);
 assert.doesNotMatch(f.html,/Windows login|Windows password|stores your account locally|no email reset/);
});
