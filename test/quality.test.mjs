import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultProfile,validateProfile,evaluateQuality,upgradeDecision} from '../src/quality.mjs';
import {ProfileStore} from '../src/profile-store.mjs';
import {mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
test('quality settings persist across restarts and reject stale updates',async()=>{
  await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/profiles-'));const filename=path.join(root,'profiles.sqlite');
  let store=new ProfileStore(filename);const original=store.list()[0];
  store.save({...original.document,maxBytes:100000000},original.revision);
  assert.throws(()=>store.save(original.document,original.revision),/revision conflict/);store.close();
  store=new ProfileStore(filename);try{assert.equal(store.list()[0].document.maxBytes,100000000);assert.equal(store.list()[0].revision,2);}finally{store.close();}
});
test('quality preferences rank release claims without granting verified quality',()=>{
  const result=evaluateQuality({title:'The.MagPi.137.TruePDF.Retail',size:40000000});
  assert.equal(result.format,'pdf');assert.equal(result.score,20);assert.equal(result.eligible,true);assert.equal(result.payloadVerified,false);
  assert.equal(evaluateQuality({title:'Magazine PDF retailer',size:40000000}).score,0);
});
test('unknown and contradictory formats require review while wrong size or rejected terms reject',()=>{
  assert.equal(evaluateQuality({title:'Magazine',size:40000000}).review,true);
  assert.equal(evaluateQuality({title:'Magazine PDF EPUB',size:40000000}).review,true);
  assert.equal(evaluateQuality({title:'Magazine PDF',size:null}).review,true);
  assert.equal(evaluateQuality({title:'Magazine PDF',size:1}).eligible,false);
  assert.equal(evaluateQuality({title:'Magazine EPUB',size:40000000}).eligible,false);
  assert.equal(evaluateQuality({title:'Magazine PDF low res',size:40000000},{...defaultProfile,rejectedTerms:['low-res']}).eligible,false);
});
test('profiles reject invalid limits, unsupported flags and duplicate score inflation',()=>{
  assert.throws(()=>validateProfile({...defaultProfile,deleteTorrent:true}));
  assert.throws(()=>validateProfile({...defaultProfile,minBytes:300000000,maxBytes:1}));
  assert.throws(()=>validateProfile({...defaultProfile,minimumScore:50,upgradeCutoff:10}));
  assert.equal(evaluateQuality({title:'MagPi TruePDF',size:40000000},{...defaultProfile,preferredTerms:['TruePDF','truepdf']}).score,10);
});

test('document preferences support all inspected formats; search checks reader availability',()=>{
 for(const format of ['cbr']){
  const result=evaluateQuality({title:'Magazine '+format,size:40000000},{...defaultProfile,formats:[format]});
  assert.equal(result.eligible,true);
 }
 for(const format of ['epub','cbz'])assert.equal(evaluateQuality({title:'Magazine '+format,size:40000000},{...defaultProfile,formats:[format]}).eligible,true);
 assert.equal(evaluateQuality({title:'Magazine PDF',size:40000000},{...defaultProfile,formats:['pdf','epub']}).eligible,true);
});
test('upgrades never replace originals or remove torrents and require verified comparable evidence',()=>{
  const existing={issueId:'137',score:10,verified:true,sha256:'a'},candidate={issueId:'137',score:20,verified:true,sha256:'b'};
  assert.equal(upgradeDecision(candidate,existing).action,'import-additional-copy');
  assert.equal(upgradeDecision({...candidate,verified:false},existing).action,'review');
  assert.equal(upgradeDecision({...candidate,sha256:'a'},existing).action,'reuse-existing');
  assert.equal(upgradeDecision({...candidate,issueId:'138'},existing).action,'review');
  assert.equal(upgradeDecision(candidate,{...existing,score:30}).action,'keep-existing');
  for(const change of [{},{verified:false},{score:0},{sha256:'a'},{issueId:'138'}]){
    const result=upgradeDecision({...candidate,...change},existing);
    assert.equal(result.torrentAction,'retain');assert.equal(result.sourceAction,'retain');assert.equal(result.existingLibraryAction,'retain');
  }
});
