import {resultCard,resultDetails,resultTools,resultKeys,arrange,countLine,didYouMean,sourceNote} from './title-results.js';
import {addSummary,monitorChoices,monitorHelp,editionChoiceLabel,rootFolderChoice} from './magazine-add-form.js';
export {resultDetails,resultCard};
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const field=(form,label,node)=>{const l=el('label',label);l.append(node);form.append(l);return node;};
function choice(form,label,items,value){const select=el('select');for(const item of items){const o=el('option',item.label);o.value=item.id;o.selected=item.id===value;select.append(o);}return field(form,label,select);}
export function openMagazineAdd({api,onAdded=()=>{},candidate=null,query='',pageHost=null}={}){
 const dialog=pageHost?el('section'):el('dialog'),title=el('h2','Add New Magazine'),searchForm=el('form'),input=el('input'),searchButton=el('button','Search'),results=el('div'),empty=el('p',"It's easy to add a new magazine, just start typing the name of the magazine you want to add. You can also search using the ISSN of a magazine, e.g. 0013-0613.",'muted'),suggest=el('p'),details=el('section'),notice=el('p'),close=el('button','Cancel');if(pageHost)dialog.className='magazine-add-page';else dialog.className='bulk-editor';notice.setAttribute('role','status');input.type='search';input.placeholder='e.g. MagPi';input.value=query||candidate?.title||'';input.minLength=2;input.maxLength=100;input.required=true;field(searchForm,'Magazine name',input);searchButton.type='submit';searchForm.append(searchButton);results.className='add-results';results.hidden=true;close.type='button';const pageNotice=notice,modalNotice=el('p');modalNotice.setAttribute('role','status');let modal=null,modalFooter=null,modalCancel=null;suggest.className='add-result-suggest';suggest.hidden=true;const tools=resultTools({onChange:()=>paint()});dialog.append(title,searchForm,empty,tools.node,suggest,results);if(!pageHost)dialog.append(details);dialog.append(pageNotice);if(pageHost)pageHost.append(dialog);else{dialog.append(close);document.body.append(dialog);dialog.showModal();}let sequence=0,timer,candidates=[],lastQuery=input.value,draft=null,busy=false,shown=null,chooseButtons=[],asking=null,again=null,tries=0;
 const live=()=>dialog.isConnected&&Boolean(pageHost||dialog.open);
 close.onclick=()=>dialog.close();
 if(!pageHost)dialog.onclose=()=>{clearTimeout(timer);clearTimeout(again);sequence++;asking?.abort();dialog.remove();};
 const say=text=>{(modal?modalNotice:pageNotice).textContent=text;};
 const closeModal=()=>{const open=modal;modal=null;if(open){open.onclose=null;open.close();open.remove();}};
 // On the Add New page the chosen title opens in a modal, as Sonarr does, so the form is never below a long result list.
 const openModal=item=>{if(!pageHost)return;closeModal();const header=el('header'),body=el('div'),footer=el('footer'),cancel=el('button','Cancel');modal=el('dialog');modal.className='modal magazine-add-modal';header.className='modal-header';header.append(el('h2',item.title||'Add magazine'));body.className='modal-body';modalNotice.textContent='';body.append(details,modalNotice);footer.className='modal-footer';cancel.type='button';cancel.onclick=()=>opened.close();footer.append(cancel);modalFooter=footer;modalCancel=cancel;modal.append(header,body,footer);const opened=modal;modal.onclose=()=>{if(modal!==opened)return;modal=null;sequence++;draft=null;details.replaceChildren();opened.remove();};document.body.append(modal);modal.showModal();};
 const report=e=>{if(live())say(e.message||String(e));};
 // Several results can be ticked and added together, as Radarr's Discover does. Ticks are kept from one search to
 // the next. The list is accepted at once and worked through in the background; its progress is on the Tasks page.
 const picked=new Map(),bar=el('div'),barCount=el('span'),barRoot=el('select'),barMonitor=el('select'),barProfile=el('select'),barAdd=el('button','Add Selected'),barClear=el('button','Clear');let barFilled=false,adding=false;
 bar.className='add-selected-bar';bar.hidden=true;bar.setAttribute('role','group');bar.setAttribute('aria-label','Add the selected magazines');barAdd.type=barClear.type='button';barAdd.className='primary';
 bar.append(barCount);field(bar,'Root Folder',barRoot);field(bar,'Monitor',barMonitor);field(bar,'Quality Profile',barProfile);bar.append(barClear,barAdd);
 const fillSelect=(select,items)=>{select.replaceChildren();for(const item of items){const o=el('option',item.label);o.value=item.id;select.append(o);}};
 fillSelect(barMonitor,monitorChoices(['latest','all','missing','future','none']));
 const fillBar=async()=>{const [roots,profiles]=await Promise.all([api('root-folders'),api('profiles')]);if(!live())return;fillSelect(barRoot,(roots.items||[]).map(root=>({id:root.id,label:root.path||root.label||root.id})));fillSelect(barProfile,(profiles.items||[]).map(profile=>({id:profile.document?.id||profile.id,label:profile.document?.name||profile.label||profile.id})));};
 const showBar=()=>{bar.hidden=!picked.size;barCount.textContent=picked.size===1?'1 magazine selected':picked.size+' magazines selected';if(picked.size&&!barFilled){barFilled=true;fillBar().catch(e=>{barFilled=false;report(e);});}};
 barClear.onclick=()=>{picked.clear();showBar();paint();};
 barAdd.onclick=async()=>{
  if(adding||!picked.size||!live())return;adding=true;barAdd.disabled=true;
  const chosen=[...picked.values()],settings={monitorMode:barMonitor.value};if(barRoot.value)settings.rootFolderId=barRoot.value;if(barProfile.value)settings.profileId=barProfile.value;
  try{
   await api('magazine-add/bulk',{method:'POST',body:JSON.stringify({items:chosen.map(item=>({query:lastQuery||item.title,candidateId:item.id,candidate:item})),options:settings})});
   if(!live())return;
   const sent=new Set(chosen.map(item=>item.id));for(const item of candidates)if(sent.has(item.id))item.inLibrary=true;picked.clear();showBar();paint();
   const progress=el('a','Show progress');progress.href='#tasks';notice.textContent=(chosen.length===1?'1 magazine is':chosen.length+' magazines are')+' being added. ';notice.append(progress);
  }catch(e){report(e);}finally{adding=false;barAdd.disabled=false;}
 };
 if(pageHost)dialog.append(bar);
 async function prepare(item){
  const current=++sequence;
  draft=null;
  details.replaceChildren();
  openModal(item);
  say('Loading magazine details…');
  try{
   // The search result itself is sent along, so the form opens from what is already known about the title.
   const data=await api('magazine-add/prepare',{method:'POST',body:JSON.stringify({query:lastQuery||item.title,candidateId:item.id,candidate:item})});
   if(!live()||current!==sequence)return;
   if(data.alreadyAdded){
    say('Already in your library.');
    const open=el('button','Open magazine');open.className='primary';
    open.onclick=()=>{
     if(!live()||current!==sequence)return;
     if(!pageHost)dialog.close();
     closeModal();
     onAdded({publicationId:data.existingPublicationId,existing:true});
    };
    details.append(open);
    return;
   }
   draft=data;
   draw(data);
   say('');
   void follow(data,current);
  }catch(e){if(current===sequence)report(e);}
 }
 // The form is usable as soon as it opens. What the retailer answers later (issue list, publisher, cover) is drawn
 // in when it arrives; every choice already made is kept, and the focus stays where it was.
 const controls=node=>[...(node.children||[])].flatMap(child=>/^(select|input)$/i.test(child.tagName)?[child]:controls(child));
 const chosen=control=>control.type==='checkbox'?!!control.checked:control.value;
 async function follow(shown,current){
  let offered=controls(details).map(chosen),touched=[];
  while(shown.enrichment?.state==='pending'){
   let next;try{next=await api('magazine-add/draft?draftId='+encodeURIComponent(shown.draftId)+'&wait=1');}catch{return;}
   if(!live()||current!==sequence||busy||draft?.draftId!==shown.draftId)return;
   if(next.revision===shown.revision)continue;
   const old=controls(details),values=old.map(chosen),focused=old.indexOf(document.activeElement);
   touched=old.map((control,index)=>touched[index]===true||values[index]!==offered[index]);
   draft=shown=next;draw(next);
   const fresh=controls(details);offered=fresh.map(chosen);
   if(fresh.length===old.length)fresh.forEach((control,index)=>{if(!touched[index]||control.disabled)return;if(control.type==='checkbox')control.checked=values[index];else if([...(control.children||[])].some(option=>option.value===values[index])){control.value=values[index];control.onchange?.();}});
   else touched=[];
   if(focused>=0)fresh[focused]?.focus?.();
  }
 }
 // Draws the results the search returned, in the order and with the filters chosen in the bar above them.
 function paint(){
  if(!shown)return;
  const state=tools.state(),rows=arrange(candidates,state);
  results.replaceChildren();chooseButtons=[];
  if(!candidates.length)results.append(el('p',"Couldn't find any results for '"+lastQuery+"'"));
  else if(!rows.length)results.append(el('p','No result matches the filters.'));
  let divided=false;
  for(const item of rows){
   if(state.sort==='relevance'&&item.relevance==='related'&&!divided){divided=true;const heading=el('h3','Related titles');heading.className='magazine-card-divider';results.append(heading);}
   const choose=el('button',item.title);choose.type='button';choose.className='link-button';choose.title=item.relevance==='related'?item.title+' — related to the search; the title itself does not contain it.':item.title;choose.onclick=()=>prepare(item);chooseButtons.push(choose);const card=resultCard(item,choose);
   if(pageHost&&!item.inLibrary&&typeof item.id==='string'){const tick=el('input');tick.type='checkbox';tick.className='magazine-card-select';tick.setAttribute('aria-label','Select '+item.title);tick.checked=picked.has(item.id);tick.onclick=event=>event?.stopPropagation?.();tick.onchange=()=>{if(tick.checked)picked.set(item.id,item);else picked.delete(item.id);showBar();};card.append(tick);}
   results.append(card);
  }
  if(shown.more===true){const more=el('button','More');more.type='button';more.onclick=()=>search(true);results.append(more);}
  results.hidden=false;empty.hidden=true;
  // Nothing has the name as typed: the nearest name is offered as the search to run.
  const meant=didYouMean(candidates);suggest.replaceChildren();suggest.hidden=!meant;
  if(meant){const again=el('button',meant);again.type='button';again.className='link-button';again.onclick=()=>{input.value=meant;clearTimeout(timer);search();};suggest.append(el('span','Did you mean '),again,el('span','?'));}
  tools.count(candidates.length?countLine(rows.length,candidates.length):'');
  notice.textContent=sourceNote(shown)||(shown.partialFailure?'Some sources did not respond; results may be incomplete.':'');
 }
 function renderResults(data){candidates=data.items||[];shown=data;tools.update(candidates);paint();}
 // A busy title server says when to ask again. The search is then run once more without clearing the list.
 const later=(data,current)=>{const wait=(data.sources||[]).find(row=>row?.name==='Magarr server'&&row.reason==='busy')?.retryAfter;if(!(wait>0&&wait<=120)||tries>=3)return;tries++;clearTimeout(again);again=setTimeout(()=>{if(live()&&current===sequence&&!draft)search(false,true);},wait*1000+250);};
 // A new search stops the one before it: its requests are cancelled and its answer is never drawn.
 async function search(widen,quiet=false){
  if(input.value.trim().length<2)return;
  const current=++sequence;asking?.abort();clearTimeout(again);if(!quiet)tries=0;const stop=asking=typeof AbortController==='function'?new AbortController():null,options=stop?{signal:stop.signal}:undefined;
  if(!quiet){draft=null;details.replaceChildren();results.hidden=true;tools.node.hidden=true;suggest.hidden=true;notice.textContent=widen?'Searching more magazine sources…':'Searching magazine titles…';searchButton.disabled=true;}lastQuery=input.value.trim();
  try{
   const route='publication-discovery?query='+encodeURIComponent(lastQuery),full=api(route+(widen?'&more=1':''),options);full.catch(()=>{});
   if(!widen&&!quiet){const first=await api(route+'&first=1',options).catch(()=>null);if(!live()||current!==sequence)return;if(first?.items?.length){renderResults(first);notice.textContent=[first.items.length+' found so far. Searching other sources…',sourceNote(first)].filter(Boolean).join(' ');}}
   const data=await full;if(!live()||current!==sequence)return;renderResults(data);later(data,current);
  }catch(e){if(current===sequence&&!quiet)report(e);}finally{if(current===sequence)searchButton.disabled=false;}
 }
 searchForm.onsubmit=e=>{e.preventDefault();clearTimeout(timer);if(!busy)search();};
 input.oninput=()=>{
  clearTimeout(timer);
  sequence++;asking?.abort();clearTimeout(again);
  searchButton.disabled=false;
  results.hidden=true;tools.node.hidden=true;suggest.hidden=true;shown=null;
  results.replaceChildren();
  empty.hidden=input.value.trim().length>=2;
  details.replaceChildren();
  draft=null;
  notice.textContent='';
  if(input.value.trim().length>=2)timer=setTimeout(()=>{if(live())search();},450);
 };
 // Layout after Sonarr's Add New Series: poster and overview, then Root Folder, Monitor, Quality Profile and Tags, with
 // "Start search for missing issues" beside the Add button. It is drawn from the draft as it is; nothing here waits.
 function draw(data){details.className='magazine-add-details';details.replaceChildren(addSummary(data,{base:document.querySelector?.('meta[name=magarr-base]')?.content||''}));const form=el('form');form.className='arr-form';
  const root=choice(form,'Root Folder',data.choices.roots.map(r=>({id:r.id,label:r.path||r.label})),data.defaults.rootFolderId);rootFolderChoice(root,{api,report:say,onAdded:()=>{add.disabled=!data.choices.profiles.length;}});
  const monitors=monitorChoices(data.choices.monitorModes),monitor=choice(form,'Monitor',monitors,data.defaults.monitorMode),help=monitorHelp(monitor,monitors);monitor.parentNode?.append(help.button);form.append(help.list);
  const profile=choice(form,'Quality Profile',data.choices.profiles,data.defaults.profileId);
  // Where Sonarr has Series Type. Only a frequency other than the one offered is sent: it is the user's own choice,
  // and what a source states after this form was drawn still counts for a field left as it was.
  const frequency=data.frequencyOptions?.length?choice(form,'Frequency',data.frequencyOptions,data.defaults.frequency||'unknown'):null;
  const editions=data.editionOptions.map(e=>({id:e.id,label:editionChoiceLabel(e)})),edition=choice(form,'Edition',[...(!data.defaults.editionOptionId?[{id:'',label:'Choose an edition'}]:[]),...editions],data.defaults.editionOptionId);edition.required=true;if(editions.length<2&&data.defaults.editionOptionId&&edition.parentNode)edition.parentNode.hidden=true;
  const protocol=choice(form,'Download Sources',[{id:'auto',label:'Torrent and Usenet'},{id:'torrent',label:'Torrent'},{id:'usenet',label:'Usenet'}],data.defaults.protocol);
  const tagOptions=(data.choices.tags||[]).map(tag=>({id:tag.id,input:Object.assign(el('input'),{type:'checkbox',checked:(data.defaults.tagIds||[]).includes(tag.id)}),label:tag.label}));
  if(tagOptions.length){const tags=el('fieldset');tags.className='magazine-add-tags';tags.append(el('legend','Tags'));for(const tag of tagOptions)field(tags,tag.label,tag.input);form.append(tags);}
  const metadataRefresh=el('input');metadataRefresh.type='checkbox';metadataRefresh.checked=data.defaults.enableMetadataRefresh===true;metadataRefresh.disabled=!data.binding&&data.enrichment?.state!=='pending';if(data.binding||data.enrichment?.state==='pending')field(form,'Enable scheduled issue metadata updates',metadataRefresh);
  if(data.issueCandidates?.length){const sample=el('details');sample.className='magazine-add-issues';sample.append(el('summary','Issues'));for(const issue of data.issueCandidates)sample.append(el('p',issue.coverLabel+(issue.coverDate&&!String(issue.coverLabel).includes(issue.coverDate)?' · '+issue.coverDate:'')+(issue.forecast?' · estimated':'')));form.append(sample);
   // The list shows the offered frequency; with another one chosen the issues are worked out when the magazine is added.
   if(frequency&&data.issueSource?.kind==='forecast'){const within=node=>[node,...[...(node.children||[])].flatMap(within)],count=within(details).find(node=>String(node.className||'').includes('magazine-add-issue-count'));frequency.onchange=()=>{const same=frequency.value===(data.defaults.frequency||'unknown');sample.hidden=!same;if(count)count.hidden=!same;};}}
  const searchOnAdd=el('input');searchOnAdd.type='checkbox';searchOnAdd.checked=data.defaults.searchOnAdd;field(form,'Start search for missing issues',searchOnAdd).parentNode?.setAttribute('class','magazine-add-search');
  const add=el('button','Add Magazine');add.type='submit';add.className='primary';add.disabled=!data.choices.profiles.length||!data.choices.roots.length;
  for(const [missing,text,target] of [[!data.choices.profiles.length,'Add a quality profile under Settings → Profiles before adding this magazine.','#settings/profiles']])if(missing){const note=el('p',text+' '),link=el('a','Open settings');note.className='alert warning';link.href=target;note.append(link);form.append(note);}
  if(modal&&modalCancel){form.className='arr-form magazine-add-form';modalFooter.hidden=true;form.append(modalCancel);}form.append(add);details.append(form);form.onsubmit=async e=>{e.preventDefault();if(busy||draft?.draftId!==data.draftId||!live())return;busy=true;input.disabled=results.disabled=searchButton.disabled=add.disabled=true;say('Adding magazine…');try{const result=await api('magazine-add',{method:'POST',body:JSON.stringify({draftId:data.draftId,tagIds:tagOptions.filter(t=>t.input.checked).map(t=>t.id),editionOptionId:edition.value,rootFolderId:root.value,profileId:profile.value,monitorMode:monitor.value,protocol:protocol.value,searchOnAdd:searchOnAdd.checked,enableMetadataRefresh:metadataRefresh.checked,...(frequency&&frequency.value!==(data.defaults.frequency||'unknown')?{frequency:frequency.value}:{}),confirmed:true})});if(!live())return;if(!pageHost)dialog.close();closeModal();onAdded(result);}catch(error){report(error);add.disabled=false;}finally{busy=false;input.disabled=results.disabled=searchButton.disabled=false;}};
 }
 resultKeys({input,results,buttons:()=>chooseButtons});
 if(candidate)prepare(candidate);else if(input.value.trim().length>=2)search();else input.focus();return dialog;
}
