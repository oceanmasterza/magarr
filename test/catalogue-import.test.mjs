import test from 'node:test';
import assert from 'node:assert/strict';
import {MetadataStore} from '../src/metadata-store.mjs';
import {importCatalogue} from '../src/catalogue-import.mjs';
const catalogue={schemaVersion:1,format:'magarr-catalogue',purpose:'local-transfer',redistributionApproved:false,publications:[{id:'p',document:{title:'Example'}}],editions:[{id:'e',document:{publicationId:'p',label:'English',language:'en'}}],issues:[{id:'i',document:{editionId:'e',coverLabel:'Winter',coverDate:null,datePrecision:'season',kind:'regular',status:'publisher-verified'}}]};
test('transfer preview is read-only and confirmed import remains unverified and idempotent',()=>{
 const store=new MetadataStore(':memory:');try{
  const preview=importCatalogue(store,{catalogue});assert.equal(preview.additions.length,3);assert.equal(store.list('publication').length,0);
  assert.throws(()=>importCatalogue(store,{catalogue,confirmed:true}),e=>e.status===409);
  const result=importCatalogue(store,{catalogue,confirmed:true,previewDigest:preview.previewDigest});assert.equal(result.imported,3);assert.equal(store.get('issue','i').document.status,'local-import-unverified');
  const again=importCatalogue(store,{catalogue});assert.equal(again.unchanged.length,3);assert.equal(importCatalogue(store,{catalogue,confirmed:true,previewDigest:again.previewDigest}).imported,0);
 }finally{store.close();}
});
test('conflicts and stale previews cannot overwrite local corrections',()=>{
 const store=new MetadataStore(':memory:');try{
  const preview=importCatalogue(store,{catalogue});store.refresh('publication','p',{title:'Local correction'},{provider:'test',record:'local:test',retrievedAt:new Date().toISOString()},0);
  assert.throws(()=>importCatalogue(store,{catalogue,confirmed:true,previewDigest:preview.previewDigest}),e=>e.code==='import_preview_changed');
  const current=importCatalogue(store,{catalogue});assert.equal(current.conflicts.length,1);
  assert.throws(()=>importCatalogue(store,{catalogue,confirmed:true,previewDigest:current.previewDigest}),e=>e.code==='catalogue_import_conflicts');assert.equal(store.list('issue').length,0);assert.equal(store.get('publication','p').document.title,'Local correction');
 }finally{store.close();}
});
test('invalid parent/date/extra fields fail before writes; failed batches roll back records and history',()=>{
 const store=new MetadataStore(':memory:');try{
  for(const patch of [{editionId:'absent'},{coverDate:'2024-02-31',datePrecision:'day'},{downloadUrl:'private'}]){const invalid=structuredClone(catalogue);Object.assign(invalid.issues[0].document,patch);assert.throws(()=>importCatalogue(store,{catalogue:invalid}));assert.equal(store.list('publication').length,0);}
  assert.throws(()=>store.insertBatch([{kind:'publication',id:'p',document:{title:'Rollback'}},{kind:'issue',id:'i',document:catalogue.issues[0].document}],{provider:'test',record:'local:test',retrievedAt:new Date().toISOString()}));assert.equal(store.list('publication').length,0);assert.equal(store.changes().length,0);
 }finally{store.close();}
});
