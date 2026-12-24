// Add New's result list: details on a card, sorting, filters, "did you mean", the count and keyboard use.
import test from 'node:test';
import assert from 'node:assert/strict';
import {arrange,countLine,countryLabel,didYouMean,filterChoices,languageLabel,resultCard,resultDetails,resultKeys,resultTools,sourceNote} from '../web/title-results.js';
import {openMagazineAdd} from '../web/magazine-add.js';

class Node{constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.parentNode=null;this._text='';this._value=null;this.attributes={};this.open=false;this.disabled=false;this.hidden=false;}get value(){return this._value??(this.tagName==='SELECT'?(this.children.find(n=>n.selected)||this.children[0])?.value||'':'');}set value(v){this._value=String(v);}get textContent(){return this._text+this.children.map(n=>n.textContent).join('');}set textContent(v){this._text=String(v);this.children=[];}get isConnected(){return this.tagName==='BODY'||!!this.parentNode?.isConnected;}append(...items){for(const n of items){n.parentNode=this;this.children.push(n);}}replaceChildren(...items){for(const n of this.children)n.parentNode=null;this.children=[];this._text='';this.append(...items);}setAttribute(k,v){this.attributes[k]=v;}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(n=>n!==this);this.parentNode=null;}focus(){focused=this;}}
let focused=null;
const all=n=>[n,...n.children.flatMap(all)],flush=()=>new Promise(r=>setImmediate(r));
async function withDom(fn){const before=globalThis.document;globalThis.document={body:new Node('body'),createElement:tag=>new Node(tag)};focused=null;try{await fn();}finally{globalThis.document=before;}}
const items=[
 {id:'a',title:'Vogue',source:'Magarr server',country:'US',language:'en',frequency:'monthly',firstYear:1892,issn:'0042-8000',aliases:['Vogue USA','American Vogue','vogue'],sourceUrl:'https://www.wikidata.org/wiki/Q154008'},
 {id:'b',title:'British Vogue',source:'Magarr server',country:'United Kingdom',language:'British English',frequency:'monthly',firstYear:1916,inLibrary:true,publicationId:'pub-1'},
 {id:'c',title:'Vogue Paris',source:'Magarr server',country:'France',language:'French',firstYear:1920},
 {id:'d',title:'Vogue Hommes',source:'Magarr server',country:'France',language:'French',frequency:'semiannual',firstYear:1985,lastYear:2021,stillPublished:false},
 {id:'e',title:'Apparel Weekly',source:'Pocketmags',relevance:'related'},
];

test('a card shows the details the source gave, with names for codes',()=>withDom(()=>{
 assert.equal(languageLabel('en'),'English');assert.equal(languageLabel('British English'),'British English');assert.equal(countryLabel('GB'),'United Kingdom');assert.equal(countryLabel('France'),'France');
 assert.equal(resultDetails(items[0]),'United States · English · monthly · 1892–present · ISSN 0042-8000');
 assert.equal(resultDetails(items[3]),'France · French · semiannual · 1985–2021');
 const choose=new Node('button');choose.textContent='Vogue';const card=resultCard(items[0],choose),texts=all(card).filter(n=>['P','SPAN','A'].includes(n.tagName)).map(n=>n.textContent);
 // Other names leave out the title itself; the record's own page is linked by its host.
 assert.ok(texts.includes('Also known as Vogue USA, American Vogue'));assert.ok(texts.includes('wikidata.org'));
 const link=all(card).find(n=>n.tagName==='A');assert.equal(link.href,'https://www.wikidata.org/wiki/Q154008');assert.equal(link.rel,'noopener noreferrer');
 const mine=all(resultCard(items[1],new Node('button'))),ended=all(resultCard(items[3],new Node('button')));
 assert.equal(mine[0].className,'magazine-card in-library');assert.ok(mine.some(n=>n.textContent==='Already in your library'));assert.ok(ended.some(n=>n.tagName==='SPAN'&&n.textContent==='Ended'));
 // An address that is not https is not linked.
 assert.equal(all(resultCard({...items[0],sourceUrl:'javascript:alert(1)'},new Node('button'))).some(n=>n.tagName==='A'),false);
}));

test('results sort by relevance, title or first year, and filter by language, country, frequency and state',()=>{
 const ids=state=>arrange(items,state).map(item=>item.id).join('');
 assert.equal(ids({}),'abcde');assert.equal(ids({sort:'title'}),'ebadc');
 // A title without a year follows the ones that have one.
 assert.equal(ids({sort:'newest'}),'dcbae');assert.equal(ids({sort:'oldest'}),'abcde');
 assert.equal(ids({language:'French'}),'cd');assert.equal(ids({language:'English'}),'a');assert.equal(ids({country:'United States'}),'a');assert.equal(ids({frequency:'monthly'}),'ab');
 assert.equal(ids({country:'France',frequency:'semiannual'}),'d');assert.equal(ids({status:'library'}),'b');assert.equal(ids({status:'new'}),'acde');assert.equal(ids({status:'ended'}),'d');assert.equal(ids({status:'current'}),'abce');
 assert.equal(ids({language:'French',sort:'newest'}),'dc');assert.equal(ids({language:'Klingon'}),'');
 assert.deepEqual(filterChoices(items,'country'),[{value:'France',count:2},{value:'United Kingdom',count:1},{value:'United States',count:1}]);
 assert.deepEqual(filterChoices(items,'language').map(choice=>choice.value),['French','British English','English']);
 assert.equal(countLine(5,5),'5 Results');assert.equal(countLine(1,1),'1 Result');assert.equal(countLine(2,5),'2 of 5 Results');
});

