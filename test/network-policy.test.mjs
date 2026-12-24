import test from 'node:test';
import assert from 'node:assert/strict';
import {requestOrigin,validateNetwork} from '../src/network-policy.mjs';
const interfaces={lan:[{family:'IPv4',address:'192.168.1.20'}]};
const request=(host,extra={},address='192.168.1.10')=>({headers:{host,...extra},socket:{remoteAddress:address}});
test('exact host aliases permit LAN names but retain port, origin and remote TLS checks',()=>{const settings={allowedHosts:['Magarr.local:8786','magazines.example']};assert.deepEqual(validateNetwork(settings).allowedHosts,['magarr.local:8786','magazines.example']);assert.equal(requestOrigin(request('magarr.local:8786',{origin:'http://magarr.local:8786'}),8786,settings).origin,'http://magarr.local:8786');for(const host of ['magarr.local','magarr.local:8788','evil.magarr.local:8786','magarr.local.evil:8786'])assert.throws(()=>requestOrigin(request(host),8786,settings),/Host denied/);assert.throws(()=>requestOrigin(request('magarr.local:8786',{origin:'http://magazines.example'}),8786,settings),/Origin denied/);assert.throws(()=>requestOrigin(request('magazines.example',{},'8.8.8.8'),8786,settings),/HTTPS required/);assert.throws(()=>requestOrigin(request('magazines.example',{'x-forwarded-proto':'https'},'8.8.8.8'),8786,settings),/HTTPS required/);const secure=request('magazines.example',{origin:'https://magazines.example'},'8.8.8.8');secure.socket.encrypted=true;assert.equal(requestOrigin(secure,8786,settings).secure,true);});
test('host aliases reject wildcards, URL syntax, userinfo, control characters and invalid ports',()=>{for(const value of ['*.example','https://example','user@example','example/path','example?x','example#x',' example','example.','-bad.example','bad-.example','example:0','example:65536','example:0443','example\r\nx:x','[::1]:8786'])assert.throws(()=>validateNetwork({allowedHosts:[value]}),/allowed host/);assert.throws(()=>validateNetwork({allowedHosts:['EXAMPLE','example']}),/Duplicate/);assert.throws(()=>validateNetwork({allowedHosts:Array(51).fill('example')}),/allowed hosts/);assert.throws(()=>validateNetwork({allowedHosts:'example'}),/allowed hosts/);});
test('LAN binding accepts interface IPs without accepting arbitrary hostnames or cross-origin requests',()=>{
 assert.equal(requestOrigin(request('192.168.1.20:8786'),8786,{bindAddress:'0.0.0.0'},interfaces).origin,'http://192.168.1.20:8786');
 assert.throws(()=>requestOrigin(request('192.168.1.20:8786'),8786,{},interfaces),/Host denied/);
 assert.throws(()=>requestOrigin(request('attacker.invalid:8786'),8786,{bindAddress:'0.0.0.0'},interfaces),/Host denied/);
 assert.throws(()=>requestOrigin(request('192.168.1.20:8786',{origin:'https://attacker.invalid'}),8786,{bindAddress:'0.0.0.0'},interfaces),/Origin denied/);
});
test('public origin requires TLS and trusts forwarded HTTPS only from explicit proxy addresses',()=>{
 assert.throws(()=>requestOrigin(request('192.168.1.20:8786',{},'203.0.113.50'),8786,{bindAddress:'0.0.0.0'},interfaces),/HTTPS required/);
 const settings={publicUrl:'https://magazines.example',trustedProxies:['127.0.0.1']};
 assert.throws(()=>requestOrigin(request('magazines.example',{'x-forwarded-proto':'https'}),8786,settings),/HTTPS required/);
 assert.equal(requestOrigin(request('magazines.example',{'x-forwarded-proto':'https',origin:'https://magazines.example'},'127.0.0.1'),8786,settings).secure,true);
 assert.throws(()=>validateNetwork({publicUrl:'http://magazines.example'}),/HTTPS/);
 assert.throws(()=>validateNetwork({publicUrl:'https://user:password@magazines.example'}),/HTTPS/);
});
test('LAN binding accepts the address the connection arrived on, and only that, without an interface list',()=>{
 const arrived=(host,localAddress='::ffff:192.168.1.20')=>({headers:{host},socket:{remoteAddress:'192.168.1.10',localAddress}});
 assert.equal(requestOrigin(arrived('192.168.1.20:8786'),8786,{bindAddress:'0.0.0.0'},{}).origin,'http://192.168.1.20:8786');
 for(const host of ['192.168.1.21:8786','192.168.1.20:8787','192.168.1.20','attacker.invalid:8786'])assert.throws(()=>requestOrigin(arrived(host),8786,{bindAddress:'0.0.0.0'},{}),/Host denied/,host);
 assert.throws(()=>requestOrigin(arrived('192.168.1.20:8786'),8786,{},{}),/Host denied/);
});
test('sign-in attempts are counted against the visitor: the forwarded address only when a trusted proxy added it',async()=>{
 const {clientAddress}=await import('../src/network-policy.mjs');
 const from=(address,forwarded)=>({headers:forwarded===undefined?{}:{'x-forwarded-for':forwarded},socket:{remoteAddress:address}});
 assert.equal(clientAddress(from('::ffff:192.168.1.10')),'192.168.1.10');
 assert.equal(clientAddress(from('192.168.1.10','203.0.113.9')),'192.168.1.10','a visitor cannot choose the address');
 assert.equal(clientAddress(from('192.168.1.10','203.0.113.9'),{trustedProxies:['192.168.1.2']}),'192.168.1.10');
 const proxied={trustedProxies:['192.168.1.2']};
 assert.equal(clientAddress(from('192.168.1.2','198.51.100.7'),proxied),'198.51.100.7');
 assert.equal(clientAddress(from('::ffff:192.168.1.2','10.9.9.9, 198.51.100.7'),proxied),'198.51.100.7','what the visitor sent stands to the left');
 assert.equal(clientAddress(from('192.168.1.2','198.51.100.7, ::ffff:198.51.100.8'),proxied),'198.51.100.8');
 for(const header of [undefined,'','unknown','198.51.100.7, not an address'])assert.equal(clientAddress(from('192.168.1.2',header),proxied),'192.168.1.2');
});
