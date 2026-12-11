import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SearchService} from '../src/search.mjs';
import {defaultProfile} from '../src/quality.mjs';

test('all observed UsefulTrash books and collections remain ineligible through search',async()=>{
 const {cases}=JSON.parse(await readFile(new URL('./fixtures/usefultrash-negative-releases.json',import.meta.url)));
 const {issues}=JSON.parse(await readFile(new URL('../data/verified-issues.json',import.meta.url)));
 const publications=[...new Set(issues.map(i=>i.publicationId))].map(id=>({id,document:{}}));
 const editions=issues.map(i=>({id:i.id+'-edition',document:{publicationId:i.publicationId,label:i.edition,language:i.language}}));
 const metadata={list:kind=>kind==='publication'?publications:kind==='edition'?editions:issues.map(i=>({id:i.id,document:{...i,editionId:i.id+'-edition'}}))};
 let now=0;
 const service=new SearchService({metadata,profiles:{list:()=>[{document:defaultProfile}]},indexerId:50,clock:()=>now,client:{search:async query=>cases.filter(c=>c.query===query).map(c=>c.release)}});
 let count=0;
 for(const query of new Set(cases.map(c=>c.query))){
  const result=await service.search({query});
  for(const item of result.items){count++;assert.equal(item.eligible,false,item.title);assert.notEqual(item.decision,'catalogue-matched',item.title);assert.equal(service.results.get(item.id).eligible,false);}
  now+=5001;
 }
 assert.equal(count,41);
});