test('the nearest name is offered only when nothing has the name as typed',()=>{
 assert.equal(didYouMean([{title:"BBC Gardeners' World",relevance:'close'},{title:'Garden News',relevance:'related'}]),"BBC Gardeners' World");
 assert.equal(didYouMean([{title:'Vogue'},{title:'Vogua',relevance:'close'}]),null);
 assert.equal(didYouMean([{title:'Garden News',relevance:'related'}]),null);assert.equal(didYouMean([]),null);
});

test('a source that did not answer is named, and the title server with what is still listed',()=>{
 assert.equal(sourceNote({sources:[{name:'Magarr server',status:'responded',returned:4},{name:'Google Books',status:'not-configured'}]}),'');
 assert.equal(sourceNote({sources:[{name:'Magarr server',status:'failed'},{name:'Wikidata',status:'timed-out'},{name:'Indexers',status:'failed'}]}),'The Magarr title server did not answer. These results are from your library and your other sources. No answer from Wikidata, Indexers.');
 assert.equal(sourceNote({}),'');
});

test('the bar offers only what the results differ in, and forgets a choice the next results do not have',()=>withDom(()=>{
 let changes=0;const tools=resultTools({onChange:()=>changes++}),[count,sort,show,language,country,frequency]=tools.node.children,options=label=>label.children[0].children.map(option=>option.textContent);
 tools.update(items);tools.count('5 Results');
 assert.equal(tools.node.hidden,false);assert.equal(count.textContent,'5 Results');
 assert.deepEqual(options(sort),['Relevance','Title','First published, newest','First published, oldest']);
 assert.deepEqual(options(show),['All','Not in your library','In your library','Still published','Ended']);
 assert.deepEqual(options(country),['Any','France (2)','United Kingdom (1)','United States (1)']);assert.deepEqual(options(frequency),['Any','monthly (2)','semiannual (1)']);
 const pick=(label,value)=>{label.children[0].value=value;label.children[0].onchange();};
 pick(country,'France');pick(sort,'newest');assert.equal(changes,2);assert.deepEqual(tools.state(),{sort:'newest',language:'',country:'France',frequency:'',status:''});
 // New results without France: the country choice is dropped, the sort is kept. One language only: no language list.
 tools.update(items.slice(0,2).map(item=>({...item,language:'en'})));
 assert.deepEqual(tools.state(),{sort:'newest',language:'',country:'',frequency:'',status:''});assert.equal(language.hidden,true);assert.equal(frequency.hidden,true);assert.equal(country.hidden,false);
 // One result needs no bar.
 tools.update(items.slice(0,1));assert.equal(tools.node.hidden,true);
}));

test('arrow keys move from the search box through the results and back',()=>withDom(()=>{
 const input=new Node('input'),results=new Node('div'),buttons=[new Node('button'),new Node('button'),new Node('button')];let typed=0;
 input.onkeydown=()=>{typed++;};resultKeys({input,results,buttons:()=>buttons});
 const press=(node,key,target)=>{let stopped=false;node.onkeydown({key,target,preventDefault(){stopped=true;}});return stopped;};
 results.hidden=true;assert.equal(press(input,'ArrowDown'),false);assert.equal(typed,1);
 results.hidden=false;assert.equal(press(input,'ArrowDown'),true);assert.equal(focused,buttons[0]);
 press(results,'ArrowDown',buttons[0]);assert.equal(focused,buttons[1]);press(results,'End',buttons[1]);assert.equal(focused,buttons[2]);
 assert.equal(press(results,'ArrowDown',buttons[2]),false);press(results,'Home',buttons[2]);assert.equal(focused,buttons[0]);
 press(results,'ArrowUp',buttons[0]);assert.equal(focused,input);press(results,'Escape',buttons[1]);assert.equal(focused,input);
 // Other keys in the box still reach what was there before.
 press(input,'a');assert.equal(typed,2);
}));

