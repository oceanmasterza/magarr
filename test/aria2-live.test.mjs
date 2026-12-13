import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {Aria2Client} from '../src/aria2-client.mjs';
import {aria2GoalsMet} from '../src/aria2-policy.mjs';

const enabled=process.env.MAGARR_ARIA2_LIVE==='1';
function encode(value){if(Buffer.isBuffer(value))return Buffer.concat([Buffer.from(`${value.length}:`),value]);if(typeof value==='string')return encode(Buffer.from(value));if(typeof value==='number')return Buffer.from(`i${value}e`);if(Array.isArray(value))return Buffer.concat([Buffer.from('l'),...value.map(encode),Buffer.from('e')]);return Buffer.concat([Buffer.from('d'),...Object.keys(value).sort().flatMap(key=>[encode(key),encode(value[key])]),Buffer.from('e')]);}
function makeTorrent(name,bytes){const pieces=createHash('sha1').update(bytes).digest(),info={length:bytes.length,name,'piece length':16384,pieces},file=encode({announce:'http://127.0.0.1:9/announce',info});return {file,hash:createHash('sha1').update(encode(info)).digest('hex'),name};}
async function rpc(url,secret,method,params){
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:'live',method,params:secret?[`token:${secret}`,...params]:params}),redirect:'error'});
  const payload=await response.json();
  const detail=String(payload.error?.message||response.status);if(!response.ok||payload.error)throw new Error(method+' '+(secret?detail.replaceAll(secret,''):detail));
  return payload.result;
}
async function waitFor(read,ready,label){let last;for(let i=0;i<60;i++){last=await read();if(last&&ready(last))return last;await new Promise(resolve=>setTimeout(resolve,500));}throw new Error(label+': '+(last?`${last.clientState} progress ${last.progress} dir ${last.save_path} status ${last.status}`:'missing'));}

