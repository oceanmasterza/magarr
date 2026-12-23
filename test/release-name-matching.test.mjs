import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCoverDate,resolveRelease} from '../src/matcher.mjs';
import {evaluateQuality} from '../src/quality.mjs';

// Synthetic catalogue. Release names follow shapes seen on indexers.
const issue=(id,publicationId,publicationTitle,edition,extra)=>({id,publicationId,publicationTitle,publicationAliases:[],edition,language:'en',status:'publisher-verified',kind:'regular',...extra});
const catalogue=[
 issue('gw-2026-03','gw',"Gardeners' World",'UK',{coverDate:'2026-03'}),
 issue('gw-2026-07','gw',"Gardeners' World",'UK',{coverDate:'2026-07',coverLabel:'July-August 2026'}),
 issue('flower-142','flower','Flower Magazine','UK',{number:'142',coverDate:'2026-05'}),
 issue('flower-us-142','flower','Flower Magazine','US',{number:'142',coverDate:'2026-05'}),
 issue('hg-2026-04','hg','House & Garden','UK',{coverDate:'2026-04-02'}),
 issue('week-1500','week','The Week','UK',{number:'1500',coverDate:'2026-03-14'}),
 issue('week-1501','week','The Week','UK',{number:'1501',coverDate:'2026-03-21'}),
 issue('cafe-9','cafe','Café Living','UK',{number:'9'}),
 issue('wood-spring','wood','Woodland Quarterly','UK',{coverLabel:'Spring 2026'}),
 issue('ag-2026-01','ag','Australian Geographic','Australia',{coverDate:'2026-01'})
];
const assume={assumeUntaggedLanguage:true};
// [release name, expected issue id or null, expected decision when not matched]
const table=[
 ['Gardeners World - March 2026 (True PDF)','gw-2026-03'],
 ["Gardeners' World - March 2026 (True PDF)",'gw-2026-03'],
 ['Gardener’s World March 2026 PDF','gw-2026-03'],
 ['Gardeners.World.March.2026.HYBRID.MAGAZINE.eBook-GROUP','gw-2026-03'],
 ['Gardeners World UK - March 2026','gw-2026-03'],
 ['Gardeners World Magazine - Mar 2026 PDF','gw-2026-03'],
 ['Gardeners World 2026-03 PDF','gw-2026-03'],
 ['Gardeners World - July-August 2026 PDF','gw-2026-07'],
 ['Gardeners World - Jul/Aug 2026 PDF','gw-2026-07'],
 ['Gardeners World - April 2026 PDF',null,'review'],
 ['Gardeners World - March 2025 PDF',null,'review'],
 ['Gardeners World US - March 2026 PDF',null,'rejected'],
 ['Gardeners World Australia - March 2026 PDF',null,'rejected'],
 ['Gardeners World Collection 2020-2026 PDF',null,'review'],
 ['Gardeners World Annual 2026 PDF',null,'review'],
 ['Gardeners World Kids - March 2026 PDF',null,'rejected'],
 ['Gardeners Weekly - March 2026 PDF',null,'rejected'],
 ['Gardeners World - March 2026 [GER / PDF]',null,'rejected'],
 ['Gardeners World S01E03 March 2026 WEBRip x264',null,'rejected'],
 ['Flower.Magazine.UK.Issue.142.2026.HYBRID.MAGAZINE.eBook-GROUP','flower-142'],
 ['Flower Magazine USA - Issue 142 2026 PDF','flower-us-142'],
 ['Flower Magazine - Issue 142 2026 PDF',null,'review'],
 ['Flower UK #142 May 2026 PDF','flower-142'],
 ['Flower UK - No. 0142 - May 2026 PDF','flower-142'],
 ['Flower UK Issue 143 2026 PDF',null,'review'],
 ['Flower UK Issue 142 2025 PDF',null,'review'],
 ['Flower Arranging Monthly - May 2026 PDF',null,'rejected'],
 ['Flower Garden - Issue 142 2026 PDF',null,'rejected'],
 ['House and Garden - April 2026 PDF','hg-2026-04'],
 ['House & Garden UK - April 2026 PDF','hg-2026-04'],
 ['House.and.Garden.2.April.2026.PDF','hg-2026-04'],
 ['House Beautiful - April 2026 PDF',null,'rejected'],
 ['The Week UK - 14 March 2026 PDF','week-1500'],
 ['Week UK - Issue 1501 - 21 March 2026 PDF','week-1501'],
 ['The Week UK - 2026-03-21 PDF','week-1501'],
 ['The Week UK - March 2026 PDF',null,'review'],
 ['The Week UK - Issues 1500-1501 PDF',null,'review'],
 ['The Week Junior - 14 March 2026 PDF',null,'rejected'],
 ['Cafe Living Issue 9 PDF','cafe-9'],
 ['Cafe Living Issue 9 2026 PDF',null,'review'],
 ['Woodland Quarterly - Spring 2026 PDF','wood-spring'],
 ['Woodland Quarterly - Autumn 2026 PDF',null,'review'],
 ['Australian Geographic - January 2026 PDF','ag-2026-01'],
 ['Australian Geographic UK - January 2026 PDF',null,'rejected']
];
test('release names resolve to the right magazine and issue, and near-misses do not',()=>{
 assert.ok(table.length>=30);
 for(const [title,expected,decision] of table){
  const result=resolveRelease({title},catalogue,assume);
  assert.equal(result.issueId,expected,title+' → '+result.decision+' '+result.reasons.join(','));
  assert.equal(result.decision,expected?'catalogue-matched':decision,title+' → '+result.reasons.join(','));
 }
});
test('an untagged release stays in review unless the caller assumes the wanted language',()=>{
 const strict=resolveRelease({title:'Gardeners World - March 2026 (True PDF)'},catalogue);
 assert.equal(strict.decision,'review');assert.equal(strict.issueId,'gw-2026-03');assert.deepEqual(strict.reasons,['language-unverified']);
 assert.equal(resolveRelease({title:'Gardeners World - March 2026 [ENG / PDF]'},catalogue).issueId,'gw-2026-03');
});
test('ISO day dates are dates, and only a day range beside a month is an unresolved range',()=>{
 assert.deepEqual(parseCoverDate('Title 2026-03-21'),{label:'2026-03-21',value:'2026-03-21',precision:'day'});
 assert.equal(parseCoverDate('Title March 14-20 2026').precision,'unparsed-range');
 assert.equal(parseCoverDate('Title 24-7 Fitness April 2026').value,'2026-04');
});
test('scene magazine names without a format word are read as PDF claims',()=>{
 const size=40*1024*1024;
 assert.equal(evaluateQuality({title:'Flower.Magazine.UK.Issue.142.2026.HYBRID.MAGAZINE.eBook-GROUP',size}).format,'pdf');
 assert.equal(evaluateQuality({title:'Gardeners World - March 2026 (True PDF)',size}).format,'pdf');
 assert.equal(evaluateQuality({title:'Flower Magazine Issue 142 2026',size}).format,null);
 assert.equal(evaluateQuality({title:'Flower.Magazine.Issue.142.2026.RETAIL.MAGAZINE.eBook.EPUB-GROUP',size}).format,'epub');
});
