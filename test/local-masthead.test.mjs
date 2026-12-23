import test from 'node:test';
import assert from 'node:assert/strict';
import {IdentityStore} from '../src/identity-store.mjs';
import {readLocalEvidence,localMastheadIndex} from '../src/local-masthead.mjs';

test('a benchmark with masked filenames cannot read prior GPU answers',()=>{
 const boxes=[{t:'Paper Review',x:10,y:20,w:450,h:140,c:0.98}];
 const sample=readLocalEvidence(boxes,{raw:{vision:{title:'Wrong title'},text:'Wrong text',codes:[]}});
 assert.equal(sample.first,'Paper Review');
 assert.equal(sample.text,'Paper Review');
 assert.equal(JSON.stringify(sample).includes('Wrong'),false);
});
test('repeated publication domains retrieve a catalogue title rather than a story',()=>{
 const db=new IdentityStore(':memory:');
 try{
  db.import('catalogue',[{id:'title',title:'Paper Review'}]);
  const sample=readLocalEvidence([{t:'Heading',x:0,y:0,w:300,h:150,c:.94}],{head:'paperreview.com',pages:Array(10).fill('paperreview.com')});
  const match=localMastheadIndex(db)(sample);
  assert.equal(match.title,'Paper Review');
  assert.equal(db.search('').total,0);
 }finally{db.close();}
});
test('a validated publication statement outranks the display headline',()=>{
 const db=new IdentityStore(':memory:');
 try{
  const sample=readLocalEvidence([],{ids:['Paper Review (ISSN 0028-792X) is published monthly']});
  assert.equal(localMastheadIndex(db)(sample).title,'Paper Review');
 }finally{db.close();}
});
