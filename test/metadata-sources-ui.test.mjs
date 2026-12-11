import test from 'node:test';
import assert from 'node:assert/strict';
import {renderMetadataSources} from '../web/metadata-sources.js';

// Small DOM model: tests execute the real module's event handlers and inspect
// requests. No source-text matching or browser/network dependencies.
class Node {
 constructor(tag=''){this.tagName=tag.toUpperCase();this.children=[];this.parentNode=null;this.attributes={};this._value=null;this.checked=false;this.disabled=false;this._text='';this.connectedRoot=false;}
 get value(){return this._value??(this.tagName==='SELECT'?this.children[0]?.value??'':'');}
 set value(value){this._value=String(value);}
 get isConnected(){return this.connectedRoot||!!this.parentNode?.isConnected;}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
 set textContent(value){this._text=String(value);for(const child of this.children)child.parentNode=null;this.children=[];}
 append(...nodes){for(let node of nodes){if(typeof node==='string'){const text=new Node('#text');text.textContent=node;node=text;}node.parentNode=this;this.children.push(node);}}
 replaceChildren(...nodes){for(const n of this.children)n.parentNode=null;this.children=[];this._text='';this.append(...nodes);}
 setAttribute(key,value){this.attributes[key]=value;}
}
function all(root){return [root,...root.children.flatMap(all)];}
function named(root,tag,text){const found=all(root).find(n=>n.tagName===tag.toUpperCase()&&n.textContent===text);assert.ok(found,`Missing ${tag}: ${text}`);return found;}
function control(root,label){return named(root,'label',label).children.find(n=>['INPUT','SELECT'].includes(n.tagName));}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function click(button){assert.equal(button.disabled,false,'Clicked control must be enabled');await button.onclick();await flush();}
async function submit(button){assert.equal(button.disabled,false);let form=button.parentNode;while(form&&form.tagName!=='FORM')form=form.parentNode;assert.ok(form);form.onsubmit({preventDefault(){}});await flush();}
async function harness(fn){const previous=globalThis.document;globalThis.document={createElement:tag=>new Node(tag),createTextNode:text=>{const n=new Node('#text');n.textContent=text;return n;}};
 const root=new Node('main');root.connectedRoot=true;const calls=[];let revision=7;
 const mapping={id:'map-1',editionId:'edition-1',provider:'new-scientist',sourceUrl:'https://www.newscientist.com/issue/',scheduled:true,autoApply:false,completed:false,followNewIssues:true,reviewedAt:'2026-12-01',lastCheckedAt:null,pending:null,history:{regular:{pages:[{page:1,year:2026}],seenIds:['issue-1'],complete:false,sourceTraversalComplete:false}}};
 const api=async(route,options)=>{const body=options?.body?JSON.parse(options.body):undefined;calls.push({route,method:options?.method||'GET',body});
  if(route==='metadata-cache')return {revision:1,entries:3,counters:{hits:2,misses:1},settings:{ttlHours:24,negativeTtlMinutes:60,quotaCooldownMinutes:60}};
  if(route==='publication-discovery/settings')return {revision:2,settings:{enabledPocketmags:true,enabledGoogleBooks:true},hasGoogleBooksApiKey:true};
  if(route==='metadata-sources/status')return {revision,settings:{enabled:true,intervalHours:24},editions:[{id:'edition-1',label:'English',publicationTitle:'New Scientist'}],providers:[{id:'new-scientist',label:'New Scientist',url:'https://www.newscientist.com/issue/',available:true,archiveKinds:['regular']}],mappings:[structuredClone(mapping)]};
  if(route==='metadata-sources/mappings'){assert.equal(body.expectedRevision,revision);Object.assign(mapping,body);revision++;return {};}
  if(route==='metadata-sources/preview'){revision++;mapping.pending={mappingId:mapping.id,previewDigest:'digest',issues:[{id:'issue-1',document:{coverLabel:'Example',coverDate:'2026-12-01'},action:'existing'}],coverage:'Fixture'};return {...mapping.pending,revision};}
  if(route==='metadata-sources/apply'){assert.equal(body.expectedRevision,revision);mapping.pending=null;revision++;return {imported:0};}
  if(route==='metadata-sources/backfill')return {issues:[],coverage:'Fixture history',page:1,totalPages:2,total:60};
  throw Error('Unexpected API route: '+route);
 };
 try{await renderMetadataSources(root,api);await fn({root,calls,mapping,api});}finally{globalThis.document=previous;}
}

