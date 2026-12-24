import test from 'node:test';
import assert from 'node:assert/strict';
import {renderLogFiles} from '../web/log-files.js';
import {backupFileName} from '../web/backup-names.mjs';
class Node{constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.dataset={};this._text='';this.disabled=false;this.className='';}get textContent(){return this._text+this.children.map(c=>c.textContent).join(' ');}set textContent(v){this._text=String(v);this.children=[];}append(...n){this.children.push(...n);}replaceChildren(...n){this.children=n;}setAttribute(k,v){this.attributes[k]=v;}}
const doc=()=>({createElement:tag=>new Node(tag)}),all=(node,found=[])=>{found.push(node);node.children.forEach(child=>all(child,found));return found;};
test('Log Files lists each file with its time, size and a download link, and Clear asks first',async()=>{
 let files=[{name:'background-2.stderr.log',size:2048,lastWriteTime:'2026-12-24T10:00:00.000Z'},{name:'odd name&<b>.log',size:0,lastWriteTime:'2026-12-23T10:00:00.000Z'}];const calls=[],asked=[];let answer=false;
 const api=async(route,options)=>{calls.push([route,options?.method||'GET']);if(options?.method==='DELETE'){files=files.slice(1);return {deleted:1,kept:1};}return {items:files};};
 const host=new Node('section'),toolbar=new Node('div'),ui=await renderLogFiles(host,api,{document:doc(),appBase:'/magarr',formatTime:value=>'T'+value.slice(0,10),confirm:async question=>{asked.push(question);return answer;},toolbarHost:toolbar});
 const rows=all(host).filter(n=>n.tagName==='tr').map(r=>r.children.map(c=>c.textContent));
 assert.deepEqual(rows,[['Filename','Last Write Time','Size','Actions'],['background-2.stderr.log','T2026-12-24','2.0 KiB','Download'],['odd name&<b>.log','T2026-12-23','0 B','Download']]);
 const links=all(host).filter(n=>n.tagName==='a');assert.deepEqual(links.map(a=>[a.href,a.download]),[['/magarr/api/v1/log-files/background-2.stderr.log','background-2.stderr.log'],['/magarr/api/v1/log-files/odd%20name%26%3Cb%3E.log','odd name&<b>.log']]);
 assert.deepEqual(toolbar.children[0].children.map(b=>[b.textContent,b.className]),[['Refresh','page-toolbar-button'],['Clear','page-toolbar-button']]);
 await ui.controls.clear.onclick();assert.equal(asked[0].title,'Clear Log Files');assert.deepEqual(calls,[['log-files','GET']],'answering no deletes nothing');
 answer=true;await ui.controls.clear.onclick();assert.deepEqual(calls.slice(1),[['log-files','DELETE'],['log-files','GET']]);assert.equal(ui.controls.status.textContent,'1 log file is in use and was kept');
 assert.equal(all(host).filter(n=>n.tagName==='tr').length,2);
});
test('Log Files shows one line when there are none and the error when the list cannot be read',async()=>{
 const empty=new Node('section'),ui=await renderLogFiles(empty,async()=>({items:[]}),{document:doc()});
 assert.match(empty.textContent,/No log files/);assert.equal(ui.controls.clear.disabled,true);
 const failed=new Node('section'),broken=await renderLogFiles(failed,async()=>{throw Error('Sign in again.');},{document:doc()});assert.equal(broken.controls.status.textContent,'Sign in again.');assert.equal(broken.controls.refresh.disabled,false);
});
test('a backup is named with the version and its local date and time',()=>{
 const local=new Date(2026,11,24,22,56,11).toISOString();
 assert.equal(backupFileName({name:'backup-1798145771425',createdAt:local},'0.1.0'),'magarr_backup_v0.1.0_2026.12.24_22.56.11.zip');
 assert.equal(backupFileName({name:'secure-backup-1.magarr',createdAt:local,encrypted:true},'v0.1.0-windows-beta'),'magarr_backup_v0.1.0_2026.12.24_22.56.11.magarr');
 assert.equal(backupFileName({name:'backup-1',createdAt:local}),'magarr_backup_2026.12.24_22.56.11.zip');
 assert.equal(backupFileName({name:'backup-9',createdAt:'nonsense'}),'backup-9.zip');assert.equal(backupFileName({name:'secure-backup-9.magarr',encrypted:true}),'secure-backup-9.magarr');
});
