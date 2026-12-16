const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const field=(form,label,node)=>{const l=el('label',label);l.append(node);form.append(l);return node;};
function choice(form,label,items,value){const select=el('select');for(const item of items){const o=el('option',item.label);o.value=item.id;o.selected=item.id===value;select.append(o);}return field(form,label,select);}
export function openMagazineAdd({api,onAdded=()=>{},candidate=null,query='',pageHost=null}={}){
 const dialog=pageHost?el('section'):el('dialog'),title=el('h2','Add New Magazine'),searchForm=el('form'),input=el('input'),searchButton=el('button','Search'),results=el('div'),empty=el('p','Search for a magazine to add. Nothing is added until you choose Add Magazine.','muted'),details=el('section'),notice=el('p'),close=el('button','Cancel');if(pageHost)dialog.className='magazine-add-page';else dialog.className='bulk-editor';notice.setAttribute('role','status');input.type='search';input.placeholder='e.g. MagPi';input.value=query||candidate?.title||'';input.minLength=2;input.maxLength=100;input.required=true;field(searchForm,'Magazine name',input);searchButton.type='submit';searchForm.append(searchButton);results.className='add-results';results.hidden=true;close.type='button';dialog.append(title,searchForm,empty,results,details,notice);if(pageHost)pageHost.append(dialog);else{dialog.append(close);document.body.append(dialog);dialog.showModal();}let sequence=0,timer,candidates=[],lastQuery=input.value,draft=null,busy=false;
 const live=()=>dialog.isConnected&&Boolean(pageHost||dialog.open);
 close.onclick=()=>dialog.close();
 if(!pageHost)dialog.onclose=()=>{clearTimeout(timer);sequence++;dialog.remove();};
 const report=e=>{if(live())notice.textContent=e.message||String(e);};
 async function prepare(item){
  const current=++sequence;
  draft=null;
  details.replaceChildren();
  notice.textContent='Loading magazine details…';
  try{
   const data=await api('magazine-add/prepare',{method:'POST',body:JSON.stringify({query:lastQuery||item.title,candidateId:item.id})});
   if(!live()||current!==sequence)return;
   if(data.alreadyAdded){
    notice.textContent='Already in your library.';
    const open=el('button','Open magazine');
    open.onclick=()=>{
     if(!live()||current!==sequence)return;
     if(!pageHost)dialog.close();
     onAdded({publicationId:data.existingPublicationId,existing:true});
    };
    details.append(open);
    return;
   }
   draft=data;
   draw(data);
   notice.textContent='';
  }catch(e){if(current===sequence)report(e);}
 }
 function renderResults(data){candidates=data.items||[];results.replaceChildren();if(!candidates.length)results.append(el('p','No magazines found for "'+lastQuery+'".'));for(const item of candidates){const choose=el('button',item.title+' · '+item.source+(Number.isInteger(item.releaseCount)&&item.releaseCount>1?' · '+item.releaseCount+' releases':''));choose.type='button';choose.onclick=()=>prepare(item);results.append(choose);}if(data.more===true){const more=el('button','More');more.type='button';more.onclick=()=>search(true);results.append(more);}results.hidden=false;empty.hidden=true;notice.textContent=data.partialFailure?'Some sources did not respond; results may be incomplete.':candidates.length+(candidates.length===1?' matching magazine':' matching magazines');}
 async function search(widen){if(input.value.trim().length<2)return;const current=++sequence;draft=null;details.replaceChildren();results.hidden=true;notice.textContent=widen?'Searching more magazine sources…':'Searching magazine titles…';searchButton.disabled=true;lastQuery=input.value.trim();try{const data=await api('publication-discovery?query='+encodeURIComponent(lastQuery)+(widen?'&more=1':''));if(!live()||current!==sequence)return;renderResults(data);}catch(e){if(current===sequence)report(e);}finally{if(current===sequence)searchButton.disabled=false;}}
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
  form.append(el('p',data.issueCount+' source issues will be added. '+data.coverage));const sample=el('details');sample.append(el('summary','Review source issues'));for(const issue of data.issueCandidates)sample.append(el('p',issue.coverLabel+' · '+issue.kind+' · '+(issue.coverDate||'Date unknown')));form.append(sample);for(const warning of data.warnings||[])form.append(el('p',warning));form.append(el('p','Adding confirms the selected edition and listed source metadata. Monitoring can download matching releases once issue identities are eligible. Torrents keep seeding and originals are retained.'));
  const add=el('button','Add Magazine');add.type='submit';add.disabled=!data.choices.profiles.length||!data.choices.roots.length;
  if(!data.choices.roots.length)form.append(el('p','Add a root folder under Settings → Media Management before adding this magazine.'));
  if(!data.choices.profiles.length)form.append(el('p','Add a quality profile under Settings → Profiles before adding this magazine.'));
  form.append(add);details.append(form);form.onsubmit=async e=>{e.preventDefault();if(busy||draft?.draftId!==data.draftId||!live())return;busy=true;input.disabled=results.disabled=searchButton.disabled=add.disabled=true;notice.textContent='Adding magazine…';try{const result=await api('magazine-add',{method:'POST',body:JSON.stringify({draftId:data.draftId,tagIds:tagOptions.filter(t=>t.input.checked).map(t=>t.id),editionOptionId:edition.value,rootFolderId:root.value,profileId:profile.value,monitorMode:monitor.value,protocol:protocol.value,searchOnAdd:searchOnAdd.checked,enableMetadataRefresh:metadataRefresh.checked,confirmed:true})});if(!live())return;if(!pageHost)dialog.close();onAdded(result);}catch(error){report(error);add.disabled=false;}finally{busy=false;input.disabled=results.disabled=searchButton.disabled=false;}};
 }
 if(candidate)prepare(candidate);else if(input.value.trim().length>=2)search();else input.focus();return dialog;
}
