// A magazine's page, after Sonarr's Series Details: a header with the monitored toggle and the facts about the
// magazine, and one row per issue with the monitored toggle first and the two searches last.
import {issueStatus,issueDueDate,formatIssueDate,formatSize,plural,issueDateKey} from './issue-order.mjs';
import {issueMonitorPayload,renderIssueActions} from './issue-actions.js';

const make=document=>(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);if(className)node.className=className;return node;};
const languageName=code=>{if(!code||code==='und')return '';try{return new Intl.DisplayNames(['en'],{type:'language'}).of(code)||code;}catch{return code;}};
const countryName=code=>{try{return /^[A-Za-z]{2}$/.test(code)?new Intl.DisplayNames(['en'],{type:'region'}).of(code.toUpperCase())||code:code;}catch{return code;}};
// Runs one action per press: a second press while the first is still going does nothing.
const once=(button,action,report=()=>{})=>{button.onclick=async event=>{event?.preventDefault?.();event?.stopPropagation?.();if(button.disabled)return;button.disabled=true;try{await action();}catch(error){report(error?.message||String(error));}finally{button.disabled=false;}};return button;};

// How often a magazine appears, as the add window lists it. A magazine without a stored frequency is Unknown.
const frequencyNames=[['daily','Daily'],['semiweekly','Twice a Week'],['weekly','Weekly'],['three times a month','Three Times a Month'],['fortnightly','Every 2 Weeks'],['semimonthly','Twice a Month'],['monthly','Monthly'],['bimonthly','Every 2 Months'],['quarterly','Quarterly'],['semiannual','Twice a Year'],['annual','Yearly']];
const uncommon=['semiweekly','three times a month','semimonthly'];
export function frequencyName(word){const value=typeof word==='string'?word.trim().toLowerCase():'';if(!value)return 'Unknown';return frequencyNames.find(([id])=>id===value)?.[1]||value.replace(/\b[a-z]/g,letter=>letter.toUpperCase());}
export function frequencyChoices(current){
 const value=typeof current==='string'?current.trim().toLowerCase():'',choices=[{id:'unknown',label:'Unknown'},...frequencyNames.filter(([id])=>!uncommon.includes(id)||id===value).map(([id,label])=>({id,label}))];
 if(value&&!choices.some(choice=>choice.id===value))choices.push({id:value,label:frequencyName(value)});
 return choices;
}

// The facts shown under the title. `files` maps an issue id to its library copies.
export function magazineSummary({publication,editions=[],issues=[],files=new Map(),rootFolders=null,publicationMonitors=[],profiles=[]}){
 const editionIds=new Set(editions.map(edition=>edition.id)),monitors=publicationMonitors.filter(monitor=>editionIds.has(monitor.editionId));
 const seen=new Set();let sizeBytes=0,fileCount=0;
 for(const issue of issues)for(const job of files.get(issue.id)||[]){const file=job.import||job,key=file.sha256+'\n'+file.destination;if(seen.has(key))continue;seen.add(key);fileCount++;sizeBytes+=Number.isFinite(file.size)?file.size:0;}
 const roots=rootFolders?.items||[],assigned=rootFolders?.assignments?.find(item=>item.publicationId===publication.id)?.rootFolderId;
 const root=roots.find(item=>item.id===assigned)||(roots.length===1?roots[0]:null);
 const used=monitors.find(monitor=>monitor.enabled)||monitors[0],profile=used&&profiles.find(item=>(item.document?.id||item.id)===used.profileId);
 const unique=values=>[...new Set(values.filter(value=>typeof value==='string'&&value.trim()))];
 return {title:publication.document.title,publisher:publication.document.publisher||null,frequency:publication.document.frequency||null,overview:publication.document.summary||null,aliases:publication.document.aliases||[],
  monitored:monitors.some(monitor=>monitor.enabled),path:root?.path||null,rootFolderId:root?.id||null,sizeBytes,fileCount,issueCount:issues.length,
  profile:profile?.document?.name||profile?.name||null,languages:unique(editions.map(edition=>edition.document.language)).map(languageName).filter(Boolean),countries:unique(editions.map(edition=>edition.document.market)).map(countryName)};
}

