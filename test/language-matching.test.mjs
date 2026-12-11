import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRelease,resolveRelease} from '../src/matcher.mjs';
test('edition language preferences match explicit non-English evidence and reject conflicting tags',()=>{
 const issue={id:'fr-1',publicationId:'science-fr',publicationTitle:'Exemple Science',publicationAliases:[],edition:'France',language:'fr',status:'user-verified',kind:'regular',number:'1',coverDate:'2026-12'};
 const release={title:'Exemple Science Issue 1 December 2026 [FRENCH / PDF]'};
 assert.equal(parseRelease(release,[issue]).language,'fr');
 assert.equal(resolveRelease(release,[issue],{language:'fr',edition:'France'}).issueId,'fr-1');
 assert.equal(resolveRelease(release,[issue],{language:'en'}).decision,'rejected');
 assert.equal(resolveRelease({title:release.title+' [ENG]'},[issue],{language:'fr'}).decision,'rejected');
 assert.equal(resolveRelease(release,[{...issue,status:'local-unverified'}],{language:'fr'}).issueId,null);
});
