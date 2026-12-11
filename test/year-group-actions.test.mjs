import test from 'node:test';
import assert from 'node:assert/strict';
import * as source from '../src/year-group-actions.mjs';
import {renderYearGroupActions,applyYearMonitor,yearMonitorRequests,coverYearKey as webCoverYearKey,yearGroupSelection as webSelection} from '../web/year-group-actions.js';

const {coverYearKey,issueIdsForYear,searchEligibleIssueIds,yearGroupSelection,yearMonitorPlan}=source;

class Node{constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.attributes={};this.value='';this._text='';this.isConnected=true;}get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}set textContent(v){this._text=String(v);this.children=[];}append(...n){this.children.push(...n);}setAttribute(k,v){this.attributes[k]=v;}}

function issue(id,coverDate,extra={}){
 const metadata=extra.metadataStatus??extra.document?.status??'publisher-verified';
 return {...extra,id,publicationTitle:extra.publicationTitle||'Magazine',status:extra.status??'missing',monitored:extra.monitored??true,metadataStatus:metadata,monitor:extra.monitor??null,publicationMonitor:extra.publicationMonitor??null,document:{editionId:'edition-1',number:'1',coverLabel:'Cover',status:metadata,...extra.document,coverDate}};
}
async function harness(run){const old=globalThis.document;globalThis.document={createElement:t=>new Node(t)};try{await run(globalThis.document);}finally{globalThis.document=old;}}

test('year bucketing keeps month-only dates and leaves undated issues out of numeric years',()=>{
 const month={id:'month',coverDate:'2024-06',datePrecision:'month',status:'missing',monitored:true};
 const before=structuredClone(month);
 const issues=[month,{id:'day',coverDate:'2024-06-15'},{id:'year',coverDate:'2024'},{id:'january',coverDate:'2024-01',datePrecision:'month'},{id:'none',coverDate:null,datePrecision:'unknown'},{id:'blank',coverDate:''},{id:'season',document:{coverDate:null,datePrecision:'season'}},{id:'prev',coverDate:'2023-12'},{id:'nested',coverDate:'2023-01',document:{coverDate:'2024-02'}},{id:'label',coverDate:'Winter'}];
 assert.equal(coverYearKey(month),'2024');
 assert.deepEqual(month,before);
 assert.notEqual(coverYearKey(month),'2024-06-01');
 assert.equal(coverYearKey({coverDate:'2024-01',datePrecision:'month'}),'2024');
 assert.equal(coverYearKey({coverDate:null,datePrecision:'unknown'}),'Undated');
 assert.equal(Number.isFinite(Number(coverYearKey({coverDate:null}))),false);
 assert.equal(coverYearKey({coverDate:'Winter'}),'Wint');
 assert.deepEqual(issueIdsForYear(issues,'2024'),['month','day','year','january','nested']);
 assert.deepEqual(issueIdsForYear(issues,'Undated'),['none','blank','season']);
 assert.deepEqual(issueIdsForYear(issues,'2023'),['prev']);
 assert.deepEqual(webCoverYearKey(month),coverYearKey(month));
 assert.deepEqual(webSelection(issues,'2024'),yearGroupSelection(issues,'2024'));
});

test('search eligibility excludes available, unmonitored, unverified, and other years',()=>{
 const issues=[
  issue('yes','2024-03'),
  issue('month','2024-11',{document:{datePrecision:'month'}}),
  issue('available','2024-03',{status:'available'}),
  issue('downloaded','2024-04',{libraryStatus:'available',status:'available'}),
  issue('off','2024-05',{monitored:false}),
  issue('progress','2024-06',{status:'in-progress'}),
  issue('review','2024-07',{status:'metadata-review'}),
  issue('raw','2024-08',{metadataStatus:'local-unverified',monitored:true,status:'missing'}),
  issue('other','2023-03'),
  issue('plain','2025-01',{monitored:false,monitor:{enabled:false,revision:9,query:'Leave this opt-out',profileId:'magazine-pdf',protocol:'torrent',indexerId:null,intervalMinutes:360}}),
  issue('held','2024-09',{monitored:true,monitor:{enabled:true,revision:2,parentEditionId:'edition-1',query:'Inherited',profileId:'magazine-pdf',protocol:'torrent',indexerId:null,intervalMinutes:360}}),
  issue('explicit','2024-10',{monitored:true,monitor:{enabled:true,revision:3,query:'Already on',profileId:'magazine-pdf',protocol:'torrent',indexerId:null,intervalMinutes:360}}),
  issue('opt','2024-12',{monitored:false,monitor:{enabled:false,revision:4,query:'Turn on',profileId:'magazine-pdf',protocol:'usenet',indexerId:2,intervalMinutes:120}}),
  issue('shelf','2024-01',{status:'available',monitored:false}),
 ];
 const plan=yearMonitorPlan(issues,'2024');
 assert.deepEqual(searchEligibleIssueIds(issues,'2024'),['yes','month','held','explicit']);
 assert.deepEqual(plan.searchIssueIds,['yes','month','held','explicit']);
 assert.equal(plan.searchIssueIds.includes('available'),false);
 assert.equal(plan.searchIssueIds.includes('off'),false);
 assert.equal(plan.searchIssueIds.includes('raw'),false);
 assert.equal(plan.searchIssueIds.includes('other'),false);
 assert.equal(plan.searchIssueIds.includes('plain'),false);
 assert.equal(plan.searchIssueIds.includes('shelf'),false);
 assert.deepEqual(plan.enableIssueIds,['off','opt','shelf']);
 assert.equal(plan.enableIssueIds.includes('opt'),true);
 assert.equal(plan.enableIssueIds.includes('explicit'),false);
 assert.equal(plan.enableIssueIds.includes('held'),false);
 assert.equal(plan.enableIssueIds.includes('plain'),false);
 assert.equal(plan.enableIssueIds.includes('other'),false);
 assert.equal(plan.retainsExistingFiles,true);
 assert.equal(plan.keepsOutsideYearOptOuts,true);
 assert.equal(plan.deletesFiles,undefined);
});