export function monitorToggle({document=globalThis.document,monitored,disabled=false,onToggle,report}){
 const button=make(document)('button',undefined,'icon-button monitor-toggle'+(monitored?' is-monitored':''));
 button.type='button';button.setAttribute('aria-pressed',String(!!monitored));
 const label=monitored?'Monitored, click to unmonitor':'Unmonitored, click to monitor';button.title=label;button.setAttribute('aria-label',label);
 if(disabled||!onToggle){button.disabled=true;return button;}
 return once(button,()=>onToggle(!monitored),report);
}

export function renderMagazineHeader({document=globalThis.document,summary,coverUrl,onToggleMonitored}){
 const el=make(document),hero=el('div',undefined,'publication-detail'),poster=el('div',undefined,'publication-poster magazine-poster'),info=el('div',undefined,'magazine-info'),heading=el('div',undefined,'magazine-title'),status=el('p');
 status.setAttribute('role','status');
 poster.append(el('strong',summary.title));
 if(coverUrl){const image=el('img');image.alt='';image.loading='lazy';image.onerror=()=>image.remove();image.src=coverUrl;poster.append(image);}
 heading.append(monitorToggle({document,monitored:summary.monitored,onToggle:onToggleMonitored,report:text=>{status.textContent=text;}}),el('h2',summary.title));
 const labels=el('div',undefined,'magazine-labels'),label=(name,value,title)=>{if(value===null||value===undefined||value==='')return;const item=el('span',undefined,'magazine-label');item.title=title||name;item.append(el('small',name),el('span',value));labels.append(item);};
 label('Path',summary.path);
 label('Size on Disk',formatSize(summary.sizeBytes),summary.fileCount?summary.fileCount===1?'1 issue file':summary.fileCount+' issue files':'No issue files');
 label('Quality Profile',summary.profile);
 label(summary.monitored?'Monitored':'Unmonitored',summary.fileCount+' / '+summary.issueCount,plural(summary.fileCount,'issue file','issue files')+' of '+plural(summary.issueCount,'issue','issues'));
 label('Language',summary.languages.join(', '));
 label('Country',summary.countries.join(', '));
 label('Publisher',summary.publisher);
 label('Frequency',frequencyName(summary.frequency));
 info.append(heading);
 if(summary.aliases.length)info.append(el('p',summary.aliases.join(' · '),'muted magazine-aliases'));
 info.append(labels);
 if(summary.overview)info.append(el('p',summary.overview,'magazine-overview'));
 info.append(status);hero.append(poster,info);
 return {hero,info,status};
}

export const issueColumns=showEdition=>['Monitored','#','Title',...(showEdition?['Edition']:[]),'Cover date','Release date','Status','Actions'];

