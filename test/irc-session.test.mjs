// End-to-end IRC/DCC checks against a fake TLS IRC server and fake DCC senders on 127.0.0.1.
// No real IRC network is contacted: the resolver is stubbed and both sockets are redirected to loopback,
// while the TLS trust options produced by src/irc-trust.mjs are used unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import tls from 'node:tls';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {deflateRawSync,crc32} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {mkdir,mkdtemp,writeFile,readFile,readdir} from 'node:fs/promises';
import {ircSettings,ircRequest,parseDccOffer,receiveIrc,searchIrc} from '../src/irc-transport.mjs';
import {unpackSearchResults,parseSearchResults,openbooksResults} from '../src/openbooks-results.mjs';
import {IrcDownloads} from '../src/irc-downloads.mjs';
import {JobStore} from '../src/jobs.mjs';

const pem=name=>readFileSync(new URL('./fixtures/irc-tls/'+name,import.meta.url),'utf8');
const cert=pem('cert.pem'),key=pem('test-only-key.pem');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const dcc=(bot,nick,name,port,size,{address='134744072',extra=''}={})=>`:${bot}!bot@host PRIVMSG ${nick} :\x01DCC SEND ${name} ${address} ${port} ${size}${extra}\x01`;

async function fakeNetwork({collisions=0,drop=0,joinReply,onMessage}={}){
 const state={connections:0,lines:[],sockets:new Set()};
 const server=tls.createServer({cert,key},socket=>{
  state.connections++;state.sockets.add(socket);socket.on('error',()=>{});socket.on('close',()=>state.sockets.delete(socket));
  if(state.connections<=drop){socket.destroy();return;}
  let buffer='',nick='',remaining=collisions,registered=false;const send=line=>socket.write(line+'\r\n');
  socket.on('data',chunk=>{buffer+=chunk;let index;while((index=buffer.indexOf('\n'))>=0){
   const line=buffer.slice(0,index).replace(/\r$/,'');buffer=buffer.slice(index+1);state.lines.push(line);const [command,...rest]=line.split(' ');
   if(command==='NICK'){if(remaining-->0)send(':irc.test 433 * '+rest[0]+' :Nickname is already in use');else{nick=rest[0];if(!registered)send('PING :cookie42');}}
   else if(command==='PONG'&&!registered&&rest.join(' ')===':cookie42'){registered=true;send(':irc.test 001 '+nick+' :Welcome');}
   else if(command==='PING')send(':irc.test PONG irc.test '+rest.join(' '));
   else if(command==='JOIN'){if(joinReply)send(joinReply(nick,rest[0]));else{send(':'+nick+'!user@host JOIN '+rest[0]);send(':irc.test 366 '+nick+' '+rest[0].toUpperCase()+' :End of /NAMES list.');}}
   else if(command==='ISON')send(':irc.test 303 '+nick+' :'+rest.join(' '));
   else if(command==='PRIVMSG')onMessage?.({send,nick,line,state});
  }});
 });
 server.on('tlsClientError',()=>{});await listen(server);
 return {state,port:server.address().port,close:async()=>{for(const socket of state.sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));}};
}
async function fakeSender(chunks,{close=false}={}){
 const sockets=new Set(),sender={received:Buffer.alloc(0),connections:0};
 const server=net.createServer(socket=>{sender.connections++;sockets.add(socket);socket.on('error',()=>{});socket.on('data',data=>{sender.received=Buffer.concat([sender.received,data]);});
  (async()=>{for(const chunk of chunks){socket.write(chunk);await sleep(15);}if(close)socket.end();})();});
 await listen(server);sender.port=server.address().port;
 sender.acks=()=>Array.from({length:Math.floor(sender.received.length/4)},(_,i)=>sender.received.readUInt32BE(i*4));
 sender.close=async()=>{for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));};
 return sender;
}
// The advertised DCC address stays public (8.8.8.8); only the socket is pointed at the loopback fake.
const wiring=(extra={})=>({resolver:async()=>[{address:'8.8.8.8',family:4}],connectIrc:options=>tls.connect({...options,host:'127.0.0.1'}),connectData:({port})=>net.connect({host:'127.0.0.1',port}),reconnectDelays:[20,20],...extra});
const settingsFor=(network,patch={})=>ircSettings({enabled:true,server:'irc-fixture.invalid',port:network.port,trustedCertificatePem:cert,maxFileMiB:1,minimumFreeSpaceMiB:128,...patch});
const book=name=>ircRequest({mode:'book',command:'!BookBot '+name});
const receive=(network,options={})=>{const chunks=[];return receiveIrc({settings:settingsFor(network,options.settings),request:options.request||book('issue.pdf'),signal:options.signal,onOffer:async()=>{},onChunk:async chunk=>{chunks.push(chunk);},...wiring(options.wiring)}).then(result=>({...result,content:Buffer.concat(chunks).toString()}));};
async function serviceFixture(network,filename,request){
 const root=await mkdtemp(path.join(os.tmpdir(),'magarr-irc-session-'));await mkdir(path.join(root,'runtime/connection-secrets'),{recursive:true});await mkdir(path.join(root,'scripts'));
 for(const name of ['Protect-ConnectionSecrets.ps1','Background-Process.ps1'])await writeFile(path.join(root,'scripts',name),await readFile(new URL('../scripts/'+name,import.meta.url)));
 const settings=settingsFor(network),job={id:'irc-fixture',protocol:'irc',state:'queued',filename,title:filename};
 await writeFile(path.join(root,'runtime/connection-secrets/irc-sources.json'),JSON.stringify({[job.id]:{settings,request}}));
 const jobs=new JobStore(path.join(root,'runtime/jobs.sqlite'));jobs.save(job);
 return {root,jobs,job,settings,downloadRoot:path.join(root,'downloads')};
}
function zipOf(name,content){
 const data=Buffer.from(content),packed=deflateRawSync(data),file=Buffer.from(name),local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
 local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(crc32(data),14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(file.length,26);
 central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(8,10);central.writeUInt32LE(crc32(data),16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(file.length,28);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(46+file.length,12);end.writeUInt32LE(30+file.length+packed.length,16);
 return Buffer.concat([local,file,packed,central,file,end]);
}

test('trust is enforced before any IRC line: an untrusted server certificate stops the session',async()=>{
 const network=await fakeNetwork();
 try{await assert.rejects(receive(network,{settings:{trustedCertificatePem:''}}),{code:'irc_certificate_untrusted'});assert.deepEqual(network.state.lines,[]);assert.equal(network.state.connections<=1,true);}
 finally{await network.close();}
});

test('full transfer: nick collision, server ping, case-folded join, queue notice, underscore filename and a sender that never closes',async()=>{
 const sender=await fakeSender([Buffer.from('%PDF-'),Buffer.from('flower')]);
 const network=await fakeNetwork({collisions:1,onMessage:({send,nick,line})=>{if(!line.includes('!BookBot'))return;send(':BookBot!bot@host NOTICE '+nick+' :You have been added to the queue in position 2');send(dcc('BookBot',nick,'Flower_Garden_2026-05.pdf',sender.port,11));}});
 const fixture=await serviceFixture(network,'Flower Garden 2026-05.pdf',{mode:'book',command:'!BookBot Flower Garden 2026-05.pdf'});
 const statuses=[];
 const service=new IrcDownloads({...fixture,record:{revision:0,...fixture.settings},inspect:async()=>({pages:1}),transport:options=>receiveIrc({...options,...wiring(),onStatus:(stage,text)=>{statuses.push(stage);options.onStatus(stage,text);}})});
 try{
  await service.run(fixture.job);const job=fixture.jobs.get(fixture.job.id);
  assert.equal(job.workerError,undefined);assert.equal(job.state,'awaiting-review');assert.equal(job.receivedBytes,11);
  assert.equal(await readFile(path.join(fixture.downloadRoot,job.relativePath),'utf8'),'%PDF-flower');
  assert(network.state.lines.includes('NICK MagarrReader_1'),'alternate nickname after 433');assert(network.state.lines.includes('PONG :cookie42'),'server PING answered');
  assert.equal(network.state.lines.filter(line=>line.startsWith('PRIVMSG')).length,1);assert(statuses.includes('queued'));
  assert.equal(sender.acks().at(-1),11,'final DCC ACK carries the full size');
 }finally{fixture.jobs.close();await network.close();await sender.close();}
});

test('a dropped connection before the request reconnects with backoff and requests exactly once',async()=>{
 const sender=await fakeSender([Buffer.from('test')],{close:true});
 const network=await fakeNetwork({drop:1,onMessage:({send,nick})=>send(dcc('BookBot',nick,'issue.pdf',sender.port,4))});
 try{const result=await receive(network);assert.equal(result.content,'test');assert.equal(network.state.connections,2);assert.equal(network.state.lines.filter(line=>line.startsWith('PRIVMSG')).length,1);}
 finally{await network.close();await sender.close();}
});

test('a quiet link is probed with PING instead of being dropped while waiting in the bot queue',async()=>{
 const sender=await fakeSender([Buffer.from('test')],{close:true});
 const network=await fakeNetwork({onMessage:({send,nick})=>{setTimeout(()=>send(dcc('BookBot',nick,'issue.pdf',sender.port,4)),350);}});
 try{const result=await receive(network,{wiring:{timeouts:{idle:80}}});assert.equal(result.bytes,4);assert(network.state.lines.includes('PING :magarr-keepalive'));}
 finally{await network.close();await sender.close();}
});

test('each failure point reports its own error instead of waiting for the transfer timeout',async()=>{
 const cases=[
  ['irc_channel_banned',{joinReply:(nick,channel)=>':irc.test 474 '+nick+' '+channel+' :Cannot join channel (+b)'}],
  ['irc_channel_requires_registration',{joinReply:(nick,channel)=>':irc.test 477 '+nick+' '+channel+' :You need a registered nick'}],
  ['irc_nickname_in_use',{collisions:9}],
  ['irc_bot_offline',{onMessage:({send,nick})=>send(':irc.test 401 '+nick+' BookBot :No such nick/channel')},{request:ircRequest({mode:'xdcc',bot:'BookBot',pack:3})}],
  ['xdcc_pack_invalid',{onMessage:({send,nick})=>send(':BookBot!bot@host NOTICE '+nick+' :** Invalid Pack Number, Try Again')},{request:ircRequest({mode:'xdcc',bot:'BookBot',pack:3})}],
  ['irc_channel_send_blocked',{onMessage:({send,nick})=>send(':irc.test 404 '+nick+' #ebooks :Cannot send to channel')}],
  ['dcc_passive_unsupported',{onMessage:({send,nick})=>send(dcc('BookBot',nick,'issue.pdf',0,4,{extra:' 77'}))}],
  ['dcc_secure_unsupported',{onMessage:({send,nick})=>send(dcc('BookBot',nick,'issue.pdf',5000,4).replace('DCC SEND','DCC SSEND'))}],
  ['dcc_address_blocked',{onMessage:({send,nick})=>send(dcc('BookBot',nick,'issue.pdf',5000,4,{address:'::1'}))}],
  ['dcc_connect_failed',{onMessage:({send,nick})=>send(dcc('BookBot',nick,'issue.pdf',5000,4))},{wiring:{connectData:()=>{const socket=new net.Socket();queueMicrotask(()=>socket.destroy(Object.assign(Error('refused'),{code:'ECONNREFUSED'})));return socket;}}}]
 ];
 for(const [code,behaviour,options] of cases){const network=await fakeNetwork(behaviour);try{await assert.rejects(receive(network,options),{code},code);}finally{await network.close();}}
});

test('DCC offers decode literal IPv6 and reject private or malformed addresses',()=>{
 const line=address=>dcc('BookBot','reader','issue.pdf',5000,4,{address});
 assert.deepEqual(parseDccOffer(line('2606:4700:4700::1111'),'BookBot',100),{filename:'issue.pdf',address:'2606:4700:4700::1111',port:5000,size:4,family:6,sender:'BookBot'});
 assert.equal(parseDccOffer(line('8.8.4.4'),'BookBot',100).address,'8.8.4.4');
 for(const [address,code] of [['fe80::1','dcc_address_blocked'],['::ffff:8.8.8.8','dcc_address_blocked'],['10.0.0.5','dcc_address_blocked'],['not-an-ip','invalid_dcc_address']])assert.throws(()=>parseDccOffer(line(address),'BookBot',100),{code});
});

test('a retry resumes the kept partial with DCC RESUME/ACCEPT and falls back to zero when the bot stays silent',async()=>{
 for(const accepts of [true,false]){
  const first=await fakeSender([Buffer.from('abc')],{close:true}),second=await fakeSender([Buffer.from(accepts?'defgh':'abcdefgh')]);let requests=0;
  const network=await fakeNetwork({onMessage:({send,nick,line})=>{
   if(line.includes('DCC RESUME')){assert.equal(line,'PRIVMSG BookBot :\x01DCC RESUME issue.pdf '+second.port+' 3\x01');if(accepts)send(':BookBot!bot@host PRIVMSG '+nick+' :\x01DCC ACCEPT issue.pdf '+second.port+' 3\x01');return;}
   send(dcc('BookBot',nick,'issue.pdf',(++requests===1?first:second).port,8));}});
  const fixture=await serviceFixture(network,'issue.pdf',{mode:'book',command:'!BookBot issue.pdf'});
  const service=new IrcDownloads({...fixture,record:{revision:0,...fixture.settings},inspect:async()=>({pages:1}),transport:options=>receiveIrc({...options,...wiring({timeouts:{resume:150}})})});
  try{
   await service.run(fixture.job);let job=fixture.jobs.get(fixture.job.id);assert.equal(job.state,'failed');assert.equal(job.workerError,'dcc_size_mismatch');assert.equal(job.receivedBytes,3);
   job.state='queued';fixture.jobs.save(job);await service.run(job);job=fixture.jobs.get(fixture.job.id);
   assert.equal(job.workerError,undefined);assert.equal(job.state,'awaiting-review');assert.equal(await readFile(path.join(fixture.downloadRoot,job.relativePath),'utf8'),'abcdefgh');
   assert.equal(second.acks().at(-1),8);assert.equal(second.connections,1);
   if(!accepts)assert((await readdir(path.join(fixture.downloadRoot,'.magarr-irc'))).some(name=>name.endsWith('.partial')),'the unconfirmed partial is retained, not overwritten');
  }finally{fixture.jobs.close();await network.close();await first.close();await second.close();}
 }
});

test('channel search sends the trigger, downloads the zipped result list and returns reviewable requests',async()=>{
 const list=['Search results from SearchBot','','!BookBot Flower Garden - 2026-05.pdf ::INFO:: 42.1MB','!OtherBot abcdef123456 | Flower Arranging Monthly - Spring.epub  ::INFO:: 3.4MB ::HASH:: 1234','!OtherBot Flower Pack.rar ::INFO:: 90MB','!BookBot ../escape.pdf ::INFO:: 1KB'].join('\r\n');
 const archive=zipOf('SearchBot_results_for_flower.txt',list),sender=await fakeSender([archive]);
 const network=await fakeNetwork({onMessage:({send,nick,line})=>{assert.equal(line,'PRIVMSG #ebooks :@search flower');send(':Spammer!x@y PRIVMSG '+nick+' :\x01DCC SEND free.exe 134744072 5000 10\x01');send(dcc('SearchBot',nick,'SearchBot_results_for_flower.txt.zip',sender.port,archive.length));}});
 const fixture=await serviceFixture(network,'issue.pdf',{mode:'book',command:'!BookBot issue.pdf'});fixture.job.state='completed';fixture.jobs.save(fixture.job);
 const service=new IrcDownloads({...fixture,record:{revision:0,...fixture.settings},searchTransport:options=>searchIrc({...options,...wiring()})});
 try{
  const result=await service.search({query:' flower '});
  assert.deepEqual(result.items.map(item=>[item.server,item.filename,item.size]),[['BookBot','Flower Garden - 2026-05.pdf','42.1MB'],['OtherBot','Flower Arranging Monthly - Spring.epub','3.4MB']]);
  assert.equal(result.items[1].full,'!OtherBot abcdef123456 | Flower Arranging Monthly - Spring.epub');assert.equal(result.requiresReview,true);
  assert.equal(network.state.lines.filter(line=>line.startsWith('ISON')).length,0);
  await assert.rejects(service.search({query:'flower'}),{code:'irc_rate_limited',status:429});
  await assert.rejects(service.search({query:'bad\r\nQUIT'}),{code:'invalid_irc_search'});
 }finally{fixture.jobs.close();await network.close();await sender.close();}
});

test('search with no matches returns an empty list; corrupt or oversized result archives are refused',async()=>{
 const network=await fakeNetwork({onMessage:({send,nick})=>send(':SearchBot!s@h NOTICE '+nick+' :Sorry, your search for "zzzz" returned no matches.')});
 try{const found=await searchIrc({settings:settingsFor(network),query:'zzzz',...wiring()});assert.equal(found.empty,true);}finally{await network.close();}
 const archive=zipOf('SearchBot_results_for_x.txt','!BookBot A - B.pdf ::INFO:: 1MB');
 assert.deepEqual(openbooksResults(parseSearchResults(unpackSearchResults(archive,'r.txt.zip'))).items.map(item=>item.filename),['A - B.pdf']);
 const corrupt=Buffer.from(archive);corrupt[30+'SearchBot_results_for_x.txt'.length+3]^=0xff;
 assert.throws(()=>unpackSearchResults(corrupt,'r.txt.zip'),{code:'irc_search_archive_invalid'});
 assert.throws(()=>unpackSearchResults(archive,'r.txt.zip',{maxBytes:4}),{code:'irc_search_archive_invalid'});
 assert.throws(()=>unpackSearchResults(zipOf('payload.exe','x'),'r.txt.zip'),{code:'irc_search_archive_invalid'});
 assert.throws(()=>unpackSearchResults(Buffer.from('Rar!'),'r.txt.rar'),{code:'irc_search_archive_unsupported'});
});
