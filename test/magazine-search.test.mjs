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
 append(...nodes){this.children.push(...nodes);}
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
 input.value='magpi';await input.onfocus();popup.querySelectorAll()[0].onclick();assert.equal(picked,'pi');assert.equal(popup.hidden,true);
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
const server=(id,title,extra={})=>({id,title,discovery:true,source:'Magarr server',candidate:{id,title,...extra},document:{title,aliases:[]},...extra});
const texts=popup=>popup.children.map(node=>node.attributes.role==='option'?(node.children.length?node.children.map(child=>child.textContent).join('|'):node.textContent):'# '+node.textContent);
test('the list is your library first, then a few titles to add in the order the search returned, then Search for',async()=>{
 const previous=globalThis.document;globalThis.document={createElement:()=>new Element()};
 try{const input=new Element(),popup=new Element();popup.id='results';let picked,searched;
  // The order the search returned: the best known title first, not the alphabet.
  const found=[server('v1','Vogue',{firstYear:1892,country:'US',coverUrl:'https://files.coverscdn.com/v.jpg'}),server('v2','British Vogue',{country:'United Kingdom'}),server('v3','Vogue Arabia'),server('v4','Vogue Italia'),server('v5','Vogue Paris'),server('v6','Vog Volapuka'),server('lib','Vogue Living',{inLibrary:true,publicationId:'pub-9'})];
  attachMagazineSearch({input,popup,isAuthenticated:()=>true,select:record=>picked=record.id,searchSources:query=>searched=query,load:async()=>({items:found,sources:[{name:'Magarr server',status:'responded',returned:6}]})});
  input.value='vog';await input.onfocus();
  assert.deepEqual(texts(popup),['# Existing Magazines','V|Vogue Living','# Add New Magazine','V|Vogue|1892 · United States','B|British Vogue|United Kingdom','V|Vogue Arabia','V|Vogue Italia','V|Vogue Paris','Search for “vog”']);
  // No count of titles and no list of sources.
  assert.equal(popup.children.some(node=>/returned|By source|more titles/.test(node.textContent||'')),false);
  // A cover is asked from this server by id: the library's for a magazine you have, the result's when the search knows one.
  const images=popup.querySelectorAll().flatMap(node=>node.children.flatMap(child=>child.children)).map(image=>image.src);
  assert.deepEqual(images,['/api/v1/covers/pub-9','/api/v1/magazine-search/cover/v1']);
  // Down goes through every row and round again; Enter opens the highlighted one; Tab does the same.
  const key=name=>input.onkeydown({key:name,preventDefault(){}});
  for(let index=0;index<8;index++)key('ArrowDown');assert.equal(popup.querySelectorAll().findIndex(node=>node.attributes['aria-selected']==='true'),0);
  key('ArrowDown');key('Enter');assert.equal(picked,'v1');assert.equal(popup.hidden,true);
  await input.onfocus();key('ArrowUp');assert.equal(input.attributes['aria-activedescendant'],'results-6');key('Tab');assert.equal(searched,'vog');
  await input.onfocus();key('Escape');assert.equal(popup.hidden,true);assert.equal(popup.children.length,0);
 }finally{globalThis.document=previous;}
});
test('the box says when the title server did not answer, when the search failed and when nothing was found',async()=>{
 const previous=globalThis.document;globalThis.document={createElement:()=>new Element()};
 try{const input=new Element(),popup=new Element();popup.id='results';let answer;
  const note=()=>popup.children.find(node=>node.attributes.role==='status')?.textContent;
  attachMagazineSearch({input,popup,isAuthenticated:()=>true,select(){},searchSources(){},load:()=>answer()});
  input.value='flower';
  let finish;answer=()=>new Promise(resolve=>{finish=resolve;});const waiting=input.onfocus();
  assert.equal(note(),'Searching…');assert.deepEqual(texts(popup).slice(0,2),['# Add New Magazine','Search for “flower”']);
  finish({items:[publications[1]],sources:[{name:'Magarr server',status:'failed',returned:0},{name:'Library',status:'responded',returned:1}]});await waiting;
  assert.equal(note(),'The Magarr title server did not answer.');
  answer=async()=>{throw Error('offline');};await input.onfocus();assert.equal(note(),'Search failed, please try again later.');assert.equal(popup.querySelectorAll().length,1);
  answer=async()=>({items:[],sources:[{name:'Magarr server',status:'responded',returned:0}]});await input.onfocus();assert.equal(note(),undefined);assert.deepEqual(texts(popup),['# Add New Magazine','Search for “flower”']);
  // One letter is not searched.
  input.value='f';await input.onfocus();assert.equal(popup.hidden,true);
 }finally{globalThis.document=previous;}
});
test('typing a new search stops the one before it',async()=>{
 const previous=globalThis.document;globalThis.document={createElement:()=>new Element()};
 try{const input=new Element(),popup=new Element();popup.id='results';const signals=[],finish=[];
  const controller=attachMagazineSearch({input,popup,isAuthenticated:()=>true,select(){},load:(query,preview,options)=>{signals.push(options.signal);return new Promise(resolve=>finish.push(()=>resolve([{id:query,document:{title:query+' Monthly'}}])));}});
  input.value='garden';const first=input.onfocus();input.value='gardens';const second=input.onfocus();
  assert.equal(signals[0].aborted,true);assert.equal(signals[1].aborted,false);
  finish[0]();await first;assert.equal(popup.querySelectorAll().length,0);
  finish[1]();await second;assert.deepEqual(texts(popup),['# Existing Magazines','G|gardens Monthly']);
  controller.hide();assert.equal(signals[1].aborted,true);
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
  // A title the search matched by another name or a close spelling is kept, in the order it came.
  const loose = [{id: 'n', title: 'National Geographic', discovery: true, match: 'alias', document: {title: 'National Geographic', aliases: []}}, {id: 'g', title: "BBC Gardeners' World", discovery: true, relevance: 'close', document: {title: "BBC Gardeners' World", aliases: []}}, {id: 'mine', document: {title: 'Geo Natgeo Special'}}];
  assert.deepEqual(rank(loose, 'natgeo').map(row => row.id), ['mine', 'n', 'g']);
});

test('a result card line shows publisher, country, frequency and years only where known', async () => {
  const {resultDetails} = await import('../web/magazine-add.js');
  assert.equal(resultDetails({publisher: 'NAFAS', country: 'United Kingdom', frequency: 'every 3 months', firstYear: 1961}), 'NAFAS · United Kingdom · every 3 months · 1961–present');
  assert.equal(resultDetails({firstYear: 1914, lastYear: 1967, stillPublished: false}), '1914–1967');
  assert.equal(resultDetails({stillPublished: false}), 'ended');
  assert.equal(resultDetails({title: 'Bare'}), '');
});
