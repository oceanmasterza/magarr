import test from 'node:test';
import assert from 'node:assert/strict';
import {searchMagazines,attachMagazineSearch} from '../web/magazine-search.mjs';
const publications=[{id:'pi',document:{title:'Raspberry Pi Official Magazine',aliases:['The MagPi']}},{id:'history',document:{title:'BBC History Magazine'}},{id:'science',document:{title:'BBC Science Focus'}},{id:'photo',document:{title:'Photographie Élite'}}];
test('global magazine search finds all matching publications and their aliases',()=>{
 assert.deepEqual(searchMagazines(publications,'BBC').map(p=>p.id),['history','science']);
 assert.deepEqual(searchMagazines(publications,'magpi').map(p=>p.id),['pi']);
 assert.deepEqual(searchMagazines(publications,'science bbc').map(p=>p.id),['science']);
 assert.deepEqual(searchMagazines(publications,'photographie elite').map(p=>p.id),['photo']);
 assert.deepEqual(searchMagazines(publications,'BBC—History').map(p=>p.id),['history']);
 assert.equal(searchMagazines(publications,'').length,4);assert.equal(searchMagazines(publications,'unknown').length,0);
});
class Element {
 constructor(){this.attributes={};this.children=[];this.value='';}
 setAttribute(key,value){this.attributes[key]=value;}
 removeAttribute(key){delete this.attributes[key];}
 append(node){this.children.push(node);}
 replaceChildren(...nodes){this.children=nodes;}
 querySelectorAll(){return this.children.filter(n=>n.attributes.role==='option');}
}
test('Enter without a selected title searches all sources; a selected title still opens normally',async()=>{
 const previous=globalThis.document;globalThis.document={createElement:()=>new Element()};
 try{const input=new Element(),popup=new Element();popup.id='results';let searched,picked;
 attachMagazineSearch({input,popup,load:async()=>publications,isAuthenticated:()=>true,select:record=>picked=record.id,searchSources:query=>searched=query});
 input.value='BBC';await input.onfocus();input.onkeydown({key:'Enter',preventDefault(){}});assert.equal(searched,'BBC');assert.equal(popup.hidden,true);
 searched=null;await input.onfocus();input.onkeydown({key:'ArrowDown',preventDefault(){}});input.onkeydown({key:'Enter',preventDefault(){}});assert.equal(picked,'history');assert.equal(searched,null);
 }finally{globalThis.document=previous;}
});
test('top search stays on the current page and selects only a chosen title',async()=>{
 const previous=globalThis.document;globalThis.document={createElement:()=>new Element()};
 try{const input=new Element(),popup=new Element();popup.id='results';let picked,query;
 attachMagazineSearch({input,popup,load:async()=>publications,isAuthenticated:()=>true,select:record=>picked=record.id,showAll:value=>query=value});
 input.value='BBC';await input.onfocus();assert.equal(popup.hidden,false);assert.equal(popup.querySelectorAll().length,2);
 await input.onkeydown({key:'Enter',preventDefault(){}});assert.equal(query,undefined);assert.equal(picked,undefined);assert.equal(popup.hidden,false);
 await input.onfocus();input.onkeydown({key:'ArrowUp',preventDefault(){}});input.onkeydown({key:'Enter',preventDefault(){}});assert.equal(picked,'science');
 input.value='magpi';await input.onfocus();popup.children[0].onclick();assert.equal(picked,'pi');assert.equal(popup.hidden,true);
 }finally{globalThis.document=previous;}
});
test('late search responses cannot reveal catalogue suggestions after logout',async()=>{
 const previous=globalThis.document;globalThis.document={createElement:()=>new Element()};
 try{const input=new Element(),popup=new Element();popup.id='results';let finish,authenticated=true;
 const controller=attachMagazineSearch({input,popup,load:()=>new Promise(r=>finish=r),isAuthenticated:()=>authenticated,select(){},showAll(){}});
 input.value='BBC';const loading=input.onfocus();authenticated=false;controller.hide();finish(publications);await loading;assert.equal(popup.hidden,true);assert.equal(popup.children.length,0);
 }finally{globalThis.document=previous;}
});
test('a local title is selectable immediately; delayed discovery cannot reopen after selection',async()=>{
 const before=globalThis.document;
 globalThis.document={createElement:()=>new Element()};
 try{
  const input=new Element(),popup=new Element();
  input.value='BBC';
  let release,selected;
  attachMagazineSearch({input,popup,isAuthenticated:()=>true,select:item=>{selected=item;},load:async(query,preview)=>{
   preview(publications);
   return new Promise(resolve=>{release=resolve;});
  }});
  const pending=input.onfocus();
  assert.equal(popup.querySelectorAll().length,2);
  input.onkeydown({key:'ArrowDown',preventDefault(){}});
  input.onkeydown({key:'Enter',preventDefault(){}});
  assert.equal(selected.id,'history');
  release(publications);
  await pending;
  assert.equal(popup.hidden,true);
 }finally{globalThis.document=before;}
});
test('additional results are reachable beyond the first hundred matches',async()=>{
 const before=globalThis.document;
 globalThis.document={createElement:()=>new Element()};
 try{
  const input=new Element(),popup=new Element();
  const titles=Array.from({length:130},(_,i)=>({title:'Atlas '+i}));
  input.value='Atlas';
  attachMagazineSearch({input,popup,isAuthenticated:()=>true,load:async()=>titles});
  await input.onfocus();
  const more=()=>popup.children.find(child=>child.className==='magazine-search-all');
  more().onclick();
  more().onclick();
  assert.equal(popup.querySelectorAll().length,130);
  assert.equal(more(),undefined);
 }finally{globalThis.document=before;}
});
test('More is offered with the first results and does not run until it is clicked',async()=>{
 const previous=globalThis.document;globalThis.document={createElement:()=>new Element()};
 try{const input=new Element(),popup=new Element();popup.id='results';const calls=[];
  attachMagazineSearch({input,popup,isAuthenticated:()=>true,load:async(query,preview,options)=>{calls.push({query,more:options?.more===true});return options?.more?{more:false,items:[{title:'PC Gamer'},{title:'Retro Gamer'}]}:{more:true,items:[{title:'PC Gamer'}]};}});
  input.value='gamer';await input.onfocus();
  assert.deepEqual(calls,[{query:'gamer',more:false}]);
  assert.equal(popup.querySelectorAll().length,1);
  const more=popup.children.find(child=>child.textContent==='More');
  assert.equal(more.className,'magazine-search-widen');
  await more.onclick();
  assert.deepEqual(calls[1],{query:'gamer',more:true});
  assert.equal(popup.querySelectorAll().length,2);
  assert.equal(popup.children.find(child=>child.textContent==='More'),undefined);
 }finally{globalThis.document=previous;}
});
test('shortening a populated query clears keyboard selection and Enter cancels its pending debounce',async()=>{const previous=globalThis.document;globalThis.document={createElement:()=>new Element()};let controller;try{const input=new Element(),popup=new Element();popup.id='results';let calls=0,picked=0;controller=attachMagazineSearch({input,popup,isAuthenticated:()=>true,load:async()=>{calls++;return publications;},select:()=>picked++});input.value='BBC';await input.onfocus();input.value='B';input.oninput();await input.onkeydown({key:'Enter',preventDefault(){}});assert.equal(popup.querySelectorAll().length,0);assert.doesNotThrow(()=>input.onkeydown({key:'ArrowDown',preventDefault(){}}));assert.equal(picked,0);input.value='BBC';input.oninput();await input.onkeydown({key:'Enter',preventDefault(){}});await new Promise(r=>setTimeout(r,480));assert.equal(calls,2);}finally{controller?.hide();globalThis.document=previous;}});

