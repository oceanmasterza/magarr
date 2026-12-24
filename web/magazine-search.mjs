import {countryLabel} from './title-results.js';
export function normalizeMagazineName(value){return String(value??'').normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
const inLibrary=record=>record.discovery!==true||record.inLibrary===true;
// Your library first, the best name match on top. Titles to add keep the order the search returned,
// which is already by relevance; one the search matched by another name or a close spelling is kept.
export function searchMagazines(publications,query){
 const normalized=normalizeMagazineName(query),terms=normalized.split(' ').filter(Boolean);
 return publications.map((record,order)=>{
  const document=record.document||record,names=[document.title,...(document.aliases||[])].map(normalizeMagazineName);
  const score=!terms.length?0:Math.max(...names.map(name=>name===normalized?100:name.startsWith(normalized)?80:name.includes(normalized)?60:terms.every(term=>name.includes(term))?40:0));
  const found=record.discovery===true&&(record.relevance==='related'||record.relevance==='close'||typeof record.match==='string');
  return {record,score,order,mine:inLibrary(record),related:record.relevance==='related',kept:!terms.length||score>0||found};
 }).filter(item=>item.kept).sort((a,b)=>b.mine-a.mine||(a.mine?b.score-a.score||String((a.record.document||a.record).title).localeCompare(String((b.record.document||b.record).title)):a.related-b.related||a.order-b.order)).map(item=>item.record);
}

const mostMine=6,mostNew=5;
// The header search box, as in Sonarr: magazines in your library first, then a few titles to add and
// "Search for …", which opens Add New with what was typed. Up, Down, Enter and Escape work the list.
export function attachMagazineSearch({input,popup,load,isAuthenticated,select,searchSources}){
 let generation=0,options=[],active=-1,timer,cached=[],note='',busy=false,asking=null;
 input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');input.setAttribute('aria-controls',popup.id);popup.setAttribute('role','listbox');popup.hidden=true;
 const make=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
 const hide=()=>{generation++;clearTimeout(timer);asking?.abort();asking=null;popup.hidden=true;popup.replaceChildren();options=[];cached=[];note='';busy=false;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');active=-1;};
 const open=()=>{popup.hidden=false;input.setAttribute('aria-expanded','true');};
 const highlight=()=>{
  const nodes=popup.querySelectorAll('[role=option]');
  [...nodes].forEach((node,index)=>node.setAttribute('aria-selected',String(index===active)));
  if(active>=0&&nodes[active]){
   input.setAttribute('aria-activedescendant',nodes[active].id);
   nodes[active].scrollIntoView?.({block:'nearest'});
  }else input.removeAttribute('aria-activedescendant');
 };
 const choose=option=>{const query=input.value.trim();hide();if(option.search)searchSources(query);else select(option.item);};
 const cover=item=>{
  const base=document.querySelector?.('meta[name=magarr-base]')?.content||'',mine=inLibrary(item),id=mine?(item.discovery===true?item.publicationId:item.id):item.id;
  if(typeof id!=='string'||!id||(!mine&&!item.coverUrl))return '';
  return base+(mine?'/api/v1/covers/':'/api/v1/magazine-search/cover/')+encodeURIComponent(id);
 };
 const row=(option,index)=>{
  const button=make('button',undefined,option.search?'magazine-search-add':'magazine-search-row');
  button.type='button';button.tabIndex=-1;button.id=popup.id+'-'+index;button.setAttribute('role','option');
  if(option.search)button.textContent='Search for “'+input.value.trim()+'”';
  else{
   const item=option.item,title=(item.document||item).title,thumb=make('span',String(title||'?').trim().charAt(0).toUpperCase(),'magazine-search-thumb'),address=cover(item);
   thumb.setAttribute('aria-hidden','true');
   if(address){const image=make('img');image.alt='';image.loading='lazy';image.onerror=()=>image.remove?.();image.src=address;thumb.append(image);}
   const detail=inLibrary(item)?'':[item.firstYear,countryLabel(item.country)].filter(Boolean).join(' · ');
   button.append(thumb);button.append(make('span',title,'magazine-search-title'));
   if(detail)button.append(make('span',detail,'magazine-search-detail'));
   button.setAttribute('aria-label',title+(detail?', '+detail:''));
  }
  button.onmousedown=event=>event.preventDefault();
  button.onclick=()=>choose(option);
  return button;
 };
 const render=()=>{
  const previous=options[active]?.item,mine=cached.filter(inLibrary).slice(0,mostMine),others=cached.filter(item=>!inLibrary(item)).slice(0,mostNew);
  options=[...mine,...others].map(item=>({item}));if(searchSources)options.push({search:true});
  active=previous?options.findIndex(option=>option.item===previous):-1;
  popup.replaceChildren();
  const heading=text=>{const node=make('div',text,'magazine-search-section');node.setAttribute('role','presentation');popup.append(node);};
  options.forEach((option,index)=>{
   if(index===0&&mine.length)heading('Existing Magazines');
   if(index===mine.length&&(others.length||option.search))heading('Add New Magazine');
   popup.append(row(option,index));
  });
  const text=busy?'Searching…':note||(!cached.length&&!searchSources?'No results found':'');
  if(text){const status=make('p',text,'magazine-search-note');status.setAttribute('role','status');popup.append(status);}
  open();
  highlight();
 };
 const draw=async()=>{
  clearTimeout(timer);
  options=[];active=-1;
  input.removeAttribute('aria-activedescendant');
  const version=++generation,query=input.value.trim();
  const current=()=>version===generation&&input.value.trim()===query&&isAuthenticated();
  if(query.length<2||!isAuthenticated()){hide();generation=version;return;}
  // The search before this one is stopped; its answer is never drawn.
  asking?.abort();const stop=asking=typeof AbortController==='function'?new AbortController():null;
  cached=[];note='';busy=true;render();
  try{
   const result=await load(query,local=>{
    if(!current())return;
    cached=searchMagazines(local,query);
    if(cached.length)render();
   },{more:false,signal:stop?.signal});
   if(!current())return;
   const failed=(Array.isArray(result?.sources)?result.sources:[]).some(source=>source?.name==='Magarr server'&&(source.status==='failed'||source.status==='timed-out'));
   cached=searchMagazines(Array.isArray(result)?result:result.items,query);
   note=failed?'The Magarr title server did not answer.':!cached.length&&Array.isArray(result?.warnings)&&result.warnings.length?result.warnings[0]:'';
   busy=false;render();
  }catch{
   if(!current())return;
   busy=false;note='Search failed, please try again later.';render();
  }
 };
 input.oninput=()=>{generation++;clearTimeout(timer);asking?.abort();options=[];cached=[];note='';input.removeAttribute('aria-activedescendant');active=-1;popup.hidden=true;input.setAttribute('aria-expanded','false');timer=setTimeout(draw,450);};input.onfocus=draw;input.onblur=hide;
 input.onkeydown=event=>{
  if(event.key==='Escape'){hide();return;}
  if(['ArrowDown','ArrowUp'].includes(event.key)&&!popup.hidden&&options.length){
   event.preventDefault();
   active=active<0?(event.key==='ArrowDown'?0:options.length-1):(active+(event.key==='ArrowDown'?1:-1)+options.length)%options.length;
   highlight();
  }else if(event.key==='Enter'||(event.key==='Tab'&&!popup.hidden&&active>=0)){
   event.preventDefault();
   if(!isAuthenticated())return;
   const chosen=!popup.hidden&&active>=0?options[active]:null;
   if(chosen)choose(chosen);else if(searchSources&&input.value.trim().length>=2){const query=input.value.trim();hide();searchSources(query);}else return draw();
  }
 };
 return {hide};
}
