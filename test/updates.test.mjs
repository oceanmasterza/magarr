import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {UpdateChecker,verifyUpdate,newerVersion,UPDATE_ENDPOINT} from '../src/updates.mjs';
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const pem=publicKey.export({type:'spki',format:'pem'}),now=Date.parse('2026-12-03T12:00:00Z');
const release={schema:1,channel:'beta',platform:'windows-x64',version:'0.2.0',issuedAt:'2026-12-03T11:00:00Z',expiresAt:'2026-12-10T11:00:00Z',url:'https://magarr.media/downloads/Magarr-0.2.0.exe',sha256:'a'.repeat(64),size:1000};
const envelope=(data=release)=>{const payload=Buffer.from(JSON.stringify(data));return {payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')};};
test('signed update accepts intended platform and rejects tampering, expiry and off-site artifacts',()=>{
 assert.equal(verifyUpdate(envelope(),pem,{now}).available,true);
 const tampered=envelope();tampered.payload=Buffer.from(JSON.stringify({...release,version:'9.0.0'})).toString('base64');assert.throws(()=>verifyUpdate(tampered,pem,{now}),/signature/);
 for(const change of [{platform:'linux'},{channel:'stable'},{expiresAt:'2026-12-02T12:00:00Z'},{issuedAt:'2026-12-04T12:00:00Z'},{url:'https://evil.example/app.exe'},{sha256:'bad'},{size:Infinity}])assert.throws(()=>verifyUpdate(envelope({...release,...change}),pem,{now}));
 assert.equal(newerVersion('0.1.0','0.2.0'),false);assert.equal(newerVersion('0.10.0','0.9.0'),true);
});
test('checker is disabled without trust key; checks contain no user data and reject oversized metadata',async()=>{
 let calls=0;const disabled=new UpdateChecker({fetcher:()=>{calls++;}});assert.equal((await disabled.check()).status,'not_configured');assert.equal(calls,0);
 const checker=new UpdateChecker({publicKey:pem,clock:()=>now,fetcher:async(url,options)=>{calls++;assert.equal(url,UPDATE_ENDPOINT);assert.equal(options.redirect,'error');assert.deepEqual(Object.keys(options.headers),['Accept']);return new Response(JSON.stringify(envelope()));}});
 assert.equal((await checker.check()).status,'available');assert.equal(calls,1);
 checker.fetcher=async()=>new Response('x'.repeat(65537));assert.equal((await checker.check()).status,'unavailable');assert.equal(checker.status().release,null);
 await checker.stop();
});

test('repeated starts during a pending check create only one schedule and stop prevents orphan checks',async t=>{
 // The schedule moves only when told to: a slow PC must not start a check in the middle of a test.
 t.mock.timers.enable({apis:['setTimeout']});let calls=0,resolve;const checker=new UpdateChecker({publicKey:pem,clock:()=>now,intervalMs:20,fetcher:()=>{calls++;return new Promise(r=>resolve=r);}});
 checker.start();checker.start();assert.equal(calls,1);resolve(new Response(JSON.stringify(envelope())));await new Promise(r=>setImmediate(r));
 assert.ok(checker.timer);await checker.stop();assert.equal(checker.status().nextCheckAt,null);t.mock.timers.tick(45);await new Promise(r=>setImmediate(r));assert.equal(calls,1);
});

test('stop and restart during initial check invalidate the old scheduler generation',async t=>{
 // The schedule moves only when told to: a slow PC must not start a check in the middle of a test.
 t.mock.timers.enable({apis:['setTimeout']});let calls=0,resolve;const checker=new UpdateChecker({publicKey:pem,clock:()=>now,intervalMs:20,fetcher:()=>{calls++;return new Promise(r=>resolve=r);}});
 checker.start();const stopping=checker.stop();checker.start();resolve(new Response(JSON.stringify(envelope())));await stopping;await new Promise(r=>setImmediate(r));
 assert.equal(calls,1);assert.ok(checker.timer);await checker.stop();t.mock.timers.tick(45);await new Promise(r=>setImmediate(r));assert.equal(calls,1);
});

test('no network, a wrong answer and a damaged key leave Magarr running and say so',async()=>{
 const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{pathToFileURL}=await import('node:url');
 const answers=[()=>{throw new TypeError('fetch failed');},async()=>new Response('<html>Sign in to this network</html>',{headers:{'Content-Type':'text/html'}}),async()=>new Response('{}',{status:500}),
  async()=>new Response('{"payload":7}'),async()=>new Response(JSON.stringify({...envelope(),signature:'A'.repeat(86)+'=='})),()=>new Promise((_,reject)=>setTimeout(()=>reject(new DOMException('timed out','TimeoutError')),5))];
 const checker=new UpdateChecker({publicKey:pem,clock:()=>now});
 for(const answer of answers){checker.fetcher=answer;const state=await checker.check();assert.deepEqual([state.status,state.release,state.lastCheckedAt],['unavailable',null,new Date(now).toISOString()]);}
 // The next good answer is used.
 checker.fetcher=async()=>new Response(JSON.stringify(envelope()));assert.equal((await checker.check()).status,'available');
 // An answer for the installed version, or an older one, offers nothing.
 checker.fetcher=async()=>new Response(JSON.stringify(envelope({...release,version:'0.1.0'})));assert.deepEqual([(await checker.check()).status,checker.status().release.available],['current',false]);
 const folder=await mkdtemp(path.join(os.tmpdir(),'magarr-updates-')),root=pathToFileURL(folder+path.sep);
 try{
  await mkdir(path.join(folder,'config'));
  assert.equal((await UpdateChecker.fromRoot(root)).status().status,'not_configured');
  await writeFile(path.join(folder,'config','update-public-key.pem'),'not a key');assert.equal((await UpdateChecker.fromRoot(root)).status().status,'not_configured');
  await rm(path.join(folder,'config','update-public-key.pem'));await mkdir(path.join(folder,'config','update-public-key.pem'));assert.equal((await UpdateChecker.fromRoot(root)).status().status,'not_configured');
  await rm(path.join(folder,'config','update-public-key.pem'),{recursive:true});await writeFile(path.join(folder,'config','update-public-key.pem'),pem);await writeFile(path.join(folder,'package.json'),'{"version":"0.3.1"}');
  const ready=await UpdateChecker.fromRoot(root);assert.deepEqual([ready.status().status,ready.status().currentVersion],['not_checked','0.3.1']);
  // The installed version comes from the package, so a release that is not newer is not offered.
  ready.clock=()=>now;ready.fetcher=async()=>new Response(JSON.stringify(envelope()));assert.equal((await ready.check()).status,'current');
 }finally{await rm(folder,{recursive:true,force:true});}
});
