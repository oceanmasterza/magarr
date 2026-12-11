import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveRelease} from '../src/matcher.mjs';
const release={title:'The MagPi - Issue 137, January 2024 [ENG / PDF]'};
const issue={id:'137',publicationId:'pilot-magpi',edition:'English',language:'en',number:'137',coverDate:'2024-01',status:'publisher-verified',kind:'regular'};
test('explicit BBC Focus / BBC Science Focus co-title collection reaches review, not automatic import',()=>{
 const result=resolveRelease({title:'BBC Focus / BBC Science Focus - Full Year 2019 + 3 Special Issues [ENG / PDF]'},[]);
 assert.equal(result.parsed.publicationId,'pilot-science-focus');assert.equal(result.decision,'review');assert.equal(result.issueId,null);
});
test('catalogue language must agree with release language even without an explicit preference',()=>{
  for(const language of ['de','fr',null,undefined])assert.notEqual(resolveRelease(release,[{...issue,language}]).decision,'catalogue-matched');
  assert.equal(resolveRelease(release,[issue]).issueId,'137');
});
test('regular release cannot silently select a supplement with the same number and date',()=>{
  assert.notEqual(resolveRelease(release,[{...issue,kind:'supplement'}]).decision,'catalogue-matched');
  assert.equal(resolveRelease(release,[issue,{...issue,id:'supplement',kind:'supplement'}]).issueId,'137');
});
test('unresolved edition source records are never promoted into automated matches',()=>{
  assert.notEqual(resolveRelease(release,[{...issue,status:'source-verified-edition-unresolved'}]).decision,'catalogue-matched');
  assert.notEqual(resolveRelease(release,[{...issue,status:'distributor-verified'}]).decision,'catalogue-matched');
});
test('locally catalogued titles and aliases match without a source-code publication entry',()=>{
 const custom={...issue,id:'custom-137',publicationId:'my-publication',publicationTitle:'Example Maker Monthly',publicationAliases:['EM Monthly']};
 for(const title of ['Example Maker Monthly Issue 137 January 2024 [ENG / PDF]','EM Monthly Issue 137 January 2024 [ENG / PDF]'])assert.equal(resolveRelease({title},[custom]).issueId,custom.id);
 const collision={...custom,id:'other-137',publicationId:'different-publication'};assert.notEqual(resolveRelease({title:'EM Monthly Issue 137 January 2024 [ENG / PDF]'},[custom,collision]).decision,'catalogue-matched');
});
test('generic catalogue aliases do not swallow sibling publications; an explicit longer title can identify the sibling',()=>{
 const parent={...issue,publicationId:'national-geographic',publicationTitle:'National Geographic'};
 const title='National Geographic Kids Issue 137 January 2024 [ENG / PDF]';
 assert.notEqual(resolveRelease({title},[parent]).decision,'catalogue-matched');
 const child={...parent,id:'kids-137',publicationId:'national-geographic-kids',publicationTitle:'National Geographic Kids'};
 assert.equal(resolveRelease({title},[parent,child]).issueId,'kids-137');
});
