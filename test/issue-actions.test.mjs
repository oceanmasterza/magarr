import test from 'node:test';
import assert from 'node:assert/strict';
import {issueMonitorPayload,renderIssueActions,isIssueMonitored} from '../web/issue-actions.js';
class Node{constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.textContent='';this.disabled=false;}append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}setAttribute(k,v){this.attributes[k]=v;}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}}
const doc=()=>({body:new Node('body'),createElement:tag=>new Node(tag)}),button=(n,label)=>n.children.find(c=>c.tagName==='button'&&c.textContent===label),text=n=>n.textContent+n.children.map(text).join(' ');
const issue={id:'issue-1',document:{coverLabel:'December 2026',number:'12'}},parent={editionId:'edition',query:'Magazine',profileId:'prefer-epub',protocol:'auto',indexerId:'all',intervalMinutes:180,revision:7};
test('explicit upgrade search requires owned cutoff-unmet issue and sends only its identity',async()=>{const calls=[],options={document:doc(),issue,files:[{import:{format:'pdf'}}],monitored:true,upgradeAvailable:true,onQueueUpgradeSearch:async value=>{calls.push(value);return {queued:['issue-1']};}},node=renderIssueActions(options);assert.equal(button(node,'Search issue').disabled,true);await button(node,'Search upgrade').onclick();assert.deepEqual(calls,[{issueIds:['issue-1']}]);assert.match(text(node),/Existing library copies and torrents are retained/);const off=renderIssueActions({...options,monitored:false});assert.equal(button(off,'Search upgrade').disabled,true);await button(off,'Search upgrade').onclick();assert.equal(calls.length,1);assert.equal(button(renderIssueActions({...options,upgradeAvailable:false}),'Search upgrade'),undefined);assert.equal(button(renderIssueActions({...options,files:[]}),'Search upgrade'),undefined);});
test('effective monitoring supports legacy parent modes and explicit selections without enabling stale children',()=>{
 const child={issueId:'issue-1',enabled:true,parentEditionId:'edition',parentRevision:7},p={...parent,enabled:true,mode:'all',baselineIds:[]};
 assert.equal(isIssueMonitored(null,p),false);assert.equal(isIssueMonitored({enabled:true},null),true);
 assert.equal(isIssueMonitored(child,p),true);assert.equal(isIssueMonitored(child,{...p,mode:'future'}),true);
 assert.equal(isIssueMonitored(child,{...p,mode:'future',baselineIds:['issue-1']}),false);
 assert.equal(isIssueMonitored(child,{...p,selectedIssueIds:[]}),false);assert.equal(isIssueMonitored(child,{...p,selectedIssueIds:['issue-1']}),true);
 for(const patch of [{enabled:false},{revision:8},{editionId:'other'},{mode:'none'}])assert.equal(isIssueMonitored(child,{...p,...patch}),false);
 assert.equal(isIssueMonitored({...child,enabled:false},p),false);
});
test('individual toggle copies publication preferences without persisting parent linkage',()=>{
 const p=issueMonitorPayload({issue,publicationMonitor:parent,enabled:true});assert.deepEqual(p,{issueId:'issue-1',expectedRevision:0,enabled:true,query:'Magazine 12',profileId:'prefer-epub',protocol:'auto',indexerId:'all',intervalMinutes:180});
 const child={...p,revision:3,parentEditionId:'edition',parentRevision:7};const disabled=issueMonitorPayload({issue,monitor:child,publicationMonitor:{...parent,profileId:'other'},enabled:false});assert.equal(disabled.profileId,'prefer-epub');assert.equal(disabled.expectedRevision,3);assert.equal(disabled.enabled,false);assert.equal(disabled.parentEditionId,undefined);
});
test('actions invoke callbacks with issue-specific identity and profile, not arbitrary routing',async()=>{
 const calls=[],node=renderIssueActions({document:doc(),issue,publicationMonitor:parent,monitored:true,onMonitor:p=>calls.push(p),onInteractiveSearch:p=>calls.push(p),onQueueSearch:p=>{calls.push(p);return {queued:[issue.id]};},onEditMetadata:p=>calls.push(p)});
 await button(node,'Unmonitor issue').onclick();assert.equal(calls[0].enabled,false);assert.equal(calls[0].profileId,'prefer-epub');
 await button(node,'Interactive search').onclick();assert.deepEqual(calls[1],{issueId:issue.id,query:'Magazine 12',profileId:'prefer-epub',protocol:'auto',indexerId:'all'});
 await button(node,'Search issue').onclick();assert.deepEqual(calls[2],{issueIds:[issue.id]});assert.match(text(node),/Search queued/);
 await button(node,'Edit metadata').onclick();assert.equal(calls[3],issue);
});
test('automatic search unavailable for unmonitored or existing files; interactive remains available',async()=>{
 for(const options of [{monitored:false},{monitored:true,files:[{format:'pdf'}]}]){let queued=0;const node=renderIssueActions({document:doc(),issue,...options,onQueueSearch:()=>queued++,onInteractiveSearch:()=>{}});assert.equal(button(node,'Search issue').disabled,true);await button(node,'Search issue').onclick();assert.equal(queued,0);assert.equal(button(node,'Interactive search').disabled,false);}
});
test('file details render text safely, retain unknowns and expose no file mutations',async()=>{
 const document=doc(),node=renderIssueActions({document,issue,files:[{import:{destination:'<img onerror=alert(1)>',format:'pdf',size:1048576,sha256:'fixture-hash'}}]});await button(node,'File details').onclick();const dialog=document.body.children[0];assert.equal(dialog.open,true);assert.match(text(dialog),/Path: <img onerror=alert\(1\)>/);assert.match(text(dialog),/Pages: Unknown/);assert.match(text(dialog),/1.00 MiB/);assert.equal(dialog.children.filter(n=>n.tagName==='button').length,1);button(dialog,'Close').onclick();assert.equal(document.body.children.length,0);
});
test('file details show the date comparison and do not offer to change the file',async()=>{
 const document=doc(),node=renderIssueActions({document,issue,files:[{import:{destination:'library/issue.pdf'}}],onFileDate:async id=>{assert.equal(id,'issue-1');return {status:'differs',note:'File modified date does not agree with the cover date. The file was not changed.'};}});
 await button(node,'File details').onclick();const dialog=document.body.children[0];assert.match(text(dialog),/The file was not changed/);assert.equal(dialog.children.filter(n=>n.tagName==='button').length,1);
});
test('mutation failure remains visible and permits retry; pending callback blocks duplicate clicks',async()=>{
 let reject,calls=0;const node=renderIssueActions({document:doc(),issue,onMonitor:()=>{calls++;return new Promise((_,r)=>reject=r);}}),toggle=button(node,'Monitor issue');const running=toggle.onclick();assert.equal(toggle.disabled,true);await toggle.onclick();assert.equal(calls,1);reject(Error('revision_conflict'));await running;assert.equal(toggle.disabled,false);assert.match(text(node),/revision_conflict/);
});
