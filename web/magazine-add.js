import {sourceSummary} from './magazine-search.mjs';
export {sourceSummary};
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const field=(form,label,node)=>{const l=el('label',label);l.append(node);form.append(l);return node;};
function choice(form,label,items,value){const select=el('select');for(const item of items){const o=el('option',item.label);o.value=item.id;o.selected=item.id===value;select.append(o);}return field(form,label,select);}
// One result card: cover (or a neutral placeholder), the choose button, details, description, source badges.
export function resultDetails(item){const years=item.firstYear?(item.firstYear+'–'+(item.lastYear||(item.stillPublished===false?'ended':'present'))):item.lastYear?'ended '+item.lastYear:item.stillPublished===false?'ended':'';return [item.publisher,item.country,item.language,item.frequency,years].filter(Boolean).join(' · ');}
export function resultCard(item,choose){const card=el('article'),cover=el('div'),body=el('div'),badges=el('p'),heading=el('h3');card.className='magazine-card'+(item.inLibrary?' in-library':'');heading.className='magazine-card-title';heading.append(choose);card.onclick=event=>{if(event?.target!==choose&&!globalThis.getSelection?.()?.toString())choose.onclick?.();};cover.className='magazine-card-cover';cover.setAttribute('aria-hidden','true');cover.textContent=(item.title||'?').trim().charAt(0).toUpperCase();
 // The cover comes from this server by result id; when it answers 404 the placeholder letter stays.
 if(item.coverUrl&&typeof item.id==='string'){const image=el('img');image.alt='';image.loading='lazy';image.decoding='async';image.onerror=()=>image.remove();image.src=(document.querySelector?.('meta[name=magarr-base]')?.content||'')+'/api/v1/magazine-search/cover/'+encodeURIComponent(item.id);cover.append(image);}body.className='magazine-card-body';body.append(heading);const details=resultDetails(item);if(details){const meta=el('p',details);meta.className='magazine-card-meta';body.append(meta);}if(item.description){const about=el('p',item.description);about.className='magazine-card-description';body.append(about);}badges.className='magazine-card-sources';for(const name of [...(item.inLibrary?['Already in library']:[]),...(Array.isArray(item.sources)&&item.sources.length?item.sources:[item.source]).filter(name=>!(item.inLibrary&&name==='Library')),...(item.relevance==='related'?['Related']:[]),...(Number.isInteger(item.releaseCount)&&item.releaseCount>1?[item.releaseCount+' releases']:[])]){const badge=el('span',name);badge.className='magazine-card-badge';badges.append(badge);}body.append(badges);card.append(cover);card.append(body);return card;}
