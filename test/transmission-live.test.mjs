import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import path from 'node:path';
import {TransmissionClient} from '../src/transmission-client.mjs';
import {transmissionGoalsMet} from '../src/transmission-policy.mjs';

const enabled=process.env.MAGARR_TRANSMISSION_LIVE==='1';
function encode(value){if(Buffer.isBuffer(value))return Buffer.concat([Buffer.from(`${value.length}:`),value]);if(typeof value==='string')return encode(Buffer.from(value));if(typeof value==='number')return Buffer.from(`i${value}e`);if(Array.isArray(value))return Buffer.concat([Buffer.from('l'),...value.map(encode),Buffer.from('e')]);return Buffer.concat([Buffer.from('d'),...Object.keys(value).sort().flatMap(key=>[encode(key),encode(value[key])]),Buffer.from('e')]);}
function makeTorrent(name,bytes){const pieces=createHash('sha1').update(bytes).digest(),info={length:bytes.length,name,'piece length':16384,pieces},file=encode({announce:'http://127.0.0.1:9/announce',info});return {file,hash:createHash('sha1').update(encode(info)).digest('hex'),name};}
async function rpc(baseUrl,username,password,session,method,args){
  const headers={'Content-Type':'application/json',Authorization:'Basic '+Buffer.from(`${username}:${password}`).toString('base64'),...(session.id?{'X-Transmission-Session-Id':session.id}:{})};
  const body=JSON.stringify({method,arguments:args});
  let response=await fetch(baseUrl,{method:'POST',headers,body,redirect:'error'});
  if(response.status===409){session.id=response.headers.get('x-transmission-session-id');await response.body?.cancel();headers['X-Transmission-Session-Id']=session.id;response=await fetch(baseUrl,{method:'POST',headers,body,redirect:'error'});}
  const payload=await response.json();if(!response.ok||payload.result!=='success')throw new Error(method+' failed');return payload.arguments||{};
}
async function waitFor(read,ready,label){let last;for(let i=0;i<40;i++){last=await read();if(last&&ready(last))return last;await new Promise(resolve=>setTimeout(resolve,500));}throw new Error(label+': '+(last?last.clientState+' progress '+last.progress:'missing'));}

test('live Transmission RPC places, polls, limits, maps, and removes one magazine torrent',{skip:enabled?false:'Set MAGARR_TRANSMISSION_LIVE=1 to run against a local Transmission'},async()=>{
  const baseUrl=process.env.MAGARR_TRANSMISSION_URL||'http://127.0.0.1:9091/transmission/rpc',username=process.env.MAGARR_TRANSMISSION_USER||'magarr',password=process.env.MAGARR_TRANSMISSION_PASSWORD;
  assert.equal(typeof password,'string');
  const remoteDir='/tmp/magarr-transmission-remote/magarr',hostMagazines='/tmp/magarr-transmission-host',movieDir='/tmp/magarr-transmission-remote/movies',library=path.join('/tmp','magarr-transmission-library');
  await rm(hostMagazines,{recursive:true,force:true});await rm('/tmp/magarr-transmission-remote',{recursive:true,force:true});await rm(library,{recursive:true,force:true});
  await mkdir(hostMagazines,{recursive:true});await mkdir('/tmp/magarr-transmission-remote',{recursive:true});await symlink(hostMagazines,remoteDir);await mkdir(movieDir,{recursive:true});await mkdir(library,{recursive:true});
  const text='Magarr live Transmission check\n',bytes=Buffer.from(text),torrent=makeTorrent('magarr-live-check.txt',bytes);
  await writeFile(path.join(hostMagazines,torrent.name),bytes);
  const decoyText='movie decoy that Magarr must not remove\n',decoyBytes=Buffer.from(decoyText),decoy=makeTorrent('movie-decoy.txt',decoyBytes);
  await writeFile(path.join(movieDir,decoy.name),decoyBytes);
  const client=new TransmissionClient({baseUrl,username,password,seedRatio:null,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
  const session=await client.request('session-get');
  assert.match(String(session.version),/^4\./);
  await client.submit(torrent.file,{hash:torrent.hash,savePath:remoteDir});
  const seeding=await waitFor(()=>client.get(torrent.hash),row=>row.progress===1&&row.amount_left===0&&row.seeding,'seeding');
  assert.equal(seeding.labels.includes('magarr'),true);
  assert.equal(seeding.save_path.replace(/\/$/,''),remoteDir);
  const mapped=client.mapSavePath(seeding.save_path);
  assert.equal(mapped,hostMagazines);
  assert.equal(await readFile(path.join(mapped,torrent.name),'utf8'),text);
  const sessionId={id:client.sessionId};
  await rpc(client.rpcUrl,username,password,sessionId,'torrent-stop',{ids:[torrent.hash]});
  const paused=await waitFor(()=>client.get(torrent.hash),row=>row.paused&&row.seeding,'paused');
  await rpc(client.rpcUrl,username,password,sessionId,'torrent-start',{ids:[torrent.hash]});
  const limited=new TransmissionClient({baseUrl,username,password,seedRatio:0,removeCompleted:true,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
  await limited.enforceSeedPolicy(torrent.hash);
  const finished=await waitFor(()=>limited.get(torrent.hash),row=>row.seeding&&transmissionGoalsMet(row),'seed goal');
  assert.equal(finished.seedRatioMode,1);assert.equal(finished.seedRatioLimit,0);
  const libraryFile=path.join(library,torrent.name);await writeFile(libraryFile,await readFile(path.join(mapped,torrent.name)));
  await rpc(client.rpcUrl,username,password,sessionId,'torrent-add',{metainfo:decoy.file.toString('base64'),'download-dir':movieDir,labels:['movies'],paused:false});
  const decoyRow=await waitFor(async()=>{const rows=await rpc(client.rpcUrl,username,password,sessionId,'torrent-get',{ids:[decoy.hash],fields:['hashString','labels','downloadDir']});return rows.torrents?.[0];},row=>row.labels?.includes('movies'),'decoy');
  assert.equal(decoyRow.labels.includes('magarr'),false);
  await limited.removeAfterImport(torrent.hash,finished);
  await waitFor(async()=>await limited.get(torrent.hash)??{clientState:'gone',progress:1,amount_left:0,activity:'seeding',seeding:true},row=>row.clientState==='gone','removed');
  await assert.rejects(readFile(path.join(hostMagazines,torrent.name)));
  assert.equal(await readFile(libraryFile,'utf8'),text);
  const remaining=await rpc(client.rpcUrl,username,password,sessionId,'torrent-get',{ids:[decoy.hash],fields:['hashString','labels']});
  assert.equal(remaining.torrents.some(row=>row.hashString===decoy.hash&&row.labels.includes('movies')),true);
  assert.equal(await readFile(path.join(movieDir,decoy.name),'utf8'),decoyText);
  console.log(JSON.stringify({version:session.version,rpcVersion:session['rpc-version'],label:seeding.labels,downloadDir:seeding.save_path,mappedPath:mapped,seedingState:seeding.clientState,pausedState:paused.clientState,seedGoalState:finished.clientState,seedRatioMode:finished.seedRatioMode,seedRatioLimit:finished.seedRatioLimit,removedMagazine:true,movieTorrentKept:true,libraryCopyKept:true}));
});
