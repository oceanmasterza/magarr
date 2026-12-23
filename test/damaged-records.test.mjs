import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {MetadataStore} from '../src/metadata-store.mjs';
import {JobStore} from '../src/jobs.mjs';
import {MonitorStore,MonitorWorker} from '../src/monitor.mjs';
import {ProfileStore} from '../src/profile-store.mjs';
import {planAcquisition} from '../src/upgrade-plan.mjs';
import {jobDiagnostics} from '../src/job-diagnostics.mjs';
import {defaultProfile} from '../src/quality.mjs';
import {DelayProfiles} from '../src/delay-profiles.mjs';
import {SystemLog} from '../src/system-log.mjs';

const source={provider:'fixture',record:'r',retrievedAt:'2026-01-01T00:00:00Z'};
const issue=(edition,number)=>({editionId:edition,number:String(number),coverDate:'2026-01',coverLabel:'Issue '+number,datePrecision:'month',kind:'regular',status:'publisher-verified'});
const seed=store=>store.insertBatch([{kind:'publication',id:'p',document:{title:'Title'}},...['a','b'].flatMap(e=>[{kind:'edition',id:e,document:{publicationId:'p',label:e,language:'en'}},{kind:'issue',id:e+'1',document:issue(e,1)},{kind:'issue',id:e+'2',document:issue(e,2)}])],source);
// Damage is reported on standard error once per record.
function reports(run){const original=console.error,lines=[];console.error=line=>lines.push(String(line));try{run();}finally{console.error=original;}return lines;}

test('one damaged metadata record is left out, reported once and never overwritten',()=>{
  const store=new MetadataStore(':memory:');
  try{
    seed(store);store.list('issue');
    for(const text of ['{"editionId":"a","num','null','"text"']){
      store.db.prepare("UPDATE records SET base=? WHERE id='a1'").run(text);
      assert.deepEqual(store.list('issue').map(record=>record.id),['a2','b1','b2']);assert.deepEqual(store.children('issue',['a']).map(record=>record.id),['a2']);assert.equal(store.get('issue','a1'),null);
    }
    assert.deepEqual(store.damagedRecords(),[{kind:'issue',id:'a1'}]);
    for(const revision of [0,1])assert.throws(()=>store.refresh('issue','a1',issue('a',9),source,revision),error=>error.code==='metadata_record_damaged'&&error.status===409);
    assert.throws(()=>store.insertBatch([{kind:'issue',id:'a1',document:issue('a',9)}],source),/conflict/);
    assert.equal(store.db.prepare("SELECT base FROM records WHERE id='a1'").get().base,'"text"');
    store.db.prepare("UPDATE changes SET document='{' WHERE sequence=2").run();const changes=store.changes(0,3);assert.equal(changes.length,3);assert.equal(changes[1].document,null);
  }finally{store.close();}
  const again=new MetadataStore(':memory:');
  try{seed(again);again.db.exec("UPDATE records SET base='{' WHERE id='a1'");const lines=reports(()=>{again.list('issue');again.get('issue','a1');again.db.exec('UPDATE records SET revision=2');again.list('issue');});assert.equal(lines.length,1);assert.match(lines[0],/records record a1 is damaged/);}finally{again.close();}
});

test('a damaged job needs attention, keeps its issue from being downloaded again, and is not overwritten',()=>{
  const store=new JobStore(':memory:');
  try{
    store.save({id:'one',issueId:'i1',protocol:'torrent',title:'First',state:'downloading'},'Submitted');store.save({id:'two',issueId:'i2',protocol:'usenet',title:'Second',state:'downloading'},'Submitted');
    store.db.exec("UPDATE jobs SET document=substr(document,1,20) WHERE id='one'");
    const damaged=store.get('one');assert.deepEqual(damaged,{id:'one',issueId:'i1',title:'First',protocol:'torrent',state:'attention',workerError:'job-record-damaged'});
    assert.deepEqual(store.all(),[damaged,{id:'two',issueId:'i2',protocol:'usenet',title:'Second',state:'downloading'}]);
    assert.equal(planAcquisition(store.all(),'i1',{title:'First PDF',size:4e7},defaultProfile).reason,'acquisition-pending');
    const shown=jobDiagnostics(damaged);assert.equal(shown.code,'job-record-damaged');assert.equal(shown.canFail,false);assert.equal(shown.canRetry,false);
    const text=store.db.prepare("SELECT document FROM jobs WHERE id='one'").get().document;
    assert.throws(()=>store.save({...damaged,state:'cancelled'},'Cancelled'),error=>error.code==='job_record_damaged');assert.throws(()=>store.retry('one'),/Invalid job recovery state/);
    assert.equal(store.db.prepare("SELECT document FROM jobs WHERE id='one'").get().document,text);assert.equal(store.history('one').length,1);
    store.save({...store.get('two'),state:'imported'},'Imported');assert.equal(store.get('two').state,'imported');
  }finally{store.close();}
});

