import test from 'node:test';
import assert from 'node:assert/strict';
import {indexRows,filterIndex,sortIndex,indexTotals,openMassDelete,indexSorts,indexFilters} from '../web/magazine-index.js';
import {libraryViewPreferences,saveLibraryViewPreferences} from '../web/display-preferences.mjs';
const today='2026-12-24';
const pub=(id,title,publisher=null)=>({id,document:{title,publisher}}),edition=(id,publicationId)=>({id,document:{publicationId}});
const issue=(id,editionId,coverDate,extra={})=>({id,document:{editionId,coverLabel:id,coverDate,datePrecision:coverDate?.length===7?'month':coverDate?'day':'unknown',...extra}});
const file=(issueId,size,sha='s'+issueId)=>({issueId,import:{sha256:sha,destination:'d'+issueId,size}});
const library=()=>({publications:[pub('a','Zebra 10','Acme'),pub('b','zebra 9'),pub('c','Ångström','Beta'),pub('d','Empty')],editions:[edition('a1','a'),edition('a2','a'),edition('b1','b'),edition('c1','c')],
 issues:[issue('i1','a1','2026-11'),issue('i2','a1','2026-12'),issue('i3','a2','2027-01'),issue('i4','b1','2025-12-31'),issue('i5','b1','2027-06-01',{releaseDate:'2027-05-20',releaseDateStatus:'confirmed'}),issue('i6','b1','2027-02-01'),issue('i7','c1',null),issue('orphan','gone','2026-01')],
 files:[file('i1',1048576),file('i1',1048576),file('i1',524288,'other'),file('i4',100),{issueId:'i2',import:null}],publicationMonitors:[{editionId:'a1',enabled:true},{editionId:'b1',enabled:false},{editionId:'gone',enabled:true}],today});
