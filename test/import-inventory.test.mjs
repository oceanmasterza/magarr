import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {ManualImporter} from '../src/manual-import.mjs';

const folder=async t=>{const root=await mkdtemp(path.join(tmpdir(),'magarr-inventory-'));t.after(()=>rm(root,{recursive:true,force:true}));return root;};

test('a folder nested deeper than the old limit is listed, and does not hide the files beside it',async t=>{
  const root=await folder(t);let deep=path.join(root,'a');for(let level=0;level<10;level++)deep=path.join(deep,'level-'+level);
  await mkdir(deep,{recursive:true});await mkdir(path.join(root,'z'));
  await writeFile(path.join(deep,'Deep Magazine - November 2026.pdf'),'x');await writeFile(path.join(root,'z','Beside - November 2026.pdf'),'x');await writeFile(path.join(root,'Top - November 2026.epub'),'x');await writeFile(path.join(root,'notes.txt'),'x');
  const inventory=await new ManualImporter({downloadRoot:root}).inventory('');
  assert.equal(inventory.truncated,false);assert.equal(inventory.total,3);
  assert.deepEqual(inventory.items.map(item=>path.basename(item.relativePath)).sort(),['Beside - November 2026.pdf','Deep Magazine - November 2026.pdf','Top - November 2026.epub']);
  assert.ok(inventory.items.every(item=>!path.isAbsolute(item.relativePath)&&item.size===1&&item.requiresMapping));
});

test('a folder with thousands of files is served a page at a time, in natural name order',async t=>{
  const root=await folder(t),importer=new ManualImporter({downloadRoot:path.join(root,'downloads')});
  const many=path.join(root,'many');await mkdir(many);
  await Promise.all(Array.from({length:1200},(_,index)=>writeFile(path.join(many,`Monthly - Issue ${index+1}.pdf`),'x')));
  const first=await importer.inventory(many,{offset:0,limit:100});
  assert.equal(first.total,1200);assert.equal(first.truncated,false);assert.equal(first.items.length,100);
  assert.equal(path.basename(first.items[0].relativePath),'Monthly - Issue 1.pdf');assert.equal(path.basename(first.items[1].relativePath),'Monthly - Issue 2.pdf');assert.equal(path.basename(first.items[99].relativePath),'Monthly - Issue 100.pdf');
  const last=await importer.inventory(many,{offset:1100,limit:100});
  assert.equal(last.items.length,100);assert.equal(path.basename(last.items[99].relativePath),'Monthly - Issue 1200.pdf');
  assert.deepEqual((await importer.inventory(many,{offset:1200,limit:100})).items,[]);
  const seen=new Set();for(let offset=0;offset<1200;offset+=500)for(const item of (await importer.inventory(many,{offset,limit:500})).items)seen.add(item.relativePath);
  assert.equal(seen.size,1200);
  for(const page of [{offset:-1},{limit:0},{limit:501},{offset:1.5}])await assert.rejects(importer.inventory(many,page),{status:400,code:'invalid_inventory_page'});
});

test('the inventory says when it stopped at its limit and when a subfolder was skipped',async t=>{
  const root=await folder(t),importer=new ManualImporter({downloadRoot:root});
  for(const name of ['one','two','three'])await writeFile(path.join(root,name+'.pdf'),'x');
  let deep=root;for(let level=0;level<4;level++)deep=path.join(deep,'level-'+level);await mkdir(deep,{recursive:true});await writeFile(path.join(deep,'deep.pdf'),'x');
  const capped=await importer.inventory('',{maximumFiles:2});assert.equal(capped.truncated,true);assert.equal(capped.items.length,2);
  const shallow=await importer.inventory('',{maximumDepth:2});assert.equal(shallow.truncated,false);assert.equal(shallow.skippedFolders,1);assert.equal(shallow.total,3);
  const all=await importer.inventory('');assert.equal(all.total,4);assert.equal(all.skippedFolders,undefined);
});

// The Library Import screen: a folder with more files than one page offers the next page.
import {renderBulkImport} from '../web/bulk-import.js';
test('Library Import pages through a folder with more files than it shows at once',async()=>{
  const nodes=[],el=(tag,text)=>{const n={tag,text,value:'',style:{},attrs:{},isConnected:true,children:[],setAttribute(k,v){this.attrs[k]=v;},append(...c){this.children.push(...c);},prepend(...c){this.children.unshift(...c);},replaceChildren(...c){this.children=c;}};nodes.push(n);return n;};
  const requests=[],files=Array.from({length:250},(_,index)=>({relativePath:'D:/in/Example - Issue '+(index+1)+'.pdf',size:1}));
  const api=async(route,options)=>{if(options)return {results:JSON.parse(options.body).queries.map(()=>({items:[]})),available:true};if(route.startsWith('manual-inventory')){requests.push(route);const query=new URLSearchParams(route.split('?')[1]),offset=Number(query.get('offset'));return {items:files.slice(offset,offset+Number(query.get('limit'))),total:files.length,offset,truncated:false,skippedFolders:offset?0:2};}if(route.startsWith('manual-recognition'))return {existingIssueIds:[]};if(route.startsWith('cover-recognition'))return {enabled:false};return {items:[]};};
  renderBulkImport({}, {api,el,card:()=>el('section'),browseControl:()=>el('button'),isAuthenticated:()=>true});
  const button=text=>nodes.find(n=>n.text===text),rows=()=>nodes.find(n=>n.tag==='tbody').children.length,status=nodes.find(n=>n.tag==='p'&&n.attrs.role==='status');
  nodes.find(n=>n.attrs['aria-label']==='Bulk import folder').value='D:/in';
  await button('Scan folder').onclick();
  assert.match(requests[0],/offset=0&limit=100/);assert.equal(rows(),100);assert.match(status.textContent,/^Files 1–100 of 250: /);assert.match(status.textContent,/2 subfolders could not be opened\./);
  assert.equal(button('Previous files').disabled,true);assert.equal(button('Next files').disabled,false);assert.equal(button('Next files').hidden,false);
  await button('Next files').onclick();assert.match(requests[1],/offset=100&limit=100/);assert.equal(rows(),100);assert.match(status.textContent,/^Files 101–200 of 250: /);
  await button('Next files').onclick();assert.equal(rows(),50);assert.match(status.textContent,/^Files 201–250 of 250: /);assert.equal(button('Next files').disabled,true);
  await button('Previous files').onclick();assert.match(requests[3],/offset=100&limit=100/);
});
