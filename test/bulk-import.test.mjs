import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestIssue,ensureReviewedIssue,bulkMatchName,renderBulkImport} from '../web/bulk-import.js';
function ui(api){const nodes=[];const el=(tag,text)=>{const n={tag,text,value:'',style:{},attrs:{},isConnected:true,children:[],setAttribute(k,v){this.attrs[k]=v;},append(...c){this.children.push(...c);},prepend(...c){this.children.unshift(...c);},replaceChildren(...c){this.children=c;}};nodes.push(n);return n;};renderBulkImport({}, {api,el,card:()=>el('section'),browseControl:()=>el('button'),isAuthenticated:()=>true});return {nodes,button:text=>nodes.find(n=>n.text===text),field:label=>nodes.find(n=>n.attrs['aria-label']===label)};}
const exampleCatalogue={publications:[{id:'p',document:{title:'Example'}}],editions:[{id:'e',document:{publicationId:'p',label:'Default',language:'en'}}],issues:[{id:'i',document:{editionId:'e',coverLabel:'October 2026',coverDate:'2026-10',datePrecision:'month'}}]};
test('scan and search never write; late evidence preserves edits; duplicate check prevents creation',async()=>{
 const file='D:/Example - October 2026.pdf',writes=[];let release,checks=0;
 const pending=new Promise(resolve=>release=resolve);
 const api=async(route,options)=>{if(options){writes.push(route);throw Error('Unexpected write');}if(exampleCatalogue[route])return {items:exampleCatalogue[route]};if(route.startsWith('manual-inventory'))return {items:[{relativePath:file,size:1}]};if(route.startsWith('manual-recognition')){checks++;return checks===1?pending:{existingIssueIds:['i']};}if(route.startsWith('catalogue/search'))return {items:[]};throw Error(route);};
 const page=ui(api),scanning=page.button('Scan folder').onclick();await new Promise(r=>setImmediate(r));
 const title=page.field('Magazine title for '+file);title.value='Edited';title.oninput();release({existingIssueIds:['i']});await scanning;assert.equal(title.value,'Edited');
 await page.button('Search').onclick();assert.deepEqual(writes,[]);
 page.button('Enter a new issue').onclick();const confirm=page.nodes.find(n=>n.tag==='input'&&n.type==='checkbox');confirm.checked=true;confirm.onchange();await page.button('Import selected').onclick();assert.deepEqual(writes,[]);assert(page.nodes.some(n=>String(n.textContent).includes('already has an imported issue')));
});
// The server's lists as the page reads them: a magazine's editions and an edition's issues, never every issue of the library.
const scopedRead=(store,reads=[])=>route=>{reads.push(route);const [name,query]=route.split('?'),filters=[...new URLSearchParams(query||'')];if(name!=='publications')assert.ok(filters.length,'whole list read: '+route);return {items:store[name].filter(record=>filters.every(([key,value])=>record.document[key]===value))};};
test('known magazine issue creation and semantic date reuse never create a second magazine',async()=>{
 const store=structuredClone(exampleCatalogue);store.issues=[];const writes=[],reads=[],read=scopedRead(store,reads);
 const api=async(route,options)=>{if(!options)return read(route);writes.push(route);assert.equal(route,'issues');const issue={id:'new',document:JSON.parse(options.body)};store.issues.push(issue);return issue;};
 const draft={publicationId:'p',editionId:'e',title:'Example',edition:'Default',language:'en',coverLabel:'November 2026',coverDate:'2026-11',number:''};
 assert.equal(await ensureReviewedIssue(api,draft),'new');assert.equal(await ensureReviewedIssue(api,{...draft,coverLabel:'Nov 2026'}),'new');assert.deepEqual(writes,['issues']);assert.ok(reads.includes('editions?publicationId=p')&&reads.includes('issues?editionId=e'));
});
test('changing the directory discards an in-flight inventory response',async()=>{
 const nodes=[];const el=(tag,text)=>{const n={tag,text,value:'',style:{},children:[],setAttribute(){},append(...children){this.children.push(...children);},prepend(...children){this.children.unshift(...children);},replaceChildren(...children){this.children=children;}};nodes.push(n);return n;};
 let resolveInventory;const pending=new Promise(resolve=>{resolveInventory=resolve;});let requested;
 renderBulkImport({}, {el,card:()=>el('section'),browseControl:()=>el('button'),fillImportIssueSelect:()=>{throw Error('Stale inventory rendered');},isAuthenticated:()=>true,api:async route=>{if(route.startsWith('manual-inventory')){requested=route;return pending;}return {items:[]};}});
 const folder=nodes.find(n=>n.tag==='input'),scan=nodes.find(n=>n.text==='Scan folder');folder.value='D:/first';const scanning=scan.onclick();await new Promise(resolve=>setImmediate(resolve));assert.match(requested,/first/);folder.value='D:/second';folder.oninput();resolveInventory({items:[{relativePath:'D:/first/issue.pdf',size:1}]});await scanning;
 assert.equal(nodes.find(n=>n.tag==='tbody').children.length,0);assert.equal(scan.disabled,false);
});
import {matchingImportIssues} from '../web/import-issue-choices.js';
test('bulk matching ignores unrelated absolute source folder names',()=>{
 const catalogue={publications:[{id:'p',document:{title:'Copacetic'}}],editions:[{id:'e',document:{publicationId:'p',label:'Default'}}],issues:[{id:'i',document:{editionId:'e',coverLabel:'October-November 2026'}}]};
 assert.equal(matchingImportIssues(bulkMatchName('D:\\testt imp\\12 - Copacetic - October-November 2026.pdf'),catalogue)[0].id,'i');
 assert.equal(matchingImportIssues(bulkMatchName('D:/testt imp/12 - Another Title - October 2026.pdf'),catalogue).length,0);
});
test('filename proposals remove listing prefixes without asserting a date',()=>{
 assert.deepEqual(suggestIssue('D:/test/17 - The New Yorker - October 19, 2026.pdf'),{title:'The New Yorker',coverLabel:'October 19, 2026',coverDate:'',number:''});
 assert.equal(suggestIssue('2000 AD - Issue 2500.pdf').title,'2000 AD');
});
test('catalogue creation retries reuse records after a lost issue response',async()=>{
 const store={publications:[],editions:[],issues:[]};let writes=0,lost=true;const read=scopedRead(store);
 const api=async(route,options)=>{if(!options)return read(route);writes++;const input=JSON.parse(options.body);
  if(route==='publications'){store.publications.push({id:'p',document:{title:input.title}});store.editions.push({id:'e',document:{publicationId:'p',label:input.label,language:input.language}});return {publicationId:'p',editionId:'e'};}
  if(route==='issues'){if(store.issues.some(i=>i.document.coverLabel===input.coverLabel))throw Error('Issue already exists');assert.equal(input.verified,false);const issue={id:'i',document:{...input,editionId:'e'}};store.issues.push(issue);if(lost){lost=false;throw Error('response lost');}return issue;}
  throw Error('unexpected edition creation');
 };
 const draft={title:'Example',edition:'Default',language:'en',coverLabel:'October 2026',coverDate:'',number:''};
 assert.equal(await ensureReviewedIssue(api,draft),'i');assert.equal(await ensureReviewedIssue(api,draft),'i');assert.equal(writes,2);
 await assert.rejects(ensureReviewedIssue(api,{...draft,coverDate:'2026-10'}));
});

