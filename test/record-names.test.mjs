import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalogueIndex,recordName,changeTitle,sourceName} from '../web/record-names.js';

const index=catalogueIndex({publications:{items:[{id:'source-ab974839e2315',document:{title:'The Example Weekly'}}]},editions:{items:[{id:'source-ed1',document:{publicationId:'source-ab974839e2315',label:'UK edition'}}]},issues:{items:[{id:'source-13ec0ebaca67',document:{editionId:'source-ed1',coverLabel:'19 December 2026'}},{id:'source-bare',document:{editionId:'source-ed1',coverDate:'2026-12'}}]}});
const id=/source-[0-9a-f]{3,}/;

test('History and Monitoring name the magazine and say what happened, never an internal id',()=>{
 assert.equal(recordName('issue','source-13ec0ebaca67',null,index),'The Example Weekly · 19 December 2026');
 assert.equal(recordName('issue','source-bare',null,index),'The Example Weekly · 2026-12');
 assert.equal(recordName('issue','source-gone',null,index),'Issue no longer in the library');
 assert.equal(recordName('edition','source-ed1',null,index),'The Example Weekly · UK edition');
 assert.equal(recordName('publication','source-nope',null,index),'Magazine no longer in the library');
 // A change carries the record as it was, with the user's edits over the source's values.
 assert.equal(changeTitle({kind:'publication',id:'source-ab974839e2315',action:'import',document:{base:{title:'Example Weekly'},overrides:{}}},index),'Added magazine · Example Weekly');
 assert.equal(changeTitle({kind:'publication',id:'source-ab974839e2315',action:'override',document:{base:{title:'Example Weekly'},overrides:{title:'The Example Weekly'}}},index),'Edited magazine · The Example Weekly');
 assert.equal(changeTitle({kind:'issue',id:'source-13ec0ebaca67',action:'import',document:{base:{editionId:'source-ed1',coverLabel:'19 December 2026'},overrides:{}}},index),'Added issue · The Example Weekly · 19 December 2026');
 assert.equal(changeTitle({kind:'issue',id:'source-x',action:'refresh',document:{base:{editionId:'source-unknown'},overrides:{}}},index),'Updated from its source issue · Issue no longer in the library');
 assert.equal(changeTitle({kind:'edition',id:'source-ed1',action:'merge',document:null},index),'Changed edition · The Example Weekly · UK edition');
 for(const change of [{kind:'issue',id:'source-13ec0ebaca67',action:'import',document:null},{kind:'issue',id:'source-ffffffffffff',action:'import',document:null},{kind:'thing',id:'source-13ec0ebaca67',action:'x',document:{base:{}}}])assert.doesNotMatch(changeTitle(change,index),id);
 assert.equal(sourceName('pocketmags'),'Pocketmags');assert.equal(sourceName('local-user'),'Entered here');assert.equal(sourceName('Internet Archive'),'Internet Archive');assert.equal(sourceName('source-13ec0ebaca67'),'Magazine source');assert.equal(sourceName(''),'Not recorded');assert.equal(sourceName(undefined),'Not recorded');
 const app=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
 assert.doesNotMatch(app,/card\(`\$\{item\.action\} · \$\{item\.id\}`/);assert.doesNotMatch(app,/card\(record\.title\|\|record\.issueId,/);
});