test('a provider-related discovery title stays listed after the titles that contain the search', async () => {
  const {searchMagazines: rank} = await import('../web/magazine-search.mjs');
  const rows = [
    {id: 'r', title: 'Flora International', discovery: true, relevance: 'related', document: {title: 'Flora International', aliases: []}},
    {id: 'u', title: 'Bird Weekly', discovery: true, document: {title: 'Bird Weekly', aliases: []}},
    {id: 't', title: 'The Flower Arranger', discovery: true, document: {title: 'The Flower Arranger', aliases: []}},
  ];
  assert.deepEqual(rank(rows, 'flower').map(row => row.id), ['t', 'r']);
  const {sourceSummary} = await import('../web/magazine-add.js');
  assert.equal(sourceSummary({sources: [{name: 'Pocketmags', status: 'responded', returned: 9}, {name: 'Title database', status: 'responded', returned: 3}, {name: 'Library', status: 'responded', returned: 0}, {name: 'Wikidata', status: 'failed', returned: 0}, {name: 'Indexers', status: 'timed-out', returned: 0}, {name: 'Google Books', status: 'not-configured', returned: 0}, {name: 'LibGen', status: 'skipped', returned: 0}]}), 'By source: Pocketmags 9, Title database 3. No answer from: Wikidata, Indexers. Not configured: Google Books.');
  assert.equal(sourceSummary({}), '');
});

test('the top search box reports how many titles each source returned', async () => {
  const previous = globalThis.document; globalThis.document = {createElement: () => new Element()};
  try {
    const input = new Element(), popup = new Element(); popup.id = 'results';
    attachMagazineSearch({input, popup, isAuthenticated: () => true, select() {}, load: async () => ({more: false, warnings: [], sources: [{name: 'Pocketmags', status: 'responded', returned: 2}, {name: 'Wikidata', status: 'timed-out', returned: 0}], items: [{id: 'a', title: 'The Flower Arranger', discovery: true, source: 'Pocketmags', document: {title: 'The Flower Arranger', aliases: []}}, {id: 'b', title: 'Flora International', discovery: true, relevance: 'related', source: 'Pocketmags', document: {title: 'Flora International', aliases: []}}]})});
    input.value = 'flower'; await input.onfocus();
    assert.equal(popup.querySelectorAll().length, 2);
    assert.equal(popup.children.find(node => node.attributes.role === 'status').textContent, '2 matching titles returned. By source: Pocketmags 2. No answer from: Wikidata.');
  } finally { globalThis.document = previous; }
});

test('a result card line shows publisher, country, frequency and years only where known', async () => {
  const {resultDetails} = await import('../web/magazine-add.js');
  assert.equal(resultDetails({publisher: 'NAFAS', country: 'United Kingdom', frequency: 'every 3 months', firstYear: 1961}), 'NAFAS · United Kingdom · every 3 months · 1961–present');
  assert.equal(resultDetails({firstYear: 1914, lastYear: 1967, stillPublished: false}), '1914–1967');
  assert.equal(resultDetails({stillPublished: false}), 'ended');
  assert.equal(resultDetails({title: 'Bare'}), '');
});
