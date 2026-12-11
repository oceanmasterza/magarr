import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolveRelease} from '../src/matcher.mjs';
const catalogue=JSON.parse(await readFile(new URL('../data/verified-issues.json',import.meta.url))).issues;
test('official title abbreviation requires a cover month and preserves missing-language review',()=>{
 assert.equal(resolveRelease({title:'Raspberry.Pi.Official.June.2026.HYBRID.MAGAZINE'},catalogue).decision,'review');
 assert.equal(resolveRelease({title:'Raspberry.Pi.Official.June.2026 [ENG / PDF]'},catalogue).issueId,'magpi-en-166');
 for(const title of ['Raspberry Pi Official Handbook June 2026 [ENG / PDF]','Raspberry Pi Official Projects June 2026 [ENG / PDF]','Raspberry Pi Official June 2026 Annual [ENG / PDF]','Raspberry Pi Official June 2026 [GER / PDF]'])assert.notEqual(resolveRelease({title},catalogue).decision,'catalogue-matched');
});
test('renamed magazine shorthand resolves explicit issue and date while books remain separate',()=>{
 for(const [n,date] of [['160','December 2025'],['161','January 2026'],['163','March 2026'],['166','June 2026']]){
  const result=resolveRelease({title:`Raspberry Pi - Issue ${n} ${date} [ENG / PDF]`},catalogue);
  assert.equal(result.decision,'catalogue-matched');assert.equal(result.issueId,`magpi-en-${n}`);
 }
 for(const title of ['Raspberry Pi User Manual - June 2026 [ENG / PDF]','Raspberry Pi Handbook - Issue 166 June 2026 [ENG / PDF]','Raspberry Pi for Beginners - June 2026 [ENG / PDF]','Raspberry Pi Pico - Issue 166 June 2026 [ENG / PDF]','Raspberry Pi Tricks and Tips - June 2026 [ENG / PDF]'])assert.equal(resolveRelease({title},catalogue).decision,'rejected');
});
test('renamed magazine shorthand retains conflict, pack and language safeguards',()=>{
 for(const title of ['Raspberry Pi - Issue 166 May 2026 [ENG / PDF]','Raspberry Pi - Issue 166 June 2026 [GER / PDF]','Raspberry Pi - Issue 166 June 2026 [PDF]','Raspberry Pi Magazine - 2026 Full Year [ENG / PDF]','Raspberry Pi - Issue 166 June 2026 UK [ENG / PDF]'])assert.notEqual(resolveRelease({title},catalogue).decision,'catalogue-matched');
 assert.equal(resolveRelease({title:'Raspberry Pi 2026 06 [ENG / PDF]'},catalogue).issueId,'magpi-en-166');
});
