import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveRelease,parseCoverDate} from '../src/matcher.mjs';
import {SearchService} from '../src/search.mjs';
import {defaultProfile} from '../src/quality.mjs';

// A quarterly whose issues are labelled by season, as a retailer lists them. Synthetic.
const mk=(id,pub,title,extra)=>({id,publicationId:pub,publicationTitle:title,publicationAliases:[],edition:'UK',language:'en',kind:'regular',status:'publisher-verified',...extra});
const arranger=labels=>Object.entries(labels).map(([id,coverLabel])=>mk(id,'fa','The Flower Arranger',{coverLabel}));
const catalogue=[
 ...arranger({'fa-spring-26':'Spring 2026','fa-winter-25':'Winter 2025','fa-summer-25':'Summer 2025','fa-autumn-24':'Autumn 2024','fa-winter-2627':'Winter 26/27','fa-autumn-26':'Autumn-26','fa-summer':'Summer'}),
 ...Object.entries({'tw-2526':'Winter 25/26','tw-2627':'Winter 26/27','tw-2026':'Spring 2026'}).map(([id,coverLabel])=>mk(id,'tw','Two Winters',{coverLabel})),
 mk('ed-uk','ed','Editions Sample',{coverLabel:'Spring 2026'}),mk('ed-us','ed','Editions Sample',{coverLabel:'Spring 2026',edition:'US'}),
 mk('gw-mar','gw',"BBC Gardeners' World Magazine",{coverDate:'2026-03'})
];
const on={assumeUntaggedLanguage:true};
const resolve=(title,preference=on)=>resolveRelease({title,size:5e7},catalogue,preference);

test('a season and year in a release name finds the issue with that season and year',()=>{
 for(const [title,id] of [
  ['The Flower Arranger - Spring 2026 (True PDF)','fa-spring-26'],
  ['The Flower Arranger - Winter 2025 (True PDF)','fa-winter-25'],
  ['The.Flower.Arranger.Summer.2025.HYBRID.MAGAZINE.eBook-GROUP','fa-summer-25'],
  ['Flower Arranger - Fall 2024 PDF','fa-autumn-24'],
  ['The Flower Arranger - Autumn 2026 PDF','fa-autumn-26'],       // label "Autumn-26"
  ['The Flower Arranger - Winter 2026 PDF','fa-winter-2627'],      // label "Winter 26/27"
  ['The Flower Arranger - Winter 2026/27 PDF','fa-winter-2627'],
  ['The Flower Arranger - Winter 2026-27 PDF','fa-winter-2627'],
  ['The Flower Arranger - Winter 2027 PDF','fa-winter-2627']
 ]){const result=resolve(title);assert.equal(result.issueId,id,title+' → '+result.reasons);assert.equal(result.decision,'catalogue-matched',title);assert.deepEqual(result.reasons,['publisher-issue-identity-matched'],title);}
});

test('a different year, a season with no year, and two possible issues stay in review',()=>{
 for(const title of [
  'The Flower Arranger - Spring 2025 PDF',      // no Spring 2025 issue
  'The Flower Arranger - Winter 2024 PDF',      // Winter 2025 and Winter 26/27 are other years
  'The Flower Arranger - Summer 2026 PDF',      // "Summer 2025" and a "Summer" with no year: neither is 2026
  'The Flower Arranger - Summer PDF',           // no year in the release
  'Two Winters - Winter 2026 PDF',              // Winter 25/26 and Winter 26/27 both fit
  'Two Winters - Winter 2026 Spring 2026 PDF'
 ]){const result=resolve(title);assert.equal(result.issueId,null,title);assert.equal(result.decision,'review',title);}
 assert.equal(resolve('Two Winters - Winter 2025 PDF').issueId,'tw-2526');
 assert.equal(resolve('Two Winters - Winter 2027 PDF').issueId,'tw-2627');
 assert.equal(resolve('Two Winters - Winter 2025/26 PDF').issueId,'tw-2526');   // a span names one winter exactly
 assert.equal(resolve('Two Winters - Winter 2026/27 PDF').issueId,'tw-2627');
 assert.equal(parseCoverDate('Title - Summer 26'),null);                        // a bare two-digit number is not read as a year in a release name
});