test('live Aria2 JSON-RPC places torrents and HTTP downloads, polls seeding, maps paths, and removes one magazine download',{skip:enabled?false:'Set MAGARR_ARIA2_LIVE=1 to run against a local Aria2'},async()=>{
  const baseUrl=process.env.MAGARR_ARIA2_URL||'http://127.0.0.1:16800/jsonrpc',secret=process.env.MAGARR_ARIA2_SECRET||'magarr-live-secret';
  const remoteDir='/tmp/magarr-aria2-remote/magarr',hostMagazines='/tmp/magarr-aria2-host',movieDir='/tmp/magarr-aria2-remote/movies',library=path.join('/tmp','magarr-aria2-library'),webRoot='/tmp/magarr-aria2-web';
  await rm(hostMagazines,{recursive:true,force:true});await rm('/tmp/magarr-aria2-remote',{recursive:true,force:true});await rm(library,{recursive:true,force:true});await rm(webRoot,{recursive:true,force:true});
  await mkdir(hostMagazines,{recursive:true});await mkdir('/tmp/magarr-aria2-remote',{recursive:true});await symlink(hostMagazines,remoteDir);await mkdir(movieDir,{recursive:true});await mkdir(library,{recursive:true});await mkdir(webRoot,{recursive:true});
  const text='Magarr live Aria2 check\n',bytes=Buffer.from(text),torrent=makeTorrent('magarr-live-check.txt',bytes);
  await writeFile(path.join(hostMagazines,torrent.name),bytes);
  const decoyText='movie decoy that Magarr must not remove\n',decoyBytes=Buffer.from(decoyText),decoy=makeTorrent('movie-decoy.txt',decoyBytes);
  await writeFile(path.join(movieDir,decoy.name),decoyBytes);
  const httpText='Magarr live Aria2 HTTP check\n';
  await writeFile(path.join(webRoot,'magarr-http-check.txt'),httpText);
  const server=createServer((request,response)=>{if(request.url==='/magarr-http-check.txt'){response.writeHead(200,{'Content-Type':'text/plain'});response.end(httpText);return;}response.writeHead(404);response.end();});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const httpPort=server.address().port;
  let client;
  try{
    client=new Aria2Client({baseUrl,apiKey:secret,seedRatio:null,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
    const version=await client.request('aria2.getVersion');
    assert.match(String(version.version),/^\d+\.\d+\.\d+/);
    await client.submit(torrent.file,{hash:torrent.hash,savePath:remoteDir});
    const seeding=await waitFor(()=>client.get(torrent.hash),row=>row.progress===1&&row.amount_left===0&&row.seeding&&!row.paused,'seeding');
    assert.equal(seeding.save_path.replace(/\/$/,''),remoteDir);
    assert.equal(seeding.seedRatioOption,0);assert.equal(seeding.seedTimeOption,null);
    const mapped=client.mapSavePath(seeding.save_path);
    assert.equal(mapped,hostMagazines);
    assert.equal(await readFile(path.join(mapped,torrent.name),'utf8'),text);
    await rpc(client.rpcUrl,secret,'aria2.pause',[seeding.gid]);
    const paused=await waitFor(()=>client.get(torrent.hash),row=>row.paused&&row.seeding,'paused');
    await rpc(client.rpcUrl,secret,'aria2.unpause',[seeding.gid]);
    const limited=new Aria2Client({baseUrl,apiKey:secret,seedRatio:0,removeCompleted:true,directory:remoteDir,remoteMappings:[{remote:remoteDir,local:hostMagazines}]});
    await limited.enforceSeedPolicy(torrent.hash);
    const finished=await waitFor(()=>limited.get(torrent.hash),row=>aria2GoalsMet(row)&&(row.seeding||row.status==='complete'),'seed goal');
    assert.equal(finished.seedRatioOption,0);assert.equal(finished.seedTimeOption,0);
    const libraryFile=path.join(library,torrent.name);await writeFile(libraryFile,await readFile(path.join(mapped,torrent.name)));
    const httpAdded=await limited.addUri(`http://127.0.0.1:${httpPort}/magarr-http-check.txt`);
    const httpDownload=await waitFor(()=>limited.getByGid(httpAdded.gid),row=>row.status==='complete'&&row.progress===1,'http complete');
    assert.equal(httpDownload.hash,'');assert.equal(httpDownload.seeding,false);assert.equal(httpDownload.save_path.replace(/\/$/,''),remoteDir);
    const httpMapped=path.join(limited.mapSavePath(httpDownload.save_path),httpDownload.files[0].name);
    assert.equal(await readFile(httpMapped,'utf8'),httpText);
    const httpLibrary=path.join(library,httpDownload.files[0].name);await writeFile(httpLibrary,await readFile(httpMapped));
    const decoyClient=new Aria2Client({baseUrl,apiKey:secret,seedRatio:null,directory:movieDir});
    await decoyClient.submit(decoy.file,{hash:decoy.hash,savePath:movieDir});
    const decoyRow=await waitFor(()=>limited.get(decoy.hash),row=>row.progress===1&&row.save_path.replace(/\/$/,'')===movieDir,'decoy');
    assert.equal(decoyRow.save_path.replace(/\/$/,'')===remoteDir,false);
    await assert.rejects(limited.removeAfterImport(decoy.hash,decoyRow),/not allowed/);
    const magnetHash='cd'.repeat(20);
    const magnet=await limited.addUri(`magnet:?xt=urn:btih:${magnetHash}&dn=incomplete`,{hash:magnetHash,savePath:remoteDir});
    const magnetRow=await waitFor(()=>limited.get(magnetHash),row=>row.hash===magnetHash&&row.progress!==1,'magnet');
    await assert.rejects(limited.removeAfterImport(magnet.hash,magnetRow),/not allowed/);
    await limited.removeAfterImport(torrent.hash,finished);
    await waitFor(async()=>await limited.get(torrent.hash)??{clientState:'gone',progress:1,amount_left:0,activity:'seeding',seeding:true,status:'gone',hash:torrent.hash,save_path:remoteDir,seedRatio:0},row=>row.clientState==='gone','removed');
    await assert.rejects(readFile(path.join(hostMagazines,torrent.name)));
    assert.equal(await readFile(libraryFile,'utf8'),text);
    await limited.removeAfterImport(httpAdded.gid,httpDownload);
    await assert.rejects(readFile(httpMapped));
    assert.equal(await readFile(httpLibrary,'utf8'),httpText);
    const remaining=await limited.get(decoy.hash);
    assert.equal(remaining.save_path.replace(/\/$/,''),movieDir);
    assert.equal(await readFile(path.join(movieDir,decoy.name),'utf8'),decoyText);
    const magnetLeft=await limited.get(magnetHash);
    assert.equal(magnetLeft.hash,magnetHash);assert.equal(magnetLeft.progress===1,false);
    console.log(JSON.stringify({version:version.version,downloadDir:seeding.save_path,mappedPath:mapped,seedingState:seeding.clientState,pausedState:paused.clientState,seedGoalState:finished.clientState,seedRatioOption:finished.seedRatioOption,seedTimeOption:finished.seedTimeOption,httpStatus:httpDownload.status,httpSeeding:httpDownload.seeding,removedMagazine:true,removedHttp:true,movieTorrentKept:true,incompleteMagnetKept:true,libraryCopyKept:true,isolation:'download directory only; Aria2 has no label or category'}));
  }finally{
    server.close();
    if(client){
      const lists=await Promise.all([
        rpc(client.rpcUrl,secret,'aria2.tellActive',[]),
        rpc(client.rpcUrl,secret,'aria2.tellWaiting',[0,100]),
        rpc(client.rpcUrl,secret,'aria2.tellStopped',[0,100])
      ]).catch(()=>[]);
      for(const row of lists.flat()){
        if(!row?.gid)continue;
        await rpc(client.rpcUrl,secret,'aria2.forceRemove',[row.gid]).catch(()=>{});
        await rpc(client.rpcUrl,secret,'aria2.removeDownloadResult',[row.gid]).catch(()=>{});
      }
    }
  }
});
