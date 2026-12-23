import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {needsQueueImport,queueImportChoices,renderQueueImport} from '../web/queue-import.js';

class Node{
 constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.textContent='';this.disabled=false;this.checked=false;this.value='';}
 append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
 prepend(node){node.parent=this;this.children.unshift(node);}
 setAttribute(key,value){this.attributes[key]=value;}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(node=>node!==this);this.parent=null;}
 showModal(){this.open=true;}
 close(){this.open=false;this.onclose?.();}
}
const all=node=>[node,...node.children.flatMap(all)];
const byText=(node,tag,text)=>all(node).find(n=>n.tagName===tag&&n.textContent===text);
const catalogue={publications:[{id:'pub',document:{title:'Synthetic Monthly'}}],editions:[{id:'ed',document:{publicationId:'pub',label:'English'}}],issues:[{id:'issue-1',document:{editionId:'ed',coverLabel:'May 2026'}},{id:'issue-2',document:{editionId:'ed'}}]};
function fixture(job,api,loadCatalogue=async()=>catalogue){
 const body=new Node('body'),card=new Node('article'),imported=[];
 const open=renderQueueImport(card,job,{api,loadCatalogue,onImported:result=>imported.push(result),document:{createElement:tag=>new Node(tag),body}});
 return {body,card,open,imported,dialog:()=>body.children.find(node=>node.tagName==='dialog')};
}

test('only handed-off downloads awaiting review get the queue import action',()=>{
 assert.equal(needsQueueImport({state:'awaiting-review',protocol:'telegram'}),true);
 for(const protocol of ['torrent','usenet','manual','direct','irc'])assert.equal(needsQueueImport({state:'awaiting-review',protocol}),false,protocol);
 assert.equal(needsQueueImport({state:'downloading',protocol:'telegram'}),false);
 assert.equal(needsQueueImport({state:'awaiting-review',protocol:'telegram',pack:true}),false);
 assert.equal(needsQueueImport(null),false);
 assert.deepEqual(queueImportChoices(catalogue),[{id:'issue-1',label:'Synthetic Monthly · English · May 2026'},{id:'issue-2',label:'Synthetic Monthly · English · issue-2'}]);
});

test('import waits for an issue and a confirmation, then posts to the job import route',async()=>{
 const calls=[],f=fixture({id:'telegram-abc',protocol:'telegram',state:'awaiting-review',title:'Synthetic Monthly May 2026.pdf',issueId:null},async(route,options)=>{calls.push({route,method:options.method,body:JSON.parse(options.body)});return {id:'manual-1'};});
 assert.equal(f.card.children[0],f.open);assert.equal(f.open.textContent,'Review and import');
 await f.open.onclick();
 const dialog=f.dialog(),select=all(dialog).find(n=>n.tagName==='select'),confirm=all(dialog).find(n=>n.tagName==='input'),copy=byText(dialog,'button','Import copy');
 assert.equal(dialog.open,true);assert.equal(select.value,'');assert.equal(select.children.length,3);assert.equal(copy.disabled,true);
 await copy.onclick();assert.equal(calls.length,0);
 select.value='issue-1';select.onchange();assert.equal(copy.disabled,true);
 confirm.checked=true;confirm.onchange();assert.equal(copy.disabled,false);
 await copy.onclick();
 assert.deepEqual(calls,[{route:'jobs/telegram-abc/import',method:'POST',body:{issueId:'issue-1',confirmed:true}}]);
 assert.deepEqual(f.imported,[{id:'manual-1'}]);assert.equal(f.dialog(),undefined);assert.equal(f.open.disabled,false);
});

test('a known issue is preselected and an API failure is shown without closing the review',async()=>{
 const f=fixture({id:'telegram-def',protocol:'telegram',state:'awaiting-review',title:'File',issueId:'issue-2'},async()=>{throw new Error('The downloaded file changed on disk after inspection. Refresh and review it again.');});
 await f.open.onclick();
 const dialog=f.dialog(),select=all(dialog).find(n=>n.tagName==='select'),confirm=all(dialog).find(n=>n.tagName==='input'),copy=byText(dialog,'button','Import copy'),status=all(dialog).find(n=>n.attributes.role==='status');
 assert.equal(select.value,'issue-2');confirm.checked=true;confirm.onchange();
 await copy.onclick();
 assert.match(status.textContent,/changed on disk/);assert.equal(dialog.open,true);assert.deepEqual(f.imported,[]);assert.equal(copy.disabled,false);
});

test('a catalogue that fails to load is reported in the review',async()=>{
 const f=fixture({id:'telegram-ghi',protocol:'telegram',state:'awaiting-review'},async()=>({}),async()=>{throw new Error('Request failed (502).');});
 await f.open.onclick();
 assert.equal(all(f.dialog()).find(n=>n.attributes.role==='status').textContent,'Request failed (502).');
 assert.equal(byText(f.dialog(),'button','Import copy').disabled,true);
});

test('the queue page offers the import action and drops finished jobs',async()=>{
 const app=await readFile(new URL('../web/app.js',import.meta.url),'utf8'),api=await readFile(new URL('../src/api.mjs',import.meta.url),'utf8');
 assert.match(app,/if\(view==='queue'&&needsQueueImport\(item\)\)renderQueueImport\(node,item,/);
 assert.match(app,/return !\['imported','completed','cancelled','inspected','reviewed','pack-reviewed'\]\.includes\(job\?\.state\);/);
 assert.doesNotMatch(app,/Torrent and Usenet jobs\./);
 assert.match(app,/renderManualImportPreview\(previewHost,\{api,issueId:select\.value,relativePath:input\.value,/);
 for(const name of ['queue-import.js','manual-import-preview.js'])assert.ok(api.includes("assets['/"+name+"']=['"+name+"','text/javascript'];"),name);
});
