// Callbacks keep routing and mutations with the page; this component owns only its controls.
export function isIssueMonitored(monitor,parent){
 if(!monitor?.enabled)return false;
 if(!monitor.parentEditionId)return true;
 if(!parent?.enabled||parent.editionId!==monitor.parentEditionId||parent.revision!==monitor.parentRevision)return false;
 if(Array.isArray(parent.selectedIssueIds))return parent.selectedIssueIds.includes(monitor.issueId);
 return parent.mode==='all'||parent.mode==='future'&&Array.isArray(parent.baselineIds)&&!parent.baselineIds.includes(monitor.issueId);
}
export function issueMonitorPayload({issue,monitor=null,publicationMonitor=null,publicationTitle='',enabled}){
 const settings=monitor||publicationMonitor||{},detail=issue.document||issue;
 return {issueId:issue.id,expectedRevision:monitor?.revision||0,enabled,query:monitor?.query||((publicationMonitor?.query||publicationTitle)+' '+(detail.number||detail.coverLabel||'')).trim().slice(0,150),profileId:settings.profileId||'magazine-pdf',protocol:settings.protocol||'torrent',indexerId:settings.indexerId??null,intervalMinutes:settings.intervalMinutes||360};
}

export function renderIssueActions({document=globalThis.document,issue,monitor=null,publicationMonitor=null,monitored=false,publicationTitle='',files=[],upgradeAvailable=false,onMonitor,onInteractiveSearch,onQueueSearch,onQueueUpgradeSearch,onEditMetadata,onFileDate,onDirectDownload,onChanged=()=>{}}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);return n;},node=el('div'),status=el('span');node.className='issue-actions';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const detail=issue.document||issue,payload=enabled=>issueMonitorPayload({issue,monitor,publicationMonitor,publicationTitle,enabled});
 const button=(label,handler)=>{const b=el('button',label);b.type='button';b.title=label;b.onclick=async()=>{if(b.disabled)return;b.disabled=true;status.textContent='';try{await handler();}catch(e){status.textContent=e.message||String(e);}finally{b.disabled=false;}};node.append(b);return b;};
 const toggle=button(monitored?'Unmonitor issue':'Monitor issue',async()=>{await onMonitor(payload(!monitored));await onChanged();});toggle.disabled=!onMonitor;toggle.setAttribute('aria-pressed',String(monitored));toggle.title=(monitor&&!monitor.parentEditionId?'Individual issue override. ':'Uses publication settings until individually changed. ')+'Changing this issue creates an explicit monitoring override.';
 const search=button('Interactive search',()=>{const p=payload(monitored);return onInteractiveSearch({issueId:issue.id,query:p.query,profileId:p.profileId,protocol:p.protocol,indexerId:p.indexerId});});search.disabled=!onInteractiveSearch;
 const automatic=button('Search issue',async()=>{const result=await onQueueSearch({issueIds:[issue.id]});status.textContent=result?.queued?.includes(issue.id)?'Search queued. Eligible matches download automatically.':'Search not queued; monitoring or acquisition state may have changed.';await onChanged();});automatic.disabled=!onQueueSearch||!monitored||files.length>0;automatic.title=!monitored?'Enable monitoring before automatic search.':files.length?'A file is already available. Use interactive search to review another release.':'Queue a search using this issue’s profile. Eligible matches download automatically.';
 if(files.length&&upgradeAvailable){const upgrade=button('Search upgrade',async()=>{const result=await onQueueUpgradeSearch({issueIds:[issue.id]});status.textContent=result?.queued?.includes(issue.id)?'Upgrade search queued. Existing library copies and torrents are retained.':'Upgrade search not queued; cutoff, monitoring or acquisition state may have changed.';await onChanged();});upgrade.disabled=!monitored||!onQueueUpgradeSearch;upgrade.title=monitored?'Search for a release that improves this issue under its current quality profile. Existing files are retained.':'Enable monitoring before searching for an upgrade.';}
 if(onDirectDownload)button('Add direct download',()=>onDirectDownload({issueId:issue.id})).title='Paste a link to a file for this issue on the Direct Downloads page';
 button('File details',async()=>{
  const dialog=el('dialog'),close=el('button','Close');dialog.className='bulk-editor';close.type='button';close.onclick=()=>dialog.close();dialog.append(el('h2',(detail.coverLabel||'Issue')+' — Files'));
  let fileDate=null;if(onFileDate){try{fileDate=await onFileDate(issue.id);}catch{fileDate=null;}}
  if(fileDate?.note)dialog.append(el('p',fileDate.note));
  if(!files.length)dialog.append(el('p','No verified library file is recorded for this issue.'));
  for(const record of files){const file=record.import||record,section=el('section');for(const [label,value] of [['Path',file.destination||file.path],['Format',file.format],['Size',Number.isFinite(file.size)?(file.size/1048576).toFixed(2)+' MiB':null],['Pages',file.pages],['SHA-256',file.sha256],['Imported',record.importedAt||file.importedAt]])section.append(el('p',label+': '+(value??'Unknown')));dialog.append(section);}
  dialog.append(el('p','Library files are separate copies. Original downloads and seeding torrents are retained.'),close);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
 });
 const edit=button('Edit metadata',()=>onEditMetadata(issue));edit.disabled=!onEditMetadata;node.append(status);return node;
}
