import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {MetadataStore} from '../src/metadata-store.mjs';
import {JobStore} from '../src/jobs.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {selectMonitoredIssues,monitorSelectionDiagnostics} from '../src/monitor-selection.mjs';
import {metadataCoverage} from '../src/metadata-coverage.mjs';
import {completedTitle,editionCompletion} from '../src/metadata-completion.mjs';
import {exportMagazineCalendar} from '../src/calendar-export.mjs';

const source={provider:'fixture',record:'r',retrievedAt:'2026-01-01T00:00:00Z'};
const profiles={list:()=>[{document:{id:'magazine-pdf'}}]};
// A repeatable sequence, so a failure can be run again.
function random(seed){return max=>{seed=(seed*1103515245+12345)%2147483648;return Math.floor(seed/2147483648*max);};}
function inFolder(run){const folder=mkdtempSync(path.join(tmpdir(),'magarr-store-'));try{run(name=>path.join(folder,name));}finally{rmSync(folder,{recursive:true,force:true});}}

// What the stores did before they kept parsed rows: read and parse every row on every call.
const plain={
  record(db,kind,id){const row=db.prepare('SELECT * FROM records WHERE kind=? AND id=?').get(kind,id);if(!row)return null;const base=JSON.parse(row.base),overrides=JSON.parse(row.overrides);return {schemaVersion:1,kind,id,revision:row.revision,base,overrides,document:{...base,...overrides}};},
  records:(db,kind)=>db.prepare('SELECT id FROM records WHERE kind=? ORDER BY id').all(kind).map(row=>plain.record(db,kind,row.id)),
  jobs:db=>db.prepare('SELECT document FROM jobs ORDER BY updated_at').all().map(row=>JSON.parse(row.document)),
  monitors:db=>db.prepare('SELECT document FROM monitors ORDER BY issue_id').all().map(row=>JSON.parse(row.document)),
  publications:db=>db.prepare('SELECT document FROM publication_monitors ORDER BY edition_id').all().map(row=>JSON.parse(row.document)),
  isEnabled(db,monitor){
    if(!monitor?.enabled)return false;if(!monitor.parentEditionId)return true;
    const parent=plain.publications(db).find(p=>p.editionId===monitor.parentEditionId);
    return !!parent?.enabled&&parent.revision===monitor.parentRevision&&(parent.selectedIssueIds?parent.selectedIssueIds.includes(monitor.issueId):parent.mode==='all'||parent.mode==='future'&&!parent.baselineIds.includes(monitor.issueId));
  }
};
const issue=(edition,number,extra={})=>({editionId:edition,number:String(number),coverDate:'20'+String(10+number%15)+'-0'+(1+number%9),coverLabel:'Issue '+number,datePrecision:'month',kind:'regular',status:'publisher-verified',...extra});
const seed=(store,editions=3,perEdition=6)=>store.insertBatch(Array.from({length:editions},(_,e)=>[
  {kind:'publication',id:'pub-'+e,document:{title:'Title '+e,aliases:['Alias '+e]}},{kind:'edition',id:'ed-'+e,document:{publicationId:'pub-'+e,label:'English',language:'en'}},
  ...Array.from({length:perEdition},(_,n)=>({kind:'issue',id:`issue-${e}-${n}`,document:issue('ed-'+e,n)}))]).flat(),source);

function checkMetadata(store){
  for(const kind of ['publication','edition','issue']){
    const expected=plain.records(store.db,kind),actual=store.list(kind);
    assert.deepEqual(actual,expected);
    for(const record of expected)assert.deepEqual(store.get(kind,record.id),record);
    // Editing what a caller was given must not reach the next reader.
    for(const record of actual){record.document.title='edited';record.base.aliases?.push('edited');record.revision=-1;}
    assert.deepEqual(store.list(kind),expected);
  }
  const issues=plain.records(store.db,'issue');
  for(const ids of [['ed-0'],['ed-2','ed-1','missing'],[]])assert.deepEqual(store.children('issue',ids),issues.filter(i=>ids.includes(i.document.editionId)));
}

