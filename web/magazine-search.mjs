export function normalizeMagazineName(value){return String(value??'').normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
export function searchMagazines(publications,query){
 const normalized=normalizeMagazineName(query),terms=normalized.split(' ').filter(Boolean);
 return publications.map(record=>{const document=record.document||record,names=[document.title,...(document.aliases||[])].map(normalizeMagazineName);const score=!terms.length?0:Math.max(...names.map(name=>name===normalized?100:name.startsWith(normalized)?80:name.includes(normalized)?60:terms.every(term=>name.includes(term))?40:0));return {record,score:score||(terms.length&&record.discovery===true&&record.relevance==='related'?10:0)};}).filter(item=>!terms.length||item.score>0).sort((a,b)=>b.score-a.score||String((a.record.document||a.record).title).localeCompare(String((b.record.document||b.record).title))).map(item=>item.record);
}

// "By source: Pocketmags 9, Title database 3. No answer from: Wikidata." Sources that were skipped or returned nothing are left out.
export function sourceSummary(data){const rows=Array.isArray(data?.sources)?data.sources:[],counted=rows.filter(row=>row&&row.status==='responded'&&row.returned>0).map(row=>row.name+' '+row.returned),failed=rows.filter(row=>row&&(row.status==='failed'||row.status==='timed-out')).map(row=>row.name),unset=rows.filter(row=>row&&row.status==='not-configured').map(row=>row.name);return [counted.length?'By source: '+counted.join(', ')+'.':'',failed.length?'No answer from: '+failed.join(', ')+'.':'',unset.length?'Not configured: '+unset.join(', ')+'.':''].filter(Boolean).join(' ');}
// Publication autocomplete stays on the current page until a title is selected.
export function attachMagazineSearch({input,popup,load,isAuthenticated,select,searchSources}){
 let generation=0,items=[],active=-1,timer,cached=[],warnings=[],canWiden=false;
 input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');input.setAttribute('aria-controls',popup.id);popup.setAttribute('role','listbox');popup.hidden=true;
 const hide=()=>{generation++;clearTimeout(timer);popup.hidden=true;popup.replaceChildren();items=[];cached=[];input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');active=-1;};
 const open=()=>{popup.hidden=false;input.setAttribute('aria-expanded','true');};
 const highlight=()=>{
  const options=popup.querySelectorAll('[role=option]');
  [...options].forEach((node,index)=>node.setAttribute('aria-selected',String(index===active)));
  if(active>=0){
   input.setAttribute('aria-activedescendant',options[active].id);
   options[active].scrollIntoView?.({block:'nearest'});
  }else input.removeAttribute('aria-activedescendant');
 };
 const render=(limit=10)=>{
  const previous=items[active];
  active=previous?cached.indexOf(previous):-1;
  items=cached.slice(0,Math.max(limit,active+1));
  popup.replaceChildren();
  for(const [index,item]of items.entries()){
   const button=document.createElement('button');
   button.type='button';
   button.tabIndex=-1;
   button.id=popup.id+'-'+index;
   button.setAttribute('role','option');
   button.textContent=(item.document||item).title+(item.discovery?' · '+(item.source||'Available to add'):' · In library');
   button.onmousedown=event=>event.preventDefault();
   button.onclick=()=>{hide();select(item);};
   popup.append(button);
  }
  if(cached.length>items.length){
   const more=document.createElement('button');
   more.type='button';
   more.className='magazine-search-all';
   more.textContent='Show '+Math.min(100,cached.length-items.length)+' more titles';
   more.onmousedown=event=>event.preventDefault();
   more.onclick=()=>render(items.length+100);
   popup.append(more);
  }
  if(canWiden){
   const widen=document.createElement('button');
   widen.type='button';
   widen.className='magazine-search-widen';
   widen.textContent='More';
   widen.onmousedown=event=>event.preventDefault();
   widen.onclick=()=>draw({more:true});
   popup.append(widen);
  }
  const status=document.createElement('p');
  status.className='magazine-search-note';
  status.setAttribute('role','status');
  status.textContent=(cached.length?cached.length+' matching titles returned.':'No matching magazine titles returned.')+(warnings.length?' '+warnings.join(' '):'');
  popup.append(status);
  if(searchSources){const button=document.createElement('button');button.type='button';button.textContent='Search all sources for “'+input.value.trim()+'”';button.onmousedown=event=>event.preventDefault();button.onclick=()=>{const query=input.value.trim();hide();searchSources(query);};popup.append(button);}
  open();
  highlight();
 };
 const draw=async(options={})=>{
  const widen=options?.more===true;
  canWiden=false;
  clearTimeout(timer);
  items=[];active=-1;
  input.removeAttribute('aria-activedescendant');
  const version=++generation,query=input.value.trim();
  const current=()=>version===generation&&input.value.trim()===query&&isAuthenticated();
  if(!query||!isAuthenticated()){hide();return;}
  const notice=document.createElement('p');
  notice.textContent=query.length<2?'Type at least two letters to search magazine titles.':'Searching magazine titles…';
  popup.replaceChildren(notice);
  open();
  if(query.length<2)return;
  try{
   const result=await load(query,local=>{
    if(widen||!current())return;
    cached=searchMagazines(local,query);
    if(!cached.length)return;
    warnings=['Searching magazine sources…'];
    render();
   },{more:widen});
   if(!current())return;
   warnings=Array.isArray(result.warnings)?result.warnings:[];const summary=sourceSummary(result);if(summary)warnings=[...warnings,summary];
   canWiden=!Array.isArray(result)&&result?.more===true;
   cached=searchMagazines(Array.isArray(result)?result:result.items,query);
   render(Math.max(10,items.length));
  }catch{
   if(!current())return;
   if(items.length){warnings=['External search failed. Showing library matches only.'];render(items.length);return;}
   notice.textContent='Magazine sources could not be reached. Press Enter to retry.';
  }
 };
 input.oninput=()=>{generation++;clearTimeout(timer);items=[];cached=[];warnings=[];input.removeAttribute('aria-activedescendant');active=-1;popup.hidden=true;input.setAttribute('aria-expanded','false');timer=setTimeout(draw,450);};input.onfocus=draw;input.onblur=hide;
 input.onkeydown=event=>{
  if(event.key==='Escape'){hide();return;}
  if(['ArrowDown','ArrowUp'].includes(event.key)&&!popup.hidden&&items.length){
   event.preventDefault();
   if(event.key==='ArrowDown'&&active===items.length-1&&cached.length>items.length)render(items.length+100);
   active=active<0?(event.key==='ArrowDown'?0:items.length-1):(active+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
   highlight();
  }else if(event.key==='Enter'){
   event.preventDefault();
   if(!isAuthenticated())return;
   const chosen=!popup.hidden&&active>=0?items[active]:null;
   if(chosen){hide();select(chosen);}else if(searchSources&&input.value.trim().length>=2){const query=input.value.trim();hide();searchSources(query);}else return draw();
  }
 };
 return {hide};
}