test('search waits for confirmation, posts monitors/search in batches of 100, and skips an empty year',()=>harness(async()=>{
 const eligible=Array.from({length:101},(_,i)=>issue('s'+String(i).padStart(3,'0'),'2024-08'));
 const items=[issue('available','2024-08',{status:'available'}),issue('off','2024-08',{monitored:false}),issue('other','2023-08'),issue('undated',null),issue('raw','2024-02',{metadataStatus:'local-unverified'}),...eligible];
 const calls=[];
 let release;
 const gate=new Promise(resolve=>{release=resolve;});
 const host=new Node('div');
 const ui=renderYearGroupActions(host,{year:'2024',issues:items,api:async(route,request)=>{const body=JSON.parse(request.body);calls.push({route,method:request.method,ids:body.issueIds});if(calls.length===1)await gate;return {queued:body.issueIds,skipped:[]};}});
 ui.controls.search.onclick();
 assert.equal(calls.length,0);
 assert.equal(ui.controls.review.hidden,false);
 assert.match(ui.controls.notice.textContent,/Searches run one at a time and may automatically download eligible releases/);
 assert.match(ui.controls.notice.textContent,/All existing torrents and original files are retained/);
 const pending=ui.controls.confirm.onclick();
 await ui.controls.confirm.onclick();
 assert.equal(calls.length,1);
 assert.equal(ui.controls.monitor.disabled,true);
 assert.equal(ui.controls.search.disabled,true);
 release();
 await pending;
 assert.equal(calls.length,2);
 assert.equal(calls[0].route,'monitors/search');
 assert.equal(calls[0].method,'POST');
 assert.equal(calls[0].ids.length,100);
 assert.deepEqual(calls[1].ids,['s100']);
 assert.equal(calls.some(call=>call.ids.includes('available')||call.ids.includes('off')||call.ids.includes('other')||call.ids.includes('undated')||call.ids.includes('raw')),false);
 assert.match(ui.controls.message.textContent,/101 searches queued/);
}));

test('search posts nothing when no issue in the year is eligible or the host is detached',()=>harness(async()=>{
 const calls=[];
 const api=async(route,request)=>{calls.push({route,body:JSON.parse(request.body)});return {queued:[],skipped:[]};};
 const idle=renderYearGroupActions(new Node('div'),{year:'2024',issues:[issue('available','2024-01',{status:'available'}),issue('off','2024-02',{monitored:false}),issue('other','2023-01')],api});
 idle.controls.search.onclick();
 await idle.controls.confirm.onclick();
 assert.equal(calls.length,0);
 assert.equal(idle.controls.review.hidden,true);
 assert.match(idle.controls.message.textContent,/No monitored missing issues in this year/);
 const host=new Node('div');
 const detached=renderYearGroupActions(host,{year:'2024',issues:[issue('yes','2024-03'),issue('open','2024-05',{monitored:false})],api});
 host.isConnected=false;
 detached.controls.search.onclick();
 await detached.controls.confirm.onclick();
 await detached.controls.monitor.onclick();
 assert.equal(calls.length,0);
 const later=new Node('div');
 const shown=renderYearGroupActions(later,{year:'2024',issues:[issue('yes','2024-04')],api});
 shown.controls.search.onclick();
 assert.equal(shown.controls.review.hidden,false);
 later.isConnected=false;
 await shown.controls.confirm.onclick();
 assert.equal(calls.length,0);
 assert.equal(shown.controls.review.hidden,false);
}));

