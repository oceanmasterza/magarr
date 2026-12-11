import test from 'node:test';
import assert from 'node:assert/strict';
import {requestOrigin,validateNetwork} from '../src/network-policy.mjs';
const interfaces={lan:[{family:'IPv4',address:'192.168.1.20'}]};
const request=(host,extra={},address='192.168.1.10')=>({headers:{host,...extra},socket:{remoteAddress:address}});
test('exact host aliases permit LAN names but retain port, origin and remote TLS checks',()=>{const settings={allowedHosts:['Magarr.local:8787','magazines.example']};assert.deepEqual(validateNetwork(settings).allowedHosts,['magarr.local:8787','magazines.example']);assert.equal(requestOrigin(request('magarr.local:8787',{origin:'http://magarr.local:8787'}),8787,settings).origin,'http://magarr.local:8787');for(const host of ['magarr.local','magarr.local:8788','evil.magarr.local:8787','magarr.local.evil:8787'])assert.throws(()=>requestOrigin(request(host),8787,settings),/Host denied/);assert.throws(()=>requestOrigin(request('magarr.local:8787',{origin:'http://magazines.example'}),8787,settings),/Origin denied/);assert.throws(()=>requestOrigin(request('magazines.example',{},'8.8.8.8'),8787,settings),/HTTPS required/);assert.throws(()=>requestOrigin(request('magazines.example',{'x-forwarded-proto':'https'},'8.8.8.8'),8787,settings),/HTTPS required/);const secure=request('magazines.example',{origin:'https://magazines.example'},'8.8.8.8');secure.socket.encrypted=true;assert.equal(requestOrigin(secure,8787,settings).secure,true);});
test('host aliases reject wildcards, URL syntax, userinfo, control characters and invalid ports',()=>{for(const value of ['*.example','https://example','user@example','example/path','example?x','example#x',' example','example.','-bad.example','bad-.example','example:0','example:65536','example:0443','example\r\nx:x','[::1]:8787'])assert.throws(()=>validateNetwork({allowedHosts:[value]}),/allowed host/);assert.throws(()=>validateNetwork({allowedHosts:['EXAMPLE','example']}),/Duplicate/);assert.throws(()=>validateNetwork({allowedHosts:Array(51).fill('example')}),/allowed hosts/);assert.throws(()=>validateNetwork({allowedHosts:'example'}),/allowed hosts/);});
test('LAN binding accepts interface IPs without accepting arbitrary hostnames or cross-origin requests',()=>{
 assert.equal(requestOrigin(request('192.168.1.20:8787'),8787,{bindAddress:'0.0.0.0'},interfaces).origin,'http://192.168.1.20:8787');
 assert.throws(()=>requestOrigin(request('192.168.1.20:8787'),8787,{},interfaces),/Host denied/);
 assert.throws(()=>requestOrigin(request('attacker.invalid:8787'),8787,{bindAddress:'0.0.0.0'},interfaces),/Host denied/);
 assert.throws(()=>requestOrigin(request('192.168.1.20:8787',{origin:'https://attacker.invalid'}),8787,{bindAddress:'0.0.0.0'},interfaces),/Origin denied/);
});
test('public origin requires TLS and trusts forwarded HTTPS only from explicit proxy addresses',()=>{
 assert.throws(()=>requestOrigin(request('192.168.1.20:8787',{},'203.0.113.50'),8787,{bindAddress:'0.0.0.0'},interfaces),/HTTPS required/);
 const settings={publicUrl:'https://magazines.example',trustedProxies:['127.0.0.1']};
 assert.throws(()=>requestOrigin(request('magazines.example',{'x-forwarded-proto':'https'}),8787,settings),/HTTPS required/);
 assert.equal(requestOrigin(request('magazines.example',{'x-forwarded-proto':'https',origin:'https://magazines.example'},'127.0.0.1'),8787,settings).secure,true);
 assert.throws(()=>validateNetwork({publicUrl:'http://magazines.example'}),/HTTPS/);
 assert.throws(()=>validateNetwork({publicUrl:'https://user:password@magazines.example'}),/HTTPS/);
});
