import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBacklog} from '../src/backlog.mjs';
test('backlog uses effective parent monitoring while explicit issue overrides remain independent',()=>{
 const ids=['active','stale','disabled','excluded','orphan','explicit','optout','future-new','future-old'],issues=ids.map(id=>({id,document:{editionId:'en',coverLabel:id,status:'publisher-verified'}})),parent={editionId:'en',enabled:true,revision:2,selectedIssueIds:['active','stale','disabled']};
 const monitors=ids.map(issueId=>({issueId,enabled:issueId!=='optout',parentEditionId:issueId==='orphan'?'missing':issueId.startsWith('future')?'future':'en',parentRevision:issueId==='stale'?1:2}));delete monitors.find(m=>m.issueId==='explicit').parentEditionId;monitors.find(m=>m.issueId==='disabled').parentEditionId='off';
 const rows=buildBacklog({issues,editions:[{id:'en',document:{publicationId:'p',label:'English'}}],publications:[{id:'p',document:{title:'Magazine'}}],jobs:[],monitors,publicationMonitors:[parent,{...parent,editionId:'off',enabled:false},{editionId:'future',enabled:true,revision:2,mode:'future',baselineIds:['future-old']}]});
 assert.deepEqual(rows.filter(row=>row.monitored).map(row=>row.issueId),['active','explicit','future-new']);assert.equal(rows[0].publicationId,'p');assert.equal(rows[0].editionId,'en');
 const withoutParents=buildBacklog({issues,editions:[],publications:[],jobs:[],monitors});assert.deepEqual(withoutParents.filter(row=>row.monitored).map(row=>row.issueId),['explicit']);assert.equal(withoutParents[0].editionId,null);assert.equal(withoutParents[0].publicationId,null);
});
test('backlog distinguishes copies, missing records, in-progress downloads and attention',()=>{
 const issues=['a','b','c','d'].map(id=>({id,document:{editionId:'en',coverLabel:id,status:'publisher-verified'}}));
 const rows=buildBacklog({issues,editions:[{id:'en',document:{publicationId:'p',label:'English'}}],publications:[{id:'p',document:{title:'Magazine'}}],jobs:[{id:'1',issueId:'a',state:'imported',import:{sha256:'same'}},{id:'2',issueId:'a',state:'imported',import:{sha256:'same'}},{id:'3',issueId:'b',state:'submitting'},{id:'4',issueId:'c',state:'attention'}],monitors:[{issueId:'d',enabled:true}]});
 assert.deepEqual(rows.map(r=>r.status),['available','in-progress','attention','missing']);assert.equal(rows[0].verifiedCopies,2);assert.equal(rows[0].distinctContents,1);assert.equal(rows[3].monitored,true);
});
test('imported label without checksum is not evidence of a verified library copy',()=>{
 const [row]=buildBacklog({issues:[{id:'a',document:{status:'publisher-verified'}}],editions:[],publications:[],jobs:[{issueId:'a',state:'imported'}],monitors:[]});assert.equal(row.status,'missing');
});
test('unverified source candidates do not become confirmed missing issues',()=>{
 const [row]=buildBacklog({issues:[{id:'candidate',document:{status:'local-unverified',coverLabel:'December'}}],editions:[],publications:[],jobs:[],monitors:[]});assert.equal(row.status,'metadata-review');
});
test('a monitored forecast issue is wanted, and is never reported as verified',()=>{
 const issues=[{id:'f',document:{editionId:'en',coverLabel:'March 2026',status:'forecast'}},{id:'u',document:{editionId:'en',coverLabel:'February 2026',status:'user-verified'}},{id:'l',document:{editionId:'en',coverLabel:'January 2026',status:'local-unverified'}}];
 const rows=buildBacklog({issues,editions:[{id:'en',document:{publicationId:'p',label:'English'}}],publications:[{id:'p',document:{title:'Magazine'}}],jobs:[],monitors:issues.map(i=>({issueId:i.id,enabled:true})),publicationMonitors:[]});
 assert.deepEqual(rows.map(row=>[row.issueId,row.status,row.monitored,row.metadataStatus]),[['f','missing',true,'forecast'],['u','missing',true,'user-verified'],['l','metadata-review',true,'local-unverified']]);});
test('an issue whose date is still to come is not released, and one without a date is',()=>{
 const issue=(id,coverDate,extra={})=>({id,document:{editionId:'en',coverLabel:id,coverDate,status:'forecast',...extra}});
 const rows=buildBacklog({today:'2026-12-24',issues:[issue('day-past','2026-12-24'),issue('day-future','2026-12-25'),issue('month-now','2026-12'),issue('month-future','2027-01'),issue('year-now','2026'),issue('year-future','2027'),issue('undated',null),issue('released-early','2027-01',{releaseDate:'2026-12-20',releaseDateStatus:'confirmed'}),issue('released-late','2026-12',{releaseDate:'2026-12-28',releaseDateStatus:'estimated'})],editions:[],publications:[],jobs:[],monitors:[]});
 assert.deepEqual(rows.map(row=>[row.issueId,row.released]),[['day-past',true],['day-future',false],['month-now',true],['month-future',false],['year-now',true],['year-future',false],['undated',true],['released-early',true],['released-late',false]]);
 assert.equal(rows[0].coverDate,'2026-12-24');assert.equal(rows[6].coverDate,null);
});