test('with the untagged-language setting off the release is review with its issue named; on, it is a match',()=>{
 const off=resolve('The Flower Arranger - Spring 2026 (True PDF)',{});
 assert.equal(off.decision,'review');assert.equal(off.issueId,'fa-spring-26');assert.deepEqual(off.reasons,['language-unverified']);
 const tagged=resolve('The Flower Arranger - Spring 2026 [ENG / PDF]',{});
 assert.equal(tagged.decision,'catalogue-matched');assert.equal(tagged.issueId,'fa-spring-26');
 const german=resolve('The Flower Arranger - Spring 2026 [GER / PDF]',{});
 assert.equal(german.decision,'rejected');assert.equal(german.issueId,null);
 // The monthly case.
 const monthlyOn=resolve('BBC Gardeners World - March 2026 (True PDF)'),monthlyOff=resolve('BBC Gardeners World - March 2026 (True PDF)',{});
 assert.equal(monthlyOn.decision,'catalogue-matched');assert.equal(monthlyOn.issueId,'gw-mar');
 assert.equal(monthlyOff.decision,'review');assert.equal(monthlyOff.issueId,'gw-mar');assert.deepEqual(monthlyOff.reasons,['language-unverified']);
});

test('an unnamed edition is in doubt only when the publication has more than one',()=>{
 const several=resolve('Editions Sample - Spring 2026 PDF');
 assert.equal(several.decision,'review');assert.equal(several.issueId,null);assert.ok(several.reasons.includes('edition-unverified'));
 assert.equal(resolve('Editions Sample USA - Spring 2026 PDF').issueId,'ed-us');
 const missing=resolve('The Flower Arranger - Spring 2025 PDF');
 assert.equal(missing.reasons.includes('edition-unverified'),false);
 assert.ok(resolve('Unknown Title - Spring 2026 PDF').reasons.includes('edition-unverified'));
});

test('search: the season release is grabbed when the setting is on and shown against its issue when off',async()=>{
 const data={publication:[{id:'fa',document:{title:'The Flower Arranger',aliases:[]}}],edition:[{id:'uk',document:{publicationId:'fa',label:'UK',language:'en'}}],issue:[{id:'spring',document:{editionId:'uk',coverLabel:'Spring 2026',kind:'regular',status:'publisher-verified'}},{id:'winter',document:{editionId:'uk',coverLabel:'Winter 2025',kind:'regular',status:'publisher-verified'}}]};
 const rows=[{title:'The Flower Arranger - Spring 2026 (True PDF)',size:40000000,seeders:5,indexerId:1,guid:'s'},{title:'The Flower Arranger - Winter 2025 (True PDF)',size:40000000,seeders:5,indexerId:1,guid:'w'}];
 const service=assume=>new SearchService({assumeUntaggedLanguage:assume,metadata:{list:kind=>data[kind]},profiles:{list:()=>[{document:defaultProfile}]},client:{indexers:async()=>[{id:1,category:7010}],search:async()=>rows}});
 const off=await service(false).search({query:'Flower Arranger',indexerId:'all'});
 assert.deepEqual(off.items.map(item=>[item.issueId,item.eligible,item.decision]).sort(),[['spring',false,'review'],['winter',false,'review']]);
 assert.ok(off.items.every(item=>item.reasons.includes('language-unverified')&&!item.reasons.includes('edition-unverified')&&!item.reasons.includes('nonstandard-date-requires-review')));
 const on=await service(true).search({query:'Flower Arranger',indexerId:'all'});
 assert.deepEqual(on.items.map(item=>[item.issueId,item.eligible,item.decision]).sort(),[['spring',true,'catalogue-matched'],['winter',true,'catalogue-matched']]);
 const wanted=await service(false).search({query:'Flower Arranger',issueId:'spring',indexerId:'all'});
 assert.equal(wanted.items.find(item=>item.issueId==='spring').reasons.includes('not-requested-issue'),false);
 assert.ok(wanted.items.find(item=>item.issueId==='winter').reasons.includes('not-requested-issue'));
});
