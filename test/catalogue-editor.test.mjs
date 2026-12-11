import test from 'node:test';
import assert from 'node:assert/strict';
import {MetadataStore} from '../src/metadata-store.mjs';
import {addPublication,addIssue,addEdition} from '../src/catalogue-editor.mjs';
import {SearchService} from '../src/search.mjs';
import {defaultProfile} from '../src/quality.mjs';
test('additional editions remain separate and local overrides survive publisher refresh',()=>{
 const store=new MetadataStore(':memory:');try{
  const p=addPublication(store,{title:'Example',label:'UK',language:'en'}),edition=addEdition(store,{publicationId:p.publicationId,label:'French',language:'fr',market:'FR'});
  assert.equal(edition.document.language,'fr');assert.throws(()=>addEdition(store,{publicationId:p.publicationId,label:'FRENCH',language:'fr'}),/already exists/);
  assert.throws(()=>addEdition(store,{publicationId:'missing',label:'US',language:'en'}),/Unknown/);
  const before=store.get('publication',p.publicationId),evidence={provider:'local-user',record:'Edited publication title',retrievedAt:new Date().toISOString()};store.override('publication',p.publicationId,{title:'Preferred title'},evidence,before.revision);store.refresh('publication',p.publicationId,before.document,evidence,before.revision+1);assert.equal(store.get('publication',p.publicationId).document.title,'Preferred title');
 }finally{store.close();}
});
test('empty installs can create publications and explicitly verify issues without fabricating publisher verification',async()=>{
 const store=new MetadataStore(':memory:');try{
  const p=addPublication(store,{title:'Example Science',label:'UK',language:'en',market:'GB'});
  assert.equal(store.list('publication').length,1);assert.equal(store.list('issue').length,0);
  assert.throws(()=>addPublication(store,{title:'EXAMPLE SCIENCE',label:'UK',language:'en'}),/already exists/);
  const input={editionId:p.editionId,coverLabel:'December 2026',coverDate:'2026-12',datePrecision:'month',number:'123',evidence:'Checked publisher issue listing'};
  assert.throws(()=>addIssue(store,{...input,coverDate:'2026-13',verified:true}));assert.equal(store.list('issue').length,0);
  const record=addIssue(store,{...input,verified:true});assert.equal(record.document.status,'user-verified');
  assert.throws(()=>addIssue(store,input),/already exists/);
  const search=new SearchService({metadata:store,profiles:{list:()=>[{document:defaultProfile}]},indexerId:1,client:{search:async()=>[{title:'Example Science UK [ENG] Issue 123 December 2026 PDF',size:10000000}]}});
  const results=await search.search({query:'Example Science',issueId:record.id});assert.equal(results.items[0].issueId,record.id);assert.equal(results.items[0].eligible,true);
  const unverified=addIssue(store,{...input,number:'124',coverLabel:'January 2027',coverDate:'2027-01'});assert.equal(unverified.document.status,'local-unverified');
 }finally{store.close();}
});

