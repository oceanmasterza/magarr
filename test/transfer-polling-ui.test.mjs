import test from 'node:test';
import assert from 'node:assert/strict';
import {renderDirectDownloads} from '../web/direct-downloads.js';
import {renderIrcDownloads} from '../web/irc-downloads.js';
import {renderRelayDownloads} from '../web/relay-downloads.js';
import {renderTelegram} from '../web/telegram.js';
import {renderTaskCommands} from '../web/task-commands.js';

class Node{
 constructor(tag){Object.assign(this,{tag,children:[],own:'',attributes:{},dataset:{},hidden:false,isConnected:true,classList:{toggle(){},add(){},remove(){}}});}
 get parentElement(){return this.parent;}
 prepend(...items){for(const item of items)if(typeof item==='object')item.parent=this;this.children.unshift(...items);}
 replaceWith(node){node.parent=this.parent;this.parent.children.splice(this.parent.children.indexOf(this),1,node);}
 remove(){const at=this.parent?.children.indexOf(this)??-1;if(at>=0)this.parent.children.splice(at,1);}
 addEventListener(){}
 scrollIntoView(){}
 querySelectorAll(){return [];}
 get textContent(){return this.own+this.children.map(child=>typeof child==='string'?child:child.textContent).join('');}
 set textContent(value){this.own=String(value);this.children=[];}
 append(...items){for(const item of items)if(typeof item==='object')item.parent=this;this.children.push(...items);}
 replaceChildren(...items){this.own='';this.children=[];this.append(...items);}
 after(node){this.parent.children.splice(this.parent.children.indexOf(this)+1,0,node);}
 setAttribute(name,value){this.attributes[name]=value;}
 get form(){let node=this;while(node&&node.tag!=='form')node=node.parent;return node||null;}
 get firstChild(){return this.children[0];}
 get lastChild(){return this.children.at(-1);}
 querySelector(selector){const tab=/data-tab="(.*)"/.exec(selector)?.[1];return find(this,node=>node!==this&&(tab?node.dataset?.tab===tab:node.tag===selector));}
}
const find=(node,match)=>typeof node==='string'?undefined:match(node)?node:node.children.map(child=>find(child,match)).find(Boolean);
const named=(root,label)=>find(root,node=>node.attributes['aria-label']===label);
const button=(root,label)=>find(root,node=>node.tag==='button'&&node.textContent===label);
const json=(value,status=200)=>({ok:status<400,status,json:async()=>structuredClone(value)});
const settle=async()=>{for(let turn=0;turn<200;turn++)await Promise.resolve();};
const elapse=async(t,ms)=>{t.mock.timers.tick(ms);await settle();};
async function page(t,respond,run){
 t.mock.timers.enable({apis:['setTimeout']});
 const names=['document','fetch','MutationObserver'],previous=names.map(name=>Object.getOwnPropertyDescriptor(globalThis,name)),calls=[];
 globalThis.document={hidden:false,body:null,createElement:tag=>new Node(tag),createTextNode:text=>text,querySelector:()=>null,getElementById:()=>null};
 globalThis.MutationObserver=class{observe(){}disconnect(){}};
 globalThis.fetch=async url=>{const route=url.replace('/api/v1/','');calls.push(route);return respond(route);};
 const asked=route=>{const count=calls.filter(call=>call===route).length;calls.length=0;return count;};
 try{await run(new Node('main'),asked);}
 finally{for(const [index,name]of names.entries())if(previous[index])Object.defineProperty(globalThis,name,previous[index]);else delete globalThis[name];}
}
const issues={items:[{id:'issue-1',document:{coverLabel:'One'}},{id:'issue-2',document:{coverLabel:'Two'}}]};

