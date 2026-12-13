import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {FloodClient} from '../src/flood-client.mjs';
import {floodGoalsMet} from '../src/flood-policy.mjs';

const enabled=process.env.MAGARR_FLOOD_LIVE==='1';
function encode(value){if(Buffer.isBuffer(value))return Buffer.concat([Buffer.from(`${value.length}:`),value]);if(typeof value==='string')return encode(Buffer.from(value));if(typeof value==='number')return Buffer.from(`i${value}e`);if(Array.isArray(value))return Buffer.concat([Buffer.from('l'),...value.map(encode),Buffer.from('e')]);return Buffer.concat([Buffer.from('d'),...Object.keys(value).sort().flatMap(key=>[encode(key),encode(value[key])]),Buffer.from('e')]);}
function makeTorrent(name,bytes){const pieces=createHash('sha1').update(bytes).digest(),info={length:bytes.length,name,'piece length':16384,pieces},file=encode({announce:'http://127.0.0.1:9/announce',info});return {file,hash:createHash('sha1').update(encode(info)).digest('hex'),name};}
async function waitFor(read,ready,label){let last;for(let i=0;i<60;i++){last=await read();if(last&&ready(last))return last;await new Promise(resolve=>setTimeout(resolve,500));}throw new Error(label+': '+(last?`${last.clientState} progress ${last.progress} dir ${last.save_path} tags ${(last.tags||[]).join(',')}`:'missing'));}
async function flood(baseUrl,username,password,route,method,body,cookie){
  const response=await fetch(new URL('/api/'+route,baseUrl),{method,headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined,redirect:'error'});
  const text=await response.text();
  if(!response.ok)throw new Error(route+' HTTP '+response.status+' '+text.slice(0,200));
  return {json:text?JSON.parse(text):null,cookie:response.headers.getSetCookie?.()?.find(item=>item.startsWith('jwt='))?.split(';')[0]||cookie};
}