// One issue row. Everything that is not the toggle or a search opens from the last button.
export function renderIssueRow({document=globalThis.document,issue,editionLabel=null,monitor=null,publicationMonitor=null,monitored=false,publicationTitle='',files=[],downloading=false,upgradeAvailable=false,settings={},today,handlers={}}){
 const el=make(document),detail=issue.document||issue,row=el('tr'),message=el('span',undefined,'issue-row-message');message.setAttribute('role','status');
 const payload=enabled=>issueMonitorPayload({issue,monitor,publicationMonitor,publicationTitle,enabled}),report=text=>{message.textContent=text;};
 const cell=(value,sort)=>{const td=el('td',value);if(sort!==undefined)td.dataset.sortValue=sort;row.append(td);return td;};
 const toggleCell=el('td',undefined,'issue-monitor');toggleCell.dataset.sortValue=monitored?'1':'0';
 toggleCell.append(monitorToggle({document,monitored,onToggle:handlers.onMonitor&&(async enabled=>{await handlers.onMonitor(payload(enabled));await handlers.onChanged?.();}),report}));row.append(toggleCell);
 const number=detail.number===null||detail.number===undefined||detail.number===''?'':String(detail.number);
 cell(number||'—',number.padStart(12,'0'));
 cell(detail.coverLabel||'—');
 if(editionLabel!==null)cell(editionLabel);
 const state=issueStatus({issue,files:files.length,downloading,today}),status=state.label,release=detail.releaseDate&&['confirmed','estimated'].includes(detail.releaseDateStatus)?detail.releaseDate:null;
 cell(formatIssueDate(detail.coverDate,settings),issueDateKey(issue));
 const releaseCell=cell(release?formatIssueDate(release,settings)+(detail.releaseDateStatus==='estimated'?' (estimated)':''):'—',release||'');
 if(!release&&state.id==='not-released')releaseCell.title='Expected '+formatIssueDate(issueDueDate(issue),settings);
 const file=files[0]?.import||files[0],statusCell=cell(state.id==='downloaded'&&file?(String(file.format||'').toUpperCase()||'Downloaded')+(Number.isFinite(file.size)?' · '+formatSize(file.size):''):status,status);
 statusCell.className='issue-status issue-status-'+state.id;
 if(state.id==='downloaded')statusCell.title=files.length===1?'1 issue file':files.length+' issue files';
 const actions=el('td',undefined,'issue-row-actions'),name=[publicationTitle,detail.coverLabel].filter(Boolean).join(', ');
 const icon=(kind,label,action,enabled=true)=>{const button=el('button',undefined,'icon-button icon-'+kind);button.type='button';button.title=label;button.setAttribute('aria-label',label);if(!enabled||!action)button.disabled=true;else once(button,action,report);actions.append(button);return button;};
 const automatic=icon('search','Automatic search for '+name,async()=>{const result=await handlers.onQueueSearch({issueIds:[issue.id]});report(result?.queued?.includes(issue.id)?'Search queued':'Not queued');await handlers.onChanged?.();},!!handlers.onQueueSearch&&monitored&&!files.length&&state.id!=='not-released');
 if(automatic.disabled)automatic.title=files.length?'Downloaded':state.id==='not-released'?'Not released':!monitored?'Unmonitored':automatic.title;
 icon('interactive','Interactive search for '+name,handlers.onInteractiveSearch&&(()=>{const p=payload(monitored);return handlers.onInteractiveSearch({issueId:issue.id,query:p.query,profileId:p.profileId,protocol:p.protocol,indexerId:p.indexerId});}));
 icon('more','Details',()=>{
  const dialog=el('dialog',undefined,'bulk-editor issue-details'),close=el('button','Close');close.type='button';close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();
  const facts=el('dl');for(const [term,value] of [['Cover date',formatIssueDate(detail.coverDate,settings)],['Release date',release?formatIssueDate(release,settings):null],['Status',status],['Issue',number||null],['Volume',detail.volume??null],['Edition',editionLabel],['Overview',detail.summary||null]]){if(value===null||value===undefined||value==='')continue;facts.append(el('dt',term),el('dd',value));}
  dialog.append(el('h2',name||'Issue'),facts,renderIssueActions({document,issue,monitor,publicationMonitor,monitored,publicationTitle,files,upgradeAvailable,
   onMonitor:handlers.onMonitor,onInteractiveSearch:handlers.onInteractiveSearch&&(input=>{dialog.close();return handlers.onInteractiveSearch(input);}),onQueueSearch:handlers.onQueueSearch,onQueueUpgradeSearch:handlers.onQueueUpgradeSearch,
   onEditMetadata:handlers.onEditMetadata&&(record=>{dialog.close();return handlers.onEditMetadata(record);}),onFileDate:handlers.onFileDate,fileControls:handlers.fileControls,onDirectDownload:handlers.onDirectDownload&&(input=>{dialog.close();return handlers.onDirectDownload(input);}),
   onChanged:async()=>{dialog.close();await handlers.onChanged?.();}}),close);
  document.body.append(dialog);dialog.showModal();
 });
 actions.append(message);row.append(actions);
 return {row,status:state,controls:{toggle:toggleCell.children?.[0]||null,automatic,message}};
}

// The line a year's block is opened with: its own monitored toggle, the year and how much of it is in the library.
export function renderYearSummary({document=globalThis.document,year,issues=[],onToggleMonitored}){
 const el=make(document),summary=el('summary',undefined,'year-summary'),monitored=issues.some(issue=>issue.monitored),have=issues.filter(issue=>issue.status==='available').length,released=issues.filter(issue=>issue.released!==false).length;
 const progress=el('span',have+' / '+released,'year-progress'+(released&&have>=released?' is-complete':monitored?' is-missing':''));
 progress.title=plural(have,'issue file','issue files')+' of '+plural(released,'released issue','released issues')+(issues.length>released?', '+plural(issues.length-released,'issue','issues')+' not released':'');
 summary.append(monitorToggle({document,monitored,onToggle:onToggleMonitored,report:text=>{progress.title=text;}}),el('span',year,'year-title'),progress,el('span',plural(issues.length,'issue','issues'),'muted'));
 return summary;
}
// Monitor or unmonitor every issue of a year, one saved change per issue that differs.
export async function setYearMonitored(api,issues,enabled){
 let changed=0;
 for(const issue of issues){
  if(!!issue.monitored===enabled)continue;
  await api('monitors',{method:'PUT',body:JSON.stringify(issueMonitorPayload({issue,monitor:issue.monitor||null,publicationMonitor:issue.publicationMonitor||null,publicationTitle:issue.publicationTitle||'',enabled}))});changed++;
 }
 return changed;
}

