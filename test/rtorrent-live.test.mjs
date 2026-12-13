import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import path from 'node:path';
import {RtorrentClient} from '../src/rtorrent-client.mjs';
import {decodeXmlRpc,encodeXmlRpc} from '../src/rtorrent-xmlrpc.mjs';
import {rtorrentGoalsMet} from '../src/rtorrent-policy.mjs';

const enabled=process.env.MAGARR_RTORRENT_LIVE==='1';
function encode(value){if(Buffer.isBuffer(value))return Buffer.concat([Buffer.from(`${value.length}:`),value]);if(typeof value==='string')return encode(Buffer.from(value));if(typeof value==='number')return Buffer.from(`i${value}e`);if(Array.isArray(value))return Buffer.concat([Buffer.from('l'),...value.map(encode),Buffer.from('e')]);return Buffer.concat([Buffer.from('d'),...Object.keys(value).sort().flatMap(key=>[encode(key),encode(value[key])]),Buffer.from('e')]);}
function makeTorrent(name,bytes){const pieces=createHash('sha1').update(bytes).digest(),info={length:bytes.length,name,'piece length':16384,pieces},file=encode({announce:'http://127.0.0.1:9/announce',info});return {file,hash:createHash('sha1').update(encode(info)).digest('hex'),name};}
async function rpc(url,username,password,method,params){
  const headers={'Content-Type':'text/xml',...(username?{Authorization:'Basic '+Buffer.from(`${username}:${password}`).toString('base64')}:{})};
  const response=await fetch(url,{method:'POST',headers,body:encodeXmlRpc(method,params),redirect:'error'});
  const text=await response.text();
  if(!response.ok)throw new Error(method+' HTTP '+response.status);
  return decodeXmlRpc(text);
}
async function waitFor(read,ready,label){let last;for(let i=0;i<60;i++){last=await read();if(last&&ready(last))return last;await new Promise(resolve=>setTimeout(resolve,500));}throw new Error(label+': '+(last?last.clientState+' progress '+last.progress+' label '+last.label:'missing'));}

test('live rTorrent XML-RPC places, polls, limits, maps, and removes one magazine torrent',{skip:enabled?false:'Set MAGARR_RTORRENT_LIVE=1 to run against a local rTorrent'},async()=>{
  const baseUrl=process.env.MAGARR_RTORRENT_URL||'http://127.0.0.1:18080/RPC2',username=process.env.MAGARR_RTORRENT_USER||'',password=process.env.MAGARR_RTORRENT_PASSWORD||'';
  const remoteDir='/tmp/magarr-rtorrent-remote/magarr',hostMagazines='/tmp/magarr-rtorrent-host',movieDir='/tmp/magarr-rtorrent-remote/movies',library=path.join('/tmp','magarr-rtorrent-library');
  await rm(hostMagazines,{recursive:true,force:true});await rm('/tmp/magarr-rtorrent-remote',{recursive:true,force:true});await rm(library,{recursive:true,force:true});
  await mkdir(hostMagazines,{recursive:true});await mkdir('/tmp/magarr-rtorrent-remote',{recursive:true});await symlink(hostMagazines,remoteDir);await mkdir(movieDir,{recursive:true});await mkdir(library,{recursive:true});
  const text='Magarr live rTorrent check\n',bytes=Buffer.from(text),torrent=makeTorrent('magarr-live-check.txt',bytes);
  await writeFile(path.join(hostMagazines,torrent.name),bytes);
  const decoyText='movie decoy that Magarr must not remove\n',decoyBytes=Buffer.from(decoyText),decoy=makeTorrent('movie-decoy.txt',decoyBytes);
  await writeFile(path.join(movieDir,decoy.name),decoyBytes);
  const client=new RtorrentClient({baseUrl,username,password,seedRatio:null,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
  const version=await client.request('system.client_version');
  assert.match(String(version),/^(?:0\.(?:9\.[7-9]|[1-9]\d+)|[1-9])/);
  await client.submit(torrent.file,{hash:torrent.hash,savePath:remoteDir});
  const seeding=await waitFor(()=>client.get(torrent.hash),row=>row.progress===1&&row.amount_left===0&&row.seeding&&!row.paused,'seeding');
  assert.equal(seeding.label,'magarr');
  assert.equal(seeding.save_path.replace(/\/$/,''),remoteDir);
  const mapped=client.mapSavePath(seeding.save_path);
  assert.equal(mapped,hostMagazines);
  assert.equal(await readFile(path.join(mapped,torrent.name),'utf8'),text);
  await rpc(client.rpcUrl,username,password,'d.stop',[torrent.hash]);
  const paused=await waitFor(()=>client.get(torrent.hash),row=>row.paused&&row.seeding,'paused');
  await rpc(client.rpcUrl,username,password,'d.start',[torrent.hash]);
  const limited=new RtorrentClient({baseUrl,username,password,seedRatio:0,removeCompleted:true,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
  await limited.enforceSeedPolicy(torrent.hash);
  const finished=await waitFor(()=>limited.get(torrent.hash),row=>row.seeding&&rtorrentGoalsMet(row),'seed goal');
  assert.equal(finished.magarrRatio,'0');assert.equal(finished.magarrMinutes,'');
  const libraryFile=path.join(library,torrent.name);await writeFile(libraryFile,await readFile(path.join(mapped,torrent.name)));
  await rpc(client.rpcUrl,username,password,'load.raw_start',['',decoy.file,`d.directory.set=${movieDir}`,'d.custom1.set=movies']);
  const decoyRow=await waitFor(()=>limited.get(decoy.hash),row=>row.label==='movies','decoy');
  assert.equal(decoyRow.label==='magarr',false);
  await assert.rejects(limited.removeAfterImport(decoy.hash,decoyRow),/not allowed/);
  await limited.removeAfterImport(torrent.hash,finished);
  await waitFor(async()=>await limited.get(torrent.hash)??{clientState:'gone',progress:1,amount_left:0,activity:'seeding',seeding:true,label:'magarr'},row=>row.clientState==='gone','removed');
  await assert.rejects(readFile(path.join(hostMagazines,torrent.name)));
  assert.equal(await readFile(libraryFile,'utf8'),text);
  const remaining=await rpc(client.rpcUrl,username,password,'d.custom1',[decoy.hash]);
  assert.equal(remaining,'movies');
  assert.equal(await readFile(path.join(movieDir,decoy.name),'utf8'),decoyText);
  console.log(JSON.stringify({version,label:seeding.label,downloadDir:seeding.save_path,mappedPath:mapped,seedingState:seeding.clientState,pausedState:paused.clientState,seedGoalState:finished.clientState,magarrRatio:finished.magarrRatio,magarrMinutes:finished.magarrMinutes,removedMagazine:true,movieTorrentKept:true,libraryCopyKept:true}));
});
