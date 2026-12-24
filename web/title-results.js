// Add New's result list: what a card shows, the count, sorting, filters, "did you mean" and keyboard use.
const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
const named=(type,code)=>{try{return new Intl.DisplayNames(['en'],{type}).of(code)||code;}catch{return code;}};
// A source gives a language or a country as a name or as a code. Cards and filters show the name.
export const languageLabel=value=>{const text=typeof value==='string'?value.trim():'';return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(text)?named('language',text):text;};
export const countryLabel=value=>{const text=typeof value==='string'?value.trim():'';return /^[A-Z]{2}$/.test(text)?named('region',text):text;};
const years=item=>item.firstYear?(item.firstYear+'–'+(item.lastYear||(item.stillPublished===false?'ended':'present'))):item.lastYear?'ended '+item.lastYear:item.stillPublished===false?'ended':'';

// One line under the title: publisher, country, language, frequency, years and ISSN, each only where known.
export function resultDetails(item){return [item.publisher,countryLabel(item.country),languageLabel(item.language),item.frequency,years(item),item.issn?'ISSN '+item.issn:''].filter(Boolean).join(' · ');}

// One result card: cover (or a placeholder letter), the choose button, details, other names, description, badges.
export function resultCard(item,choose){
 const card=el('article',undefined,'magazine-card'+(item.inLibrary?' in-library':'')),cover=el('div',undefined,'magazine-card-cover'),body=el('div',undefined,'magazine-card-body'),badges=el('p',undefined,'magazine-card-sources'),heading=el('h3',undefined,'magazine-card-title');
 heading.append(choose);
 card.onclick=event=>{if(event?.target!==choose&&event?.target?.tagName!=='A'&&!globalThis.getSelection?.()?.toString())choose.onclick?.();};
 cover.setAttribute('aria-hidden','true');cover.textContent=(item.title||'?').trim().charAt(0).toUpperCase();
 // The cover comes from this server by result id; when it answers 404 the placeholder letter stays.
 if(item.coverUrl&&typeof item.id==='string'){const image=el('img');image.alt='';image.loading='lazy';image.decoding='async';image.onerror=()=>image.remove();image.src=(document.querySelector?.('meta[name=magarr-base]')?.content||'')+'/api/v1/magazine-search/cover/'+encodeURIComponent(item.id);cover.append(image);}
 body.append(heading);
 const details=resultDetails(item);if(details)body.append(el('p',details,'magazine-card-meta'));
 const title=String(item.title||'').toLowerCase(),others=(Array.isArray(item.aliases)?item.aliases:[]).filter(name=>typeof name==='string'&&name.trim()&&name.toLowerCase()!==title).slice(0,3);
 if(others.length)body.append(el('p','Also known as '+others.join(', '),'magazine-card-aliases'));
 if(item.description)body.append(el('p',item.description,'magazine-card-description'));
 const labels=[...(item.inLibrary?['Already in your library']:[]),...(item.stillPublished===false?['Ended']:[]),...(Array.isArray(item.sources)&&item.sources.length?item.sources:[item.source]).filter(name=>name&&!(item.inLibrary&&name==='Library')),...(item.relevance==='related'?['Related']:[]),...(Number.isInteger(item.releaseCount)&&item.releaseCount>1?[item.releaseCount+' releases']:[])];
 for(const name of labels)badges.append(el('span',name,'magazine-card-badge'));
 // Where the record comes from, as Sonarr links a result to its TVDB page.
 let host='';try{const url=new URL(item.sourceUrl);if(url.protocol==='https:')host=url.hostname.replace(/^www\./,'');}catch{}
 if(host){const link=el('a',host,'magazine-card-link');link.href=item.sourceUrl;link.target='_blank';link.rel='noopener noreferrer';link.title='Open this title at '+host;badges.append(link);}
 body.append(badges);card.append(cover);card.append(body);return card;
}

export const sortChoices=[{id:'relevance',label:'Relevance'},{id:'title',label:'Title'},{id:'newest',label:'First published, newest'},{id:'oldest',label:'First published, oldest'}];
export const statusChoices=[{id:'',label:'All'},{id:'new',label:'Not in your library'},{id:'library',label:'In your library'},{id:'current',label:'Still published'},{id:'ended',label:'Ended'}];
const filterKeys={language:item=>languageLabel(item.language),country:item=>countryLabel(item.country),frequency:item=>typeof item.frequency==='string'?item.frequency.trim():''};
const statusTests={new:item=>!item.inLibrary,library:item=>item.inLibrary===true,current:item=>item.stillPublished!==false,ended:item=>item.stillPublished===false};

// The values a filter can offer for these results, most frequent first.
export function filterChoices(items,key){
 const counts=new Map();for(const item of items){const value=filterKeys[key](item);if(value)counts.set(value,(counts.get(value)||0)+1);}
 return [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'en')).map(([value,count])=>({value,count}));
}

