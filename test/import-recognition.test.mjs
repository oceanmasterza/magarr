import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseImportFilename,rankImportPublications,recognizeImport} from '../web/import-recognition.js';
const fixtures=JSON.parse(readFileSync(new URL('./fixtures/import-recognition-covers.json',import.meta.url),'utf8'));
test('general searches, release separators, abbreviated dates and month ranges',()=>{
 const publications=[{id:'h',document:{title:'Beckett Hockey'}},{id:'b',document:{title:'BBC Science Focus'}}];
 const search=rankImportPublications('',publications,{query:'hockey'});assert.equal(search[0].id,'h');assert(search[0].score<1);
 assert.equal(rankImportPublications('Hockey Beckett - Oct 2026.pdf',publications)[0].id,'h');
 const parsed=parseImportFilename('BBC.Science.Focus.No.489.2026.HYBRID.MAGAZiNE.eBook-LiBRiCiDE.pdf');assert.equal(parsed.title,'BBC Science Focus');assert.equal(parsed.number,'489');assert.equal(parsed.coverDate,'2026');assert.equal(parsed.datePrecision,'year');
 assert.equal(parseImportFilename('Beckett Hockey - Nov 2026.pdf').coverDate,'2026-11');
 const range=parseImportFilename('Copacetic - Oct-Nov 2026.pdf');assert.equal(range.coverLabel,'Oct-Nov 2026');assert.equal(range.coverDate,'');assert.deepEqual(range.dateRange,{start:'2026-10',end:'2026-11',precision:'month'});
 assert.equal(parseImportFilename('2000 AD - Issue 2500.pdf').title,'2000 AD');
 const missing=recognizeImport('Beckett Hockey - Nov 2026.pdf',{publications,editions:[{id:'e',document:{publicationId:'h'}}],issues:[]});assert.equal(missing.status,'new-issue');assert.equal(missing.draft.coverDate,'2026-11');
});
test('all 17 inspected cover titles rank against filename proposals without changing evidence',()=>{
 const pubs=fixtures.map((f,i)=>({id:String(i),document:{title:f.title}}));assert.equal(fixtures.length,17);
 for(let i=0;i<fixtures.length;i++){const ranked=rankImportPublications(fixtures[i].filename,pubs);assert.equal(ranked[0]?.id,String(i),fixtures[i].filename);assert.equal(parseImportFilename(fixtures[i].filename).verified,false);}
});
test('numbers, country variants and spelling ambiguity stay conservative',()=>{
 const publications=['The 200 Greatest Horror Films','The 100 Greatest Horror Films','The Big Issue','Scape UK','Scape US','Copacetic'].map((title,i)=>({id:String(i),document:{title}}));
 assert.equal(rankImportPublications('The 200 Greatest Horror Films - October 2026.pdf',publications).length,1);
 assert.equal(parseImportFilename('The Big Issue - 12 October 2026.pdf').title,'The Big Issue');
 assert.equal(recognizeImport('Scape UK - October 2026.pdf',{publications,editions:[]}).status,'ambiguous');
 assert.equal(recognizeImport('Copactetic - October 2026.pdf',{publications}).status,'ambiguous');
 assert.equal(rankImportPublications('Unrelated - October 2026.pdf',publications).length,0);
});
test('exact issues reuse, missing issues draft, conflicts and multiple editions need review',()=>{
 const catalogue={publications:[{id:'p',document:{title:'Example',aliases:['Example Monthly']}}],editions:[{id:'e',document:{publicationId:'p'}}],issues:[{id:'i',document:{editionId:'e',coverLabel:'October 2026',coverDate:'2026-10',datePrecision:'month'}}]};
 assert.equal(recognizeImport('Example Monthly - October 2026.pdf',catalogue).issueId,'i');
 assert.equal(recognizeImport('Example - November 2026.pdf',catalogue).status,'new-issue');
 catalogue.issues[0].document.coverDate='2026-11';assert.equal(recognizeImport('Example - October 2026.pdf',catalogue).status,'conflict');
 catalogue.editions.push({id:'e2',document:{publicationId:'p'}});assert.equal(recognizeImport('Example - October 2026.pdf',catalogue).status,'ambiguous');
 assert.equal(parseImportFilename('Example - February 31, 2026.pdf').coverDate,'');
 assert.equal(parseImportFilename('Example - October-November 2026.pdf').coverDate,'');
});