test('metadata reads equal an uncached read after every kind of write, rollback and outside change',()=>inFolder(file=>{
  const store=new MetadataStore(file('m.sqlite')),other=new DatabaseSync(file('m.sqlite')),pick=random(7);let next=100;
  try{
    seed(store);checkMetadata(store);
    const anyIssue=()=>{const all=plain.records(store.db,'issue');return all[pick(all.length)];};
    const writes=[
      ()=>{const old=anyIssue();store.refresh('issue',old.id,issue('ed-'+pick(3),pick(50)),source,old.revision);},
      ()=>{const old=anyIssue();store.override('issue',old.id,{editionId:'ed-'+pick(3),coverLabel:'Mine '+pick(9)},source,old.revision);},
      ()=>{const old=anyIssue();store.clearOverrides('issue',old.id,['editionId'],source,old.revision);},
      ()=>store.insertBatch([{kind:'issue',id:'new-'+next++,document:issue('ed-1',next)}],source),
      ()=>assert.throws(()=>store.insertBatch([{kind:'issue',id:'undone',document:issue('ed-1',1)},{kind:'issue',id:'orphan',document:issue('nowhere',1)}],source),/parent/),
      ()=>assert.throws(()=>store.override('issue',anyIssue().id,{number:'x'},source,999),/conflict/),
      ()=>store.db.prepare("UPDATE records SET base=json_set(base,'$.summary',?) WHERE id=?").run('direct '+pick(99),anyIssue().id),
      ()=>store.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run('issue',anyIssue().id),
      ()=>store.db.prepare("UPDATE records SET revision=revision+1 WHERE kind='issue'").run(),
      ()=>other.prepare("UPDATE records SET base=json_set(base,'$.summary',?) WHERE id=?").run('outside '+pick(99),anyIssue().id),
      ()=>{ // Reads inside a transaction see its writes; after ROLLBACK they must not.
        const id=anyIssue().id;store.db.exec('BEGIN IMMEDIATE');store.db.prepare("UPDATE records SET base=json_set(base,'$.summary','undone') WHERE id=?").run(id);
        assert.equal(store.get('issue',id).document.summary,'undone');checkMetadata(store);store.db.exec('ROLLBACK');assert.notEqual(store.get('issue',id).document.summary,'undone');},
      ()=>{store.db.exec('BEGIN;SAVEPOINT part');store.db.exec("DELETE FROM records WHERE kind='issue'");assert.deepEqual(store.list('issue'),[]);store.db.exec('ROLLBACK TO part;RELEASE part');checkMetadata(store);store.db.exec('COMMIT');}
    ];
    for(const write of writes){write();checkMetadata(store);}
    for(let n=0;n<150;n++){writes[pick(writes.length)]();if(pick(3))checkMetadata(store);}
    checkMetadata(store);
  }finally{other.close();store.close();}
}));

test('jobs equal an uncached read, keep their order, and may be edited by the caller before saving',()=>inFolder(file=>{
  const store=new JobStore(file('j.sqlite')),other=new DatabaseSync(file('j.sqlite')),pick=random(11);
  const check=()=>{const expected=plain.jobs(store.db);assert.deepEqual(store.all(),expected);for(const job of expected)assert.deepEqual(store.get(job.id),job);};
  try{
    for(let n=0;n<40;n++)store.save({id:'job-'+n,issueId:'issue-'+n%9,protocol:'usenet',state:'downloading',nested:{files:[{name:'a'}]}},'Added');
    // Equal times keep insertion order.
    store.db.exec("UPDATE jobs SET updated_at='2026-01-01T00:00:00.000Z' WHERE rowid%2=0");check();
    const edited=store.get('job-1');edited.state='failed';edited.nested.files[0].name='edited';for(const job of store.all())job.nested.files.push('edited');
    assert.equal(store.get('job-1').state,'downloading');check();
    store.save(edited,'Failed');assert.equal(store.get('job-1').nested.files[0].name,'edited');assert.equal(store.all().at(-1).id,'job-1');
    const writes=[
      ()=>{const job=store.all()[pick(40)];job.state=['importing','imported','attention'][pick(3)];store.save(job,'Changed');},
      ()=>store.db.prepare("UPDATE jobs SET document=json_set(document,'$.direct',?) WHERE id=?").run(pick(99),'job-'+pick(40)),
      ()=>other.prepare("UPDATE jobs SET document=json_set(document,'$.outside',?),updated_at=? WHERE id=?").run(pick(99),new Date().toISOString(),'job-'+pick(40)),
      ()=>{store.db.exec('BEGIN');store.db.exec("UPDATE jobs SET document=json_set(document,'$.state','undone')");assert.ok(store.all().every(job=>job.state==='undone'));store.db.exec('ROLLBACK');}
    ];
    for(let n=0;n<120;n++){writes[pick(writes.length)]();check();}
    // A save that fails part-way leaves the old job, in the file and in memory.
    store.db.exec("CREATE TEMP TRIGGER refuse BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'disk'); END");
    const before=store.get('job-3');assert.throws(()=>store.save({...before,state:'cancelled'},'x'),/disk/);assert.deepEqual(store.get('job-3'),before);check();
  }finally{other.close();store.close();}
}));

