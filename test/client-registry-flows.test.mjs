// Synthetic daemons only: no real download client is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Aria2Client} from '../src/aria2-client.mjs';
import {FloodClient} from '../src/flood-client.mjs';
import {DelugeClient} from '../src/deluge-client.mjs';
import {QbitClient} from '../src/clients.mjs';
import {DownloadStationClient} from '../src/download-station-client.mjs';

const hash='a'.repeat(40),gid='1'.repeat(16),bytes=Buffer.from('d4:infod4:name9:issue.pdfee');
const reply=(value,status=200,headers={})=>new Response(typeof value==='string'?value:JSON.stringify(value),{status,headers});

function aria2({dir,files}={}){
 let row=null,option={};const calls=[];
 return {calls,seed:value=>{row=value;},fetcher:async(url,options)=>{const {method,params}=JSON.parse(options.body);calls.push(method);
  const ok=result=>reply({jsonrpc:'2.0',id:'x',result});
  if(method==='aria2.getVersion')return ok({version:'1.37.0'});
  if(method==='aria2.addTorrent'){option={...params[2]};row={gid,infoHash:hash,dir:dir||option.dir,status:'active',totalLength:'10',completedLength:'10',uploadLength:'0',files:files||[]};return ok(gid);}
  if(method==='aria2.tellStatus')return ok(row);
  if(method==='aria2.tellActive')return ok(row?[row]:[]);
  if(method==='aria2.tellWaiting'||method==='aria2.tellStopped')return ok([]);
  if(method==='aria2.getOption')return ok(option);
  if(method==='aria2.changeOption'){Object.assign(option,params[1]);return ok('OK');}
  throw Error(method);
 }};
}

test('Aria2 without its own download directory accepts the Magarr download folder',async()=>{
 const daemon=aria2(),client=new Aria2Client({},daemon.fetcher);
 assert.deepEqual(await client.submit(bytes,{hash,savePath:'/downloads'}),{existing:false,gid});
 await client.enforceSeedPolicy(hash);
});

test('Aria2 on Windows lists files when the reported folder uses backslashes',async()=>{
 const daemon=aria2({files:[{path:'D:\\dl\\magarr/issue.pdf',length:'10',completedLength:'10'}]}),client=new Aria2Client({},daemon.fetcher);
 await client.submit(bytes,{hash,savePath:'D:\\dl\\magarr'});
 assert.deepEqual((await client.files(hash)).map(file=>file.name),['issue.pdf']);
});

test('Flood without its own download directory accepts the Magarr download folder',async()=>{
 let torrent=null;
 const fetcher=async(url,options)=>{const route=new URL(url).pathname;
  if(route==='/api/auth/authenticate')return reply({success:true},200,{'set-cookie':'jwt=a.b.c; Path=/'});
  if(route==='/api/client/connection-test')return reply({isConnected:true});
  if(route==='/api/client/capabilities')return reply({client:'qBittorrent',tags:true});
  if(route==='/api/torrents')return reply({torrents:torrent?{[torrent.hash]:torrent}:{}});
  if(route==='/api/torrents/add-files'){const body=JSON.parse(options.body);torrent={hash:hash.toUpperCase(),directory:body.destination,tags:body.tags,sizeBytes:10,bytesDone:0,percentComplete:0,status:['downloading']};return reply([hash.toUpperCase()]);}
  if(route.endsWith('/contents'))return reply([]);
  throw Error(route);
 };
 const client=new FloodClient({},fetcher);
 assert.deepEqual(await client.submit(bytes,{hash,savePath:'/downloads'}),{existing:false});
 await client.enforceSeedPolicy(hash);
});

test('Deluge reconnects the daemon after the Web UI restarts',async()=>{
 let session='one',connected=false;
 const fetcher=async(url,options)=>{const {method}=JSON.parse(options.body),ok=result=>reply({result,error:null}),error=(code,message)=>reply({result:null,error:{code,message}});
  if(method==='auth.login')return reply({result:true,error:null},200,{'set-cookie':`_session_id=${session}; Path=/json`});
  if(!options.headers.Cookie?.includes(session))return error(1,'Not authenticated');
  if(method==='web.connected')return ok(connected);
  if(method==='web.get_hosts')return ok([['b'.repeat(32),'127.0.0.1',58846,'localclient']]);
  if(method==='web.connect'){connected=true;return ok([]);}
  if(!connected)return error(2,'Unknown method');
  if(method==='daemon.get_version')return ok('2.1.1');
  if(method==='core.get_enabled_plugins')return ok(['Label']);
  if(method==='core.get_torrent_status')return ok({});
  return error(2,'Unknown method');
 };
 const client=new DelugeClient({password:'synthetic'},fetcher);
 assert.equal(await client.get(hash),null);
 session='two';connected=false;
 assert.equal(await client.get(hash),null);
});

test('qBittorrent waits for a new torrent to be listed and never edits an existing category',async()=>{
 const routes=[];let listed=0;
 const fetcher=async url=>{const route=new URL(url).pathname.replace('/api/v2/','');routes.push(route);
  if(route==='torrents/info')return reply(++listed<3?[]:[{hash,ratio_limit:-1,seeding_time_limit:-1,inactive_seeding_time_limit:-1}]);
  if(route==='torrents/categories')return reply({magarr:{savePath:'/somewhere-else'}});
  return reply('Ok.');
 };
 const client=new QbitClient({},fetcher);
 await client.ensureCategory('magarr','/downloads');
 assert.deepEqual(routes,['torrents/categories']);
 assert.equal((await client.enforceSeedPolicy(hash)).hash,hash);
});

test('Download Station signs in again when its session expires',async()=>{
 let session='one';
 const fetcher=async url=>{const request=new URL(url);
  if(request.pathname.endsWith('/auth.cgi'))return reply({success:true,data:{sid:session}});
  if(request.searchParams.get('_sid')!==session)return reply({success:false,error:{code:106}});
  return reply({success:true,data:{tasks:[]}});
 };
 const client=new DownloadStationClient({baseUrl:'http://127.0.0.1:5000',username:'magarr',password:'synthetic',directory:'downloads'},fetcher);
 assert.deepEqual(await client.queue(),{slots:[]});
 session='two';
 assert.deepEqual(await client.queue(),{slots:[]});
});