test('monitor plan enables only this year and PUT monitors stops on the first error',()=>harness(async()=>{
 const monitorRecord=(revision,extra)=>({enabled:extra.enabled,revision,query:extra.query,profileId:'magazine-pdf',protocol:extra.protocol||'torrent',indexerId:extra.indexerId??null,intervalMinutes:extra.intervalMinutes||360,...extra});
 const issues=[
  issue('new','2024-03',{monitored:false}),
  issue('opt','2024-06',{monitored:false,document:{datePrecision:'month'},monitor:monitorRecord(4,{enabled:false,query:'Magazine opt',protocol:'usenet',indexerId:2,intervalMinutes:120})}),
  issue('explicit','2024-07',{monitor:monitorRecord(3,{enabled:true,query:'Already on'})}),
  issue('held','2024-08',{monitor:monitorRecord(2,{enabled:true,query:'Inherited',parentEditionId:'edition-1'})}),
  issue('outside','2023-04',{monitored:false,monitor:monitorRecord(8,{enabled:false,query:'Keep off'})}),
 ];
 const plan=yearMonitorPlan(issues,'2024');
 assert.deepEqual(plan.enableIssueIds,['new','opt']);
 assert.equal(plan.issueIds.includes('outside'),false);
 const requests=yearMonitorRequests(issues,'2024');
 assert.deepEqual(requests.requests.map(body=>body.issueId),['new','opt']);
 assert.equal(requests.requests[1].enabled,true);
 assert.equal(requests.requests[1].expectedRevision,4);
 const calls=[];
 const host=new Node('div');
 const ui=renderYearGroupActions(host,{year:'2024',issues,api:async(route,request)=>{const body=JSON.parse(request.body);calls.push({route,method:request.method,body});if(body.issueId==='opt')throw new Error('revision_conflict');return {revision:body.expectedRevision+1};}});
 await ui.controls.monitor.onclick();
 assert.equal(calls.length,2);
 assert.equal(calls[0].route,'monitors');
 assert.equal(calls[0].method,'PUT');
 assert.equal(calls[0].body.enabled,true);
 assert.equal(calls[0].body.issueId,'new');
 assert.equal(calls[0].body.expectedRevision,0);
 assert.equal(calls[0].body.query,'Magazine 1');
 assert.equal(calls[1].body.issueId,'opt');
 assert.equal(calls[1].body.enabled,true);
 assert.equal(calls[1].body.expectedRevision,4);
 assert.equal(calls[1].body.query,'Magazine opt');
 assert.equal(calls[1].body.protocol,'usenet');
 assert.equal(calls[1].body.indexerId,2);
 assert.equal(calls[1].body.intervalMinutes,120);
 assert.equal(Object.hasOwn(calls[0].body,'delete'),false);
 assert.equal(calls.some(call=>call.body.issueId==='outside'||call.body.issueId==='explicit'||call.body.issueId==='held'),false);
 assert.match(ui.controls.message.textContent,/1 issue monitored before an error: revision_conflict/);
 assert.match(ui.controls.message.textContent,/Existing torrents and original files are retained/);
 const direct=[];
 await assert.rejects(()=>applyYearMonitor(async(route,request)=>{const body=JSON.parse(request.body);direct.push(body);if(direct.length===2)throw new Error('stop');return {};},{requests:[{issueId:'a',expectedRevision:0,enabled:false,query:'Magazine a',profileId:'magazine-pdf',protocol:'torrent',indexerId:null,intervalMinutes:360},{issueId:'b',expectedRevision:1,enabled:false,query:'Magazine b',profileId:'magazine-pdf',protocol:'torrent',indexerId:null,intervalMinutes:360},{issueId:'c',expectedRevision:0,enabled:true,query:'Magazine c',profileId:'magazine-pdf',protocol:'torrent',indexerId:null,intervalMinutes:360}]}),/1 issue monitored before an error: stop/);
 assert.deepEqual(direct.map(body=>body.issueId),['a','b']);
 assert.equal(direct[0].enabled,true);
 const stopped=await applyYearMonitor(async()=>{throw new Error('should not post');},{requests:[{issueId:'a',expectedRevision:0,query:'Magazine a',profileId:'magazine-pdf',protocol:'torrent',indexerId:null,intervalMinutes:360}],connected:()=>false});
 assert.equal(stopped.succeeded,0);
 assert.equal(stopped.stopped,true);
}));
