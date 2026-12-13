import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile,rm,symlink,lstat} from 'node:fs/promises';
import path from 'node:path';
import {QbitClient} from '../src/clients.mjs';
import {describeTorrent,seedingGoalsMet} from '../src/qbittorrent-policy.mjs';

const enabled=process.env.MAGARR_QBIT_LIVE==='1';
function encode(value){if(Buffer.isBuffer(value))return Buffer.concat([Buffer.from(`${value.length}:`),value]);if(typeof value==='string')return encode(Buffer.from(value));if(typeof value==='number')return Buffer.from(`i${value}e`);if(Array.isArray(value))return Buffer.concat([Buffer.from('l'),...value.map(encode),Buffer.from('e')]);return Buffer.concat([Buffer.from('d'),...Object.keys(value).sort().flatMap(key=>[encode(key),encode(value[key])]),Buffer.from('e')]);}
function makeTorrent(name,bytes){const pieces=createHash('sha1').update(bytes).digest(),info={length:bytes.length,name,'piece length':16384,pieces},file=encode({info});return {file,hash:createHash('sha1').update(encode(info)).digest('hex'),name};}
async function pause(baseUrl,cookie,hash){const headers={Referer:baseUrl,Cookie:cookie};for(const route of ['torrents/stop','torrents/pause']){const response=await fetch(new URL(baseUrl+'/api/v2/'+route),{method:'POST',headers,body:new URLSearchParams({hashes:hash}),redirect:'error'});await response.body?.cancel();if(response.ok||response.status===200)return route;}throw new Error('Could not pause the test torrent');}
async function resume(baseUrl,cookie,hash){const headers={Referer:baseUrl,Cookie:cookie};for(const route of ['torrents/start','torrents/resume']){const response=await fetch(new URL(baseUrl+'/api/v2/'+route),{method:'POST',headers,body:new URLSearchParams({hashes:hash}),redirect:'error'});await response.body?.cancel();if(response.ok||response.status===200)return route;}}
async function waitFor(read,ready,label){let last;for(let i=0;i<40;i++){last=await read();if(last&&ready(last))return last;await new Promise(resolve=>setTimeout(resolve,500));}throw new Error(label+': '+(last?last.state+' progress '+last.progress:'missing'));}

test('live qBittorrent v2 WebUI places, polls, limits, maps, and removes one magazine torrent',{skip:enabled?false:'Set MAGARR_QBIT_LIVE=1 to run against a local qBittorrent'},async()=>{
 const baseUrl=process.env.MAGARR_QBIT_URL||'http://127.0.0.1:8091',username=process.env.MAGARR_QBIT_USER||'admin',password=process.env.MAGARR_QBIT_PASSWORD;
 assert.equal(typeof password,'string');
 const hostMagazines='/tmp/magarr-host-magazines',library=path.join('/tmp','magarr-live-library');
 await rm(hostMagazines,{recursive:true,force:true});await rm(library,{recursive:true,force:true});await mkdir(hostMagazines);await mkdir(library);await mkdir('/downloads/movies',{recursive:true});
 const link='/downloads/magarr';const current=await lstat(link).catch(()=>null);if(!current?.isSymbolicLink()){if(current)await rm(link,{recursive:true,force:true});await symlink(hostMagazines,link);}
 const text='Magarr live qBittorrent check\n';const bytes=Buffer.from(text),torrent=makeTorrent('magarr-live-check.txt',bytes);
 await writeFile(path.join(hostMagazines,torrent.name),bytes);
 const decoyBytes=Buffer.from('movie decoy that Magarr must not remove\n'),decoy=makeTorrent('movie-decoy.txt',decoyBytes);
 await writeFile(path.join('/downloads/movies',decoy.name),decoyBytes);
 const client=new QbitClient({baseUrl,username,password,seedRatio:null,directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:hostMagazines}]});
 const version=await client.request('app/version');
 assert.match(String(version),/^v?\d+\.\d+/);
 await client.submit(torrent.file,{hash:torrent.hash,savePath:'/downloads/magarr'});
 const seeding=await waitFor(()=>client.get(torrent.hash),row=>row.progress===1&&row.amount_left===0&&describeTorrent(row.state).seeding,'seeding');
 assert.equal(seeding.category,'magarr');assert.equal(String(seeding.tags).split(',').map(tag=>tag.trim()).includes('magarr'),true);assert.equal(seeding.save_path.replace(/\/$/,''),'/downloads/magarr');
 const mapped=client.mapSavePath(seeding.save_path);assert.equal(mapped,hostMagazines);assert.equal(await readFile(path.join(mapped,torrent.name),'utf8'),text);
 const pausedWith=await pause(baseUrl,client.cookie,torrent.hash);
 const paused=await waitFor(()=>client.get(torrent.hash),row=>describeTorrent(row.state).paused,'paused');
 assert.equal(describeTorrent(paused.state).paused,true);
 await resume(baseUrl,client.cookie,torrent.hash);
 const limited=new QbitClient({baseUrl,username,password,seedRatio:0,removeCompleted:true,directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:hostMagazines}]});
 await limited.enforceSeedPolicy(torrent.hash);
 const finished=await waitFor(()=>limited.get(torrent.hash),row=>describeTorrent(row.state).paused&&describeTorrent(row.state).seeding&&seedingGoalsMet(row),'seed goal');
 assert.equal(finished.ratio_limit,0);
 const libraryFile=path.join(library,torrent.name);await writeFile(libraryFile,await readFile(path.join(mapped,torrent.name)));
 const decoyForm=new FormData();decoyForm.set('torrents',new Blob([decoy.file],{type:'application/x-bittorrent'}),'movie.torrent');decoyForm.set('category','movies');decoyForm.set('savepath','/downloads/movies');decoyForm.set('paused','false');
 const added=await fetch(new URL(baseUrl+'/api/v2/torrents/add'),{method:'POST',headers:{Referer:baseUrl,Cookie:client.cookie},body:decoyForm,redirect:'error'});
 assert.equal(added.ok,true);await added.body?.cancel();
 await limited.removeAfterImport(torrent.hash,finished);
 await waitFor(async()=>await limited.get(torrent.hash)??{state:'gone',progress:1,amount_left:0},row=>row.state==='gone','removed');
 await assert.rejects(readFile(path.join(hostMagazines,torrent.name)));
 assert.equal(await readFile(libraryFile,'utf8'),text);
 const remaining=await limited.request('torrents/info');
 assert.equal(remaining.some(row=>row.hash===torrent.hash),false);
 assert.equal(remaining.some(row=>row.category==='movies'),true);
 assert.equal(await readFile(path.join('/downloads/movies',decoy.name),'utf8'),decoyBytes.toString());
 console.log(JSON.stringify({version,category:seeding.category,tags:seeding.tags,savePath:seeding.save_path,mappedPath:mapped,seedingState:seeding.state,pausedState:paused.state,pausedWith,seedGoalState:finished.state,ratioLimit:finished.ratio_limit,removedMagazine:true,movieTorrentKept:true,libraryCopyKept:true}));
});
