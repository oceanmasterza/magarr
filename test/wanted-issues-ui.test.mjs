import test from 'node:test';import assert from 'node:assert/strict';import {renderWantedIssues} from '../web/wanted-issues.js';
class Node{constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.attributes={};this.value='';this._text='';this.isConnected=true;}get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}set textContent(v){this._text=String(v);this.children=[];}append(...n){this.children.push(...n);}replaceChildren(...n){this._text='';this.children=n;}setAttribute(k,v){this.attributes[k]=v;}before(n){this.controls=n;}get cells(){return this.children;}get rows(){return this.children;}get tHead(){return this.children.find(n=>n.tagName==='THEAD');}get tBodies(){return this.children.filter(n=>n.tagName==='TBODY');}}
const issue=(n,extra={})=>({issueId:'issue-'+n,publication:'Magazine '+n,edition:'English',coverLabel:'January 2024',number:String(n),status:'missing',monitored:true,metadataStatus:'publisher-verified',...extra});
async function harness(run){const old=globalThis.document;globalThis.document={createElement:t=>new Node(t),createTextNode:text=>{const n=new Node('text');n.textContent=text;return n;}};try{await run({document:globalThis.document,storage:{getItem:()=>null,setItem:()=>{}}});}finally{globalThis.document=old;}}
test('all monitored missing explicitly reviews the full scope and excludes active jobs and opt-outs',()=>harness(async options=>{
 const calls=[];
 const items=[...Array.from({length:103},(_,i)=>issue(i)),issue('off',{monitored:false}),issue('busy',{status:'in-progress'})];
 const ui=renderWantedIssues(new Node('div'),async(route,request)=>{
  const ids=JSON.parse(request.body).issueIds;
  calls.push(ids);
  return {queued:ids,skipped:[]};
 },{...options,items});
 ui.controller.controls.preset.value='unmonitored';
 ui.controller.controls.preset.onchange();
 ui.controls.searchAll.onclick();
 assert.match(ui.controls.review.textContent,/All pages and filters: Queue 103/);
 assert.equal(calls.length,0);
 ui.controls.cancel.onclick();
 await ui.controls.confirm.onclick();
 assert.equal(calls.length,0);
 ui.controls.searchAll.onclick();
 await ui.controls.confirm.onclick();
 assert.deepEqual(calls.map(ids=>ids.length),[100,3]);
 assert.deepEqual(calls.flat(),items.slice(0,103).map(item=>item.issueId));
}));
test('Wanted selection follows visible page/filter but persists across pages and requires explicit confirmation',()=>harness(async options=>{const calls=[],ui=renderWantedIssues(new Node('div'),async(route,request)=>{const ids=JSON.parse(request.body).issueIds;calls.push({route,ids});return{queued:ids,skipped:[]};},{...options,items:[...Array.from({length:30},(_,i)=>issue(i)),issue('off',{monitored:false}),issue('active',{status:'in-progress'})]});ui.controls.selectPage.onclick();assert.equal(ui.selected.size,25);ui.controller.controls.next.onclick();ui.controls.selectPage.onclick();assert.equal(ui.selected.size,30);assert.equal(ui.boxes.get('issue-off').disabled,true);assert.equal(ui.boxes.get('issue-active').disabled,true);ui.controls.search.onclick();assert.equal(calls.length,0);assert.equal(ui.controls.review.hidden,false);await ui.controls.confirm.onclick();assert.equal(calls[0].route,'monitors/search');assert.equal(calls[0].ids.length,30);assert.equal(ui.selected.size,0);assert.match(ui.controls.message.textContent,/30 searches queued/);}));
test('Wanted batches retain only unsuccessful selections on partial errors and never double-submit while busy',()=>harness(async options=>{let calls=0,release;const gate=new Promise(r=>release=r),ui=renderWantedIssues(new Node('div'),async(route,request)=>{calls++;if(calls===1){await gate;return{queued:JSON.parse(request.body).issueIds,skipped:[]};}throw Error('fixture offline');},{...options,items:Array.from({length:101},(_,i)=>issue(i))});for(const box of ui.boxes.values()){box.checked=true;box.onchange();}ui.controls.search.onclick();const pending=ui.controls.confirm.onclick();await ui.controls.confirm.onclick();assert.equal(calls,1);release();await pending;assert.equal(calls,2);assert.deepEqual([...ui.selected],['issue-100']);assert.match(ui.controls.message.textContent,/100 searches queued before an error/);assert.equal(ui.controls.review.hidden,true);ui.panel.isConnected=false;ui.controls.search.onclick();await ui.controls.confirm.onclick();assert.equal(calls,2);}));
test('Wanted filter/sort retains row interactive identity and hides available imports',()=>harness(async options=>{const selected=[],ui=renderWantedIssues(new Node('div'),async()=>{throw Error('No queue expected');},{...options,items:[issue(2),issue(1,{monitored:false}),issue(3,{status:'available'})],onInteractiveSearch:item=>selected.push(item.issueId)});assert.equal(ui.controller.rows.length,2);ui.controller.controls.preset.value='unmonitored';ui.controller.controls.preset.onchange();const row=ui.table.tBodies[0].rows[0];assert.equal(row.dataset.issueId,'issue-1');row.cells.at(-1).children[0].onclick();assert.deepEqual(selected,['issue-1']);ui.controls.selectPage.onclick();assert.equal(ui.selected.size,0);}));
