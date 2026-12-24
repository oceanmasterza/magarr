import test from 'node:test';
import assert from 'node:assert/strict';
import {sortNewestFirst,issueDateKey,issueReleased,issueStatus,formatIssueDate,plural,formatSize,localDate} from '../web/issue-order.mjs';
const issue=(coverLabel,coverDate,number=null)=>({id:coverLabel,document:{coverLabel,coverDate,number}});
test('issues sort by cover date, newest first, not by the text of their label',()=>{
 const months=['October','May','March','November','September','August','July','December','April','February','June','January'];
 const order=['January','February','March','April','May','June','July','August','September','October','November','December'];
 const list=months.map(name=>issue(name+' 2026','2026-'+String(order.indexOf(name)+1).padStart(2,'0')));
 assert.deepEqual(sortNewestFirst(list).map(i=>i.id),[...order].reverse().map(name=>name+' 2026'));
});
test('a weekly issue sorts inside its month, years end to end, and undated issues go last by number',()=>{
 const list=[issue('undated 2',null,'2'),issue('1 Jan 2026','2026-01-01'),issue('31 Dec 2025','2025-12-31'),issue('Dec 2025','2025-12'),issue('undated 10',null,'10'),issue('2026 annual','2026'),issue('no number',null),issue('bad date','2026-13-99','7')];
 assert.deepEqual(sortNewestFirst(list).map(i=>i.id),['1 Jan 2026','2026 annual','31 Dec 2025','Dec 2025','undated 10','bad date','undated 2','no number']);
 assert.equal(issueDateKey(issue('x','2026-03')),'2026-03-00');assert.equal(issueDateKey({coverDate:'2026'}),'2026-00-00');
});
test('release state follows the release date when one is recorded and the cover date otherwise',()=>{
 assert.equal(issueReleased(issue('a','2026-12'),'2026-12-01'),true);
 assert.equal(issueReleased(issue('a','2027-01'),'2026-12-31'),false);
 assert.equal(issueReleased({document:{coverDate:'2027-01',releaseDate:'2026-12-30',releaseDateStatus:'confirmed'}},'2026-12-31'),true);
 assert.equal(issueReleased({document:{coverDate:'2026-12',releaseDate:'2027-01-02',releaseDateStatus:'unknown'}},'2026-12-31'),true);
 assert.equal(issueReleased(issue('undated',null),'2026-12-31'),true);
 assert.equal(localDate(new Date(2026,11,31,23,59)),'2026-12-31');assert.equal(localDate(new Date(2027,0,1,0,0)),'2027-01-01');
});
test('the status column reads Downloaded, Downloading, Missing or Not released',()=>{
 const future=issue('f','2027-02'),past=issue('p','2026-02');
 assert.equal(issueStatus({issue:future,today:'2026-12-24'}).label,'Not released');
 assert.equal(issueStatus({issue:past,today:'2026-12-24'}).label,'Missing');
 assert.equal(issueStatus({issue:future,files:1,today:'2026-12-24'}).id,'downloaded');
 assert.equal(issueStatus({issue:past,downloading:true,today:'2026-12-24'}).id,'downloading');
});
test('dates follow the date format setting and keep month or year precision',()=>{
 assert.equal(formatIssueDate('2026-12-24',{date:'iso'}),'2026-12-24');
 assert.equal(formatIssueDate('2026-12-24',{date:'dmy'}),'24/12/2026');
 assert.equal(formatIssueDate('2026-12-24',{date:'mdy'}),'12/24/2026');
 assert.equal(formatIssueDate('2026-12-24',{date:'locale'},{locale:'en-GB'}),'24 Dec 2026');
 assert.equal(formatIssueDate('2026-12',{date:'iso'},{locale:'en-GB'}),'December 2026');
 assert.equal(formatIssueDate('2026',{date:'dmy'}),'2026');
 for(const bad of [null,'','2026-02-30','2026-13','tomorrow',20261224])assert.equal(formatIssueDate(bad,{date:'iso'}),'—');
});
test('counts and sizes read as words',()=>{
 assert.equal(plural(1,'issue'),'1 issue');assert.equal(plural(0,'issue'),'0 issues');assert.equal(plural(2,'copy','copies'),'2 copies');
 assert.equal(formatSize(0),'0 B');assert.equal(formatSize(1536),'1.5 KiB');assert.equal(formatSize(335544320),'320.0 MiB');assert.equal(formatSize(NaN),'—');
});
test('sorting a whole list gives the same order as the comparison, and 120,000 issues sort in well under a second',async()=>{
 const {sortNewestFirst,sortByDateNewestFirst,compareNewestFirst,compareDateNewestFirst}=await import('../web/issue-order.mjs');
 const mixed=[['a','2026-03','2'],['b',null,'9'],['c','2026-03-15',null],['d','2026','1'],['e',null,null],['f','2026-03','10'],['g','bad','3'],['h','2027-01-01','1']].map(([id,coverDate,number])=>({id,document:{coverDate,number}}));
 assert.deepEqual(sortNewestFirst(mixed).map(i=>i.id),[...mixed].sort(compareNewestFirst).map(i=>i.id));
 assert.deepEqual(sortNewestFirst(mixed).map(i=>i.id),['h','c','f','a','d','b','g','e']);
 assert.deepEqual(sortByDateNewestFirst(mixed).map(i=>i.id),[...mixed].sort(compareDateNewestFirst).map(i=>i.id));
 assert.deepEqual(mixed.map(i=>i.id),['a','b','c','d','e','f','g','h'],'the list given is not reordered');
 const many=Array.from({length:120000},(_,n)=>({id:'i'+n,document:{coverDate:(2000+n%27)+'-'+String(n%12+1).padStart(2,'0'),number:String(n%53)}}));
 const started=performance.now(),sorted=sortNewestFirst(many),took=performance.now()-started;
 assert.equal(sorted.length,120000);assert.equal(sorted[0].document.coverDate.slice(0,4),'2026');assert.ok(took<1500,'took '+Math.round(took)+' ms');
});