// Sonarr's Delete Series dialog. Nothing is deleted until Delete is pressed; files go only when the box is ticked.
export async function openMagazineDelete({document=globalThis.document,api,publication,onDeleted=()=>{}}){
 const el=make(document),dialog=el('dialog',undefined,'bulk-editor magazine-delete'),form=el('form'),files=el('input'),label=el('label'),help=el('small',undefined,'muted'),detail=el('p',undefined,'muted'),status=el('p'),close=el('button','Close'),confirm=el('button','Delete','danger');
 files.type='checkbox';files.disabled=true;close.type='button';confirm.type='submit';confirm.disabled=true;status.setAttribute('role','status');form.className='arr-form';
 label.append(files,el('span','Delete Issue Files'));const row=el('div',undefined,'form-row check-row');row.append(label,help);
 const actions=el('div',undefined,'actions');actions.append(close,confirm);form.append(row,detail,status,actions);
 dialog.append(el('h2','Delete - '+publication.document.title),form);
 close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();
 document.body.append(dialog);dialog.showModal();
 let preview=null;
 try{
  preview=await api('publications/'+encodeURIComponent(publication.id)+'/removal');
  label.children[1].textContent=preview.files===1?'Delete 1 Issue File':'Delete '+preview.files+' Issue Files';
  help.textContent='Delete the issue files in the library';
  detail.textContent=preview.files?plural(preview.files,'issue file','issue files')+' totaling '+formatSize(preview.fileBytes):'';
  if(preview.runningDownloads)status.textContent=plural(preview.runningDownloads,'download is','downloads are')+' being imported';
  files.disabled=!preview.files;confirm.disabled=preview.runningDownloads>0;
 }catch(error){status.textContent=error.message;}
 form.onsubmit=async event=>{
  event.preventDefault();if(confirm.disabled||!preview)return;confirm.disabled=true;close.disabled=true;status.textContent='';
  try{
   const result=await api('publications/'+encodeURIComponent(publication.id),{method:'DELETE',body:JSON.stringify({confirmed:true,deleteFiles:files.checked===true})});
   dialog.close();await onDeleted(result);
  }catch(error){status.textContent=error.message;confirm.disabled=false;close.disabled=false;}
 };
 return {dialog,controls:{files,confirm,close,status,detail,form}};
}

