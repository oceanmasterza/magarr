import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,mkdtemp,readdir,readFile,stat,writeFile} from 'node:fs/promises';
import {ClientRegistry} from '../src/client-registry.mjs';
import {createTorrentRouter} from '../src/client-routing.mjs';
import {TorrentWorker} from '../src/worker.mjs';
import {JobStore} from '../src/jobs.mjs';

// Every request a download client understands that removes, pauses or stops a download, or deletes its files.
const destructive=[
 /torrents\/(delete|pause|stop)\b/,/torrents\/(remove|bulk-delete)\b/, // qBittorrent, Flood
 /torrent-(remove|stop)\b/,/delete-local-data/, // Transmission
 /core\.(remove_torrents?|pause_torrents?|pause_session)\b/, // Deluge
 /['"`]d\.(erase|stop|close|pause|delete_tied|try_stop|try_close)\b/, // rTorrent
 /aria2\.(remove|forceRemove|pause|forcePause|pauseAll|forcePauseAll|removeDownloadResult|purgeDownloadResult|shutdown|forceShutdown)\b/, // Aria2
 /name=delete|del_files|mode=(pause|shutdown)|['"`]delete_all['"`]/, // SABnzbd
 /editqueue|GroupDelete|GroupFinalDelete|GroupPause|HistoryDelete|HistoryFinalDelete|pausedownload/, // NZBGet
 /nzb\/.{0,30}\/(cancelDelete|cancel|pause)\b/, // NZBVortex
 /method['"`]?\s*[:=]\s*['"`]?(delete|pause)\b/ // Download Station
];

test('no part of Magarr can ask a download client to remove, pause or stop a download or delete its files',async()=>{
 const files=(await readdir('src')).filter(name=>name.endsWith('.mjs')),hits=[];assert.ok(files.length>50);
 for(const name of files){const text=await readFile(path.join('src',name),'utf8');for(const pattern of destructive){const match=pattern.exec(text);if(match)hits.push(name+': '+match[0]);}}
 assert.deepEqual(hits,[]);
 // The patterns do find such a request when one is written.
 for(const sample of ["request('torrents/delete',{hashes,deleteFiles:true})","{method:'torrent-remove'}","call('core.remove_torrent',[id,true])","['d.erase',hash]","'aria2.forceRemove'","mode=queue&name=delete&del_files=1","'editqueue','GroupFinalDelete'","'nzb/'+id+'/cancelDelete'","api:'SYNO.DownloadStation.Task',method:'delete'"])assert.ok(destructive.some(pattern=>pattern.test(sample)),sample);
});

test('the clients Magarr hands to its workers have no way to remove or pause, and "remove completed" is refused for every torrent client',async()=>{
 const jobs={all:()=>[],get:()=>null},registry=new ClientRegistry({jobs});
 const router=createTorrentRouter({registry,jobs});
 assert.deepEqual(Object.keys(router).filter(name=>/remove|delete|erase|pause|stop|cancel/i.test(name)),[]);
 const directory=process.platform==='win32'?'D:\\Torrents\\magarr':'/torrents/magarr';
 for(const type of ['qbittorrent','transmission','deluge','rtorrent','aria2','flood']){
  const item={id:'c-'+type,name:type,type,baseUrl:'http://127.0.0.1:9',enabled:true,priority:1,tagIds:[],directory,username:'u',password:'p',apiKey:'k'};
  await assert.rejects(registry.save({expectedRevision:registry.status().revision,items:[{...item,removeCompleted:true}]}),error=>error.code==='torrent_retention_required',type);
  await assert.rejects(registry.test({item:{...item,removeCompleted:true}}),error=>error.code==='torrent_retention_required',type);
 }
});

test('an import is a copy: the downloaded file is not changed and the torrent is only ever read and told to keep seeding',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/seeding-')),source=path.join(root,'issue.pdf');await writeFile(source,'%PDF-1.4\nseeding rule fixture');
 const before=await stat(source),bytes=await readFile(source),used=[];
 // Any call other than the ones below fails the test, whatever it is named.
 const allowed={get:async()=>({progress:1,amount_left:0,save_path:root,state:'stalledUP',ratio:0.1}),files:async()=>[{name:'issue.pdf',size:before.size,progress:1}],preserveForever:async()=>{},enforceSeedPolicy:async()=>{},mapSavePath:value=>value};
 const qbit=new Proxy({},{get:(target,name)=>{if(typeof name!=='string'||name==='then')return undefined;used.push(name);if(!(name in allowed))throw Error('The worker called '+name);return allowed[name];}});
 const metadata={get:kind=>kind==='issue'?{id:'137',document:{editionId:'en',coverDate:'2026-03',coverLabel:'March 2026'}}:kind==='edition'?{document:{publicationId:'wired',label:'English'}}:{document:{title:'Wired'}}};
 const jobs=new JobStore(':memory:');
 try{
  jobs.save({id:'a'.repeat(40),issueId:'137',protocol:'torrent',state:'downloading',libraryRoot:path.join(root,'library')},'Prepared');
  // A cleanup request left behind by an old build is cancelled, never carried out.
  jobs.save({id:'b'.repeat(40),issueId:'137',protocol:'torrent',state:'imported',pendingTorrentRemoval:true,removalAttempts:2},'Old');
  const worker=new TorrentWorker({jobs,qbit,metadata,inspect:async()=>({pages:1,pdfVersion:'1.4'}),clock:()=>0});
  for(let pass=0;pass<4;pass++)await worker.tick();
  const job=jobs.get('a'.repeat(40));assert.equal(job.state,'imported');assert.equal(job.pendingTorrentRemoval,false);
  assert.notEqual(path.resolve(job.import.destination),path.resolve(source));assert.deepEqual(await readFile(job.import.destination),bytes);
  const after=await stat(source);assert.deepEqual(await readFile(source),bytes);assert.equal(after.mtimeMs,before.mtimeMs);assert.equal(after.size,before.size);
  assert.deepEqual(await readdir(root).then(names=>names.filter(name=>name!=='library')),['issue.pdf'],'nothing was added to or taken from the download folder');
  const old=jobs.get('b'.repeat(40));assert.equal(old.pendingTorrentRemoval,false);assert.equal(old.state,'imported');
  assert.ok(used.includes('get'));assert.deepEqual([...new Set(used)].filter(name=>!(name in allowed)),[]);
 }finally{jobs.close();}
});
