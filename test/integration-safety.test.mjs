import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtemp,mkdir,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApi} from '../src/api.mjs';
import {RssSync} from '../src/rss.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {ProfileStore} from '../src/profile-store.mjs';
import {systemHealth} from '../src/system-health.mjs';
import {DatabaseSync} from 'node:sqlite';
import {TextIndex} from '../src/text-index.mjs';
import {Covers} from '../src/covers.mjs';
import {JobStore} from '../src/jobs.mjs';
import {AcquisitionHistory} from '../src/acquisition-history.mjs';
import {Connect} from '../src/connect.mjs';
import {createSecureBackup,restoreSecureBackup} from '../src/secure-backup.mjs';

test('a request body that never finishes is abandoned after 30 seconds',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const token='t'.repeat(40),server=createApi({token,metadata:{},jobs:{all:()=>[]}}),[handle]=server.listeners('request');
 const request=Object.assign(new Readable({read(){}}),{url:'/api/v1/publications',method:'POST',socket:{localPort:8786,remoteAddress:'127.0.0.1'},
  headers:{host:'127.0.0.1:8786','content-type':'application/json',authorization:'Bearer '+token}});
 request.push('{"title":');
 let status;const done=handle(request,{writeHead(code){status=code;},setHeader(){},end(){}});
 await new Promise(resolve=>setImmediate(resolve));
 t.mock.timers.tick(29999);assert.equal(request.destroyed,false);
 t.mock.timers.tick(1);await done;
 assert.equal(request.destroyed,true);assert.equal(status,408);
});

test('one magazine with a missing profile does not stop RSS for the others',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-rss-')),file=name=>path.join(root,name);
 const metadata=new MetadataStore(file('metadata.sqlite')),monitors=new MonitorStore(file('monitors.sqlite')),profiles=new ProfileStore(file('profiles.sqlite'));
 t.after(async()=>{metadata.close();monitors.db.close();profiles.db.close();await rm(root,{recursive:true,force:true});});
 metadata.insertBatch(['a','b'].flatMap(id=>[{kind:'publication',id:'pub-'+id,document:{title:'Title '+id}},
  {kind:'edition',id:'ed-'+id,document:{publicationId:'pub-'+id,label:'English',language:'en'}},
  {kind:'issue',id:'issue-'+id,document:{editionId:'ed-'+id,coverLabel:'May 2026',coverDate:'2026-05',datePrecision:'month',kind:'regular',status:'publisher-verified'}}]),
  {provider:'test',record:'fixture',retrievedAt:'2026-01-01T00:00:00Z'});
 const save=(id,profileId)=>monitors.db.prepare('INSERT INTO publication_monitors VALUES(?,?)').run('ed-'+id,JSON.stringify({editionId:'ed-'+id,enabled:true,mode:'all',issueKinds:['regular'],profileId,protocol:'torrent',intervalMinutes:360,indexerId:null,baselineIds:[],revision:1}));
 save('a','deleted-profile');save('b','magazine-pdf');
 const asked=[],rss=new RssSync({monitors,metadata,profiles,jobs:{all:()=>[]},search:{rss:async source=>{asked.push(...source.issueIds);return {items:[]};}},acquisition:{}});
 rss.configure({enabled:true,intervalMinutes:15,expectedRevision:0});
 await rss.tick();
 assert.deepEqual(asked,['issue-b']);
});

test('health reports damaged magazine records and stays quiet without any',()=>{
 assert.equal(systemHealth({profileCount:1}).status,'healthy');
 const {status,items}=systemHealth({profileCount:1,damagedRecords:2});
 assert.equal(status,'error');assert.match(items[0].message,/^2 saved magazine records are damaged/);
});

test('a search during a transaction that is undone does not keep the undone rows',()=>{
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE names(name TEXT);INSERT INTO names VALUES('kept'),('second')");
 const index=new TextIndex(db,{table:'names',all:'SELECT rowid AS row,name FROM names ORDER BY rowid',one:'SELECT rowid AS row,name FROM names WHERE rowid=?',lines:row=>[row.name],entry:row=>row.name});
 const find=needle=>{const {ordered,fresh}=index.select([{column:0,needle}]);return [...ordered,...fresh];};
 for(const warm of [true,false]){
  if(warm)assert.deepEqual(find('kept'),['kept']);else index.changes.reset();
  db.exec("BEGIN;UPDATE names SET name='undone' WHERE rowid=1;INSERT INTO names VALUES('undone too')");
  assert.deepEqual(find('undone').sort(),['undone','undone too']);
  db.exec('ROLLBACK');
  assert.deepEqual(find('undone'),[]);assert.deepEqual(find('kept'),['kept']);
 }
 db.close();
});

