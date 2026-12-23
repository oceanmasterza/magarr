import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {MetadataStore} from '../src/metadata-store.mjs';
const source={provider:'publisher',record:'https://example.org/issues/137',retrievedAt:'2026-12-02T00:00:00Z'};
const issue={editionId:'magpi-en',number:'137',coverDate:'2024-01',coverLabel:'January 2024',datePrecision:'month',kind:'regular',status:'publisher-verified'};
function seeded() {
  const store=new MetadataStore(':memory:');
  store.refresh('publication','magpi',{title:'The MagPi',aliases:[]},source,0);
  store.refresh('edition','magpi-en',{publicationId:'magpi',label:'English',language:'en'},source,0);
  store.refresh('issue','magpi-137',issue,source,0);return store;
}
test('local corrections survive provider refresh and can be explicitly cleared with history',()=>{
  const s=seeded();try {
    s.override('issue','magpi-137',{coverLabel:'My corrected label'},{...source,provider:'local'},1);
    const updated=s.refresh('issue','magpi-137',{...issue,coverLabel:'Publisher revised label'},source,2);
    assert.equal(updated.document.coverLabel,'My corrected label');assert.equal(updated.base.coverLabel,'Publisher revised label');
    const cleared=s.clearOverrides('issue','magpi-137',['coverLabel'],{...source,provider:'local'},3);
    assert.equal(cleared.document.coverLabel,'Publisher revised label');
    const history=s.changes(3);assert.deepEqual(history.map(x=>x.action),['override','refresh','clear-overrides']);
    assert.equal(history[0].document.overrides.coverLabel,'My corrected label');
  }finally{s.close();}
});
test('concurrent stale writes fail atomically and do not produce history',()=>{
  const s=seeded();try {
    s.override('issue','magpi-137',{number:'137A'},source,1);
    assert.throws(()=>s.override('issue','magpi-137',{number:'137B'},source,1),/revision conflict/);
    assert.equal(s.get('issue','magpi-137').document.number,'137A');assert.equal(s.changes().length,4);assert.deepEqual(s.changes(0,2,true),s.changes().slice(-2));
  }finally{s.close();}
});
test('metadata rejects orphan identities, invented precision, invalid days and unsupported fields',()=>{
  const s=seeded();try {
    for(const patch of [{editionId:'missing'},{coverDate:'2024-02-30',datePrecision:'day'},{coverDate:'2024-01-01',datePrecision:'season'},{coverDate:null},{downloadUrl:'https://private.invalid/token'}])
      assert.throws(()=>s.override('issue','magpi-137',patch,source,1));
    assert.equal(s.get('issue','magpi-137').revision,1);assert.equal(s.changes().length,3);
    const unknown=s.refresh('issue','magpi-special',{...issue,coverDate:null,datePrecision:'season',coverLabel:'Summer 2024',kind:'special'},source,0);
    assert.equal(unknown.document.coverDate,null);
  }finally{s.close();}
});
test('metadata records, overrides and incremental cursor survive restart',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/metadata-'));const filename=path.join(root,'metadata.sqlite');
  let s=new MetadataStore(filename);s.refresh('publication','magpi',{title:'The MagPi'},source,0);s.override('publication','magpi',{title:'Corrected'},source,1);s.close();
  s=new MetadataStore(filename);try{assert.equal(s.list('publication')[0].document.title,'Corrected');assert.equal(s.changes(1,1)[0].revision,2);assert.throws(()=>s.changes(-1));}finally{s.close();}
});
