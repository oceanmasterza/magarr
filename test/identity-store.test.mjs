import {IdentityStore} from '../src/identity-store.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const result=publicationTitle=>({publicationTitle,issns:[],evidence:[],warnings:[]});
const raw={text:'Journal of Fine Art',vision:{title:'Fine Art Review'}};
const doc={title:'Fine Art Review',aliases:['Fine Arts Journal'],masthead:'Journal of Fine Art',publisher:'Example Press',edition:'UK · print',issns:['0028-792X'],confirmed:true};
test('user-confirmed title survives restart and can be removed without losing public data',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'idtest-')),file=path.join(dir,'identity.sqlite');
 let db=new IdentityStore(file);
 try{
  const {id}=db.review(doc);
  db.import('wikidata',[{id:'Q1',title:'Other'}]);db.close();db=new IdentityStore(file);
  for(const s of ['Fine Arts Journal','Fine Art Review','Journal of Fine Art','Example Press','0028792X'])assert.equal(db.search(s).total,1);
  const match=db.suggest(result('Fine Arts Journal'),raw);
  assert.equal(match.publicationTitle,doc.title);
  assert.deepEqual(match.referenceIssns,doc.issns);assert.deepEqual(match.issns,[]);
  assert.deepEqual(db.forget(id),{removed:1});assert.equal(db.search('Fine Art').total,0);assert.equal(db.counts().wikidata,1);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('review requires confirmation and a valid checksum',()=>{
 const db=new IdentityStore(':memory:');
 try{
  for(const x of [{...doc,confirmed:false},{...doc,issns:['1234-5678']},{...doc,title:' '}])assert.throws(()=>db.review(x));
  assert.throws(()=>db.forget('library:foo'));assert.deepEqual(db.counts(),{});
 }finally{db.close();}
});
test('ambiguous aliases do not change title or silently insert ISSNs',()=>{
 const db=new IdentityStore(':memory:');
 try{
  db.review(doc);db.review({...doc,title:'Regional Review',issns:['1047-5141']});
  const r=db.suggest(result('Fine Arts Journal'),{text:'',vision:{}});
  assert.equal(r.publicationTitle,'Fine Arts Journal');assert.deepEqual(r.issns,[]);
  assert.ok(r.warnings.some(s=>s.includes('Several magazines match')));
 }finally{db.close();}
});
test('evidence may retrieve a record but never writes a new identity',()=>{
 const db=new IdentityStore(':memory:');
 try{
  db.import('wikidata',[{...doc,id:'Q123'}]);
  const r=db.suggest({...result('Unrelated story'),issns:['0028-792X']},raw);
  assert.equal(r.publicationTitle,doc.title);
  assert.equal(db.suggest(result('Unrelated story'),{vision:{},text:''}).references.length,0);
  assert.deepEqual(db.counts(),{wikidata:1});
 }finally{db.close();}
});
test('refresh removes stale library editions only',()=>{
 const db=new IdentityStore(':memory:');
 try{
  db.review(doc);
  db.syncLibrary({list:k=>k==='edition'?[{id:'e',document:{publicationId:'p'}}]:[{id:'p',document:{title:'Library Example'}}]});
  assert.equal(db.search('library example').total,1);
  db.syncLibrary({list:()=>[]});assert.equal(db.search('library example').total,0);assert.equal(db.counts().reviewed,1);
 }finally{db.close();}
});