// Sonarr's Edit Series dialog: the magazine's own fields, its root folder, and Delete at the left of the footer.
export function openMagazineEdit({document=globalThis.document,api,publication,editions=[],rootFolders=null,editionName=label=>label,onSaved=()=>{},onDelete,onEditEdition,onAddEdition}){
 const el=make(document),dialog=el('dialog',undefined,'bulk-editor magazine-edit'),form=el('form',undefined,'arr-form'),status=el('p'),inputs={};
 status.setAttribute('role','status');
 const row=(caption,control,help)=>{const line=el('div',undefined,'form-row'),label=el('label',caption);label.append(control);line.append(label);if(help)line.append(el('small',help,'muted'));form.append(line);return control;};
 for(const [key,caption] of [['title','Title'],['publisher','Publisher'],['aliases','Alternate Titles']]){const input=el('input');input.value=key==='aliases'?(publication.document.aliases||[]).join(', '):publication.document[key]||'';input.required=key==='title';input.maxLength=key==='aliases'?1000:200;inputs[key]=row(caption,input,key==='aliases'?'Separated by commas':undefined);}
 const stored=(publication.document.frequency||'').trim().toLowerCase()||'unknown',frequency=el('select');
 for(const choice of frequencyChoices(stored)){const option=el('option',choice.label);option.value=choice.id;option.selected=choice.id===stored;frequency.append(option);}
 frequency.value=stored;row('Frequency',frequency);
 const roots=rootFolders?.items||[],assigned=rootFolders?.assignments?.find(item=>item.publicationId===publication.id)?.rootFolderId,current=roots.some(root=>root.id===assigned)?assigned:roots.length===1?roots[0].id:'';
 let folder=null;
 if(roots.length){
  folder=el('select');
  if(!current){const empty=el('option','Choose a root folder');empty.value='';folder.append(empty);}
  for(const root of roots){const option=el('option',root.path+(root.available===false?' (unavailable)':''));option.value=root.id;option.selected=root.id===current;folder.append(option);}
  folder.value=current;row('Root Folder',folder,'Used for new imports');
 }
 if(editions.length||onAddEdition){
  const list=el('div',undefined,'edition-list');
  for(const edition of editions){const edit=el('button',editionName(edition.document.label));edit.type='button';edit.title='Edit edition';edit.disabled=!onEditEdition;edit.onclick=()=>{dialog.close();onEditEdition(edition);};list.append(edit);}
  if(onAddEdition){const add=el('button','Add Edition');add.type='button';add.onclick=()=>{dialog.close();onAddEdition();};list.append(add);}
  const line=el('div',undefined,'form-row');line.append(el('label','Editions'),list);form.append(line);
 }
 const actions=el('div',undefined,'actions'),remove=el('button','Delete','danger'),cancel=el('button','Cancel'),save=el('button','Save','primary');
 remove.type=cancel.type='button';save.type='submit';remove.disabled=!onDelete;remove.onclick=()=>{dialog.close();onDelete();};cancel.onclick=()=>dialog.close();
 actions.append(remove,cancel,save);form.append(status,actions);dialog.append(el('h2','Edit - '+publication.document.title),form);dialog.onclose=()=>dialog.remove();
 form.onsubmit=async event=>{
  event.preventDefault();if(save.disabled)return;save.disabled=true;status.textContent='';
  try{
   const patch={title:inputs.title.value.trim(),publisher:inputs.publisher.value.trim()||null,aliases:inputs.aliases.value.split(',').map(value=>value.trim()).filter(Boolean)};
   if(!patch.title)throw Error('Title is required');
   const before=publication.document,changed=patch.title!==before.title||patch.publisher!==(before.publisher||null)||JSON.stringify(patch.aliases)!==JSON.stringify(before.aliases||[]);
   // The frequency is sent only when it was changed, so a later answer from a source can still fill in one left Unknown.
   const chosen=frequency.value==='unknown'?null:frequency.value,sent={...(changed?patch:{}),...(frequency.value!==stored?{frequency:chosen}:{})};
   if(Object.keys(sent).length)await api('publications/'+encodeURIComponent(publication.id)+'/overrides',{method:'PATCH',body:JSON.stringify({expectedRevision:publication.revision,patch:sent})});
   if(folder&&folder.value&&folder.value!==assigned)await api('root-folders/assign',{method:'POST',body:JSON.stringify({expectedRevision:rootFolders.revision,publicationId:publication.id,rootFolderId:folder.value})});
   dialog.close();await onSaved();
  }catch(error){status.textContent=error.message;save.disabled=false;}
 };
 document.body.append(dialog);dialog.showModal();
 return {dialog,controls:{...inputs,frequency,folder,save,cancel,remove,status,form}};
}

// A magazine opens as soon as it is added; its issues, cover and details may still be on their way. While the add is
// still working on this magazine the page says so, and it is drawn again when the work is done.
export function watchMagazineAdd({document=globalThis.document,api,publicationId,host,onArrived=()=>{},connected=()=>true,pollMs=3000,schedule=setTimeout}){
 const note=make(document)('p','Fetching issues…','muted magazine-fetching');note.setAttribute('role','status');note.hidden=true;host.append(note);
 let waiting=false,stopped=false;
 const check=async()=>{
  if(stopped||!connected())return false;
  let pending=false;
  try{pending=((await api('magazine-add/status')).items||[]).some(item=>item.publicationId===publicationId&&!item.suspended);}catch{pending=waiting;}
  if(stopped||!connected())return false;
  if(pending){waiting=true;note.hidden=false;schedule(check,pollMs);return true;}
  note.hidden=true;
  if(waiting){waiting=false;await onArrived();}
  return false;
 };
 return {note,check,stop(){stopped=true;}};
}