test('each magazine counts its editions, issues, copies, missing released issues and its latest and next issue',()=>{
 const rows=Object.fromEntries(indexRows(library()).map(row=>[row.id,row]));
 assert.deepEqual([rows.a.editions,rows.a.total,rows.a.owned,rows.a.missing,rows.a.fileCount,rows.a.sizeBytes,rows.a.monitored],[2,3,1,1,2,1572864,true],'the same copy listed twice counts once; an unreleased issue is not missing');
 assert.equal(rows.a.latestLabel,'i2');assert.equal(rows.a.nextLabel,'i3');
 assert.deepEqual([rows.b.total,rows.b.owned,rows.b.missing,rows.b.monitored,rows.b.latestLabel,rows.b.nextLabel,rows.b.next],[3,1,0,false,'i4','i6','2027-02-01'],'the next issue is the soonest, by release date when one is known');
 assert.deepEqual([rows.c.total,rows.c.missing,rows.c.latest,rows.c.next],[1,1,'',''],'an undated issue is released and missing');
 assert.deepEqual([rows.d.editions,rows.d.total,rows.d.monitored],[0,0,false]);
 assert.deepEqual(indexRows({}),[]);
});
test('filters follow the series index: all, monitored only, unmonitored only, missing issues',()=>{
 const rows=indexRows(library()),ids=filter=>filterIndex(rows,filter).map(row=>row.id);
 assert.deepEqual(indexFilters.map(f=>f[1]),['All','Monitored Only','Unmonitored Only','Missing Issues']);
 assert.deepEqual(ids('all'),['a','b','c','d']);assert.deepEqual(ids('monitored'),['a']);assert.deepEqual(ids('unmonitored'),['b','c','d']);assert.deepEqual(ids('missing'),['a']);assert.deepEqual(ids('nonsense'),['a','b','c','d']);
});
test('sorting is by natural title order, and a magazine without a value goes last in both directions',()=>{
 const rows=indexRows(library()),ids=(sort,descending)=>sortIndex(rows,sort,descending).map(row=>row.id);
 assert.deepEqual(ids('Title'),['c','d','b','a'],'accents and case do not matter and 9 comes before 10');assert.deepEqual(ids('Title',true),['a','b','d','c']);
 assert.deepEqual(ids('Publisher'),['a','c','d','b']);assert.deepEqual(ids('Publisher',true),['c','a','d','b']);
 assert.deepEqual(ids('Issue count'),['d','c','b','a']);assert.deepEqual(ids('Issue count',true),['b','a','c','d'],'equal counts fall back to the title');
 assert.deepEqual(ids('Latest Issue',true),['a','b','c','d']);assert.deepEqual(ids('Latest Issue'),['b','a','c','d']);
 assert.deepEqual(ids('Next Issue'),['a','b','c','d']);assert.deepEqual(ids('Size on Disk',true),['a','b','c','d']);assert.deepEqual(ids('Missing',true),['c','a','d','b']);
 assert.deepEqual(ids('unknown'),ids('Title'));assert.equal(rows[0].id,'a','the input is not reordered');
 assert.ok(indexSorts.includes('Issue count'));
});
test('the line under the list uses singular and plural forms',()=>{
 assert.equal(indexTotals(indexRows(library())),'4 magazines · 4 editions · 7 issues · 3 issue files · 1.5 MiB');
 assert.equal(indexTotals(indexRows({publications:[pub('a','A')],editions:[edition('e','a')],issues:[issue('i','e','2026-01')],files:[file('i',2048)],today})),'1 magazine · 1 edition · 1 issue · 1 issue file · 2.0 KiB');
 assert.equal(indexTotals([]),'0 magazines · 0 editions · 0 issues · 0 issue files');
});
test('the saved view keeps its sort, filter and poster size and recovers from bad values',()=>{
 const map=new Map(),storage={getItem:key=>map.get(key),setItem:(key,value)=>map.set(key,value)};
 saveLibraryViewPreferences(storage,{mode:'Table',sort:'Size on Disk',descending:true,tagId:'t',filter:'missing',size:'Large'});
 assert.deepEqual(libraryViewPreferences(storage),{mode:'Table',sort:'Size on Disk',descending:true,tagId:'t',filter:'missing',size:'Large'});
 map.set('magarr-library-view',JSON.stringify({sort:'<script>',filter:'everything',size:'Huge'}));
 assert.deepEqual(libraryViewPreferences(storage),{mode:'Posters',sort:'Title',descending:false,tagId:'',filter:'all',size:'Medium'});
});
class Node{constructor(tag){this.tagName=tag;this.children=[];this._text='';this.disabled=false;this.className='';}get textContent(){return this._text+this.children.map(c=>c.textContent).join(' ');}set textContent(v){this._text=String(v);this.children=[];}append(...n){this.children.push(...n);}setAttribute(){}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}remove(){this.removed=true;}}
const doc=()=>({body:new Node('body'),createElement:tag=>new Node(tag)});
test('Delete Selected Magazines asks first, deletes one at a time and reports the ones that failed',async()=>{
 const calls=[],done=[],api=async(route,options)=>{calls.push([route,options.method,JSON.parse(options.body)]);if(route.endsWith('/b'))throw Error('A download is being imported');return {files:{deleted:2,failed:0}};};
 const ui=openMassDelete({document:doc(),api,publications:[pub('a','Alpha <b>'),pub('b','Beta'),pub('c d','Gamma')],onDeleted:result=>done.push(result)});
 assert.equal(ui.dialog.open,true);assert.match(ui.dialog.textContent,/Delete Selected Magazines/);assert.match(ui.dialog.textContent,/Are you sure you want to delete 3 selected magazines\?/);assert.match(ui.dialog.textContent,/Alpha <b>/);assert.deepEqual(calls,[]);
 ui.controls.files.checked=true;const first=ui.controls.form.onsubmit({preventDefault(){}});await ui.controls.form.onsubmit({preventDefault(){}});await first;
 assert.deepEqual(calls,[['publications/a','DELETE',{confirmed:true,deleteFiles:true}],['publications/b','DELETE',{confirmed:true,deleteFiles:true}],['publications/c%20d','DELETE',{confirmed:true,deleteFiles:true}]],'a second press sends nothing more');
 assert.equal(ui.controls.status.textContent,'Beta: A download is being imported');assert.equal(ui.dialog.open,true);assert.deepEqual(done[0].deleted,['a','c d']);assert.equal(done[0].filesDeleted,4);
 calls.length=0;const one=openMassDelete({document:doc(),api:async(route,options)=>{calls.push(JSON.parse(options.body));return {};},publications:[pub('a','Alpha')],onDeleted:result=>done.push(result)});
 assert.match(one.dialog.textContent,/delete 1 selected magazine\?/);await one.controls.form.onsubmit({preventDefault(){}});assert.deepEqual(calls,[{confirmed:true,deleteFiles:false}]);assert.equal(one.dialog.open,false);
 const cancelled=openMassDelete({document:doc(),api:async()=>{throw Error('must not be called');},publications:[pub('a','Alpha')]});cancelled.controls.close.onclick();assert.equal(cancelled.dialog.open,false);
});

