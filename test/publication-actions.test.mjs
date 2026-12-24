import test from 'node:test';import assert from 'node:assert/strict';import {renderPublicationActions} from '../web/publication-actions.js';
class Node{constructor(tag,text=''){this.tag=tag;this.textContent=text;this.children=[];}append(...n){this.children.push(...n);}setAttribute(){}}
const doc={createElement:t=>new Node(t)},find=(host,text)=>host.children.flatMap(c=>[c,...c.children]).find(n=>n.textContent===text),labels=node=>node.children.filter(n=>n.tag==='button').map(n=>n.textContent);
test('the toolbar follows the series page: refresh, search, manage, history, monitoring, edit, delete, then expand and collapse',async()=>{
 const host=new Node('div'),right=new Node('div'),statusHost=new Node('div'),seen=[];
 const {bar,status}=renderPublicationActions(host,{document:doc,toolbar:true,rightHost:right,statusHost,publicationId:'p',api:async()=>({counts:{}}),onHistory:id=>seen.push(['history',id]),onMonitoring:()=>seen.push('monitoring'),onExpand:value=>seen.push(value),onRename:()=>seen.push('rename'),onManage:()=>seen.push('manage'),onAddIssue:()=>seen.push('add'),onEdit:()=>seen.push('edit'),onDelete:()=>seen.push('delete')});
 assert.deepEqual(labels(bar),['Refresh & Scan','Search Monitored','Preview Rename','Manage Issues','Add Issue','History','Issue Monitoring','Edit','Delete']);
 assert.deepEqual(labels(right.children[0]),['Expand All','Collapse All']);assert.equal(statusHost.children[0],status);
 assert.ok(bar.children.every(n=>n.tag!=='button'||n.className==='page-toolbar-button'));
 for(const label of ['Preview Rename','Manage Issues','Add Issue','History','Issue Monitoring','Edit','Delete'])await find(host,label).onclick();await find(right,'Collapse All').onclick();
 assert.deepEqual(seen,['rename','manage','add',['history','p'],'monitoring','edit','delete',false]);
});
test('Search Monitored sends the issues in batches and counts what was queued; completed sources are never refreshed',async()=>{
 const host=new Node('div'),calls=[];
 const {status}=renderPublicationActions(host,{document:doc,publicationId:'p',issues:Array.from({length:205},(_,i)=>({id:'i'+i})),bindings:[{id:'a'},{id:'complete',completed:true}],api:async(route,o)=>{const body=JSON.parse(o.body);calls.push({route,body});return route==='monitors/search'?{queued:body.issueIds,skipped:[]}:route==='library/verify-publication'?{counts:{verified:3,missing:1,changed:0}}:{};},onExpand:()=>{}});
 await find(host,'Search Monitored').onclick();assert.deepEqual(calls.map(c=>c.body.issueIds.length),[100,100,5]);assert.equal(status.textContent,'205 searches queued');
 calls.length=0;await find(host,'Refresh & Scan').onclick();
 assert.deepEqual(calls,[{route:'metadata-sources/preview',body:{mappingId:'a'}},{route:'library/verify-publication',body:{publicationId:'p'}}]);assert.equal(status.textContent,'3 verified · 1 missing');
 assert.equal(find(host,'History').disabled,true,'a button with nothing behind it is not pressable');
});
test('a failed batch stops the search, shows the error and frees the button; a failed source is counted and the scan still runs',async()=>{
 const host=new Node('div');let calls=0;
 const {status}=renderPublicationActions(host,{document:doc,issues:Array.from({length:201},(_,i)=>({id:''+i})),api:async()=>{calls++;throw Error('unavailable');}});
 await find(host,'Search Monitored').onclick();assert.equal(calls,1);assert.equal(status.textContent,'unavailable');assert.equal(find(host,'Search Monitored').disabled,false);
 const other=new Node('div'),made=renderPublicationActions(other,{document:doc,publicationId:'p',bindings:[{id:'a'}],api:async route=>{if(route==='metadata-sources/preview')throw Error('down');return {counts:{}};}});
 await find(other,'Refresh & Scan').onclick();assert.equal(made.status.textContent,'No issue files · 1 source failed');
 const empty=new Node('div'),none=renderPublicationActions(empty,{document:doc,api:async()=>({queued:[]})});await find(empty,'Search Monitored').onclick();assert.equal(none.status.textContent,'No issues');
});