test('Add New shows the count, filters the list, offers the nearest name and stops a search that was replaced',async()=>withDom(async()=>{
 const calls=[],signals=[];let answer=()=>({items,sources:[{name:'Magarr server',status:'responded',returned:4}]});
 const page=openMagazineAdd({query:'vogue',api:async(route,options)=>{calls.push(route);signals.push(options?.signal);return answer(route);}});
 await flush();await flush();
 const nodes=()=>all(page),cards=()=>nodes().filter(n=>String(n.className).startsWith('magazine-card')&&n.tagName==='ARTICLE').map(n=>n.children[1].children[0].textContent);
 const tools=nodes().find(n=>n.className==='add-result-tools'),label=name=>tools.children.find(n=>n.tagName==='LABEL'&&n.textContent.startsWith(name)).children[0];
 assert.match(page.textContent,/just start typing the name of the magazine/);assert.equal(/Nothing is added/.test(page.textContent),false);
 assert.equal(tools.children[0].textContent,'5 Results');assert.deepEqual(cards(),['Vogue','British Vogue','Vogue Paris','Vogue Hommes','Apparel Weekly']);
 assert.ok(nodes().some(n=>n.tagName==='H3'&&n.textContent==='Related titles'));
 label('Country').value='France';label('Country').onchange();
 assert.equal(tools.children[0].textContent,'2 of 5 Results');assert.deepEqual(cards(),['Vogue Paris','Vogue Hommes']);
 label('Sort').value='title';label('Sort').onchange();assert.deepEqual(cards(),['Vogue Hommes','Vogue Paris']);
 // Sorted by title there is no "Related titles" heading: the list is one alphabet.
 label('Country').value='';label('Country').onchange();assert.equal(nodes().some(n=>n.tagName==='H3'&&n.textContent==='Related titles'),false);
 // A search whose results are only close: the nearest name is offered and runs as a search.
 const input=nodes().find(n=>n.tagName==='INPUT');
 answer=route=>route.includes('gardners')?{items:[{id:'g',title:"BBC Gardeners' World",source:'Magarr server',relevance:'close'}],sources:[{name:'Magarr server',status:'failed'}]}:{items:[{id:'g',title:"BBC Gardeners' World",source:'Magarr server'}]};
 input.value='gardners world';page.children.find(n=>n.tagName==='FORM').onsubmit({preventDefault(){}});await flush();await flush();
 const suggest=nodes().find(n=>n.className==='add-result-suggest');assert.equal(suggest.hidden,false);assert.equal(suggest.textContent,"Did you mean BBC Gardeners' World?");
 assert.match(page.textContent,/The Magarr title server did not answer\. These results are from your library and your other sources\./);
 // The search before it was stopped.
 assert.equal(signals[0].aborted,true);assert.equal(signals.at(-1).aborted,false);
 suggest.children[1].onclick();await flush();await flush();
 assert.equal(input.value,"BBC Gardeners' World");assert.ok(calls.slice(-2).includes("publication-discovery?query=BBC%20Gardeners'%20World"));assert.equal(suggest.hidden,true);
 // Nothing found: Sonarr's words.
 answer=()=>({items:[]});input.value='zzzz';page.children.find(n=>n.tagName==='FORM').onsubmit({preventDefault(){}});await flush();await flush();
 assert.match(page.textContent,/Couldn't find any results for 'zzzz'/);assert.equal(tools.hidden,true);
 // Typing stops the search in progress and clears the list.
 input.value='zzzzz';input.oninput();assert.equal(signals.at(-1).aborted,true);page.close();
}));

test('a busy title server is asked again by the page, without clearing the list',async()=>withDom(async()=>{
 const realSet=globalThis.setTimeout,timers=[];globalThis.setTimeout=(fn,ms)=>{if(ms>=1000){timers.push({fn,ms});return timers.length;}return realSet(fn,ms);};
 try{
  let busy=true;const calls=[];
  const page=openMagazineAdd({query:'flower',api:async route=>{calls.push(route);return busy?{items:[{id:'lib',title:'Flower Garden Weekly',source:'Library',inLibrary:true}],sources:[{name:'Magarr server',status:'failed',returned:0,reason:'busy',retryAfter:20}]}:{items:[{id:'s',title:'Flower Magazine',source:'Magarr server'},{id:'lib',title:'Flower Garden Weekly',source:'Library',inLibrary:true}],sources:[{name:'Magarr server',status:'responded',returned:1}]};}});
  await flush();await flush();
  assert.equal(sourceNote({sources:[{name:'Magarr server',status:'failed',reason:'busy',retryAfter:20}]}),'The Magarr title server is busy. Its titles are added when it answers.');
  assert.match(page.textContent,/The Magarr title server is busy\. Its titles are added when it answers\./);assert.match(page.textContent,/Flower Garden Weekly/);
  assert.equal(timers.length,1);assert.equal(timers[0].ms,20250);
  busy=false;const before=calls.length;timers[0].fn();
  // While it asks again the list stays as it is.
  assert.match(page.textContent,/Flower Garden Weekly/);assert.equal(/Searching magazine titles/.test(page.textContent),false);
  await flush();await flush();
  assert.deepEqual(calls.slice(before),['publication-discovery?query=flower']);
  assert.match(page.textContent,/Flower Magazine/);assert.equal(/busy/.test(page.textContent),false);assert.equal(timers.length,1);
  page.close();
 }finally{globalThis.setTimeout=realSet;}
}));
