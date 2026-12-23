import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable,Writable,Duplex} from 'node:stream';
import {mkdir,mkdtemp,writeFile,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {ircSettings,ircRequest,parseDccOffer,receiveIrc} from '../src/irc-transport.mjs';
import {IrcDownloads} from '../src/irc-downloads.mjs';
import {JobStore} from '../src/jobs.mjs';
import {privateJson} from '../src/private-json.mjs';
const offer=(bot='BookBot',address='134744072',port=5000,size=4,name='issue.pdf')=>`:${bot}!bot@example PRIVMSG reader :\x01DCC SEND "${name}" ${address} ${port} ${size}\x01`;
test('retry refreshes endpoint and certificate only for the original server and port',async()=>{
 const cert=await readFile(new URL('./fixtures/irc-tls/cert.pem',import.meta.url),'utf8');
 for(const changed of ['none','server','port']){
  const f=await fixture();let received;
  const original=ircSettings({...f.settings,server:'irc-fixture.invalid',connectAddress:'8.8.8.8'});
  const current=ircSettings({...original,connectAddress:'8.8.4.4',trustedCertificatePem:cert,...(changed==='server'?{server:'other.invalid',trustedCertificatePem:''}:changed==='port'?{port:7000}:{})});
  await privateJson(f.root,'irc-sources.json').write({[f.job.id]:{settings:original,request:{mode:'book',command:'!Bot issue.pdf'}}});
  const service=new IrcDownloads({...f,record:{revision:0,...current},transport:async({settings})=>{received=settings;throw Object.assign(Error('test stop'),{code:'test_stop'});}});
  try{
   f.job.state='failed';f.jobs.save(f.job);await service.retry(f.job.id);await service.run(f.jobs.get(f.job.id));
   assert.equal(received.server,original.server);assert.equal(received.port,original.port);
   assert.equal(received.connectAddress,changed==='none'?current.connectAddress:original.connectAddress);
   assert.equal(received.trustedCertificatePem,changed==='none'?cert:original.trustedCertificatePem);
  }finally{f.jobs.close();}
 }
});
test('IRC settings and requests reject command injection, invalid ports and unsupported messages',()=>{
 assert.equal(ircSettings().enabled,false);for(const patch of [{server:'127.0.0.1'},{channel:'#ebooks\r\nQUIT'},{nickname:'name\n'},{port:80},{maxFileMiB:0}])assert.throws(()=>ircSettings(patch));
 assert.deepEqual(ircRequest({mode:'book',command:'!BookBot issue.pdf'}),{mode:'book',bot:'BookBot',command:'!BookBot issue.pdf'});assert.throws(()=>ircRequest({mode:'book',command:'!BookBot issue.pdf\r\nQUIT'}));assert.throws(()=>ircRequest({mode:'xdcc',bot:'name PRIVMSG',pack:1}));assert.throws(()=>ircRequest({mode:'xdcc',bot:'name',pack:-1}));
});
test('DCC offers bind sender, public address, active high port, document name and bounded declared size',()=>{
 assert.equal(parseDccOffer(offer(),'BookBot',100).address,'8.8.8.8');assert.equal(parseDccOffer(offer('OtherBot'),'BookBot',100),null);
 for(const line of [offer('BookBot','2130706433'),offer('BookBot','134744072',80),offer('BookBot','134744072',0),offer('BookBot','134744072',5000,101),offer('BookBot','134744072',5000,1,'../issue.pdf'),offer('BookBot','134744072',5000,1,'issue.zip')])assert.throws(()=>parseDccOffer(line,'BookBot',100));
});
function fakeIrc(line,writes,optionsSeen){const socket=new EventEmitter();socket.setTimeout=()=>{};socket.destroy=()=>{socket.destroyed=true;socket.emit('close');};socket.write=text=>{writes.push(text);if(text.startsWith('USER '))queueMicrotask(()=>socket.emit('data',Buffer.from(':network 001 reader :ready\r\n')));if(text.startsWith('JOIN '))queueMicrotask(()=>socket.emit('data',Buffer.from(':network 366 reader #ebooks :End\r\n')));if(text.startsWith('ISON '))queueMicrotask(()=>socket.emit('data',Buffer.from(':network 303 reader :'+text.slice(5).trim()+'\r\n')));if(text.startsWith('PRIVMSG '))queueMicrotask(()=>socket.emit('data',Buffer.from(line+'\r\n')));};queueMicrotask(()=>socket.emit('secureConnect'));return socket;}
test('native IRC TLS registers, joins and requests one file then validates DCC bytes and ACKs',async()=>{
 const writes=[],chunks=[],acks=[];let ircOptions,dccOptions,socket;
 const result=await receiveIrc({settings:ircSettings(),request:ircRequest({mode:'book',command:'!BookBot issue.pdf'}),signal:new AbortController().signal,resolver:async()=>[{address:'8.8.4.4',family:4}],connectIrc:options=>{ircOptions=options;socket=fakeIrc(offer(),writes);return socket;},connectData:options=>{dccOptions=options;const stream=Duplex.from({readable:Readable.from([Buffer.from('test')]),writable:new Writable({write(chunk,enc,cb){acks.push(Buffer.from(chunk));cb();}})});stream.setTimeout=()=>{};return stream;},onOffer:async value=>assert.equal(value.size,4),onChunk:async c=>chunks.push(c)});
 assert.equal(ircOptions.rejectUnauthorized,true);assert.equal(ircOptions.servername,'irc.irchighway.net');assert.equal(ircOptions.host,'8.8.4.4');assert.deepEqual(dccOptions,{host:'8.8.8.8',port:5000});assert.equal(writes.filter(w=>w.startsWith('PRIVMSG')).length,1);assert.equal(writes.at(-1),'PRIVMSG #ebooks :!BookBot issue.pdf\r\n');assert.equal(Buffer.concat(chunks).toString(),'test');assert.equal(acks[0].readUInt32BE(),4);assert.equal(result.bytes,4);assert.equal(socket.destroyed,true);
});
test('IRC cancellation during DNS never opens TLS and cancellation while waiting closes only owned socket',async()=>{
 const controller=new AbortController();let opened=0;const pending=receiveIrc({settings:ircSettings(),request:ircRequest({mode:'xdcc',bot:'Bot',pack:1}),signal:controller.signal,resolver:()=>new Promise(()=>{}),connectIrc:()=>{opened++;}});controller.abort();await assert.rejects(pending,/cancelled/);assert.equal(opened,0);
 let socket;const second=new AbortController();const waiting=receiveIrc({settings:ircSettings(),request:ircRequest({mode:'xdcc',bot:'Bot',pack:1}),signal:second.signal,resolver:async()=>[{address:'8.8.8.8',family:4}],connectIrc:()=>{socket=new EventEmitter();socket.write=()=>{};socket.setTimeout=()=>{};socket.destroy=error=>{socket.destroyed=true;socket.emit('error',error);};return socket;}});await new Promise(r=>setImmediate(r));second.abort();await assert.rejects(waiting,/cancelled/);assert.equal(socket.destroyed,true);
});
async function fixture(){await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/irc-'));await mkdir(path.join(root,'runtime/connection-secrets'),{recursive:true});await mkdir(path.join(root,'scripts'));for(const name of ['Protect-ConnectionSecrets.ps1','Background-Process.ps1'])await writeFile(path.join(root,'scripts',name),await readFile(new URL('../scripts/'+name,import.meta.url)));const settings=ircSettings({enabled:true,maxFileMiB:1,minimumFreeSpaceMiB:128}),job={id:'irc-fixture',protocol:'irc',state:'queued',filename:'issue.pdf',title:'issue.pdf'};await writeFile(path.join(root,'runtime/connection-secrets/irc-sources.json'),JSON.stringify({[job.id]:{settings,request:{mode:'book',command:'!Bot issue.pdf'}}}));const jobs=new JobStore(path.join(root,'runtime/jobs.sqlite'));jobs.save(job);return {root,jobs,job,settings,downloadRoot:path.join(root,'downloads')};}
test('IRC worker retains source, validates before review and copy import creates canonical job only',async()=>{const f=await fixture();let imported;
 const service=new IrcDownloads({...f,record:{revision:0,...f.settings},inspect:async()=>({pages:1}),importer:{import:async args=>{imported=args;return {id:'manual-canonical'};}},transport:async({onOffer,onChunk})=>{await onOffer({filename:'issue.pdf',size:4});await onChunk(Buffer.from('test'));}});
 try{await service.run(f.job);assert.equal(f.jobs.get(f.job.id).state,'awaiting-review');const relative=f.jobs.get(f.job.id).relativePath;assert.equal(await readFile(path.join(f.downloadRoot,relative),'utf8'),'test');await assert.rejects(service.import({id:f.job.id,issueId:'issue',confirmed:false}));await service.import({id:f.job.id,issueId:'issue',confirmed:true});assert.equal(f.jobs.get(f.job.id).state,'completed');assert.equal(imported.confirmed,true);assert.equal(await readFile(path.join(f.downloadRoot,relative),'utf8'),'test');}finally{f.jobs.close();}
});
test('IRC unexpected filename is rejected before file creation and restarted active work requires retry',async()=>{const f=await fixture(),service=new IrcDownloads({...f,record:{revision:0,...f.settings},transport:async({onOffer})=>onOffer({filename:'wrong.pdf',size:4})});try{await service.run(f.job);assert.equal(f.jobs.get(f.job.id).workerError,'irc_offer_filename_mismatch');assert.deepEqual(await readdir(path.join(f.downloadRoot,'.magarr-irc')),[]);f.job.state='downloading';f.jobs.save(f.job);service.start();await service.stop();assert.equal(f.jobs.get(f.job.id).workerError,'interrupted_transfer');}finally{f.jobs.close();}});
test('DCC short and oversized streams fail and active cancellation destroys only owned sockets',async()=>{
 for(const content of ['bad','oversized']){let socket,data;await assert.rejects(receiveIrc({settings:ircSettings(),request:ircRequest({mode:'book',command:'!BookBot issue.pdf'}),signal:new AbortController().signal,resolver:async()=>[{address:'8.8.8.8',family:4}],connectIrc:()=>socket=fakeIrc(offer(),[]),connectData:()=>{data=Readable.from([Buffer.from(content)]);data.write=()=>{};data.setTimeout=()=>{};return data;},onOffer:async()=>{},onChunk:async()=>{}}),/size_mismatch/);assert.equal(socket.destroyed,true);assert.equal(data.destroyed,true);}
 const controller=new AbortController();let socket,data,received=0;await assert.rejects(receiveIrc({settings:ircSettings(),request:ircRequest({mode:'book',command:'!BookBot issue.pdf'}),signal:controller.signal,resolver:async()=>[{address:'8.8.8.8',family:4}],connectIrc:()=>socket=fakeIrc(offer(),[]),connectData:()=>{data=new Readable({read(){this.push(Buffer.from('te'));this._read=()=>{};}});data.write=()=>{};data.setTimeout=()=>{};return data;},onOffer:async()=>{},onChunk:async chunk=>{received+=chunk.length;controller.abort();}}),/cancelled/);assert.equal(received,2);assert.equal(data.destroyed,true);assert.equal(socket.destroyed,true);
});
test('post-offer IRC overflow aborts before connecting DCC',async()=>{
 let socket,connections=0;await assert.rejects(receiveIrc({settings:ircSettings(),request:ircRequest({mode:'book',command:'!BookBot issue.pdf'}),signal:new AbortController().signal,resolver:async()=>[{address:'8.8.8.8',family:4}],connectIrc:()=>socket=fakeIrc(offer(),[]),connectData:()=>{connections++;throw Error('must not connect');},onOffer:async()=>{socket.emit('data',Buffer.alloc(65537,65));},onChunk:async()=>{}}),/line_limit/);assert.equal(connections,0);assert.equal(socket.destroyed,true);
});
test('offline bots fail before requesting a download',async()=>{
 const writes=[];await assert.rejects(receiveIrc({settings:ircSettings(),request:ircRequest({mode:'book',command:'!Missing issue.pdf'}),resolver:async()=>[{address:'8.8.8.8'}],connectIrc:()=>{const socket=fakeIrc('',writes);const write=socket.write;socket.write=line=>{if(line.startsWith('ISON ')){writes.push(line);queueMicrotask(()=>socket.emit('data',Buffer.from(':network 303 reader :\r\n')));}else write(line);};return socket;},onOffer:async()=>{},onChunk:async()=>{}}),/irc_bot_offline/);assert(!writes.some(x=>x.startsWith('PRIVMSG')));
});
test('hashed Openbooks requests queue the real filename and persist progress',async()=>{const f=await fixture();const service=new IrcDownloads({...f,record:{revision:0,...f.settings},inspect:async()=>({}),transport:async({onOffer,onChunk})=>{await onOffer({filename:'Magazine.epub',size:4});assert.equal(service.status().items.find(x=>x.title==='Magazine.epub').totalBytes,4);await onChunk(Buffer.from('test'));}});try{const result=await service.queue({request:{mode:'book',command:'!Bot abcdef123456 | Magazine.epub'},filename:'Magazine.epub',confirmed:true});await service.run(f.jobs.get(result.id));assert.equal(f.jobs.get(result.id).state,'awaiting-review');assert.equal(f.jobs.get(result.id).receivedBytes,4);}finally{f.jobs.close();}});
test('a finished IRC transfer is kept on a network folder that has no hard links',async()=>{
 const f=await fixture();const service=new IrcDownloads({...f,inspect:async()=>({pages:1}),linkFile:async()=>{throw Object.assign(Error('unsupported'),{code:'EPERM'});},transport:async({onOffer,onChunk})=>{await onOffer({filename:'issue.pdf',size:4});await onChunk(Buffer.from('good'));}});
 try{await service.run(f.jobs.get(f.job.id));const job=f.jobs.get(f.job.id);assert.equal(job.state,'awaiting-review',job.workerError);assert.equal(await readFile(path.join(f.downloadRoot,job.relativePath),'utf8'),'good');}finally{f.jobs.close();}
});
test('a finished IRC file that has gone missing says so at import and stays in review',async()=>{const f=await fixture(),{rm}=await import('node:fs/promises');
 const service=new IrcDownloads({...f,record:{revision:0,...f.settings},inspect:async()=>({pages:1}),importer:{import:async()=>{throw Error('import must not run');}},transport:async({onOffer,onChunk})=>{await onOffer({filename:'issue.pdf',size:4});await onChunk(Buffer.from('test'));}});
 try{await service.run(f.job);const job=f.jobs.get(f.job.id);assert.equal(job.state,'awaiting-review');await rm(path.join(f.downloadRoot,job.relativePath));
  await assert.rejects(service.import({id:f.job.id,issueId:'issue',confirmed:true}),{code:'irc_download_missing',status:409});assert.equal(f.jobs.get(f.job.id).state,'awaiting-review');}finally{f.jobs.close();}
});