test('scanning several issues asks once per magazine name and proposes an exact title from the title server',async()=>{
 const asked=[],items=['Vogue - October 2026.pdf','Vogue - November 2026.pdf'].map(name=>({relativePath:'D:/'+name,size:1}));
 const api=async(route,options)=>{if(route==='known-titles'){const {queries}=JSON.parse(options.body);asked.push(queries);return {available:true,results:queries.map(()=>({items:[{id:'srv-1',title:'Vogue',language:'en',source:'Magarr server'},{id:'srv-2',title:'Vogue Italia',language:'Italian',source:'Magarr server'}]}))};}if(options)throw Error('Unexpected write');if(['issues','editions','publications'].includes(route))return {items:[]};if(route.startsWith('manual-inventory'))return {items};if(route.startsWith('manual-recognition'))return {existingIssueIds:[]};if(route.startsWith('catalogue/search'))return {items:[]};throw Error(route);};
 const page=ui(api);await page.button('Scan folder').onclick();
 assert.deepEqual(asked,[['Vogue']]);
 for(const file of items){assert.equal(page.field('Issue for '+file.relativePath).value,'__new');assert.equal(page.field('Magazine title for '+file.relativePath).value,'Vogue');assert.equal(page.field('Language for '+file.relativePath).value,'en');}
 assert.equal(page.field('Cover date for D:/Vogue - October 2026.pdf').value,'2026-10');assert.equal(page.field('Cover date for D:/Vogue - October 2026.pdf: month').value,'10');
 assert.equal(page.button('Import selected').disabled,true,'nothing is imported before the user confirms');
});
test('a scan says when the title server did not answer and asks again on the next search',async()=>{
 const file='D:/Vogue - October 2026.pdf';let up=false,asked=0;
 const api=async(route,options)=>{if(['issues','editions','publications'].includes(route)||route.startsWith('catalogue/search'))return {items:[]};if(route.startsWith('manual-inventory'))return {items:[{relativePath:file,size:1}]};if(route.startsWith('manual-recognition'))return {existingIssueIds:[]};if(route.startsWith('known-titles')){asked++;const items=up?[{id:'srv-1',title:'Vogue',language:'en'}]:[];return options?{available:up,results:[{items}]}:{available:up,items};}throw Error(route);};
 const page=ui(api);await page.button('Scan folder').onclick();
 assert.ok(page.nodes.some(node=>node.textContent==='The Magarr title server did not answer. Search again later, or enter the details yourself.'));
 up=true;const before=asked;await page.button('Search').onclick();assert.equal(asked,before+1);
 assert.ok(page.nodes.some(node=>node.textContent==='Choose the magazine this file belongs to:'));
});
