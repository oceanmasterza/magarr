import test from 'node:test';
import assert from 'node:assert/strict';
import {renderBulkImport} from '../web/bulk-import.js';
import {renderCoverAnalysis} from '../web/cover-recognition.js';
function dom(){const nodes=[];const el=(tag,text)=>{const n={tag,text,attrs:{},style:{},value:'',isConnected:true,children:[],setAttribute(k,v){this.attrs[k]=v;},append(...v){this.children.push(...v);},prepend(...v){this.children.unshift(...v);},replaceChildren(...v){this.children=v;}};nodes.push(n);return n;};return {nodes,el};}
test('cover analysis sends only source path and discards stale page response',async()=>{
 const {nodes,el}=dom();let current=true,resolve;const calls=[];
 const view=renderCoverAnalysis({el,file:{relativePath:'issue.pdf'},catalogue:{publications:[]},isCurrent:()=>current,onApply:()=>assert.fail(),api:(route,options)=>{calls.push({route,body:JSON.parse(options.body)});return new Promise(r=>resolve=r);}});
 const pending=view.run();current=false;resolve({publicationTitle:'Other'});await pending;assert.deepEqual(calls,[{route:'cover-recognition/analyze',body:{relativePath:'issue.pdf'}}]);assert(!nodes.some(n=>n.text==='Review cover suggestion'));
});
test('AI mismatch preserves reviewed hash identity in bulk import',async()=>{
 const {nodes,el}=dom(),file='Example - October 2026.pdf';const catalogue={publications:[{id:'p',document:{title:'Example'}}],editions:[{id:'e',document:{publicationId:'p',label:'Default',language:'en'}}],issues:[{id:'i',document:{editionId:'e',coverLabel:'October 2026'}}]};
 const api=async route=>{if(catalogue[route])return {items:catalogue[route]};if(route==='cover-recognition')return {enabled:false};if(route.startsWith('manual-inventory'))return {items:[{relativePath:file,size:1}]};if(route.startsWith('manual-recognition'))return {existingIssueIds:['i']};if(route==='cover-recognition/analyze')return {publicationTitle:'Wrong Magazine',issueLabel:'Wrong issue',confidence:0.9};throw Error(route);};
 renderBulkImport(catalogue,{api,el,card:()=>el('section'),browseControl:()=>el('button'),isAuthenticated:()=>true});await nodes.find(n=>n.text==='Scan folder').onclick();const select=nodes.find(n=>n.attrs['aria-label']==='Issue for '+file);assert.equal(select.value,'i');await nodes.find(n=>n.text==='Read front cover with AI').onclick();nodes.find(n=>n.text==='Review cover suggestion').onclick();assert.equal(select.value,'i');assert(nodes.some(n=>String(n.textContent).includes('reviewed content identity was not changed')));
});
