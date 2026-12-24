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
