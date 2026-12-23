import test from 'node:test';import assert from 'node:assert/strict';import {enhancePersistentTable} from '../web/table-preferences.js';
import {updateDownloadProgress} from '../web/download-progress.js';
class Node{constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.attributes={};this.value='';this._text='';}get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}set textContent(value){this._text=String(value);this.children=[];}append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this._text='';this.children=[...nodes];}setAttribute(key,value){this.attributes[key]=value;}before(node){this.controls=node;}get cells(){return this.children;}get rows(){return this.children;}get tHead(){return this.children.find(node=>node.tagName==='THEAD');}get tBodies(){return this.children.filter(node=>node.tagName==='TBODY');}}
function table(){const t=new Node('table'),head=new Node('thead'),hr=new Node('tr'),body=new Node('tbody');for(const label of ['Number','Status','Actions']){const th=new Node('th');th.textContent=label;hr.append(th);}head.append(hr);for(let i=1;i<=30;i++){const row=new Node('tr');for(const text of [String(i),i%2?'Missing':'Downloaded','Open']){const td=new Node('td');td.textContent=text;row.append(td);}body.append(row);}t.append(head,body);return t;}
function harness(run){const original=globalThis.document;globalThis.document={createElement:tag=>new Node(tag),createTextNode:text=>{const node=new Node('#text');node.textContent=text;return node;}};const values=new Map(),storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};try{run({storage,values});}finally{if(original===undefined)delete globalThis.document;else globalThis.document=original;}}
test('queue telemetry updates detached pages and redraw applies updated progress ordering',()=>harness(({storage})=>{
 const t=table();t.tHead.rows[0].cells[1].textContent='Progress';
 for(const [index,row]of t.tBodies[0].rows.entries()){row.dataset.downloadJob='job-'+(index+1);row.cells[1].dataset.transferField='progress';row.querySelectorAll=()=>[row.cells[1]];}
 const controller=enhancePersistentTable(t,{viewId:'queue.telemetry',storage,defaultPageSize:10});
 t.tHead.rows[0].cells[1].children[0].onclick();controller.controls.next.onclick();
 assert.equal(controller.rows.length,30);assert.equal(t.tBodies[0].rows.length,10);
 updateDownloadProgress({querySelectorAll:()=>{throw Error('Must update retained rows');}},{items:Array.from({length:30},(_,i)=>({jobId:'job-'+(i+1),percent:30-i,status:'available'}))},{rows:controller.rows});
 controller.redraw();assert.equal(t.tBodies[0].rows[0].cells[0].textContent,'20');assert.equal(t.tBodies[0].rows[0].cells[1].textContent.trim(),'11.0%');
 controller.controls.next.onclick();assert.equal(t.tBodies[0].rows[0].cells[0].textContent,'10');assert.equal(t.tBodies[0].rows[0].cells[1].textContent.trim(),'21.0%');
 assert.ok(controller.rows.every(row=>row.cells[1].children[0].tagName==='PROGRESS'));
 controller.controls.search.value='30.0%';controller.controls.search.oninput();assert.equal(t.tBodies[0].rows.length,1);assert.equal(t.tBodies[0].rows[0].dataset.downloadJob,'job-1');
}));
test('unchanged telemetry does not detach focused rows or rewrite saved preferences',()=>harness(({storage})=>{
 let writes=0;
 const t=table(),controller=enhancePersistentTable(t,{viewId:'queue.focus',storage:{
  getItem:storage.getItem,setItem:(...args)=>{writes++;storage.setItem(...args);}
 }});
 const body=t.tBodies[0];
 body.replaceChildren=()=>assert.fail('unchanged page was detached');
 body.rows[0].cells[1].textContent='43%';
 controller.redraw();
 assert.equal(writes,1);
}));
test('real rows sort naturally, paginate and hide selected columns across pages with persistent view settings',()=>harness(({storage})=>{const t=table(),controller=enhancePersistentTable(t,{viewId:'activity.queue',storage});controller.controls.size.value='10';controller.controls.size.onchange();t.tHead.rows[0].cells[0].children[0].onclick();t.tHead.rows[0].cells[0].children[0].onclick();assert.equal(t.tBodies[0].rows[0].cells[0].textContent,'30');controller.controls.next.onclick();assert.equal(t.tBodies[0].rows[0].cells[0].textContent,'20');controller.controls.toggles[1].checked=false;controller.controls.toggles[1].onchange();assert.equal(t.tBodies[0].rows[0].cells[1].hidden,true);const reload=table(),restored=enhancePersistentTable(reload,{viewId:'activity.queue',storage});assert.equal(restored.preferences().page,1);assert.equal(reload.tBodies[0].rows[0].cells[0].textContent,'20');assert.equal(reload.tHead.rows[0].cells[1].hidden,true);assert.equal(reload.tHead.rows[0].cells[0].attributes['aria-sort'],'descending');const other=enhancePersistentTable(table(),{viewId:'wanted.missing',storage});assert.equal(other.preferences().pageSize,25);assert.equal(other.preferences().sortColumn,null);}));
test('named filters persist while free text and row data never enter local storage',()=>harness(({storage,values})=>{const filters=[{id:'missing',label:'Missing',predicate:row=>row.cells[1].textContent==='Missing'}],t=table(),controller=enhancePersistentTable(t,{viewId:'library.files',storage,filters});controller.controls.preset.value='missing';controller.controls.preset.onchange();assert.equal(t.tBodies[0].rows.length,15);controller.controls.search.value='https://private.invalid/?token=secret';controller.controls.search.oninput();assert.equal(t.tBodies[0].rows.length,0);assert.equal([...values.values()].join('').includes('secret'),false);const restored=enhancePersistentTable(table(),{viewId:'library.files',storage,filters});assert.equal(restored.controls.search.value,'');assert.equal(restored.preferences().filterId,'missing');assert.equal(restored.redraw().total,15);restored.controls.reset.onclick();assert.equal(restored.preferences().filterId,'all');assert.equal(restored.redraw().total,30);}));
test('controls retain actionable row nodes and repeated enhancement cannot duplicate handlers',()=>harness(({storage})=>{const t=table(),original=t.tBodies[0].rows[0];let clicked=0;original.cells[2].onclick=()=>{clicked++;};const first=enhancePersistentTable(t,{viewId:'search.results',storage}),again=enhancePersistentTable(t,{viewId:'search.results',storage});assert.equal(first,again);first.controls.search.value='Missing';first.controls.search.oninput();assert.equal(t.tBodies[0].rows[0],original);t.tBodies[0].rows[0].cells[2].onclick();assert.equal(clicked,1);for(const toggle of first.controls.toggles){toggle.checked=false;toggle.onchange();}assert.equal(first.preferences().hiddenColumns.length,2);assert.ok(t.tHead.rows[0].cells.some(cell=>!cell.hidden));}));
test('malformed stored preferences recover safely; storage errors retain functional controls',()=>harness(()=>{const t=table(),controller=enhancePersistentTable(t,{viewId:'calendar.agenda',storage:{getItem:()=>'{bad',setItem:()=>{throw Error('storage disabled');}}});controller.controls.size.value='10';controller.controls.size.onchange();assert.equal(t.tBodies[0].rows.length,10);assert.match(controller.controls.bar.textContent,/could not be saved/);assert.throws(()=>enhancePersistentTable(table(),{viewId:'https://private/token'}),/Invalid/);}));
test('records build each row once, on the first page that shows it, and match the same table built from rows',()=>harness(({storage})=>{
 const source=table(),rows=[...source.tBodies[0].rows],empty=table();empty.tBodies[0].replaceChildren();const built=[];
 const records=rows.map((row,index)=>({create:()=>{built.push(index);return row;},values:index%2?undefined:row.cells.map(cell=>cell.textContent)}));
 const controller=enhancePersistentTable(empty,{viewId:'records.table',storage,defaultPageSize:10,records});
 const shown=()=>empty.tBodies[0].rows.map(row=>row.cells[0].textContent);
 assert.deepEqual(shown(),['1','2','3','4','5','6','7','8','9','10']);assert.equal(built.length,10);
 controller.controls.toggles[1].checked=false;controller.controls.toggles[1].onchange();
 controller.controls.next.onclick();
 assert.deepEqual([empty.tBodies[0].rows[0].cells[0].hidden,empty.tBodies[0].rows[0].cells[1].hidden],[undefined,true],'a hidden column stays hidden on rows built later');
 controller.controls.previous.onclick();assert.equal(empty.tBodies[0].rows[0],rows[0]);
 for(const button of [0,0])empty.tHead.rows[0].cells[button].children[0].onclick();
 assert.deepEqual(shown().slice(0,3),['30','29','28']);
 controller.controls.search.value='downloaded';controller.controls.search.oninput();
 assert.deepEqual(shown().slice(0,3),['30','28','26']);
 assert.equal(new Set(built).size,built.length);
}));
