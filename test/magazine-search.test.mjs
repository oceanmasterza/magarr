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