test('a damaged job record does not hide the covers of other magazines',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-cover-')),metadata=new MetadataStore(path.join(root,'metadata.sqlite')),jobs=new JobStore(path.join(root,'magarr.sqlite'));
 t.after(async()=>{metadata.close();jobs.close();await rm(root,{recursive:true,force:true});});
 metadata.insertBatch([{kind:'publication',id:'p',document:{title:'P'}},{kind:'edition',id:'e',document:{publicationId:'p',label:'E',language:'en'}},{kind:'issue',id:'i',document:{editionId:'e',coverLabel:'One',datePrecision:'unknown',kind:'regular',status:'publisher-verified'}}],{provider:'t',record:'r',retrievedAt:'2026-01-01'});
 jobs.save({id:'good',issueId:'i',state:'imported',import:{destination:'one.pdf',sha256:'a'.repeat(64)}});
 jobs.db.prepare('INSERT INTO jobs VALUES(?,?,?)').run('bad','{','2026-01-01');
 const covers=new Covers({root,metadata,jobs,sourceCovers:{}});
 assert.equal(covers.importedFile('p').destination,'one.pdf');
 jobs.db.prepare('UPDATE jobs SET document=? WHERE id=?').run('{"state":','bad');
 assert.equal(covers.importedFile('p').destination,'one.pdf');
});

test('a damaged job does not hold up notifications for a tagged connection',async()=>{
 const jobs=new JobStore(':memory:');let calls=0,now=0;
 const connect=new Connect({db:jobs.db,clock:()=>now+=60000,fetcher:async()=>{calls++;return new Response();},metadata:{get:kind=>({document:kind==='issue'?{editionId:'e'}:{publicationId:'p'}})},tags:{get:()=>({items:[{id:'tag-science',publicationIds:['p']}]})}});
 try{
  await connect.save({expectedRevision:0,items:[{id:'hook-one',name:'Local',provider:'webhook',url:'https://example.test/hook',enabled:true,events:['imported'],tagIds:['tag-science']}]});
  jobs.save({id:'bad',issueId:'i',state:'imported'});jobs.save({id:'good',issueId:'i',state:'imported'});jobs.db.prepare("UPDATE jobs SET document='{' WHERE id='bad'").run();
  for(let n=0;n<3;n++)await connect.tick();assert.equal(calls,1);
 }finally{await connect.stop?.();jobs.db.close();}
});

test('an encrypted backup with a damaged job can still be restored',async t=>{
 const root=await realpath(await mkdtemp(path.join(tmpdir(),'magarr-restore-'))),runtime=path.join(root,'runtime');t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(runtime);const jobs=new JobStore(path.join(runtime,'magarr.sqlite'));jobs.save({id:'bad',issueId:'i',state:'imported'});jobs.save({id:'busy',issueId:'i',state:'downloading',protocol:'direct'});
 jobs.db.prepare("UPDATE jobs SET document='{' WHERE id='bad'").run();jobs.db.close();
 const password='a long restore password',envelope=await createSecureBackup(runtime,path.join(root,'stage'),password),destination=path.join(root,'restored');
 await restoreSecureBackup(envelope,password,path.join(root,'restore-stage'),destination);
 const db=new DatabaseSync(path.join(destination,'magarr.sqlite'));try{const rows=new Map(db.prepare('SELECT id,document FROM jobs').all().map(row=>[row.id,row.document]));assert.equal(rows.get('bad'),'{');assert.equal(JSON.parse(rows.get('busy')).state,'failed');}finally{db.close();}
});

test('acquisition history lists events of a damaged job and filters by magazine without copying every issue',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'magarr-history-')),metadata=new MetadataStore(path.join(root,'metadata.sqlite')),jobs=new JobStore(path.join(root,'magarr.sqlite'));
 t.after(async()=>{metadata.close();jobs.close();await rm(root,{recursive:true,force:true});});
 metadata.insertBatch(['a','b'].flatMap(id=>[{kind:'publication',id:'p-'+id,document:{title:'Title '+id}},{kind:'edition',id:'e-'+id,document:{publicationId:'p-'+id,label:'E',language:'en'}},{kind:'issue',id:'i-'+id,document:{editionId:'e-'+id,coverLabel:'One',datePrecision:'unknown',kind:'regular',status:'publisher-verified'}}]),{provider:'t',record:'r',retrievedAt:'2026-01-01'});
 for(const id of ['a','b'])jobs.save({id:'job-'+id,issueId:'i-'+id,state:'imported',title:'Release '+id},'Document inspected; SHA-256 verified');
 jobs.db.exec("UPDATE jobs SET document='{' WHERE id='job-b';DELETE FROM event_snapshots WHERE event_id IN (SELECT id FROM events WHERE job_id='job-b')");
 const history=new AcquisitionHistory({jobs,metadata}),list=metadata.list.bind(metadata);metadata.list=kind=>{assert.notEqual(kind,'issue');return list(kind);};
 assert.deepEqual(history.list().items.map(item=>[item.jobId,item.publicationTitle]).sort(),[['job-a','Title a'],['job-b',null]]);
 assert.deepEqual(history.list({publicationId:'p-a'}).items.map(item=>item.jobId),['job-a']);assert.deepEqual(history.list({publicationId:'p-b'}).items,[]);
});