test('IRC progress changes in place, the catalogue loads only for a review, and a lost server is retried with growing pauses',t=>{
 let up=true;
 const record={settings:{revision:1,channel:'#books'},transport:'TLS',limitations:[],items:[{id:'a',title:'A.pdf',state:'downloading',receivedBytes:1024,totalBytes:4096}]};
 return page(t,route=>{if(!up)throw new TypeError('Failed to fetch');return json(route==='irc-downloads'?record:route==='issues'?issues:{});},async(root,asked)=>{
  await renderIrcDownloads(root,'');
  assert.equal(asked('issues'),0);
  const cancel=named(root,'Cancel A.pdf');record.items[0].receivedBytes=2048;
  await elapse(t,1000);
  assert.match(root.textContent,/50% · 2(\.0)? KiB of 4(\.0)? KiB/);assert.equal(named(root,'Cancel A.pdf'),cancel,'a focused button survives progress');
  record.items.push({id:'b',title:'B.pdf',state:'awaiting-review'});await elapse(t,1000);
  assert.equal(asked('issues'),1);
  const select=named(root,'Issue for B.pdf');select.value='issue-2';select.onchange();
  up=false;asked();let attempts=0;for(let second=0;second<30;second++){await elapse(t,1000);attempts+=asked('irc-downloads');}
  assert.equal(attempts,4,'after 1, 2, 4, 8 and 16 seconds instead of every second');
  up=true;record.items[0].state='completed';await elapse(t,30000);
  assert.equal(named(root,'Cancel A.pdf'),undefined);
  assert.equal(named(root,'Issue for B.pdf').value,'issue-2','a chosen issue survives a redraw');
 });
});

test('direct progress survives a restart, waits while the tab is hidden, and keeps a chosen issue',t=>{
 let up=true;
 const status={settings:{revision:1,enabled:true,maxFileMiB:1,minimumFreeSpaceMiB:1},items:[{id:'a',title:'A.pdf',state:'downloading',receivedBytes:0},{id:'b',title:'B.pdf',state:'awaiting-review'}]};
 return page(t,route=>{if(!up)throw new TypeError('Failed to fetch');return json(route==='direct-downloads'?status:route==='issues'?issues:{items:[]});},async(root,asked)=>{
  await renderDirectDownloads(root,'');
  const choice=()=>find(root,node=>node.attributes['aria-label']==='Confirmed catalogue issue');
  choice().value='issue-1';choice().onchange();
  asked();document.hidden=true;await elapse(t,2000);assert.equal(asked('direct-downloads'),0);document.hidden=false;
  up=false;await elapse(t,2000);assert.equal(asked('direct-downloads'),1);
  up=true;status.items[0].receivedBytes=1048576;await elapse(t,4000);assert.match(root.textContent,/1\.0 MiB/);
  status.items[0].state='completed';await elapse(t,2000);assert.equal(choice().value,'issue-1');
  status.items[1].state='failed';status.items[0].state='downloading';await button(root,'Refresh').onclick();
  status.items[1].state='awaiting-review';await elapse(t,2000);assert.ok(!choice().value,'a file downloaded again needs its own confirmation');
 });
});

test('Telegram downloads refresh in place and only while they can be seen',t=>{
 let up=true;const jobs={items:[{id:'1',name:'A.pdf',state:'downloading',bytes:0,size:2097152,attempts:0}]};
 return page(t,route=>{
  if(!up)throw new TypeError('Failed to fetch');
  if(route==='telegram/status')return json({available:true,configured:true,authorized:true,settings:{enabled:true,downloadRoot:'x',pollMinutes:5,maxFileMiB:5}});
  return json(route==='telegram/jobs'?jobs:{items:[],total:0});
 },async(root,asked)=>{
  await renderTelegram(root,'');asked();
  await elapse(t,9000);assert.equal(asked('telegram/jobs'),0,'the Downloads section is closed');
  button(root,'Downloads').onclick();await settle();assert.equal(asked('telegram/jobs'),1);
  const pause=button(root,'Pause');jobs.items[0].bytes=1048576;await elapse(t,3000);
  assert.match(root.textContent,/50% · 1(\.0)? MiB of 2(\.0)? MiB/);assert.equal(button(root,'Pause'),pause);
  document.hidden=true;asked();await elapse(t,3000);assert.equal(asked('telegram/jobs'),0);document.hidden=false;
  up=false;let attempts=0;for(let step=0;step<20;step++){await elapse(t,3000);attempts+=asked('telegram/jobs');}
  assert.equal(attempts,4);
  up=true;jobs.items[0].state='completed';await elapse(t,30000);assert.match(root.textContent,/Completed/);
  for(const node of root.children)node.isConnected=false;asked();await elapse(t,60000);assert.equal(asked('telegram/jobs'),0);
 });
});