test('mapping automation sends completion, follow-new and schedule choices without handler errors',async()=>harness(async({root,calls})=>{
 const card=named(root,'button','Save mapping automation').parentNode;
 control(card,'Include in scheduled checks').checked=false;
 const checkboxes=all(card).filter(n=>n.tagName==='INPUT'&&n.type==='checkbox');
 const complete=checkboxes.find(n=>/completed|complete collection|collection complete/i.test(n.parentNode.textContent));
 const follow=checkboxes.find(n=>/follow new issues/i.test(n.parentNode.textContent));
 assert.ok(complete,'Completion checkbox is rendered');assert.ok(follow,'Follow-new checkbox is rendered');complete.checked=true;follow.checked=false;
 await click(named(card,'button','Save mapping automation'));
 const request=calls.find(c=>c.route==='metadata-sources/mappings');assert.ok(request,root.textContent);assert.equal(request.body.scheduled,false);assert.equal(request.body.completed,true);assert.equal(request.body.followNewIssues,false);assert.doesNotMatch(root.textContent,/not defined|ReferenceError/);
}));
test('preview reload supplies latest revision for existing-only acknowledgement',async()=>harness(async({root,calls})=>{
 await click(named(root,'button','Fetch issue preview'));
 control(root,'I reviewed selected issue identities, dates and edition').checked=true;
 await click(named(root,'button','Acknowledge reviewed catalogue'));
 const apply=calls.find(c=>c.route==='metadata-sources/apply');assert.ok(apply,root.textContent);assert.equal(apply.body.expectedRevision,8);assert.deepEqual(apply.body.selectedIssueIds,[]);assert.equal(apply.body.confirmed,true);
}));
test('Google saved credential is write-only and blank save preserves it',async()=>harness(async({root,calls})=>{
 const key=control(root,'Google Books API key (blank keeps saved key)');assert.equal(key.type,'password');assert.equal(key.value,'');
 await submit(named(root,'button','Save title discovery settings'));
 const save=calls.find(c=>c.route==='publication-discovery/settings'&&c.method==='PUT');assert.ok(save);assert.equal(Object.hasOwn(save.body.settings,'googleBooksApiKey'),false);assert.equal(save.body.settings.clearGoogleBooksApiKey,false);
}));
test('detached page cannot submit a settings mutation',async()=>harness(async({root,calls})=>{
 const button=named(root,'button','Save mapping automation');root.connectedRoot=false;await click(button);assert.equal(calls.some(c=>c.method==='PUT'),false);
}));
test('archive controls distinguish continuation, retained-page review and explicit restart',async()=>harness(async({root,calls})=>{
 await click(named(root,'button','Fetch next back-issue page'));
 await click(named(root,'button','Review cached page'));
 await click(named(root,'button','Refresh archive from the start'));
 const requests=calls.filter(c=>c.route==='metadata-sources/backfill');assert.equal(requests.length,3);
 assert.deepEqual(requests[0].body,{mappingId:'map-1',kind:'regular'});
 assert.deepEqual(requests[1].body,{mappingId:'map-1',kind:'regular',pageIndex:0});
 assert.deepEqual(requests[2].body,{mappingId:'map-1',kind:'regular',restart:true});
 assert.ok(requests.every(r=>r.method==='POST'));assert.doesNotMatch(root.textContent,/not defined|ReferenceError/);
}));

test('provider source URL defaults to its supported endpoint',async()=>harness(async({root})=>{assert.equal(control(root,'Edition source page URL').value,'https://www.newscientist.com/issue/');assert.ok(all(root).some(n=>n.tagName==='LABEL'&&n.textContent.startsWith('Back-issue section')&&n.children.find(c=>c.tagName==='SELECT')?.children.length===1));}));