test('damaged monitor settings read as switched off, are not replaced by a reconcile, and can be saved again',()=>{
  const metadata=new MetadataStore(':memory:'),store=new MonitorStore(':memory:'),profiles={list:()=>[{document:{id:'magazine-pdf'}}]};
  try{
    seed(metadata);for(const editionId of ['a','b'])store.configurePublication({editionId,enabled:true,mode:'all',query:'Title '+editionId},metadata,profiles);
    store.configure({issueId:'a1',enabled:false,query:'opted out'},metadata,profiles);store.reconcilePublications(metadata,profiles,[]);
    store.db.exec("UPDATE monitors SET document='{' WHERE issue_id='a1';UPDATE publication_monitors SET document='{' WHERE edition_id='b'");
    store.reconcilePublications(metadata,profiles,[]);
    assert.equal(store.db.prepare("SELECT document FROM monitors WHERE issue_id='a1'").get().document,'{');
    assert.deepEqual([store.get('a1').enabled,store.get('a1').status],[false,'damaged-record']);assert.deepEqual(store.enabled().map(monitor=>monitor.issueId),['a2']);
    assert.deepEqual(store.publications().map(parent=>[parent.editionId,parent.enabled]),[['a',true],['b',false]]);
    // Saving again starts from the issues known now, not from "nothing was known", which would search the whole archive.
    const repaired=store.configurePublication({editionId:'b',enabled:true,mode:'future',query:'Title b',expectedRevision:0},metadata,profiles);assert.deepEqual(repaired.baselineIds,['b1','b2']);
  }finally{metadata.close();store.close();}
});

test('a magazine that cannot be reconciled does not stop the others or the search, and is still reported',async()=>{
  const metadata=new MetadataStore(':memory:'),store=new MonitorStore(':memory:'),profileStore=new ProfileStore(':memory:'),searched=[];
  try{
    seed(metadata);profileStore.save({...defaultProfile,id:'other'},0);
    store.configurePublication({editionId:'a',enabled:true,mode:'all',query:'Title a',profileId:'other'},metadata,profileStore);store.configurePublication({editionId:'b',enabled:true,mode:'all',query:'Title b'},metadata,profileStore);
    profileStore.db.exec("UPDATE profiles SET document='{' WHERE id='other'");
    assert.deepEqual(profileStore.list().map(row=>row.document.id),['magazine-pdf']);assert.throws(()=>profileStore.save({...defaultProfile,id:'other'},0),/conflict/);
    const worker=new MonitorWorker({store,metadata,profiles:profileStore,jobs:{all:()=>[]},acquisition:{},search:{search:async input=>{searched.push(input.issueId);return {items:[]};}}});
    await assert.rejects(worker.tick(),/Invalid monitor settings/);
    assert.deepEqual(store.list().map(monitor=>monitor.issueId),['b1','b2']);assert.equal(store.publications()[0].selectedIssueIds,undefined);assert.deepEqual(searched,['b1']);
    assert.equal(store.db.isTransaction,false);
  }finally{metadata.close();store.close();profileStore.close();}
});

test('a release already waiting is not written again, and the log keeps exactly its newest 10000 entries',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const now=1e12,delay=new DelayProfiles(db,{list:()=>[{document:{id:'pdf'}}]},()=>now),candidate={profileId:'pdf',protocol:'usenet',issueId:'i',release:{guid:'g',title:'t'}};
    delay.configure({expectedRevision:0,items:[{profileId:'pdf',torrentMinutes:0,usenetMinutes:10,bypassScore:null}]});
    const writes=()=>db.prepare('SELECT total_changes() AS n').get().n,first=delay.evaluate(candidate,{score:0}),before=writes();
    assert.deepEqual(delay.evaluate(candidate,{score:0}),first);assert.equal(writes(),before);
    delay.evaluate({...candidate,issueId:'j'},{score:0});assert.equal(delay.pending().items[0].issueId,'j');
    const log=new SystemLog(db,{},()=>now);db.exec('BEGIN');for(let n=0;n<10005;n++)db.prepare("INSERT INTO system_logs(at,level,event) VALUES(?,'info','startup')").run(now);db.exec('COMMIT');log.record('info','startup');
    assert.deepEqual({...db.prepare('SELECT COUNT(*) AS n,MIN(id) AS oldest,MAX(id) AS newest FROM system_logs').get()},{n:10000,oldest:7,newest:10006});
  }finally{db.close();}
});
