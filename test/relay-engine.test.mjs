// The Relay engine against a fake IRC server and a fake XDCC bot, all on loopback. No real network is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createHash,randomBytes} from 'node:crypto';
import {Store} from '../src/relay/store.mjs';
import {Engine} from '../src/relay/engine.mjs';
import {networkInput} from '../src/relay/validation.mjs';
import {listenDcc} from '../src/relay/dcc-listener.mjs';
import {DccSettings,dccDefaults} from '../src/relay/dcc-settings.mjs';

const payload=randomBytes(200000),filename='Flower.2025-03.pdf',loopback=2130706433;
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address().port)));

// A one-network IRC server with one bot. `bot(text,say)` decides what the bot answers to each private message.
async function fixture(t,bot,options={}){
 const directory=await mkdtemp(path.join(tmpdir(),'magarr-relay-engine-')),sockets=new Set(),seen=[],said=[];
 const irc=net.createServer(socket=>{
  sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
  let buffer='',nick='';const send=line=>socket.write(line+'\r\n'),say=(text,kind='PRIVMSG')=>send(`:xdccbot!bot@bot.users.test ${kind} ${nick} :${text}`);
  socket.on('data',chunk=>{buffer+=chunk;let end;while((end=buffer.indexOf('\n'))>=0){
   const line=buffer.slice(0,end).trim();buffer=buffer.slice(end+1);const [command,target]=line.split(' ');
   if(command==='NICK'){nick=target;send(`:irc.test 001 ${nick} :Welcome`);}
   else if(command==='PING')send('PONG '+line.slice(5));
   else if(command==='JOIN')send(`:${nick}!reader@reader.test JOIN ${target}`);
   else if(command==='PRIVMSG'&&target==='xdccbot'){const text=line.slice(line.indexOf(':')+1).replaceAll('\u0001','');seen.push(text);bot(text,say);}
   else if(command==='PRIVMSG'&&target.startsWith('#')){const text=line.slice(line.indexOf(':')+1);said.push({channel:target,text,at:Date.now()});bot(text,say,target);}
  }});
 });
 const store=new Store(directory),network=store.saveNetwork(networkInput({name:'Test',host:'127.0.0.1',port:await listen(irc),nick:'reader',tls:false,channels:['#magazines']}));
 const engine=new Engine(store,{allowPrivateDcc:true,retryDelay:20,botCooldown:10,requestTimeout:3000,resumeTimeout:250,connectionTimeout:5000,lookup:async()=>[],...options});
 t.after(async()=>{await engine.close();store.close();for(const socket of sockets)socket.destroy();await new Promise(resolve=>irc.close(resolve));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const settled=async id=>{for(let i=0;i<400;i++){const job=store.job(id);if(['completed','failed'].includes(job.state))return job;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('job did not settle: '+JSON.stringify(store.job(id)));};
 return {engine,store,network,seen,said,settled,folder:id=>path.join(store.downloadDir,id)};
}
// The bot's side of an active DCC SEND: it listens, and sends the file from `from()` when the downloader connects.
async function sender(t,from=()=>0,bytes=payload){
 const connections=[],server=net.createServer(socket=>{connections.push(socket.remoteAddress);socket.on('error',()=>{});socket.on('data',()=>{});socket.write(bytes.subarray(from()));});
 const port=await listen(server);t.after(()=>new Promise(resolve=>{server.close(resolve);}));
 return {port,connections};
}
const offer=(port,size=payload.length,token='')=>`\u0001DCC SEND ${filename} ${loopback} ${port} ${size}${token}\u0001`;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('an active DCC SEND is received, verified and kept under its offered name',async t=>{
 const dcc=await sender(t),f=await fixture(t,(text,say)=>{if(text==='XDCC SEND #7')say(offer(dcc.port));});
 const job=await f.settled(f.engine.enqueue({networkId:f.network.id,bot:'xdccbot',pack:7,filename}).id);
 assert.equal(job.state,'completed',job.error||'');assert.equal(job.sha256,sha(payload));assert.equal(job.dccMode,'active plain');
 assert.deepEqual(fs.readFileSync(path.join(f.folder(job.id),filename)),payload);assert.deepEqual(f.seen,['XDCC SEND #7']);
});

test('a partial file is resumed when the bot confirms DCC RESUME',async t=>{
 let position=0;const dcc=await sender(t,()=>position);
 const f=await fixture(t,(text,say)=>{if(text.startsWith('XDCC SEND'))say(offer(dcc.port));const resume=text.match(/^DCC RESUME (\S+) (\d+) (\d+)$/);if(resume){position=Number(resume[3]);say(`\u0001DCC ACCEPT ${resume[1]} ${resume[2]} ${resume[3]}\u0001`);}});
 const queued=f.engine.enqueue({networkId:f.network.id,bot:'xdccbot',pack:1,filename});
 fs.mkdirSync(f.folder(queued.id),{recursive:true});fs.writeFileSync(path.join(f.folder(queued.id),'payload.part'),payload.subarray(0,50000));
 const job=await f.settled(queued.id);
 assert.equal(job.state,'completed',job.error||'');assert.equal(position,50000);assert.equal(job.resumeCount,1);assert.equal(job.sha256,sha(payload));
});

test('a bot that ignores DCC RESUME is downloaded from zero, and the old partial stays until the new copy is verified',async t=>{
 const dcc=await sender(t),f=await fixture(t,(text,say)=>{if(text.startsWith('XDCC SEND'))say(offer(dcc.port));});
 const queued=f.engine.enqueue({networkId:f.network.id,bot:'xdccbot',pack:1,filename}),partial=path.join(f.folder(queued.id),'payload.part');
 fs.mkdirSync(f.folder(queued.id),{recursive:true});fs.writeFileSync(partial,Buffer.alloc(50000,1));
 let keptAtVerification=null;const complete=f.engine.complete.bind(f.engine);f.engine.complete=async(j,file)=>{keptAtVerification=fs.existsSync(partial)&&file!==partial;return complete(j,file);};
 const job=await f.settled(queued.id);
 assert.equal(job.state,'completed',job.error||'');assert.equal(job.attempts,1,'the same offer is used; the pack is not requested again');
 assert.equal(job.resumeUnsupported,true);assert.equal(job.sha256,sha(payload));assert.equal(keptAtVerification,true);
 assert.deepEqual(fs.readFileSync(path.join(f.folder(job.id),filename)),payload);
 assert.deepEqual(fs.readdirSync(f.folder(job.id)),[filename],'the superseded partial is removed only after verification');
 assert.equal(f.seen.filter(text=>text.startsWith('DCC RESUME')).length,1);
});

test('a refused pack fails at once with the bot\'s reason',async t=>{
 const f=await fixture(t,(text,say)=>{if(text.startsWith('XDCC SEND'))say('** Invalid Pack Number, Try Again','NOTICE');});
 const job=await f.settled(f.engine.enqueue({networkId:f.network.id,bot:'xdccbot',pack:999,filename}).id);
 assert.equal(job.state,'failed');assert.match(job.error,/^Bot refused the pack: /);assert.equal(job.attempts,1);
});

test('an offer larger than the job allows, or under another name, is refused before any connection',async t=>{
 const dcc=await sender(t),f=await fixture(t,(text,say)=>{if(text.startsWith('XDCC SEND'))say(offer(dcc.port));});
 // The other name is tried first: the engine deliberately ignores a late offer that matches a recently failed request.
 const renamed=await f.settled(f.engine.enqueue({networkId:f.network.id,bot:'xdccbot',pack:2,filename:'Other.pdf'}).id);
 assert.equal(renamed.state,'failed');assert.match(renamed.error,/^Offered filename does not match the request/);
 const large=await f.settled(f.engine.enqueue({networkId:f.network.id,bot:'xdccbot',pack:1,filename,maxBytes:1000}).id);
 assert.equal(large.state,'failed');assert.equal(large.error,'Offered file exceeds job size policy');
 assert.deepEqual(dcc.connections,[]);assert.equal(fs.existsSync(path.join(f.folder(large.id),'payload.part')),false);
});

test('a passive DCC listener refuses a connection from an unexpected address and still accepts the bot',async t=>{
 const probe=net.createServer(),free=await listen(probe);await new Promise(resolve=>probe.close(resolve));
 const refused=[];let delivered;
 const f=await fixture(t,(text,say)=>{
  if(text.startsWith('XDCC SEND'))return say(offer(0,payload.length,' 42'));
  const reply=text.match(/^DCC SEND \S+ \d+ (\d+) \d+ 42$/);if(!reply)return;
  // A stranger reaches the port first, then the bot connects from the address in its offer.
  const stranger=net.connect({host:'127.0.0.1',port:Number(reply[1]),localAddress:'127.0.0.2'});stranger.on('error',()=>{});
  stranger.on('connect',()=>stranger.write(Buffer.alloc(1000,9)));
  stranger.on('close',()=>{refused.push('closed');const real=net.connect({host:'127.0.0.1',port:Number(reply[1]),localAddress:'127.0.0.1'});real.on('error',()=>{});real.on('data',()=>{});real.on('connect',()=>{delivered=true;real.write(payload);});});
 });
 f.engine.dcc.configure({passiveEnabled:true,publicAddress:'127.0.0.1',bindAddress:'127.0.0.1',portStart:Math.max(free,1024),portEnd:Math.min(Math.max(free,1024)+5,65535),connectionTimeout:5});
 const job=await f.settled(f.engine.enqueue({networkId:f.network.id,bot:'xdccbot',pack:1,filename}).id);
 assert.equal(job.state,'completed',job.error||'');assert.equal(job.dccMode,'passive plain');assert.equal(job.dccPeerAddress,'127.0.0.1');
 assert.equal(job.dccRefusedPeers,1);assert.deepEqual(refused,['closed']);assert.equal(delivered,true);assert.equal(job.sha256,sha(payload));
});

test('a passive listener needs a known bot address, and passive DCC is off and not on every interface by default',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'magarr-relay-dcc-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const settings=new DccSettings(directory);
 assert.equal(dccDefaults.passiveEnabled,false);assert.notEqual(dccDefaults.bindAddress,'0.0.0.0');
 await assert.rejects(listenDcc({settings,secure:false,signal:new AbortController().signal,allowed:[],onSocket(){},onError(){}}),/needs the bot address/);
 assert.throws(()=>settings.configure({passiveEnabled:true,publicAddress:'8.8.8.8'}),/listen address/);
 assert.equal(settings.configure({passiveEnabled:true,publicAddress:'8.8.8.8',bindAddress:'192.168.1.20'}).passiveEnabled,true);
});

// Channel triggers: "!bot filename" said in a configured channel, answered with an ordinary DCC offer.
const wanted='Flower 2025-03.pdf',trigger={channel:'#magazines',text:'!xdccbot '+wanted};

test('a channel trigger is said in its configured channel, and the offer goes through the usual checks',async t=>{
 const dcc=await sender(t),f=await fixture(t,(text,say,channel)=>{if(channel&&text.startsWith('!xdccbot '))say(`\u0001DCC SEND ${text.slice(9).replaceAll(' ','_')} ${loopback} ${dcc.port} ${payload.length}\u0001`);},{triggerInterval:400});
 const first=f.engine.enqueue({networkId:f.network.id,trigger,filename:wanted}),second=f.engine.enqueue({networkId:f.network.id,trigger:{channel:'#MAGAZINES',text:'!xdccbot Second 2025-04.pdf'},filename:'Second 2025-04.pdf'});
 assert.equal(first.bot,'xdccbot');assert.equal(first.pack,null);
 const job=await f.settled(first.id),later=await f.settled(second.id);
 assert.equal(job.state,'completed',job.error||'');assert.equal(job.filename,wanted);assert.equal(job.sha256,sha(payload));
 assert.deepEqual(fs.readFileSync(path.join(f.folder(job.id),wanted)),payload);
 assert.equal(later.state,'completed',later.error||'');
 assert.deepEqual(f.said.map(line=>[line.channel,line.text]),[['#magazines',trigger.text],['#magazines','!xdccbot Second 2025-04.pdf']]);
 assert(f.said[1].at-f.said[0].at>=350,'the second request to the same channel waits for the interval');
 assert.deepEqual(f.seen,[],'no XDCC command is sent to a trigger bot');
});

test('a trigger is refused for a channel that is not configured, with a pack number, or for another bot',async t=>{
 const f=await fixture(t,()=>{});
 for(const input of [{trigger:{channel:'#elsewhere',text:trigger.text},filename:wanted},{trigger,pack:3,filename:wanted},{trigger,bot:'someoneelse',filename:wanted},{trigger},{trigger:{channel:'#magazines',text:'hello everyone'},filename:wanted}])
  assert.throws(()=>f.engine.enqueue({networkId:f.network.id,...input}),{status:400},JSON.stringify(input));
 assert.deepEqual(f.said,[]);assert.equal(f.store.jobs().length,0);
});

test('a trigger answered with a different file is refused, and no offer at all fails once without repeating the request',async t=>{
 const dcc=await sender(t),f=await fixture(t,(text,say,channel)=>{if(channel&&text===trigger.text)say(`\u0001DCC SEND Other.pdf ${loopback} ${dcc.port} ${payload.length}\u0001`);},{triggerInterval:10,requestTimeout:400});
 const wrong=await f.settled(f.engine.enqueue({networkId:f.network.id,trigger,filename:wanted}).id);
 assert.equal(wrong.state,'failed');assert.match(wrong.error,/^Offered filename does not match the request/);assert.deepEqual(dcc.connections,[]);
 const silent=await f.settled(f.engine.enqueue({networkId:f.network.id,trigger:{channel:'#magazines',text:'!xdccbot Silent 2025-05.pdf'},filename:'Silent 2025-05.pdf'}).id);
 assert.equal(silent.state,'failed');assert.equal(silent.error,'The bot sent no DCC offer after the channel request');assert.equal(silent.attempts,1);
 assert.equal(f.said.filter(line=>line.text.includes('Silent')).length,1);assert.deepEqual(f.seen,[]);
});