// The index page itself, run from the real web/app.js with the real helpers and a stand-in document.
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as indexModule from '../web/magazine-index.js';
import * as order from '../web/issue-order.mjs';
class Element extends Node{constructor(tag){super(tag);this.dataset={};this.attributes={};this.classList={add:name=>{this.className=(this.className+' '+name).trim();},toggle:(name,on)=>{const names=new Set(this.className.split(' ').filter(Boolean));if(on)names.add(name);else names.delete(name);this.className=[...names].join(' ');}};}setAttribute(key,value){this.attributes[key]=value;}prepend(...n){this.children.unshift(...n);}replaceChildren(...n){this.children=n;}}
const find=(node,test,found=[])=>{if(test(node))found.push(node);for(const child of node.children)find(child,test,found);return found;};
async function drawIndex({data,saved={},known}){
 const source=readFileSync(new URL('../web/app.js',import.meta.url),'utf8'),from=source.indexOf('async function magazineHome(root){'),to=source.indexOf('async function magazineCalendar(root){');
 const document={createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element('fragment'),body:new Element('body')},hosts={'page-actions':new Element('div'),'page-actions-right':new Element('div'),message:new Element('p')},root=new Element('section'),stored=new Map([['magarr-library-view',JSON.stringify(saved)]]),requests=[];
 const context={document,appBase:'',magazineFilter:'',selectedPublication:'',encodeURIComponent,JSON,Map,Set,Promise,String,Math,localStorage:{getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value)},
  apiGet:async route=>{requests.push(route);if(route==='covers'){if(known===undefined)throw Error('not_found');return {items:known};}return {items:data[route]||[]};},api:async()=>({}),
  el:(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;},$:id=>hosts[id],displayPreferences:()=>({date:'iso'}),navigate(){},render(){},enhanceTable(){},bulkMagazineEditor(){},
  searchMagazines:(items,text)=>items.filter(item=>item.document.title.toLowerCase().includes(String(text||'').toLowerCase())),bindPosterSelect:()=>({bar:new Element('div'),refresh(){},clear(){},selectedIds:()=>[]}),
  libraryViewPreferences,saveLibraryViewPreferences,...indexModule,...order};
 vm.createContext(context);vm.runInContext(source.slice(from,to).replace(/\n\s*\}\s*$/,'\n}'),context);await context.magazineHome(root);
 // The append of a fragment moves its children, as a browser does.
 const flatten=node=>{node.children=node.children.flatMap(child=>child.tagName==='fragment'?child.children:[child]);node.children.forEach(flatten);};flatten(root);
 return {root,hosts,requests,stored};
}
test('the index asks for a cover only where one is known, sorts and filters as saved, and counts in singular and plural',async()=>{
 const data=library();data['publication-monitors']=data.publicationMonitors;data.library=data.files;
 const posters=await drawIndex({data,known:['a']});
 const tiles=find(posters.root,n=>n.className==='publication-tile');assert.deepEqual(tiles.map(t=>t.dataset.title),['Ångström','Empty','zebra 9','Zebra 10']);
 assert.deepEqual(tiles.map(t=>find(t,n=>n.tagName==='img').map(i=>i.src)),[[],[],[],['/api/v1/covers/a']],'no request for a magazine without a cover');
 assert.match(tiles[3].textContent,/1 \/ 3 issues/);assert.match(tiles[0].textContent,/0 \/ 1 issue(?!s)/);
 assert.match(posters.root.children.at(-1).textContent,/^4 magazines · 4 editions · 7 issues · 3 issue files · 1\.5 MiB$/);
 assert.deepEqual(posters.hosts['page-actions-right'].children.map(n=>n.attributes['aria-label']),['View','Poster size','Sort',posters.hosts['page-actions-right'].children[3].attributes['aria-label'],'Filter','Filter by tag']);
 assert.match(find(posters.root,n=>/publication-grid/.test(n.className))[0].className,/posters-medium/);
 const older=await drawIndex({data});assert.equal(find(older.root,n=>n.tagName==='img').length,4,'a server without the list still shows covers');
 const table=await drawIndex({data,known:[],saved:{mode:'Table',sort:'Size on Disk',descending:true,filter:'unmonitored'}});
 const rows=find(table.root,n=>n.tagName==='tr');assert.deepEqual(rows[0].children.map(c=>c.textContent),['Status','Title','Publisher','Editions','Issues','Missing','Latest Issue','Next Issue','Size on Disk']);
 assert.deepEqual(rows.slice(1).map(r=>r.children[1].textContent),['zebra 9','Ångström','Empty']);assert.deepEqual(rows[1].children.map(c=>c.textContent).filter((v,at)=>at!==4),['Unmonitored','zebra 9','—','1','0','2025-12-31','2027-02-01','100 B']);
 const none=await drawIndex({data:{},known:[]});assert.match(none.root.textContent,/You haven't added any magazines yet/);assert.match(none.root.textContent,/Add New Magazine/);assert.match(none.root.textContent,/0 magazines/);
 const filtered=await drawIndex({data,known:[],saved:{filter:'missing',tagId:''}});assert.deepEqual(find(filtered.root,n=>n.className==='publication-tile').map(t=>t.dataset.title),['Zebra 10']);
});