// The results to show, in the chosen order. Relevance is the order the search returned.
export function arrange(items,{sort='relevance',language='',country='',frequency='',status=''}={}){
 const wanted={language,country,frequency};
 let rows=items.filter(item=>Object.keys(filterKeys).every(key=>!wanted[key]||filterKeys[key](item)===wanted[key])&&(!statusTests[status]||statusTests[status](item)));
 if(sort==='title')rows=[...rows].sort((a,b)=>String(a.title).localeCompare(String(b.title),'en',{sensitivity:'base'}));
 if(sort==='newest'||sort==='oldest'){const year=item=>Number.isInteger(item.firstYear)?item.firstYear:null;rows=[...rows].sort((a,b)=>(year(a)===null)-(year(b)===null)||(sort==='newest'?year(b)-year(a):year(a)-year(b)));}
 return rows;
}

// Sonarr's "{count} Results"; with a filter on, how many of them are shown.
export const countLine=(shown,total)=>total===shown?total+(total===1?' Result':' Results'):shown+' of '+total+' Results';

// Every result is only close to what was typed: the nearest name is offered as the search to run.
export function didYouMean(items){return items.length&&items.every(item=>item.relevance==='close'||item.relevance==='related')?items.find(item=>item.relevance==='close')?.title||null:null;}

// Said only when a source did not answer. The title server is named with what the list still holds.
export function sourceNote(data){
 const rows=Array.isArray(data?.sources)?data.sources:[],failed=rows.filter(row=>row&&(row.status==='failed'||row.status==='timed-out')).map(row=>row.name),server=failed.includes('Magarr server'),others=failed.filter(name=>name!=='Magarr server');
 // A busy server is asked again by the page, so the line says its titles are still to come.
 if(rows.some(row=>row?.name==='Magarr server'&&row.reason==='busy'))return ['The Magarr title server is busy. Its titles are added when it answers.',others.length?'No answer from '+others.join(', ')+'.':''].filter(Boolean).join(' ');
 return [server?'The Magarr title server did not answer. These results are from your library and your other sources.':'',others.length?'No answer from '+others.join(', ')+'.':''].filter(Boolean).join(' ');
}

// The bar above the results: the count, then Sort and one list for each detail the results differ in.
export function resultTools({onChange=()=>{}}={}){
 const node=el('div',undefined,'add-result-tools'),count=el('span',undefined,'add-result-count'),selects={};
 const state={sort:'relevance',language:'',country:'',frequency:'',status:''};
 const add=(key,label)=>{const wrap=el('label',label),select=el('select');select.onchange=()=>{state[key]=select.value;onChange();};wrap.append(select);selects[key]={wrap,select};return wrap;};
 const fill=(key,options)=>{const {select}=selects[key];select.replaceChildren();for(const option of options){const item=el('option',option.label);item.value=option.id;item.selected=option.id===state[key];select.append(item);}select.value=state[key];};
 node.setAttribute('role','group');node.setAttribute('aria-label','Sort and filter results');node.hidden=true;
 node.append(count);node.append(add('sort','Sort'));node.append(add('status','Show'));node.append(add('language','Language'));node.append(add('country','Country'));node.append(add('frequency','Frequency'));
 fill('sort',sortChoices);fill('status',statusChoices);
 return {
  node,
  state:()=>({...state}),
  count:text=>{count.textContent=text;},
  // New results: each list offers what these results hold. A choice that is no longer there is dropped.
  update(items){
   node.hidden=items.length<2;
   for(const key of Object.keys(filterKeys)){
    const choices=filterChoices(items,key);
    if(!choices.some(choice=>choice.value===state[key]))state[key]='';
    fill(key,[{id:'',label:'Any'},...choices.map(choice=>({id:choice.value,label:choice.value+' ('+choice.count+')'}))]);
    selects[key].wrap.hidden=choices.length<2;
   }
   if(statusTests[state.status]&&!items.some(statusTests[state.status]))state.status='';
   fill('status',statusChoices.filter(choice=>!choice.id||items.some(statusTests[choice.id])));
   selects.status.wrap.hidden=selects.status.select.children.length<3;
  },
 };
}

// Arrow keys move through the results: Down from the search box enters the list, Up from the first
// result and Escape return to the box, Home and End jump. Enter on a result opens it, as a click does.
export function resultKeys({input,results,buttons}){
 const previous=input.onkeydown;
 input.onkeydown=event=>{
  if(event.key==='ArrowDown'&&!results.hidden&&buttons().length){event.preventDefault();buttons()[0].focus();return;}
  return previous?.(event);
 };
 results.onkeydown=event=>{
  const list=buttons(),at=list.indexOf(event.target);
  if(at<0)return;
  const go=node=>{event.preventDefault();node.focus();node.scrollIntoView?.({block:'nearest'});};
  if(event.key==='ArrowDown'&&at<list.length-1)go(list[at+1]);
  else if(event.key==='ArrowUp')go(at?list[at-1]:input);
  else if(event.key==='Home')go(list[0]);
  else if(event.key==='End')go(list.at(-1));
  else if(event.key==='Escape')go(input);
 };
}
