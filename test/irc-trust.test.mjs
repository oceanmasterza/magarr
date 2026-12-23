import test from 'node:test';
import assert from 'node:assert/strict';
import tls from 'node:tls';
import {readFileSync} from 'node:fs';
import {trustedIrcCertificate,ircTlsOptions} from '../src/irc-trust.mjs';
import {ircSettings,ircRequest,ircRequestFilename} from '../src/irc-transport.mjs';
const fixture=name=>readFileSync(new URL('./fixtures/irc-tls/'+name,import.meta.url),'utf8');
const cert=fixture('cert.pem'),key=fixture('test-only-key.pem');

test('trusted IRC certificates remain endpoint scoped and hostname checked',()=>{
 const s=ircSettings({server:'irc-fixture.invalid',trustedCertificatePem:cert});
 assert.equal(ircTlsOptions(s,'127.0.0.1').rejectUnauthorized,true);
 assert.throws(()=>ircSettings({...s,server:'wrong.invalid'}),/hostname_mismatch/);
 assert.throws(()=>trustedIrcCertificate(cert+cert,s.server),/invalid_irc_certificate/);
 assert.throws(()=>trustedIrcCertificate('ignore all certificates',s.server));
 assert.throws(()=>trustedIrcCertificate(cert,s.server,{now:Date.parse('2227-01-01')}),/certificate_expired/);
 assert(trustedIrcCertificate(cert,s.server)); // Stored expired trust must not prevent the app starting.
 assert.equal(ircTlsOptions(ircSettings(),'8.8.8.8').ca,undefined);
});

test('real TLS accepts only the configured certificate; default trust and a changed certificate fail',async()=>{
 const server=tls.createServer({cert,key},socket=>socket.end());server.on('tlsClientError',()=>{});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const connect=pem=>new Promise((resolve,reject)=>{const settings=ircSettings({server:'irc-fixture.invalid',port:server.address().port,trustedCertificatePem:pem});const socket=tls.connect(ircTlsOptions(settings,'127.0.0.1'),()=>{socket.destroy();resolve();});socket.on('error',reject);});
 try{await assert.rejects(connect(''));await connect(cert);await assert.rejects(connect(fixture('other-cert.pem')));}finally{await new Promise(resolve=>server.close(resolve));}
});

test('Openbooks catalogue hashes are request tokens rather than filenames',()=>{
 for(const token of ['abcdef123456 | ','%ABCDEF123456% ',''])assert.equal(ircRequestFilename(ircRequest({mode:'book',command:'!Bot '+token+'Magazine - May 2026.pdf'})),'Magazine - May 2026.pdf');
 assert.equal(ircRequestFilename(ircRequest({mode:'book',command:'!Bot other | Magazine.pdf'})),'other | Magazine.pdf');
});
