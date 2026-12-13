import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import path from 'node:path';
import {DelugeClient} from '../src/deluge-client.mjs';
import {delugeGoalsMet} from '../src/deluge-policy.mjs';

const enabled=process.env.MAGARR_DELUGE_LIVE==='1';
function encode(value){if(Buffer.isBuffer(value))return Buffer.concat([Buffer.from(`${value.length}:`),value]);if(typeof value==='string')return encode(Buffer.from(value));if(typeof value==='number')return Buffer.from(`i${value}e`);if(Array.isArray(value))return Buffer.concat([Buffer.from('l'),...value.map(encode),Buffer.from('e')]);return Buffer.concat([Buffer.from('d'),...Object.keys(value).sort().flatMap(key=>[encode(key),encode(value[key])]),Buffer.from('e')]);}
function makeTorrent(name,bytes){const pieces=createHash('sha1').update(bytes).digest(),info={length:bytes.length,name,'piece length':16384,pieces},file=encode({announce:'http://127.0.0.1:9/announce',info});return {file,hash:createHash('sha1').update(encode(info)).digest('hex'),name};}
function jsonUrl(baseUrl){const url=new URL(baseUrl);const pathname=url.pathname.replace(/\/+$/,'');if(!pathname.endsWith('/json'))url.pathname=(pathname&&pathname!=='/'?pathname:'')+'/json';return url.href;}
async function rpc(url,session,method,params){
  const headers={'Content-Type':'application/json',...(session.cookie?{Cookie:session.cookie}:{})};
  const response=await fetch(url,{method:'POST',headers,body:JSON.stringify({id:++session.n,method,params}),redirect:'error'});
  if(method==='auth.login'){const cookie=(response.headers.getSetCookie?.()||[]).map(item=>item.split(';')[0].trim()).find(item=>item.startsWith('_session_id='));if(cookie)session.cookie=cookie;}
  const payload=await response.json();
  if(!response.ok||payload.error)throw new Error(method+' failed');
  return payload.result;
}
async function prepare(url,password){
  const session={n:0,cookie:''};
  if(await rpc(url,session,'auth.login',[password])!==true)throw new Error('Deluge login failed');
  if(await rpc(url,session,'web.connected',[])!==true){
    const hosts=await rpc(url,session,'web.get_hosts',[]),id=Array.isArray(hosts?.[0])?hosts[0][0]:hosts?.[0]?.id;
    if(typeof id!=='string'||!id)throw new Error('Deluge daemon is not available');
    await rpc(url,session,'web.connect',[id]);
    if(await rpc(url,session,'web.connected',[])!==true)throw new Error('Deluge daemon is not connected');
  }
  const plugins=await rpc(url,session,'core.get_enabled_plugins',[]);
  if(!Array.isArray(plugins)||!plugins.includes('Label'))await rpc(url,session,'core.enable_plugin',['Label']);
  return session;
}
async function waitFor(read,ready,label){let last;for(let i=0;i<60;i++){last=await read();if(last&&ready(last))return last;await new Promise(resolve=>setTimeout(resolve,500));}throw new Error(label+': '+(last?last.clientState+' progress '+last.progress+' label '+last.label:'missing'));}

