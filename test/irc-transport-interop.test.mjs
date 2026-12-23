import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {receiveIrc,ircSettings,ircRequest,parseDccOffer} from '../src/irc-transport.mjs';
const offer=(bot='BookBot',address='134744072')=>`:${bot}!b@example PRIVMSG reader :\x01DCC SEND "issue.pdf" ${address} 5000 4\x01`;
function irc(writes,{silent=false}={}){const socket=new EventEmitter(),reply=line=>queueMicrotask(()=>socket.emit('data',Buffer.from(line+'\r\n')));
 socket.setTimeout=()=>{};socket.destroy=error=>{if(socket.destroyed)return;socket.destroyed=true;if(error)socket.emit('error',error);socket.emit('close');};
 socket.write=line=>{writes.push(line);if(line.startsWith('USER '))reply(':network 001 reader :ready');if(line.startsWith('JOIN '))reply(':network 366 reader #ebooks :End');if(line.startsWith('ISON '))reply(':network 303 reader :BookBot');
  if(line.startsWith('PRIVMSG ')){if(silent)queueMicrotask(()=>socket.emit('timeout'));else reply(offer());}if(line.startsWith('PING '))reply(offer());};
 queueMicrotask(()=>socket.emit('secureConnect'));return socket;}
const receive=(settings,writes,options)=>{let data;return receiveIrc({settings,request:ircRequest({mode:'xdcc',bot:'bookbot',pack:1}),resolver:async()=>[{address:'8.8.8.8',family:4}],connectIrc:()=>irc(writes,options),
 // A sender that waits for the receiver to close first.
 connectData:()=>{data=new Readable({read(){}});data.push(Buffer.from('test'));data.write=(chunk,done)=>done?.();data.setTimeout=()=>{};return data;},onOffer:async()=>{},onChunk:async()=>{}}).then(result=>({result,data}));};

test('channel and bot case differences complete, and the transfer ends at the declared size',{timeout:5000},async()=>{
 const {result,data}=await receive(ircSettings({channel:'#EBooks'}),[]);assert.equal(result.bytes,4);assert.equal(data.destroyed,true);
});
test('a quiet IRC link is probed with PING before it is treated as dead',{timeout:5000},async()=>{
 const writes=[];const {result}=await receive(ircSettings(),writes,{silent:true});assert.equal(result.bytes,4);assert(writes.some(line=>line.startsWith('PING ')));
});
test('DCC offers still require the requested bot, a public address and a high port',()=>{
 assert.equal(parseDccOffer(offer('Mallory'),'BookBot',100),null);
 for(const address of ['2130706433','3232235777','::1','fe80::1','fc00::1','::ffff:8.8.8.8'])assert.throws(()=>parseDccOffer(offer('BookBot',address),'BookBot',100),/dcc_address_blocked/,address);
 assert.throws(()=>parseDccOffer(offer().replace(' 5000 ',' 80 '),'BookBot',100),/dcc_address_blocked/);
 assert.throws(()=>parseDccOffer(offer(),'BookBot',3),/irc_size_limit/);
});

import {mkdir,mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {IrcDownloads} from '../src/irc-downloads.mjs';
test('channel search returns reviewable requests from the result list and queues nothing',async()=>{
 const list='!BookBot Weekly - May 2026.pdf ::INFO:: 4MB\r\n';let sent;
 const service=new IrcDownloads({root:tmpdir(),jobs:{all:()=>[],save:()=>assert.fail('search must not queue')},record:{revision:0,...ircSettings({enabled:true})},searchTransport:async({query})=>{sent=query;return {empty:false,filename:'Search_results_for_weekly.txt',content:Buffer.from(list)};}});
 const found=await service.search({query:' weekly '});assert.equal(sent,'weekly');
 assert.deepEqual([found.items[0].full,found.items[0].filename,found.items[0].server,found.items[0].size],['!BookBot Weekly - May 2026.pdf','Weekly - May 2026.pdf','BookBot','4MB']);
 await assert.rejects(service.search({query:'weekly'}),{code:'irc_rate_limited'});
});
test('a retried transfer resumes its own partial file and keeps every byte',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-irc-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const settings=ircSettings({enabled:true,maxFileMiB:1,minimumFreeSpaceMiB:128}),job={id:'irc-fixture',protocol:'irc',state:'queued',filename:'issue.pdf'};
 await mkdir(path.join(root,'runtime/connection-secrets'),{recursive:true});await writeFile(path.join(root,'runtime/connection-secrets/irc-sources.json'),JSON.stringify({[job.id]:{settings,request:{mode:'xdcc',bot:'Bot',pack:1}}}));
 let attempt=0;const downloadRoot=path.join(root,'downloads');
 const service=new IrcDownloads({root,downloadRoot,jobs:{all:()=>[job],save:()=>{}},inspect:async()=>{},record:{revision:0,...settings},transport:async({onOffer,onChunk})=>{const decision=await onOffer({filename:'issue.pdf',size:4});
  if(!attempt++){await onChunk(Buffer.from('te'));throw Object.assign(Error('lost'),{code:'dcc_connection_lost'});}assert.equal(decision.resumeFrom,2);await onChunk(Buffer.from('st'));}});
 await service.run(job);assert.equal(job.state,'failed');assert.equal(job.workerError,'dcc_connection_lost');
 await service.run(job);assert.equal(job.state,'awaiting-review',job.workerError);assert.equal(await readFile(path.join(downloadRoot,job.relativePath),'utf8'),'test');
});
