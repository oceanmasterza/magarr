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
test('Wanted batches retain only unsuccessful selections on partial errors and never double-submit while busy',()=>harness(async options=>{let calls=0,release;const gate=new Promise(r=>release=r),ui=renderWantedIssues(new Node('div'),async(route,request)=>{calls++;if(calls===1){await gate;return{queued:JSON.parse(request.body).issueIds,skipped:[]};}throw Error('fixture offline');},{...options,items:Array.from({length:101},(_,i)=>issue(i))});for(let page=0;page<5;page++){for(const row of ui.table.tBodies[0].rows){const box=ui.boxes.get(row.dataset.issueId);box.checked=true;box.onchange();}ui.controller.controls.next.onclick();}ui.controls.search.onclick();const pending=ui.controls.confirm.onclick();await ui.controls.confirm.onclick();assert.equal(calls,1);release();await pending;assert.equal(calls,2);assert.deepEqual([...ui.selected],['issue-100']);assert.match(ui.controls.message.textContent,/100 searches queued before an error/);assert.equal(ui.controls.review.hidden,true);ui.panel.isConnected=false;ui.controls.search.onclick();await ui.controls.confirm.onclick();assert.equal(calls,2);}));
test('Wanted filter/sort retains row interactive identity and hides available imports',()=>harness(async options=>{const selected=[],ui=renderWantedIssues(new Node('div'),async()=>{throw Error('No queue expected');},{...options,items:[issue(2),issue(1,{monitored:false}),issue(3,{status:'available'})],onInteractiveSearch:item=>selected.push(item.issueId)});assert.equal(ui.controller.rows.length,2);ui.controller.controls.preset.value='unmonitored';ui.controller.controls.preset.onchange();const row=ui.table.tBodies[0].rows[0];assert.equal(row.dataset.issueId,'issue-1');row.cells.at(-1).children[0].onclick();assert.deepEqual(selected,['issue-1']);ui.controls.selectPage.onclick();assert.equal(ui.selected.size,0);}));
test('Wanted builds only the rows of the visible page while filters, sorting and select all cover every issue',()=>harness(async options=>{
 let built=0;const document={...options.document,createElement:tag=>{if(tag==='tr')built++;return options.document.createElement(tag);}};
 const ui=renderWantedIssues(new Node('div'),async()=>({queued:[],skipped:[]}),{...options,document,items:Array.from({length:5000},(_,i)=>issue(i))});
 assert.equal(ui.table.tBodies[0].rows.length,25);assert.equal(built,26);
 ui.controls.searchAll.onclick();assert.equal(ui.selected.size,5000);
 ui.controller.controls.next.onclick();assert.equal(built,51);
 assert.equal(ui.boxes.get('issue-30').checked,true,'a row built later shows the selection made before');
 ui.controller.controls.search.value='magazine 4999';ui.controller.controls.search.oninput();
 assert.deepEqual(ui.table.tBodies[0].rows.map(row=>row.dataset.issueId),['issue-4999']);assert.equal(built,52);
}));
test('Unmonitor Selected passes only the selected issues, clears them on success and keeps them on failure',()=>harness(async options=>{
 const received=[];let failNext=false;
 const ui=renderWantedIssues(new Node('div'),async()=>{throw Error('No API call expected');},{...options,items:[issue(1),issue(2),issue(3,{monitored:false})],onUnmonitorSelected:async chosen=>{if(failNext)throw Error('fixture offline');received.push(chosen.map(item=>item.issueId));return {changed:chosen.length};}});
 assert.equal(ui.controls.unmonitor.disabled,true);
 await ui.controls.unmonitor.onclick();
 assert.deepEqual(received,[]);
 for(const id of ['issue-1','issue-2']){ui.boxes.get(id).checked=true;ui.boxes.get(id).onchange();}
 assert.equal(ui.boxes.get('issue-3').disabled,true);
 assert.equal(ui.controls.unmonitor.disabled,false);
 await ui.controls.unmonitor.onclick();
 assert.deepEqual(received,[['issue-1','issue-2']]);
 assert.equal(ui.selected.size,0);
 assert.match(ui.controls.message.textContent,/2 issues are no longer monitored/);
 ui.boxes.get('issue-1').checked=true;ui.boxes.get('issue-1').onchange();failNext=true;
 await ui.controls.unmonitor.onclick();
 assert.deepEqual([...ui.selected],['issue-1']);
 assert.equal(ui.controls.message.textContent,'fixture offline');
 assert.equal(ui.controls.unmonitor.disabled,false);
}));
test('Search review says so when no indexer is set up and never queues by itself',()=>harness(async options=>{
 const routes=[];
 const ui=renderWantedIssues(new Node('div'),async route=>{routes.push(route);return {connections:{document:{}}};},{...options,checkIndexers:true,items:[issue(1)]});
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.deepEqual(routes,['ui-settings','indexer-instances']);
 assert.equal(ui.controls.indexerNotice.hidden,false);
 // An indexer set up in Magarr itself counts: no notice.
 const own=renderWantedIssues(new Node('div'),async route=>route==='indexer-instances'?{revision:1,items:[{id:'nz'}]}:{connections:{document:{}}},{...options,checkIndexers:true,items:[issue(1)]});
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(own.controls.indexerNotice.hidden,true);
 assert.match(ui.controls.indexerNotice.textContent,/No indexer is set up yet/);
 ui.controls.searchAll.onclick();
 assert.match(ui.controls.review.textContent,/No indexer is set up yet \(Settings → Indexers\)/);
 assert.deepEqual(routes,['ui-settings','indexer-instances']);
}));
test('Wanted lists released issues only, newest cover date first, and sorts the date column by date',()=>harness(async options=>{
 const ui=renderWantedIssues(new Node('div'),async()=>({queued:[],skipped:[]}),{...options,dateSettings:{date:'iso'},items:[issue('may',{coverLabel:'May 2026',coverDate:'2026-05'}),issue('future',{coverLabel:'March 2027',coverDate:'2027-03',released:false}),issue('dec',{coverLabel:'5 December 2026',coverDate:'2026-12-05',released:true}),issue('undated',{coverLabel:'Summer special',coverDate:null}),issue('oct',{coverLabel:'October 2026',coverDate:'2026-10'})]});
 const ids=()=>ui.table.tBodies[0].rows.map(row=>row.dataset.issueId);
 assert.deepEqual(ids(),['issue-dec','issue-oct','issue-may','issue-undated']);
 assert.equal(ui.table.tBodies[0].rows[0].cells[5].textContent,'2026-12-05');
 const header=ui.table.tHead.rows[0].cells[5];assert.match(header.textContent,/^Cover date/);
 header.children[0].onclick();assert.deepEqual(ids(),['issue-undated','issue-may','issue-oct','issue-dec']);
 header.children[0].onclick();assert.deepEqual(ids(),['issue-dec','issue-oct','issue-may','issue-undated']);
 assert.equal(ui.controls.selection.textContent,'');ui.controls.selectPage.onclick();assert.equal(ui.controls.selection.textContent,'4 issues selected');
}));
test('Wanted puts its buttons in the page toolbar when one is given and says one line when nothing is missing',()=>harness(async options=>{
 const toolbar=new Node('div'),ui=renderWantedIssues(new Node('div'),async()=>({}),{...options,toolbarHost:toolbar,items:[issue(1,{status:'available'})],onUnmonitorSelected:async()=>({}),onManualImport:()=>{}});
 assert.match(toolbar.textContent,/Search Selected.*Search All.*Unmonitor Selected.*Manual Import/);assert.doesNotMatch(ui.panel.textContent,/Search Selected/);assert.match(ui.panel.textContent,/No missing issues/);
}));
