import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { inspectTorrent } from '../src/torrent.mjs';
import { QbitClient, ProwlarrClient } from '../src/clients.mjs';
import { verifiedCopy, sourceFile } from '../src/importer.mjs';
import { JobStore } from '../src/jobs.mjs';

function encode(value){if(Buffer.isBuffer(value))return Buffer.concat([Buffer.from(`${value.length}:`),value]);if(typeof value==='string')return encode(Buffer.from(value));if(typeof value==='number')return Buffer.from(`i${value}e`);if(Array.isArray(value))return Buffer.concat([Buffer.from('l'),...value.map(encode),Buffer.from('e')]);return Buffer.concat([Buffer.from('d'),...Object.keys(value).sort().flatMap(k=>[encode(k),encode(value[k])]),Buffer.from('e')]);}
const info={length:123,name:'MagPi138.pdf','piece length':16384,pieces:Buffer.alloc(20),private:1};
test('torrent hash uses exact info bytes and validates file inventory',()=>{const t=inspectTorrent(encode({info}));assert.equal(t.infoHash,createHash('sha1').update(encode(info)).digest('hex'));assert.equal(t.totalSize,123);assert.equal(t.private,true);});
test('malformed metadata, traversal, reserved Windows paths and v2-only torrents fail closed',()=>{
  for(const name of ['../escape.pdf','C:escape.pdf','NUL','name.'])assert.throws(()=>inspectTorrent(encode({info:{...info,name}})));
  assert.throws(()=>inspectTorrent(Buffer.from('d4:infoi2e')));
  assert.throws(()=>inspectTorrent(encode({info:{'meta version':2,name:'file.pdf'}})));
});
test('qBittorrent removal, finite limits and all-torrent mutations cannot reach network',async()=>{
  let calls=0;const q=new QbitClient({},async()=>{calls++;throw new Error('unexpected network');});
  await assert.rejects(q.request('torrents/delete',{hashes:'all'},'POST'));
  await assert.rejects(q.request('torrents/setShareLimits',{hashes:'all',ratioLimit:-1,seedingTimeLimit:-1,inactiveSeedingTimeLimit:-1},'POST'));
  await assert.rejects(q.request('torrents/setShareLimits',{hashes:'a'.repeat(40),ratioLimit:1,seedingTimeLimit:60,inactiveSeedingTimeLimit:-1},'POST'));
  assert.equal(calls,0);
});
test('qBittorrent verifies explicit unlimited seeding',async()=>{
  const calls=[];const q=new QbitClient({},async(url,options)=>{calls.push({route:new URL(url).pathname,body:options.body?.toString()});return new Response(options.method==='POST'?'':JSON.stringify([{ratio_limit:-1,seeding_time_limit:-1,inactive_seeding_time_limit:-1}]),{status:200});});
  await q.preserveForever('a'.repeat(40));assert.equal(calls.length,2);assert.ok(calls[0].body.includes('inactiveSeedingTimeLimit=-1'));
});
test('direct request cannot bypass permanent sharing through alternate bodies or add flags',async()=>{
  let calls=0;const q=new QbitClient({},async()=>{calls++;throw new Error('unexpected network');});
  const limits={hashes:'a'.repeat(40),ratioLimit:-1,seedingTimeLimit:-1,inactiveSeedingTimeLimit:-1};
  await assert.rejects(q.request('torrents/setShareLimits',limits,'POST',new URLSearchParams({ratioLimit:'1'})));
  await assert.rejects(q.request('torrents/add',{},'DELETE'));
  await assert.rejects(q.request('torrents/add',{ratioLimit:1},'POST'));
  const form=new FormData();
  for(const [k,v] of Object.entries({autoTMM:'false',ratioLimit:'-1',seedingTimeLimit:'-1',inactiveSeedingTimeLimit:'-1',stopped:'false'}))form.set(k,v);
  form.set('paused','true');await assert.rejects(q.request('torrents/add',{},'POST',form));form.delete('paused');
  form.append('ratioLimit','1');await assert.rejects(q.request('torrents/add',{},'POST',form));
  assert.equal(calls,0);
});
test('new submissions set unlimited limits and keep automatic file management disabled',async()=>{
  const calls=[];const q=new QbitClient({},async(url,options)=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/info'))return new Response('[]');
    if(String(url).includes('/categories'))return new Response('{"magarr-pilot":{}}');
    return new Response('Ok.');
  });
  await q.submit(Buffer.from('fixture'),{hash:'a'.repeat(40),savePath:'C:\\downloads'});
  const form=calls.at(-1).options.body;
  for(const key of ['ratioLimit','seedingTimeLimit','inactiveSeedingTimeLimit'])assert.equal(form.get(key),'-1');
  assert.equal(form.get('autoTMM'),'false');assert.equal(form.get('stopped'),'false');assert.equal(form.get('paused'),'false');
  assert.equal(form.get('category'),'magarr');assert.equal(form.get('tags'),'magarr');assert.equal(form.get('savepath'),'C:\\downloads');
});
test('existing torrent is never submitted again',async()=>{let calls=0;const q=new QbitClient({},async()=>{calls++;return new Response(JSON.stringify([{hash:'a'.repeat(40)}]));});assert.deepEqual(await q.submit(Buffer.alloc(0),{hash:'a'.repeat(40),savePath:'C:\\download'}),{existing:true});assert.equal(calls,1);});
test('torrent URL cannot redirect credentials to another host',async()=>{let calls=0;const p=new ProwlarrClient({baseUrl:'http://localhost:9696',apiKey:'test'},async()=>{calls++;});await assert.rejects(p.fetchTorrent({indexerId:49,downloadUrl:'https://example.org/49/download'}));assert.equal(calls,0);});
test('verified import copies bytes and leaves source timestamps intact; repeats do not overwrite',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/import-'));const source=path.join(root,'original.pdf'), libraryRoot=path.join(root,'library'),destination=path.join(libraryRoot,'MagPi.pdf');
  await writeFile(source,'%PDF-1.7\noriginal bytes');const before=await stat(source);
  const options={source,destination,libraryRoot,inspect:async()=>({pages:1})};
  const first=await verifiedCopy(options);assert.equal(first.alreadyImported,false);assert.equal((await stat(source)).mtimeMs,before.mtimeMs);assert.deepEqual(await readFile(source),await readFile(destination));
  assert.equal((await verifiedCopy(options)).alreadyImported,true);
  await writeFile(destination,'different');await assert.rejects(verifiedCopy(options),/collision/);assert.equal(await readFile(source,'utf8'),'%PDF-1.7\noriginal bytes');
  await assert.rejects(sourceFile(root,'../escape.pdf'),/Unsafe/);
  await assert.rejects(verifiedCopy({...options,destination:path.resolve(root,'..','escaped.pdf')}),/escapes/);
});
test('job submission intent survives database close/reopen',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/jobs-')),filename=path.join(root,'jobs.sqlite');let store=new JobStore(filename);store.save({id:'hash',state:'submitting'},'intent');store.close();store=new JobStore(filename);assert.equal(store.get('hash').state,'submitting');store.close();
});