test('live Deluge Web UI places, polls, limits, maps, and removes one magazine torrent',{skip:enabled?false:'Set MAGARR_DELUGE_LIVE=1 to run against a local Deluge'},async()=>{
  const baseUrl=process.env.MAGARR_DELUGE_URL||'http://127.0.0.1:8112',password=process.env.MAGARR_DELUGE_PASSWORD;
  assert.equal(typeof password,'string');
  const url=jsonUrl(baseUrl);
  const remoteDir='/tmp/magarr-deluge-remote/magarr',hostMagazines='/tmp/magarr-deluge-host',movieDir='/tmp/magarr-deluge-remote/movies',library=path.join('/tmp','magarr-deluge-library');
  await rm(hostMagazines,{recursive:true,force:true});await rm('/tmp/magarr-deluge-remote',{recursive:true,force:true});await rm(library,{recursive:true,force:true});
  await mkdir(hostMagazines,{recursive:true});await mkdir('/tmp/magarr-deluge-remote',{recursive:true});await symlink(hostMagazines,remoteDir);await mkdir(movieDir,{recursive:true});await mkdir(library,{recursive:true});
  const session=await prepare(url,password);
  const text='Magarr live Deluge check\n',bytes=Buffer.from(text),torrent=makeTorrent('magarr-live-check.txt',bytes);
  await writeFile(path.join(hostMagazines,torrent.name),bytes);
  const decoyText='movie decoy that Magarr must not remove\n',decoyBytes=Buffer.from(decoyText),decoy=makeTorrent('movie-decoy.txt',decoyBytes);
  await writeFile(path.join(movieDir,decoy.name),decoyBytes);
  const client=new DelugeClient({baseUrl,password,seedRatio:null,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
  const version=await client.request('daemon.get_version');
  assert.match(String(version),/^2\./);
  await client.submit(torrent.file,{hash:torrent.hash,savePath:remoteDir});
  const seeding=await waitFor(()=>client.get(torrent.hash),row=>row.progress===1&&row.amount_left===0&&row.seeding&&!row.paused,'seeding');
  assert.equal(seeding.label,'magarr');
  assert.equal(seeding.save_path.replace(/\/$/,''),remoteDir);
  const mapped=client.mapSavePath(seeding.save_path);
  assert.equal(mapped,hostMagazines);
  assert.equal(await readFile(path.join(mapped,torrent.name),'utf8'),text);
  await rpc(url,session,'core.pause_torrent',[torrent.hash]);
  const paused=await waitFor(()=>client.get(torrent.hash),row=>row.paused&&row.seeding,'paused');
  await rpc(url,session,'core.resume_torrent',[torrent.hash]);
  const limited=new DelugeClient({baseUrl,password,seedRatio:0,removeCompleted:true,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
  await limited.enforceSeedPolicy(torrent.hash);
  const finished=await waitFor(()=>limited.get(torrent.hash),row=>row.seeding&&delugeGoalsMet(row),'seed goal');
  assert.equal(finished.stop_at_ratio,true);assert.equal(finished.stop_ratio,0);assert.equal(finished.remove_at_ratio,false);
  const libraryFile=path.join(library,torrent.name);await writeFile(libraryFile,await readFile(path.join(mapped,torrent.name)));
  const labels=await rpc(url,session,'label.get_labels',[]);
  if(!labels.includes('movies'))await rpc(url,session,'label.add',['movies']);
  const existing=await rpc(url,session,'core.get_torrents_status',[{id:[decoy.hash]},['hash','label']]);
  if(!existing?.[decoy.hash]){
    const added=await rpc(url,session,'core.add_torrent_file',['movie.torrent',decoy.file.toString('base64'),{download_location:movieDir,add_paused:false,auto_managed:false,move_completed:false,remove_at_ratio:false}]);
    assert.equal(String(added).toLowerCase(),decoy.hash);
    await rpc(url,session,'label.set_torrent',[decoy.hash,'movies']);
  }
  const decoyRow=await waitFor(async()=>{const status=await rpc(url,session,'core.get_torrent_status',[decoy.hash,['hash','label','save_path']]);return status?{...status,clientState:status.label,progress:1,label:status.label}:null;},row=>row.label==='movies','decoy');
  assert.equal(decoyRow.label==='magarr',false);
  await limited.removeAfterImport(torrent.hash,finished);
  await waitFor(async()=>await limited.get(torrent.hash)??{clientState:'gone',progress:1,amount_left:0,activity:'seeding',seeding:true},row=>row.clientState==='gone','removed');
  await assert.rejects(readFile(path.join(hostMagazines,torrent.name)));
  assert.equal(await readFile(libraryFile,'utf8'),text);
  const remaining=await rpc(url,session,'core.get_torrent_status',[decoy.hash,['hash','label']]);
  assert.equal(remaining.label,'movies');
  assert.equal(await readFile(path.join(movieDir,decoy.name),'utf8'),decoyText);
  console.log(JSON.stringify({version,label:seeding.label,downloadDir:seeding.save_path,mappedPath:mapped,seedingState:seeding.clientState,pausedState:paused.clientState,seedGoalState:finished.clientState,stopAtRatio:finished.stop_at_ratio,stopRatio:finished.stop_ratio,removeAtRatio:finished.remove_at_ratio,removedMagazine:true,movieTorrentKept:true,libraryCopyKept:true}));
});