test('the task list keeps its buttons while nothing changed and recovers from a lost server',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const item={id:'rss',name:'RSS',state:'never-run',enabled:true,running:false,intervalSeconds:30,lastStartedAt:null,lastFinishedAt:null,lastDurationMs:null,nextRunAt:null};
 const document={hidden:false,createElement:tag=>new Node(tag)},host=new Node('main');let up=true,reads=0;
 const view=await renderTaskCommands(host,async()=>{reads++;if(!up)throw Error('Magarr is not responding.');return {items:[structuredClone(item)]};},{document});
 const run=named(host,'Run now: RSS');await elapse(t,2000);assert.equal(named(host,'Run now: RSS'),run);
 item.state='succeeded';await elapse(t,2000);assert.notEqual(named(host,'Run now: RSS'),run);
 document.hidden=true;reads=0;await elapse(t,2000);assert.equal(reads,0);document.hidden=false;
 up=false;await elapse(t,2000);assert.match(host.textContent,/not responding/);
 for(let second=0;second<12;second++)await elapse(t,1000);assert.equal(reads,3);
 up=true;await elapse(t,30000);assert.doesNotMatch(host.textContent,/not responding/);
 view.stop();
});

test('Relay progress changes in place, waits while the tab is hidden and slows down while Magarr is away',t=>{
 let up=true;const status={settings:{revision:1,mode:'integrated',enabled:true},items:[{id:'a',title:'A.pdf',state:'downloading',receivedBytes:1024,totalBytes:4096}]};
 return page(t,route=>{if(!up)throw new TypeError('Failed to fetch');return json(route==='relay-downloads'?status:route==='plugins'?{relay:true}:route==='issues'?issues:{items:[],networks:[]});},async(root,asked)=>{
  await renderRelayDownloads(root,'');
  const cancel=named(root,'Cancel A.pdf');assert.ok(cancel);status.items[0].receivedBytes=2048;await elapse(t,1000);
  assert.match(root.textContent,/50%/);assert.equal(named(root,'Cancel A.pdf'),cancel);
  document.hidden=true;asked();await elapse(t,3000);assert.equal(asked('relay-downloads'),0);document.hidden=false;
  up=false;asked();up=false;let attempts=0;for(let second=0;second<30;second++){await elapse(t,1000);attempts+=asked('relay-downloads');}
  assert.ok(attempts>=4&&attempts<=5,String(attempts));
 });
});

test('Remove takes a stopped IRC transfer and a stopped Relay download off their lists, and a running one has no Remove',async t=>{
 const all=(node,match,found=[])=>{if(typeof node==='string')return found;if(match(node))found.push(node);for(const child of node.children)all(child,match,found);return found;},removes=root=>all(root,node=>node.tag==='button'&&node.textContent==='Remove');
 for(const [name,render,list] of [['irc-downloads',renderIrcDownloads,{settings:{revision:1,channel:'#books'},transport:'TLS',limitations:[]}],['relay-downloads',renderRelayDownloads,{settings:{revision:1,mode:'integrated',enabled:true}}]]){
  const status={...list,items:[{id:'a',title:'A.pdf',state:'failed',workerError:'irc_transfer_timeout'},{id:'b',title:'B.pdf',state:'downloading',receivedBytes:1024,totalBytes:4096},{id:'c',title:'C.pdf',state:'cancelled'}]};
  await page(t,route=>{if(route===name+'/a/remove'){status.items=status.items.filter(job=>job.id!=='a');return json({id:'a',removed:true});}return json(route===name?status:route==='issues'?issues:name==='irc-downloads'?{}:route==='plugins'?{relay:true}:{items:[],networks:[]});},async(root,asked)=>{
   await render(root,'');
   const buttons=removes(root);assert.deepEqual(buttons.map(node=>node.title),['Remove A.pdf from this list. Downloaded files are kept.','Remove C.pdf from this list. Downloaded files are kept.'],name);
   asked();await buttons[0].onclick();await settle();
   assert.equal(asked(name+'/a/remove'),1,name);assert.match(root.textContent,/A\.pdf: removed from the list\. Downloaded files are kept\./);
   assert.deepEqual(removes(root).map(node=>node.title),['Remove C.pdf from this list. Downloaded files are kept.'],name);assert.equal(named(root,'Retry A.pdf'),undefined);assert.ok(named(root,'Cancel B.pdf'));
  });
  t.mock.timers.reset();
 }
});