// The previous reconcilePublications, kept to compare against.
function plainReconcile(store,metadata,jobs){
  const parents=store.publications().filter(p=>p.enabled),issues=metadata.list('issue');
  for(const parent of parents){
    parent.selectedIssueIds=selectMonitoredIssues(parent,issues,jobs);parent.selectionDiagnostics=monitorSelectionDiagnostics(parent,issues,parent.selectedIssueIds);
    store.db.prepare('UPDATE publication_monitors SET document=? WHERE edition_id=?').run(JSON.stringify(parent),parent.editionId);
    for(const item of issues){
      if(!parent.selectedIssueIds.includes(item.id))continue;
      const old=store.get(item.id);if(old&&(!old.parentEditionId||old.parentRevision===parent.revision))continue;
      const child=store.configure({issueId:item.id,enabled:true,query:(parent.query+' '+(item.document.number||item.document.coverLabel)).slice(0,150),profileId:parent.profileId,intervalMinutes:parent.intervalMinutes,protocol:parent.protocol,indexerId:parent.indexerId??null},metadata,profiles);
      store.save({...child,parentEditionId:parent.editionId,parentRevision:parent.revision});
    }
  }
}
test('monitor reads and reconciliation equal the previous behaviour for random settings',()=>inFolder(file=>{
  const metadata=new MetadataStore(file('m.sqlite')),stores=[new MonitorStore(file('new.sqlite')),new MonitorStore(file('old.sqlite'))],pick=random(3),modes=['all','future','missing','existing','latest','first','none'];
  const other=new DatabaseSync(file('new.sqlite')),version=()=>other.prepare('PRAGMA data_version').get().data_version;
  try{
    seed(metadata,5,8);
    for(let round=0;round<25;round++){
      const edition='ed-'+pick(5),settings={editionId:edition,enabled:pick(4)>0,mode:modes[pick(7)],query:'Title '+edition},optOut={issueId:`issue-${pick(5)}-${pick(8)}`,enabled:!!pick(2),query:'my own'};
      const choice=pick(3);if(choice===2)metadata.insertBatch([{kind:'issue',id:'later-'+round,document:issue(edition,round+20)}],source);
      const jobs=Array.from({length:6},()=>({issueId:`issue-${pick(5)}-${pick(8)}`,state:pick(2)?'imported':'failed'}));
      for(const store of stores){if(choice===0)store.configurePublication(settings,metadata,profiles);if(choice===1)store.configure(optOut,metadata,profiles);}
      stores[0].reconcilePublications(metadata,profiles,jobs);plainReconcile(stores[1],metadata,jobs);
      assert.deepEqual(stores[0].list(),plain.monitors(stores[1].db));assert.deepEqual(stores[0].publications(),plain.publications(stores[1].db));
      const active=plain.monitors(stores[1].db).filter(monitor=>plain.isEnabled(stores[1].db,monitor));
      assert.deepEqual(stores[0].enabled(),active);assert.deepEqual(stores[0].list().filter(monitor=>stores[0].isEnabled(monitor)),active);
      // A run that changes nothing must not write: this runs every 30 seconds.
      const seen=version();stores[0].reconcilePublications(metadata,profiles,jobs);assert.equal(version(),seen);
    }
    other.exec("UPDATE publication_monitors SET document=json_set(document,'$.enabled',json('false'))");
    assert.ok(stores[0].list().filter(monitor=>monitor.parentEditionId).every(monitor=>!stores[0].isEnabled(monitor)));
  }finally{other.close();for(const store of [metadata,...stores])store.close();}
}));

