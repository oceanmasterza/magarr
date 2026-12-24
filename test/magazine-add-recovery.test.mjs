import test from 'node:test';import assert from 'node:assert/strict';import {renderMagazineAddRecovery} from '../web/magazine-add-recovery.js';
class Node{constructor(tag){this.tagName=tag;this.children=[];this.parent=null;this.attributes={};this.text='';this.root=false;}get isConnected(){return this.root||!!this.parent?.isConnected;}get textContent(){return this.text+this.children.map(c=>c.textContent).join('');}set textContent(t){this.text=String(t);this.children=[];}append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}replaceChildren(...nodes){for(const n of this.children)n.parent=null;this.children=[];this.text='';this.append(...nodes);}setAttribute(k,v){this.attributes[k]=v;}}
const all=n=>[n,...n.children.flatMap(all)];const pending={draftId:'draft1',title:'Example Magazine',stage:'root-folder',suspended:true,reason:'restored_backup',lastError:{code:'root_offline',at:'2026-12-01'}};
async function dom(fn){const before=globalThis.document;globalThis.document={createElement:tag=>new Node(tag)};const root=new Node('main');root.root=true;try{await fn(root);}finally{globalThis.document=before;}}
test('recovery displays restored pause, error and consequences then sends explicit confirmed retry',async()=>dom(async root=>{const calls=[];let done=false;await renderMagazineAddRecovery(root,async(route,options)=>{calls.push({route,options});if(options){done=true;return {publicationId:'existing-id'};}return {running:false,items:done?[]:[pending]};});assert.match(root.textContent,/Paused after restore/);assert.match(root.textContent,/root_offline/);assert.match(root.textContent,/may enable monitoring/);const retry=all(root).find(n=>n.tagName==='button');await retry.onclick();const call=calls.find(c=>c.options);assert.equal(call.route,'magazine-add/retry');assert.equal(call.options.method,'POST');assert.deepEqual(JSON.parse(call.options.body),{draftId:'draft1',confirmed:true});assert.match(root.textContent,/No incomplete/);}));
test('retry failure is visible and retains repairable record',async()=>dom(async root=>{await renderMagazineAddRecovery(root,async(_r,options)=>{if(options)throw Error('Library drive is offline');return {running:false,items:[pending]};});await all(root).find(n=>n.tagName==='button').onclick();assert.match(root.textContent,/Library drive is offline/);assert.match(root.textContent,/Example Magazine/);}));
test('detached recovery page does not send mutations',async()=>dom(async root=>{let writes=0;await renderMagazineAddRecovery(root,async(_r,options)=>{if(options)writes++;return {running:false,items:[pending]};});root.root=false;await all(root).find(n=>n.tagName==='button').onclick();assert.equal(writes,0);}));
import {watchAddProgress} from '../web/magazine-add-recovery.js';
const working={draftId:'d1',title:'Garden Monthly',publicationId:'p1',stage:'details',state:'running',suspended:false,lastError:null,nextAttemptAt:null},failed={draftId:'d2',title:'Flower Weekly',publicationId:'p2',stage:'details',state:'retrying',suspended:false,retrying:true,lastError:{code:'publication_provider_unavailable',stage:'details',at:'2026-12-24T10:00:00.000Z'},nextAttemptAt:'2026-12-24T10:05:00.000Z'};
test('the tasks page shows what is being worked on, what needs Retry, and the progress of a list with its titles',async()=>dom(async root=>{
 const timers=[],posts=[];let status={running:true,items:[working],attention:[failed],batches:[{batchId:'batch-1',total:3,done:1,skipped:1,failed:0,attention:0,finished:false}]};
 await renderMagazineAddRecovery(root,async(route,options)=>{if(options){posts.push([route,JSON.parse(options.body)]);return {draftId:'d2',done:false};}if(route==='magazine-add/bulk/batch-1')return {items:[{title:'A',state:'added',progress:'working',reason:null},{title:'B',state:'skipped',progress:'skipped',reason:'already_in_library'},{title:'C',state:'queued',progress:'queued',reason:null}]};return status;},{schedule:(work,ms)=>timers.push([work,ms])});
 assert.match(root.textContent,/Garden Monthly/);assert.match(root.textContent,/Working on: Fetch the issue list/);assert.match(root.textContent,/Flower Weekly/);assert.match(root.textContent,/The issue list could not be confirmed\./);assert.match(root.textContent,/Last error: publication_provider_unavailable/);
 assert.match(root.textContent,/List of 3 magazines/);assert.match(root.textContent,/1 of 3 done · 1 skipped/);assert.doesNotMatch(root.textContent,/may enable monitoring/);
 // Only what needs a decision has a Retry; it answers at once and the list is read again.
 const buttons=all(root).filter(n=>n.tagName==='button');assert.deepEqual(buttons.map(n=>n.textContent),['Show titles','Retry confirmed addition']);
 await buttons[0].onclick();assert.match(root.textContent,/A · added, fetching issues/);assert.match(root.textContent,/B · skipped \(already in the library\)/);assert.match(root.textContent,/C · waiting/);
 status={running:false,items:[],attention:[],batches:[{batchId:'batch-1',total:3,done:3,skipped:1,failed:0,attention:0,finished:true}]};
 await buttons[1].onclick();assert.deepEqual(posts,[['magazine-add/retry',{draftId:'d2',confirmed:true}]]);assert.doesNotMatch(root.textContent,/Flower Weekly/);assert.match(root.textContent,/3 of 3 done/);
 // While something was still being worked on the list asked to be read again by itself.
 assert.equal(timers.length,1);assert.equal(timers[0][1],3000);
}));
test('the magazine page says its issues are being fetched, then reads the page again when they have arrived',async()=>dom(async root=>{
 const timers=[];let status={items:[working],attention:[]},arrived=0;const watch=watchAddProgress({api:async()=>status,publicationId:'p1',host:root,onArrived:()=>{arrived++;},schedule:(work,ms)=>timers.push([work,ms])});
 assert.equal(watch.line.hidden,true);assert.equal(await watch.check(),true);assert.equal(watch.line.hidden,false);assert.equal(watch.line.textContent,'Fetching issues…');assert.equal(timers.length,1);assert.equal(arrived,0);
 status={items:[],attention:[]};assert.equal(await timers[0][0](),false);assert.equal(watch.line.hidden,true);assert.equal(arrived,1);assert.equal(timers.length,1);
 // Another magazine's addition is not this page's business.
 status={items:[{...working,publicationId:'other'}],attention:[{...failed,publicationId:'other'}]};assert.equal(await watch.check(),false);assert.equal(watch.line.hidden,true);assert.equal(arrived,1);
}));
test('when the issue list could not be fetched the line stops saying so: one plain line with Retry, and Retry starts it again',async()=>dom(async root=>{
 const timers=[],posts=[];let status={items:[{...working,publicationId:'p2',draftId:'d2'}],attention:[]},arrived=0;
 const watch=watchAddProgress({api:async(route,options)=>{if(options){posts.push([route,JSON.parse(options.body)]);status={items:[{...working,publicationId:'p2',draftId:'d2'}],attention:[]};return {done:false};}return status;},publicationId:'p2',host:root,onArrived:()=>{arrived++;},schedule:(work,ms)=>timers.push([work,ms])});
 await watch.check();assert.equal(watch.line.textContent,'Fetching issues…');
 status={items:[],attention:[failed]};await timers[0][0]();
 assert.equal(watch.line.hidden,false);assert.equal(watch.line.textContent,'The issue list could not be confirmed. Retry');assert.equal(arrived,1);assert.equal(timers.length,1);
 const retry=all(watch.line).find(n=>n.tagName==='button');await retry.onclick();
 assert.deepEqual(posts,[['magazine-add/retry',{draftId:'d2',confirmed:true}]]);assert.equal(watch.line.textContent,'Fetching issues…');assert.equal(timers.length,2);
 // A page that was left sends nothing.
 watch.stop();status={items:[],attention:[failed]};assert.equal(await watch.check(),false);
}));
test('an addition paused by a restore says so on the magazine page, and a page that shows the fetching line itself can leave it out',async()=>dom(async root=>{
 const paused=watchAddProgress({api:async()=>({items:[{...working,suspended:true,reason:'restored_backup'}],attention:[]}),publicationId:'p1',host:root});await paused.check();assert.equal(paused.line.textContent,'Paused after a restore. Retry');
 const quiet=watchAddProgress({api:async()=>({items:[working],attention:[]}),publicationId:'p1',host:root,fetching:false,schedule:()=>{}});assert.equal(await quiet.check(),true);assert.equal(quiet.line.hidden,true);
}));