test('live Flood places a torrent, reports seeding, maps the directory, and removes one magazine download',{skip:enabled?false:'Set MAGARR_FLOOD_LIVE=1 to run against a local Flood'},async()=>{
  const baseUrl=process.env.MAGARR_FLOOD_URL||'http://127.0.0.1:3000',username=process.env.MAGARR_FLOOD_USER||'magarr',password=process.env.MAGARR_FLOOD_PASSWORD||'magarr-flood-secret';
  const remoteDir='/tmp/magarr-flood-remote/magarr',hostMagazines='/tmp/magarr-flood-host',movieDir='/tmp/magarr-flood-remote/movies',library=path.join('/tmp','magarr-flood-library');
  await rm(hostMagazines,{recursive:true,force:true});await rm('/tmp/magarr-flood-remote',{recursive:true,force:true});await rm(library,{recursive:true,force:true});
  await mkdir(hostMagazines,{recursive:true});await mkdir('/tmp/magarr-flood-remote',{recursive:true});await mkdir(movieDir,{recursive:true});await mkdir(library,{recursive:true});
  const linked=remoteDir;await rm(linked,{force:true});
  const {symlink}=await import('node:fs/promises');await symlink(hostMagazines,remoteDir);
  const text='Magarr live Flood check\n',bytes=Buffer.from(text),torrent=makeTorrent('magarr-live-check.txt',bytes);
  await writeFile(path.join(hostMagazines,torrent.name),bytes);
  const decoyText='movie decoy that Magarr must not remove\n',decoyBytes=Buffer.from(decoyText),decoy=makeTorrent('movie-decoy.txt',decoyBytes);
  await writeFile(path.join(movieDir,decoy.name),decoyBytes);
  const client=new FloodClient({baseUrl,username,password,seedRatio:null,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
  const connected=await client.request('client/connection-test');
  assert.equal(connected.isConnected,true);
  assert.ok(['qBittorrent','rTorrent','Transmission','Deluge','Neptune'].includes(client.backend));
  await client.submit(torrent.file,{hash:torrent.hash,savePath:remoteDir});
  const seeding=await waitFor(()=>client.get(torrent.hash),row=>row.progress===1&&row.amount_left===0&&row.seeding&&!row.paused&&(!client.tagsSupported||row.label==='magarr'),'seeding');
  assert.equal(seeding.save_path.replace(/\/$/,''),remoteDir);
  assert.equal(seeding.magarrRatio,null);assert.equal(seeding.magarrMinutes,null);
  if(client.tagsSupported)assert.equal(seeding.label,'magarr');
  const mapped=client.mapSavePath(seeding.save_path);
  assert.equal(mapped,hostMagazines);
  assert.equal(await readFile(path.join(mapped,torrent.name),'utf8'),text);
  let session=await flood(baseUrl,username,password,'auth/authenticate','POST',{username,password});
  await flood(baseUrl,username,password,'torrents/stop','POST',{hashes:[torrent.hash.toUpperCase()]},session.cookie);
  const paused=await waitFor(()=>client.get(torrent.hash),row=>row.paused&&row.seeding,'paused');
  assert.equal(paused.activity,'paused');
  await flood(baseUrl,username,password,'torrents/start','POST',{hashes:[torrent.hash.toUpperCase()]},session.cookie);
  const limited=new FloodClient({baseUrl,username,password,seedRatio:0,removeCompleted:true,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
  await limited.enforceSeedPolicy(torrent.hash);
  const finished=await waitFor(()=>limited.get(torrent.hash),row=>floodGoalsMet(row)&&row.seeding&&!row.paused,'seed goal');
  if(client.tagsSupported)assert.equal(finished.magarrRatio,0);
  let magazineCategory;
  if(process.env.MAGARR_QBIT_URL){
    const login=await fetch(new URL('/api/v2/auth/login',process.env.MAGARR_QBIT_URL),{method:'POST',headers:{Referer:process.env.MAGARR_QBIT_URL},body:new URLSearchParams({username:process.env.MAGARR_QBIT_USER||'admin',password:process.env.MAGARR_QBIT_PASSWORD||'adminadmin'})});
    const qbitCookie=(login.headers.getSetCookie?.()||[]).map(item=>item.split(';')[0]).find(Boolean);
    const info=await fetch(new URL('/api/v2/torrents/info?hashes='+torrent.hash,process.env.MAGARR_QBIT_URL),{headers:{Cookie:qbitCookie,Referer:process.env.MAGARR_QBIT_URL}});
    const rows=await info.json();
    magazineCategory=rows[0]?.category;
    assert.equal(rows[0].category,'');
    assert.match(rows[0].tags,/(^|,)magarr(,|$)/);
    assert.equal(rows[0].save_path.replace(/\/$/,''),remoteDir);
  }
  const libraryFile=path.join(library,torrent.name);await writeFile(libraryFile,await readFile(path.join(mapped,torrent.name)));
  session=await flood(baseUrl,username,password,'auth/authenticate','POST',{username,password});
  const added=await flood(baseUrl,username,password,'torrents/add-files','POST',{files:[decoy.file.toString('base64')],destination:movieDir,tags:client.tagsSupported?['movies']:[],isBasePath:false,isCompleted:false,isSequential:false,isInitialSeeding:false,start:true},session.cookie);
  assert.ok(added.json.map(item=>item.toLowerCase()).includes(decoy.hash));
  const decoyRow=await waitFor(()=>limited.get(decoy.hash),row=>row.progress===1&&row.save_path.replace(/\/$/,'')===movieDir,'decoy');
  if(client.tagsSupported)assert.equal(decoyRow.label,'');
  await assert.rejects(limited.removeAfterImport(decoy.hash,decoyRow),/not allowed/);
  await limited.removeAfterImport(torrent.hash,finished);
  await waitFor(async()=>await limited.get(torrent.hash)??{clientState:'gone',progress:1,amount_left:0,activity:'seeding',seeding:true,hash:torrent.hash,save_path:remoteDir,tagsSupported:client.tagsSupported,label:'magarr',magarrRatio:0},row=>row.clientState==='gone','removed');
  await assert.rejects(readFile(path.join(hostMagazines,torrent.name)));
  assert.equal(await readFile(libraryFile,'utf8'),text);
  const remaining=await limited.get(decoy.hash);
  assert.equal(remaining.save_path.replace(/\/$/,''),movieDir);
  assert.equal(await readFile(path.join(movieDir,decoy.name),'utf8'),decoyText);
  if(process.env.MAGARR_QBIT_URL){
    const login=await fetch(new URL('/api/v2/auth/login',process.env.MAGARR_QBIT_URL),{method:'POST',headers:{Referer:process.env.MAGARR_QBIT_URL},body:new URLSearchParams({username:process.env.MAGARR_QBIT_USER||'admin',password:process.env.MAGARR_QBIT_PASSWORD||'adminadmin'})});
    const cookie=(login.headers.getSetCookie?.()||[]).map(item=>item.split(';')[0]).find(Boolean);
    const info=await fetch(new URL('/api/v2/torrents/info?hashes='+decoy.hash,process.env.MAGARR_QBIT_URL),{headers:{Cookie:cookie,Referer:process.env.MAGARR_QBIT_URL}});
    const rows=await info.json();
    assert.equal(rows[0].category,'');
    assert.equal(rows[0].tags.includes('magarr'),false);
    assert.match(rows[0].tags,/movies/);
    const magazine=await fetch(new URL('/api/v2/torrents/info?hashes='+torrent.hash,process.env.MAGARR_QBIT_URL),{headers:{Cookie:cookie,Referer:process.env.MAGARR_QBIT_URL}});
    assert.deepEqual(await magazine.json(),[]);
  }
  console.log(JSON.stringify({backend:client.backend,tagsSupported:client.tagsSupported,paused:paused.activity,magazineCategory:magazineCategory??null,removed:torrent.hash,decoyKept:remaining.hash}));
});