test('coverage, completion and calendar equal a full scan',()=>{
  const metadata=new MetadataStore(':memory:'),jobs=new JobStore(':memory:'),monitors=new MonitorStore(':memory:'),pick=random(5);
  try{
    seed(metadata,4,7);
    for(let n=0;n<25;n++){const record=metadata.list('issue')[pick(28)];metadata.override('issue',record.id,{coverDate:'2026-02-1'+pick(9),datePrecision:'day'},{...source,provider:'provider-'+pick(5)},record.revision);}
    for(let n=0;n<7;n++)jobs.save({id:'own-'+n,issueId:'issue-2-'+n,state:'imported',import:{sha256:'a'}});
    monitors.configurePublication({editionId:'ed-1',enabled:true,mode:'all',query:'Title'},metadata,profiles);monitors.reconcilePublications(metadata,profiles,[]);
    const latest=(kind,id)=>JSON.parse(metadata.db.prepare('SELECT evidence FROM changes WHERE kind=? AND id=? ORDER BY revision DESC LIMIT 1').get(kind,id).evidence).provider;
    for(let n=0;n<4;n++){
      const issues=plain.records(metadata.db,'issue').filter(i=>i.document.editionId==='ed-'+n),coverage=metadataCoverage({metadata},'pub-'+n);
      assert.deepEqual(coverage.sourceProviders,[...new Set([latest('publication','pub-'+n),latest('edition','ed-'+n),...issues.map(i=>latest('issue',i.id))])].sort());assert.equal(coverage.cataloguedIssues,7);
      assert.deepEqual(editionCompletion(metadata,jobs,'ed-'+n),{knownIssues:7,ownedIssues:n===2?7:0,missingIssues:n===2?0:7,complete:n===2});
      const done=completedTitle(metadata,jobs,'ALIAS '+n);if(n!==2)assert.equal(done,null);else assert.deepEqual(done,{publication:metadata.get('publication','pub-2'),editions:[metadata.get('edition','ed-2')],issues});
    }
    const now='2026-12-04T00:00:00Z',one={get:id=>monitors.get(id),isEnabled:monitor=>plain.isEnabled(monitors.db,monitor)};
    for(const includeUnmonitored of [true,false])assert.deepEqual(exportMagazineCalendar({metadata,monitors,includeUnmonitored,now}),exportMagazineCalendar({metadata,monitors:one,includeUnmonitored,now}));
    assert.ok(exportMagazineCalendar({metadata,monitors,includeUnmonitored:false,now}).eventCount>0);
  }finally{for(const store of [metadata,jobs,monitors])store.close();}
});

test('databases from an earlier version gain only indexes, and still open when an index cannot be made',()=>inFolder(file=>{
  const create=name=>{const db=new DatabaseSync(file(name));db.exec(`CREATE TABLE records(kind TEXT NOT NULL,id TEXT NOT NULL,base TEXT NOT NULL,overrides TEXT NOT NULL DEFAULT '{}',revision INTEGER NOT NULL,PRIMARY KEY(kind,id));
    CREATE TABLE changes(sequence INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,action TEXT NOT NULL,document TEXT NOT NULL,evidence TEXT NOT NULL,created_at TEXT NOT NULL);PRAGMA user_version=1`);return db;};
  create('a.sqlite').close();const blocked=create('b.sqlite');blocked.exec('CREATE TABLE changes_by_record(x)');blocked.close();
  for(const name of ['a.sqlite','b.sqlite']){const store=new MetadataStore(file(name));seed(store);checkMetadata(store);store.close();}
  const db=new DatabaseSync(file('a.sqlite'));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,1);
  assert.deepEqual(db.prepare("SELECT type,name FROM sqlite_master WHERE type<>'table' AND name NOT LIKE 'sqlite_%'").all().map(row=>({...row})),[{type:'index',name:'changes_by_record'}]);db.close();
}));
