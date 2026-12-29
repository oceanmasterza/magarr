// The fields of the add window, after Sonarr's Add New Series: poster and overview beside Root Folder, Monitor,
// Quality Profile and Tags. Everything here draws from the draft it is given and never waits for the network.
import {openFolderBrowser} from './folder-browser.js';
const make=document=>(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);if(className)node.className=className;return node;};
const modes={all:['All Issues','Monitor all issues'],future:['Future Issues','Monitor issues that appear after the magazine is added'],missing:['Missing Issues','Monitor issues that do not have files'],existing:['Existing Issues','Monitor issues that have files'],latest:['Latest Issue','Monitor the latest issue only'],first:['First Issue','Monitor the first issue only'],none:['None','No issues will be monitored']};
export const monitorChoices=ids=>ids.filter(id=>modes[id]).map(id=>({id,label:modes[id][0],help:modes[id][1]}));
const named=(type,code)=>{try{return new Intl.DisplayNames(['en'],{type}).of(code)||'';}catch{return '';}};
// "English · United Kingdom" where the edition says so; an edition with nothing known keeps the magazine's own name out of the list.
export function editionChoiceLabel(edition){
 const language=edition.language&&edition.language!=='und'?named('language',edition.language):'',market=/^[A-Za-z]{2}$/.test(edition.market||'')?named('region',edition.market.toUpperCase()):edition.market||'';
 const label=String(edition.label||'').replace(/\s+[—–-]\s+source listing$/i,'');
 if(!label||/unspecified/i.test(label))return [language,market].filter(Boolean).join(' · ')||'Standard';
 return label+(market&&!label.includes(market)?' · '+market:'');
}
export function addSummary(data,{document=globalThis.document,base=''}={}){
 const el=make(document),summary=el('div',undefined,'magazine-add-summary'),poster=el('div',undefined,'magazine-add-poster'),about=el('div',undefined,'magazine-add-about');
 poster.setAttribute('aria-hidden','true');poster.append(el('span',(data.title||'?').trim().charAt(0).toUpperCase()));
 if(data.sourceCoverUrl){const image=el('img');image.alt='';image.loading='lazy';image.onerror=()=>image.remove();image.src=base+'/api/v1/magazine-add/cover?draftId='+encodeURIComponent(data.draftId);poster.append(image);}
 about.append(el('h3',data.title));
 if(data.publisher)about.append(el('p',data.publisher,'muted'));
 const overview=data.description||data.overview;if(overview)about.append(el('p',overview,'magazine-add-overview'));
 if(data.issueSource?.kind==='pending'){const waiting=el('p',data.issueSource.label+'…','muted');waiting.setAttribute?.('role','status');about.append(waiting);}
 if(data.issueCount)about.append(el('p',(data.issueCount===1?'1 issue':data.issueCount+' issues')+(data.issueSource?.kind==='forecast'?' · estimated dates':''),'muted magazine-add-issue-count'));
 summary.append(poster,about);return summary;
}
// The Monitor field's help: what each choice means, shown when the question mark is pressed.
export function monitorHelp(select,choices,{document=globalThis.document}={}){
 const el=make(document),button=el('button','?','link-button monitor-help-button'),list=el('dl',undefined,'monitor-help');
 button.type='button';button.title='What the Monitor choices mean';button.setAttribute('aria-label',button.title);button.setAttribute('aria-expanded','false');list.hidden=true;
 for(const choice of choices)list.append(el('dt',choice.label),el('dd',choice.help));
 button.onclick=()=>{list.hidden=!list.hidden;button.setAttribute('aria-expanded',String(!list.hidden));};
 const show=()=>{select.title=choices.find(choice=>choice.id===select.value)?.help||'';};select.addEventListener?.('change',show);show();
 return {button,list};
}
export const addPathOption='__add-root-folder';
// "Add a new path" in the Root Folder list opens the folder window; the chosen folder is saved as a root folder and selected.
export function rootFolderChoice(select,{api,document=globalThis.document,browse=openFolderBrowser,report=()=>{},onAdded=()=>{}}){
 const el=make(document);
 if(![...select.children].length){const none=el('option','Choose a root folder');none.value='';none.selected=true;select.append(none);}
 let previous=select.value;
 const option=el('option','Add a new path');option.value=addPathOption;select.append(option);
 const same=(a,b)=>String(a).replace(/[\\/]+$/,'').replace(/\\/g,'/').toLowerCase()===String(b).replace(/[\\/]+$/,'').replace(/\\/g,'/').toLowerCase();
 const choose=async path=>{
  try{
   const state=await api('root-folders'),existing=state.items.find(item=>same(item.path,path));
   const id=existing?.id||'root-'+globalThis.crypto.randomUUID();
   if(!existing)await api('root-folders',{method:'PUT',body:JSON.stringify({expectedRevision:state.revision,items:[...state.items.map(({id,path,label})=>({id,path,label})),{id,path,label:path.slice(-100)}]})});
   if(![...select.children].some(node=>node.value===id)){const added=el('option',existing?.path||path);added.value=id;if(select.insertBefore)select.insertBefore(added,option);else select.append(added);}
   for(const node of [...select.children])if(node.value==='')node.remove?.();
   select.value=id;previous=id;onAdded(id);
  }catch(error){select.value=previous;report(error.message||String(error));}
 };
 select.onchange=()=>{
  if(select.value!==addPathOption){previous=select.value;return;}
  select.value=previous;
  browse({api,allowCreate:true,title:'Choose a root folder',onSelect:choose});
 };
 return {choose};
}