export function openMagazineAdd({api,onAdded=()=>{},candidate=null,query='',pageHost=null}={}){
 const dialog=pageHost?el('section'):el('dialog'),title=el('h2','Add New Magazine'),searchForm=el('form'),input=el('input'),searchButton=el('button','Search'),results=el('div'),empty=el('p','Search for a magazine to add. Nothing is added until you choose Add Magazine.','muted'),details=el('section'),notice=el('p'),close=el('button','Cancel');if(pageHost)dialog.className='magazine-add-page';else dialog.className='bulk-editor';notice.setAttribute('role','status');input.type='search';input.placeholder='e.g. MagPi';input.value=query||candidate?.title||'';input.minLength=2;input.maxLength=100;input.required=true;field(searchForm,'Magazine name',input);searchButton.type='submit';searchForm.append(searchButton);results.className='add-results';results.hidden=true;close.type='button';const pageNotice=notice,modalNotice=el('p');modalNotice.setAttribute('role','status');let modal=null,modalFooter=null,modalCancel=null;dialog.append(title,searchForm,empty,results);if(!pageHost)dialog.append(details);dialog.append(pageNotice);if(pageHost)pageHost.append(dialog);else{dialog.append(close);document.body.append(dialog);dialog.showModal();}let sequence=0,timer,candidates=[],lastQuery=input.value,draft=null,busy=false;
 const live=()=>dialog.isConnected&&Boolean(pageHost||dialog.open);
 close.onclick=()=>dialog.close();
 if(!pageHost)dialog.onclose=()=>{clearTimeout(timer);sequence++;dialog.remove();};
 const say=text=>{(modal?modalNotice:pageNotice).textContent=text;};
 const closeModal=()=>{const open=modal;modal=null;if(open){open.onclose=null;open.close();open.remove();}};
 // On the Add New page the chosen title opens in a modal, as Sonarr does, so the form is never below a long result list.
 const openModal=item=>{if(!pageHost)return;closeModal();const header=el('header'),body=el('div'),footer=el('footer'),cancel=el('button','Cancel');modal=el('dialog');modal.className='modal magazine-add-modal';header.className='modal-header';header.append(el('h2',item.title||'Add magazine'));body.className='modal-body';modalNotice.textContent='';body.append(details,modalNotice);footer.className='modal-footer';cancel.type='button';cancel.onclick=()=>opened.close();footer.append(cancel);modalFooter=footer;modalCancel=cancel;modal.append(header,body,footer);const opened=modal;modal.onclose=()=>{if(modal!==opened)return;modal=null;sequence++;draft=null;details.replaceChildren();opened.remove();};document.body.append(modal);modal.showModal();};
 const report=e=>{if(live())say(e.message||String(e));};
 async function prepare(item){
  const current=++sequence;
  draft=null;
  details.replaceChildren();
  openModal(item);
  say('Loading magazine details…');
  try{
   const data=await api('magazine-add/prepare',{method:'POST',body:JSON.stringify({query:lastQuery||item.title,candidateId:item.id})});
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
  }catch(e){if(current===sequence)report(e);}
 }
 function renderResults(data){candidates=data.items||[];results.replaceChildren();if(!candidates.length)results.append(el('p','No magazines found for "'+lastQuery+'".'));let divided=false;for(const item of candidates){if(item.relevance==='related'&&!divided){divided=true;const heading=el('h3','Related titles');heading.className='magazine-card-divider';results.append(heading);}const choose=el('button',item.title);choose.type='button';choose.className='link-button';choose.title=item.relevance==='related'?item.title+' — related to the search; the title itself does not contain it.':item.title;choose.onclick=()=>prepare(item);results.append(resultCard(item,choose));}if(data.more===true){const more=el('button','More');more.type='button';more.onclick=()=>search(true);results.append(more);}results.hidden=false;empty.hidden=true;const summary=sourceSummary(data);notice.textContent=candidates.length+(candidates.length===1?' matching magazine':' matching magazines')+(data.partialFailure&&!summary?'. Some sources did not respond; results may be incomplete.':summary?'. '+summary:'');}
 async function search(widen){if(input.value.trim().length<2)return;const current=++sequence;draft=null;details.replaceChildren();results.hidden=true;notice.textContent=widen?'Searching more magazine sources…':'Searching magazine titles…';searchButton.disabled=true;lastQuery=input.value.trim();try{const route='publication-discovery?query='+encodeURIComponent(lastQuery),full=api(route+(widen?'&more=1':''));full.catch(()=>{});if(!widen){const first=await api(route+'&first=1').catch(()=>null);if(!live()||current!==sequence)return;if(first?.items?.length){renderResults(first);notice.textContent=first.items.length+' found so far. Searching other sources…';}}const data=await full;if(!live()||current!==sequence)return;renderResults(data);}catch(e){if(current===sequence)report(e);}finally{if(current===sequence)searchButton.disabled=false;}}
 searchForm.onsubmit=e=>{e.preventDefault();clearTimeout(timer);if(!busy)search();};
 input.oninput=()=>{
  clearTimeout(timer);
  sequence++;
  searchButton.disabled=false;
  results.hidden=true;
  results.replaceChildren();
  empty.hidden=input.value.trim().length>=2;
  details.replaceChildren();
  draft=null;
  notice.textContent='';
  if(input.value.trim().length>=2)timer=setTimeout(()=>{if(live())search();},450);
 };
 function draw(data){details.replaceChildren(el('h3',data.title),el('p',data.publisher||'Publisher not supplied by source'));if(data.sourceCoverUrl){const image=el('img');image.alt=data.title+' cover';image.width=160;image.loading='lazy';const base=document.querySelector?.('meta[name=magarr-base]')?.content||'';image.src=base+'/api/v1/magazine-add/cover?draftId='+encodeURIComponent(data.draftId);image.onerror=()=>image.remove();details.append(image);}const form=el('form');form.className='arr-form';const edition=choice(form,'Edition',[...(!data.defaults.editionOptionId?[{id:'',label:'Choose the edition / source identifier'}]:[]),...data.editionOptions.map(e=>({id:e.id,label:e.label+(e.market?' · '+e.market:'')}))],data.defaults.editionOptionId),root=choice(form,'Root folder',data.choices.roots.map(r=>({id:r.id,label:r.path||r.label})),data.defaults.rootFolderId),profile=choice(form,'Quality profile',data.choices.profiles,data.defaults.profileId),monitor=choice(form,'Monitor',data.choices.monitorModes.map(id=>({id,label:({latest:'Latest dated issue; follow new metadata',all:'All known issues',missing:'Missing issues',future:'Newly catalogued issues only',none:'None'})[id]})),data.defaults.monitorMode),protocol=choice(form,'Download sources',[{id:'auto',label:'Torrent and Usenet'},{id:'torrent',label:'Torrent'},{id:'usenet',label:'Usenet'}],data.defaults.protocol),searchOnAdd=el('input');edition.required=true;searchOnAdd.type='checkbox';searchOnAdd.checked=data.defaults.searchOnAdd;field(form,'Search for releases after adding',searchOnAdd);const metadataRefresh=el('input');metadataRefresh.type='checkbox';metadataRefresh.checked=data.defaults.enableMetadataRefresh===true;metadataRefresh.disabled=!data.binding;field(form,'Enable scheduled issue metadata updates',metadataRefresh);form.append(el('p','When enabled for a monitored magazine, this also enables the shared metadata scheduler for configured sources. Uncheck to keep updates manual.'));
  const tagOptions=(data.choices.tags||[]).map(tag=>{const input=el('input');input.type='checkbox';input.checked=(data.defaults.tagIds||[]).includes(tag.id);field(form,'Tag: '+tag.label,input);return {id:tag.id,input};});
  const origin=el('p',(data.issueCount?'Issues to add: ':'')+(data.issueSource?.label||data.issueCount+' source issues')+'. '+data.coverage);if(!data.issueCount||data.issueSource?.kind==='forecast')origin.className='warning';form.append(origin);const sample=el('details');sample.append(el('summary','Review source issues'));for(const issue of data.issueCandidates)sample.append(el('p',issue.coverLabel+' · '+issue.kind+' · '+(issue.coverDate||'Date unknown')+(issue.forecast?' · forecast':'')));form.append(sample);for(const warning of data.warnings||[])form.append(el('p',warning));form.append(el('p','Adding confirms the selected edition and listed source metadata. Monitoring can download matching releases once issue identities are eligible.'));
  const add=el('button','Add Magazine');add.type='submit';add.className='primary';add.disabled=!data.choices.profiles.length||!data.choices.roots.length;
  for(const [missing,text,target] of [[!data.choices.roots.length,'Add a root folder under Settings → Media Management before adding this magazine.','#settings/media'],[!data.choices.profiles.length,'Add a quality profile under Settings → Profiles before adding this magazine.','#settings/profiles']])if(missing){const note=el('p',text+' '),link=el('a','Open settings');note.className='alert warning';link.href=target;note.append(link);form.append(note);}
  if(modal&&modalCancel){form.className='arr-form magazine-add-form';modalFooter.hidden=true;form.append(modalCancel);}form.append(add);details.append(form);form.onsubmit=async e=>{e.preventDefault();if(busy||draft?.draftId!==data.draftId||!live())return;busy=true;input.disabled=results.disabled=searchButton.disabled=add.disabled=true;say('Adding magazine…');try{const result=await api('magazine-add',{method:'POST',body:JSON.stringify({draftId:data.draftId,tagIds:tagOptions.filter(t=>t.input.checked).map(t=>t.id),editionOptionId:edition.value,rootFolderId:root.value,profileId:profile.value,monitorMode:monitor.value,protocol:protocol.value,searchOnAdd:searchOnAdd.checked,enableMetadataRefresh:metadataRefresh.checked,confirmed:true})});if(!live())return;if(!pageHost)dialog.close();closeModal();onAdded(result);}catch(error){report(error);add.disabled=false;}finally{busy=false;input.disabled=results.disabled=searchButton.disabled=false;}};
 }
 if(candidate)prepare(candidate);else if(input.value.trim().length>=2)search();else input.focus();return dialog;
}
