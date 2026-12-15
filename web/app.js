import {createQueueLifecycle} from './queue-lifecycle.js';
import {renderLibraryWatchSettings} from './library-watch-settings.js';
import {renderExtraFileSettings} from './extra-file-settings.js';
import {renderYearGroupActions} from './year-group-actions.js';
import {renderBulkLibraryOptions} from './bulk-library-options.js';
import {renderReleaseResults} from './release-results.js';
import {openPackReview,renderPackImport,renderPackSettings} from './pack-review.js';
import {renderConnectSettings} from './connect-settings.js';
import {renderDownloadClientSettings} from './download-client-settings.js';
import {renderSourcePolicy} from './source-policy.js';
import {issueKindControls} from './issue-kind-controls.js';
import {renderImportListSettings} from './import-list-settings.js';
import {renderPublicationActions} from './publication-actions.js';
import {openLibraryReorganize} from './library-reorganize.js';
import {apiErrorMessage} from './api-errors.js';
import {renderAcquisitionHistory} from './acquisition-history.js';
import {renderTaskCommands} from './task-commands.js';
import {enhancePersistentTable} from './table-preferences.js';
import {calendarOptions,renderCalendarOptions,calendarEntryPresentation,issueIsAvailable} from './calendar-options.js';
import {renderIssueActions,isIssueMonitored,issueMonitorPayload} from './issue-actions.js';
import {renderWantedIssues} from './wanted-issues.js';
import {renderMagazineAddRecovery} from './magazine-add-recovery.js';
import {updateDownloadProgress} from './download-progress.js';
import {renderQueueProgress} from './queue-rows.js';
import {qualityOrderControls} from './quality-order.js';
import {renderRootFolders} from './root-folders.js';
import {openMagazineAdd} from './magazine-add.js';
import {guidedAddPlan} from './header-search-add.js';
import {bindPosterSelect} from './poster-select.js';
import {bindAuthentication} from './auth-ui.js';
import {renderMetadataSources} from './metadata-sources.js';
import {renderIrcDownloads} from './irc-downloads.js';
import {searchMagazines,attachMagazineSearch,normalizeMagazineName} from './magazine-search.mjs';
import {fillImportIssueSelect} from './import-issue-choices.js';
import {openFolderBrowser} from './folder-browser.js';
import {renderOpdsSettings} from './opds.js';
import {renderMetadataEditor} from './metadata-editor.js';
import {renderDiscoveryProviders} from './discovery-providers.js';
import {renderDirectDownloads} from './direct-downloads.js';
import {preferences,formatTimestamp,weekDays,libraryViewPreferences,saveLibraryViewPreferences,formatLongDate,calendarColumnHeader,yearGroupExpanded} from './display-preferences.mjs';
const displayPreferences=()=>preferences(localStorage),displayTime=value=>formatTimestamp(value,displayPreferences());
import {renderTelegram} from './telegram.js';
import {calendarMonth,calendarPeriod,calendarIssues} from './calendar.mjs';
const appBase=document.querySelector('meta[name=magarr-base]')?.content||'',instanceName=document.querySelector('meta[name=magarr-instance]')?.content||'Magarr';
document.title=instanceName+' · Magazine library';
let showReviewedPacks=localStorage.getItem('magarr-show-reviewed-packs')==='true';let releaseSearchContext=null;let renderSequence=0,pendingDirectDownload=null,pendingIrcDownload=null;
let authenticated=false,loginAttempted=false,view='magazines',editing=null,settingsPage='',publicationFilter='',magazineFilter='';
const $=id=>document.getElementById(id);
const names={telegram:'Telegram',catalogue:'Catalogue',backlog:'Missing issues',manual:'Manual import',search:'Search releases',library:'Library',queue:'Downloads',notifications:'Notifications',history:'Metadata history',settings:'Settings'};
function el(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
async function api(route,options={}){const response=await fetch(appBase+'/api/v1/'+route,{...options,credentials:'same-origin',headers:{'Content-Type':'application/json'}});if(!response.ok){if(response.status===401)clearSession();let failure={};try{failure=await response.json();}catch{}throw new Error(apiErrorMessage(response.status,failure.error));}return response.json();}
async function openPackImportDialog(parentId){const dialog=el('dialog',undefined,'bulk-editor'),close=el('button','Close');close.type='button';close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();dialog.append(close);document.body.append(dialog);dialog.showModal();try{await renderPackImport(dialog,api,{parentId,onImported:async()=>{dialog.close();await render();}});}catch(error){if(dialog.isConnected)dialog.append(el('p',error.message));}}
function clearSession(){authenticated=false;renderSequence++;for(const dialog of document.querySelectorAll('dialog')){if(dialog.id==='edit')continue;if(dialog.id==='shortcuts'){if(dialog.open)dialog.close();continue;}if(dialog.open)dialog.close();dialog.remove();}document.body.classList.add('signed-out');showNavigation(false);globalMagazineSearch.hide();globalSearch.value='';if($('login-password'))$('login-password').value='';$('token').value='';$('content').replaceChildren();$('content').hidden=true;$('login').hidden=false;if($('edit').open)$('edit').close();}
async function lock(){const button=$('lock');button.disabled=true;try{await api('session',{method:'DELETE'});clearSession();$('message').textContent='Signed out. This browser session has been revoked.';}catch(error){$('message').textContent=authenticated?'Could not revoke the session. Check the connection and retry signing out.':error.message;}finally{button.disabled=false;}}
function card(title,subtitle){const node=el('article',undefined,'card');node.append(el('h2',title),el('p',subtitle,'muted'));return node;}
function metric(value,label){const node=el('div',undefined,'metric');node.append(el('strong',String(value)),el('span',label));return node;}
function namingPanel(){
 const node=card('Library naming preview','Try a template without changing settings or files.'),issue=el('select'),template=el('input'),button=el('button','Preview path'),result=el('p');
 issue.setAttribute('aria-label','Issue to preview');template.setAttribute('aria-label','Naming template');template.placeholder='Blank uses configured template';result.setAttribute('role','status');button.type='button';button.disabled=true;
 api('issues').then(({items})=>{for(const item of items){const option=el('option',item.id+' · '+(item.document.coverLabel||item.document.number||'Undated'));option.value=item.id;issue.append(option);}button.disabled=!items.length;}).catch(error=>{result.textContent=error.message;});
 button.onclick=async()=>{button.disabled=true;try{const input={issueId:issue.value};if(template.value)input.template=template.value;const preview=await api('naming-preview',{method:'POST',body:JSON.stringify(input)});result.replaceChildren(el('code',preview.path),el('p',preview.scope,'muted'));}catch(error){result.textContent=error.message+' Check the template tokens and path length.';}finally{button.disabled=false;}};
 node.append(issue,template,el('p','Tokens: {Publication}, {Edition}, {Year}, {Issue}, {Number}. A stable suffix and .pdf extension are added. Save your template in the Configuration form above, then restart Magarr with its Windows launcher.','muted'),button,result);return node;
}
function connectionPanel(){
 const node=card('Download service connections','Checks Prowlarr, qBittorrent and SABnzbd without searching indexers or submitting downloads.'),button=el('button','Check connections'),results=el('div');button.type='button';results.setAttribute('role','status');
 button.onclick=async()=>{button.disabled=true;results.replaceChildren(el('p','Checking services…'));try{const report=await api('connection-check',{method:'POST'});results.replaceChildren();for(const item of report.items){results.append(el('p',item.service+': '+item.status+(item.trackerName?' · '+item.trackerName+' (ID '+item.indexerId+')':'')));if(item.guidance)results.append(el('p',item.guidance,'muted'));}results.append(el('p',report.scope+' Results are cached for 30 seconds.','muted'));}catch(error){results.replaceChildren(el('p',error.message));}finally{button.disabled=false;}};
 node.append(button,results);return node;
}
function catalogueImportPanel(){
 const node=card('Import catalogue JSON','Preview first. Existing records are never overwritten; new records require verification before automatic matching.'),input=el('input');input.type='file';input.accept='.json,application/json';input.setAttribute('aria-label','Catalogue JSON file');
 const preview=el('button','Preview import'),confirm=el('button','Import new records'),message=el('p');preview.type=confirm.type='button';confirm.hidden=true;message.setAttribute('role','status');let catalogue=null,digest=null;
 input.onchange=()=>{catalogue=null;digest=null;confirm.hidden=true;message.textContent='';};
 preview.onclick=async()=>{preview.disabled=true;confirm.hidden=true;try{const file=input.files[0];if(!file||file.size>4000000)throw new Error('Choose a catalogue JSON file smaller than 4 MB.');catalogue=JSON.parse(await file.text());const result=await api('catalogue-import',{method:'POST',body:JSON.stringify({catalogue})});digest=result.previewDigest;message.textContent=`${result.additions.length} new records, ${result.unchanged.length} unchanged, ${result.conflicts.length} conflicts.`;for(const item of result.conflicts)message.append(el('span',` Conflict: ${item.kind} ${item.id}.`));confirm.hidden=result.conflicts.length>0||!result.additions.length;}catch(error){message.textContent=error.message;}finally{preview.disabled=false;}};
 confirm.onclick=async()=>{confirm.disabled=true;try{const result=await api('catalogue-import',{method:'POST',body:JSON.stringify({catalogue,confirmed:true,previewDigest:digest})});message.textContent=`Imported ${result.imported} records as unverified. Refresh the catalogue to inspect them.`;confirm.hidden=true;}catch(error){message.textContent=error.message;}finally{confirm.disabled=false;}};
 node.append(input,preview,confirm,message);return node;
}
function exportButton(issues){
 const button=el('button','Export catalogue JSON');button.type='button';button.disabled=!issues.length;
 button.onclick=async()=>{button.disabled=true;try{
  const result=await api('catalogue-export',{method:'POST',body:JSON.stringify({issueIds:issues.map(i=>i.id)})});
  const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)+'\n'],{type:'application/json'})),link=el('a');link.href=url;link.download='magarr-catalogue-v1.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  $('message').textContent='Exported catalogue fields for local transfer. Internal source history and download records are excluded. Review user-entered labels before sharing.';
 }catch(error){$('message').textContent=error.message;}finally{button.disabled=false;}};return button;
}
function publisherPanel(){
 const node=card('Publisher catalogue refresh','Raspberry Pi Official Magazine is supported. Enabled publication monitoring checks its publisher daily. Other titles currently require sourced catalogue updates.'),status=el('p'),button=el('button','Refresh publisher now');button.type='button';status.setAttribute('role','status');
 const show=result=>{status.textContent=result.status+(result.lastSuccessAt?' · Last success: '+displayTime(result.lastSuccessAt):'')+(result.status==='refreshed'?` · ${result.records} issues found, ${result.added} added`:'');};
 api('publisher-refresh').then(show).catch(error=>{status.textContent=error.message;});
 button.onclick=async()=>{button.disabled=true;status.textContent='Checking publisher…';try{show(await api('publisher-refresh',{method:'POST'}));}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
 node.append(status,button);return node;
}
async function blocklistPage(root){
 const {items}=await api('blocklist');root.append(el('p','Blocks apply to the same protocol, normalized release title and exact size. Existing downloads and original files remain untouched. Removing an entry allows a fresh search to consider it again.','muted'));
 const table=el('table',undefined,'arr-table'),head=el('thead'),heading=el('tr'),body=el('tbody');for(const name of ['Release','Protocol','Size','Reason','Added','Actions'])heading.append(el('th',name));head.append(heading);table.append(head,body);
 for(const item of items){const row=el('tr'),actions=el('td'),remove=el('button','Remove block');remove.onclick=async()=>{remove.disabled=true;try{await api('blocklist/'+item.id,{method:'DELETE'});await render();}catch(error){$('message').textContent=error.message;remove.disabled=false;}};actions.append(remove);row.append(el('td',item.title),el('td',item.protocol),el('td',(item.size/1048576).toFixed(1)+' MiB'),el('td',item.note),el('td',displayTime(item.created_at)),actions);body.append(row);}
 if(items.length){root.append(table);enhanceTable(table);}else root.append(el('p','No blocked releases. Use Block release on a search result to add one.'));
}
function blockRelease(item,node,onChanged=()=>{}){
 const dialog=el('dialog'),form=el('form'),reason=el('textarea'),label=el('label','Reason');reason.required=true;reason.maxLength=500;label.append(reason);const save=el('button','Block release','primary'),cancel=el('button','Cancel'),message=el('p');save.type='submit';cancel.type='button';cancel.onclick=()=>dialog.close();message.setAttribute('role','status');form.append(label,save,cancel,message);dialog.append(el('h2','Block this release?'),el('p',item.title),el('p','Future grabs with this protocol, title and size will be blocked. Existing torrents and files remain.'),form);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
 form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{await api('blocklist',{method:'POST',body:JSON.stringify({resultId:item.id,note:reason.value})});dialog.close();onChanged({blocked:true,eligible:false,decision:'rejected'});node.querySelectorAll('button').forEach(button=>button.disabled=true);(node.tagName==='TR'?node.lastElementChild:node).append(el('p','Release blocklisted. Manage it under Activity → Blocklist.'));}catch(error){message.textContent=error.message;save.disabled=false;}};
}
function releaseReview(item,node,onChanged=()=>{}){
 const open=el('button','Review issue mapping');open.type='button';node.append(open);
 open.onclick=async()=>{open.disabled=true;try{
  const {items}=await api('issues'),form=el('form'),select=el('select'),placeholder=el('option','Select the verified issue');placeholder.value='';select.append(placeholder);select.required=true;
  for(const issue of items.filter(i=>['publisher-verified','user-verified'].includes(i.document.status))){const option=el('option',issue.id+' · '+issue.document.coverLabel);option.value=issue.id;select.append(option);}
  const issueLabel=el('label','Catalogue issue');issueLabel.append(select);
  const note=el('textarea');note.required=true;note.minLength=10;note.maxLength=1000;const noteLabel=el('label','Evidence for this mapping (including edition and language)');noteLabel.append(note);
  const confirmed=el('input');confirmed.type='checkbox';confirmed.required=true;const confirmation=el('label',' I checked the issue, edition and language against the release information');confirmation.prepend(confirmed);
  const save=el('button','Confirm mapping');save.type='submit';const message=el('p');message.setAttribute('role','status');
  form.append(issueLabel,noteLabel,confirmation,el('p','This records your confirmation; it does not verify the downloaded content. Conflicting metadata, packs, VIP access and quality failures cannot be overridden here.','muted'),save,message);open.replaceWith(form);
  form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{
   await api('release-review',{method:'POST',body:JSON.stringify({resultId:item.id,issueId:select.value,note:note.value,confirmed:confirmed.checked})});
   const grab=el('button','Download / check upgrade');grab.type='button';message.textContent='Mapping confirmed. Download is a separate action.';
   grab.onclick=async()=>{grab.disabled=true;try{const job=await api('grab',{method:'POST',body:JSON.stringify({resultId:item.id,upgrade:true})});message.textContent=job.existing?'Existing acquisition retained; no upgrade submitted':job.state;}catch(error){message.textContent=error.message;}finally{grab.disabled=false;}};
   form.replaceChildren(message,grab);onChanged({eligible:true,decision:'catalogue-matched',issueId:select.value});
  }catch(error){message.textContent=error.message;save.disabled=false;}};
 }catch(error){$('message').textContent=error.message;open.disabled=false;}};
}
const indexerInventories=new Map();
async function loadIndexerOptions(select,protocol,selected=null){
 if(protocol==='auto'){select.dataset.generation=crypto.randomUUID();select.replaceChildren();for(const [value,title]of [['','Configured default sources'],['all','All compatible Prowlarr sources']]){const option=el('option',title);option.value=value;option.selected=value===selected;select.append(option);}select.disabled=false;return;}

 const generation=crypto.randomUUID();select.dataset.generation=generation;select.disabled=true;select.replaceChildren();
 const append=(value,title)=>{const option=el('option',title);option.value=value;option.selected=value===String(selected??'');select.append(option);};append('',protocol==='usenet'?'Configured Newznab source':'Configured default tracker');append('all','All enabled book / magazine '+(protocol==='usenet'?'Usenet indexers':'trackers'));
 try{let cached=indexerInventories.get(protocol);if(!cached||cached.at<Date.now()-30000){cached={at:Date.now(),promise:api('indexers?protocol='+protocol)};indexerInventories.set(protocol,cached);}const data=await cached.promise;if(select.dataset.generation!==generation)return;for(const item of data.items)append(String(item.id),item.name);if(selected!==null&&selected!=='all'&&!data.items.some(item=>item.id===selected))append(String(selected),'Saved indexer '+selected+' (unavailable)');}catch{indexerInventories.delete(protocol);if(select.dataset.generation===generation&&selected!==null&&selected!=='all')append(String(selected),'Saved indexer '+selected+' (inventory unavailable)');}finally{if(select.dataset.generation===generation)select.disabled=false;}
}
function monitorEditor(record,profiles,publication=false){
 const node=card(publication?record.title:record.issueId,publication?'Follows the selected verified issue kinds in this edition. Newly catalogued means added after this monitor was first saved.':record.status),form=el('form'),query=el('input');query.value=record.query;query.required=true;query.minLength=2;query.maxLength=publication?100:150;
 if(record.selectionDiagnostics?.notice)node.append(el('p',record.selectionDiagnostics.notice,'muted'));const source=el('select');for(const protocol of ['torrent','usenet','auto']){const option=el('option',protocol);option.value=protocol;option.selected=protocol===(record.protocol||'torrent');source.append(option);}
 const trackers=el('select');loadIndexerOptions(trackers,source.value,record.indexerId);source.onchange=()=>loadIndexerOptions(trackers,source.value);
 const profile=el('select');for(const item of profiles){const option=el('option',item.document.name);option.value=item.document.id;option.selected=option.value===record.profileId;profile.append(option);}
 const interval=el('input');interval.type='number';interval.min='60';interval.max='10080';interval.required=true;interval.value=record.intervalMinutes;
 const enabled=el('input');enabled.type='checkbox';enabled.checked=record.enabled;
 for(const [title,input] of [['Search query',query],['Download source',source],['Indexers',trackers],['Quality profile',profile],['Interval (minutes)',interval],['Enabled',enabled]]){const label=el('label',title);label.append(input);form.append(label);}
 const kinds=publication?issueKindControls(form,{value:record.issueKinds||['regular']}):null;const mode=el('select');if(publication){for(const [value,title] of [['future','Newly catalogued issues'],['all','All catalogued issues'],['missing','Missing issues'],['existing','Existing files (upgrades)'],['latest','Latest dated issue'],['first','First dated issue'],['none','None']]){const option=el('option',title);option.value=value;option.selected=value===record.mode;mode.append(option);}const label=el('label','Issues to monitor');label.append(mode);form.append(label);}const save=el('button','Save monitor','primary');save.type='submit';const message=el('p');message.setAttribute('role','status');form.append(save,message);node.append(form);
 form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{const saved=await api(publication?'publication-monitors':'monitors',{method:'PUT',body:JSON.stringify({...(publication?{editionId:record.editionId,mode:mode.value,issueKinds:kinds.value(),expectedRevision:record.revision||0}:{issueId:record.issueId,expectedRevision:record.revision||0}),query:query.value,protocol:source.value,indexerId:trackers.value?(trackers.value==='all'?'all':Number(trackers.value)):null,profileId:profile.value,intervalMinutes:Number(interval.value),enabled:enabled.checked})});record.revision=saved.revision;message.textContent='Monitor saved. Changes apply to the next search.';}catch(error){message.textContent=error.message;}finally{save.disabled=false;}};return node;
}
function browseControl(input,includeFiles){const button=el('button','Open file browser');button.type='button';button.setAttribute('aria-label','Open file browser');button.onclick=()=>openFolderBrowser({api,includeFiles,current:input.value,onSelect:path=>{input.value=path;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();}});return button;}
function packInventory(target){
  const section=card('Review a downloaded folder','Choose any folder, including a parent folder or another drive. Listing files does not download, move or import them. An import is a separate verified copy.'),directory=el('input');directory.id='pack-directory';directory.placeholder='Folder path, or blank for the download folder';const label=el('label','Pack folder');label.htmlFor=directory.id;const button=el('button','List PDFs');button.type='button';const results=el('div');section.append(label,directory,browseControl(directory,true),button,results);
  button.onclick=async()=>{button.disabled=true;results.replaceChildren();try{const data=await api('manual-inventory?directory='+encodeURIComponent(directory.value));for(const item of data.items){const row=el('p'),select=el('button','Select file');select.type='button';select.onclick=()=>{target.value=item.relativePath;target.dispatchEvent(new Event('input',{bubbles:true}));target.focus();};row.append(el('span',item.relativePath+' · '+(item.size/1048576).toFixed(1)+' MiB '),select);results.append(row);}if(data.unavailable)results.append(el('p',data.unavailable==='download-root'?'The configured download folder does not exist yet. Check downloadRoot in runtime/settings.json, or wait for the first download into that folder.':'That folder could not be read.'));else if(!data.items.length)results.append(el('p','No PDF, EPUB or CBZ files found.'));if(data.truncated)results.append(el('p','Inventory limit reached. Choose a smaller subfolder.'));}catch(error){results.append(el('p',error.message));}finally{button.disabled=false;}};
  return section;
}
function bulkImportPanel(catalogue){
 const panel=card('Bulk import','Scan a folder, choose an issue for each PDF, then confirm the mappings. Imports are verified copies; originals and torrents remain untouched.'),directory=el('input'),scan=el('button','Scan folder'),table=el('table',undefined,'arr-table'),head=el('thead'),header=el('tr'),body=el('tbody'),confirm=el('input'),confirmation=el('label',' I reviewed every selected file and issue mapping'),start=el('button','Import selected','primary'),stop=el('button','Stop after current file'),status=el('p');let rows=[],busy=false,stopping=false;
 directory.setAttribute('aria-label','Bulk import folder');directory.placeholder='Folder path, or blank for the download folder';confirm.type='checkbox';confirmation.prepend(confirm);start.disabled=true;stop.disabled=true;status.setAttribute('role','status');
 for(const title of ['PDF file','Size','Catalogue issue','Result'])header.append(el('th',title));head.append(header);table.append(head,body);panel.append(directory,browseControl(directory,true),scan,table,confirmation,start,stop,status);
 const reset=()=>{confirm.checked=false;start.disabled=true;};confirm.onchange=()=>{start.disabled=busy||!confirm.checked||!rows.some(row=>row.select.value);};directory.oninput=()=>{rows=[];body.replaceChildren();reset();};
 scan.onclick=async()=>{scan.disabled=true;rows=[];body.replaceChildren();reset();try{const inventory=await api('manual-inventory?directory='+encodeURIComponent(directory.value));for(const file of inventory.items.slice(0,100)){const row=el('tr'),select=el('select'),result=el('td');select.setAttribute('aria-label','Issue for '+file.relativePath);fillImportIssueSelect(select,file.relativePath,catalogue,{createOption:text=>el('option',text),emptyLabel:choices=>choices.length?'Skip this file':undefined});select.onchange=reset;const cell=el('td');cell.append(select);row.append(el('td',file.relativePath),el('td',(file.size/1048576).toFixed(1)+' MiB'),cell,result);body.append(row);rows.push({file,select,result});}status.textContent=inventory.unavailable?'The selected download folder is unavailable.':inventory.truncated||inventory.items.length>100?'Showing the first 100 files. Choose a smaller folder to review the remainder.':rows.length+' documents found. Select only files whose issue identity you have verified.';}catch(error){status.textContent=error.message;}finally{scan.disabled=false;}};
 stop.onclick=()=>{stopping=true;stop.disabled=true;status.textContent='Stopping after the current verified copy finishes.';};
 start.onclick=async()=>{
  if(busy||!confirm.checked)return;const selected=rows.filter(row=>row.select.value).map(row=>({...row,issueId:row.select.value}));if(!selected.length)return;
  busy=true;stopping=false;scan.disabled=directory.disabled=confirm.disabled=start.disabled=true;stop.disabled=false;for(const row of rows)row.select.disabled=true;let completed=0,failed=0;
  try{for(const row of selected){if(stopping||!panel.isConnected)break;row.result.textContent='Verifying and copying…';try{const result=await api('manual-import',{method:'POST',body:JSON.stringify({issueId:row.issueId,relativePath:row.file.relativePath,confirmed:true})});row.result.textContent=result.alreadyImported?'Existing copy verified':'Imported';row.select.value='';completed++;}catch(error){row.result.textContent=error.message;failed++;if(!authenticated)break;}status.textContent=completed+' imported; '+failed+' need attention.';}}
  finally{busy=false;scan.disabled=directory.disabled=confirm.disabled=false;stop.disabled=true;for(const row of rows)row.select.disabled=false;reset();status.textContent=completed+' imported; '+failed+' need attention; '+(selected.length-completed-failed)+' not processed.';}
 };
 return panel;
}
function profileEditor(record){
  const profile=record.document,node=card(profile.name,'Preferences rank release claims. Upgrade scores use release claims. All existing files are retained.'),form=el('form'),inputs={};
  if(record.revision>0){const clone=el('button','Clone profile');clone.type='button';clone.onclick=()=>{const dialog=el('dialog',undefined,'bulk-editor'),close=el('button','Close');close.onclick=()=>dialog.close();dialog.append(profileEditor({revision:0,document:{...structuredClone(profile),id:'profile-'+crypto.randomUUID(),name:profile.name+' copy'}}),close);dialog.onclose=()=>{dialog.remove();render();};document.body.append(dialog);dialog.showModal();};node.append(clone);if(profile.id!=='magazine-pdf'){const remove=el('button','Remove unused profile');remove.type='button';remove.onclick=async()=>{remove.disabled=true;try{await api('profiles/'+encodeURIComponent(profile.id),{method:'DELETE',body:JSON.stringify({expectedRevision:record.revision})});await render();}catch(error){$('message').textContent=error.message;remove.disabled=false;}};node.append(remove);}}

  const fields=[['name','Profile name','text',profile.name],['minMiB','Minimum size (MiB)','number',profile.minBytes/1048576],['maxMiB','Maximum size (MiB)','number',profile.maxBytes/1048576],['preferredTerms','Preferred terms (comma separated)','text',profile.preferredTerms.join(', ')],['rejectedTerms','Rejected terms (comma separated)','text',profile.rejectedTerms.join(', ')],['minimumScore','Minimum preference score','number',profile.minimumScore],['upgradeCutoff','Upgrade cutoff score','number',profile.upgradeCutoff]];
  for(const [key,title,type,value] of fields){const label=el('label',title),input=el('input');input.id=profile.id+'-'+key;label.htmlFor=input.id;input.type=type;input.value=value;if(type==='number'){input.min='0';input.step=key.endsWith('MiB')?'any':'1';input.required=true;}inputs[key]=input;form.append(label,input);}
  const formats=el('fieldset');formats.append(el('legend','Accepted document formats'));
  const checked={};for(const format of ['pdf','epub','cbz','cbr']){const label=el('label',format.toUpperCase()),input=el('input');input.type='checkbox';input.checked=profile.formats.includes(format);if(format==='cbr')label.append(document.createTextNode(' — requires UnRAR inspector'));checked[format]=input;label.prepend(input);formats.append(label);}form.append(formats);
  const applyQualityOrder=qualityOrderControls(form,profile,checked);
  const upgradeLabel=el('label',' Allow non-destructive upgrades'),upgrade=el('input');upgrade.type='checkbox';upgrade.checked=profile.allowUpgrades;upgradeLabel.prepend(upgrade);form.append(upgradeLabel);
  form.append(el('p','PDF, EPUB and CBZ imports are inspected and copied with SHA-256 verification. CBR requires a compatible UnRAR inspector; missing readers block grabs. Each distinct preferred term contributes 10 points; release claims do not verify scan quality.','muted'));
  const scoreHint=el('p',undefined,'muted');scoreHint.setAttribute('role','status');form.append(scoreHint);
  const updateScoreHint=()=>{const terms=inputs.preferredTerms.value.split(',').map(value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()).filter(Boolean),maximum=new Set(terms).size*10+(profile.customFormats||[]).reduce((sum,f)=>sum+Math.max(0,f.score),0);scoreHint.textContent='Preference score upper bound: '+maximum+'.'+(Number(inputs.minimumScore.value)>maximum?' The minimum score cannot be reached.':'')+(upgrade.checked&&Number(inputs.upgradeCutoff.value)>maximum?' The upgrade cutoff cannot be reached with these terms.':'');};
  for(const input of [inputs.preferredTerms,inputs.minimumScore,inputs.upgradeCutoff,upgrade])input.addEventListener('input',updateScoreHint);updateScoreHint();
  const message=el('p');message.setAttribute('role','status');const save=el('button','Save profile','primary');save.type='submit';form.append(message,save);node.append(form);
  form.onsubmit=async event=>{event.preventDefault();save.disabled=true;message.textContent='';try{
    const terms=value=>value.split(',').map(x=>x.trim()).filter(Boolean);
    const document={...profile,name:inputs.name.value.trim(),minBytes:Math.round(Number(inputs.minMiB.value)*1048576),maxBytes:Math.round(Number(inputs.maxMiB.value)*1048576),preferredTerms:terms(inputs.preferredTerms.value),rejectedTerms:terms(inputs.rejectedTerms.value),minimumScore:Number(inputs.minimumScore.value),upgradeCutoff:Number(inputs.upgradeCutoff.value),formats:Object.keys(checked).filter(k=>checked[k].checked),allowUpgrades:upgrade.checked};
    applyQualityOrder(document);const result=await api('profiles',{method:'PUT',body:JSON.stringify({document,expectedRevision:record.revision})});record.revision=result.revision;Object.assign(profile,result.document);message.textContent='Profile saved. New searches and grabs use these preferences.';
  }catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
  return node;
}
async function render({queueItems}={}){if(!authenticated)return;if(queueItems){const status=queueStatus(queueItems);sidebarBadges.queue={count:status.count,kind:sidebarKind(status)};}void refreshSidebarBadges();document.body.classList.remove('signed-out');const sequence=++renderSequence,requested=view;$('content').setAttribute('aria-busy','true');$('message').textContent='';try{
  const root=document.createDocumentFragment();
  if(view==='irc'){await renderIrcDownloads(root,'',clearSession,pendingIrcDownload||{});pendingIrcDownload=null;
  }else if(view==='reader'){await renderOpdsSettings(root,'',clearSession);
  }else if(view==='metadata'){await renderMetadataEditor(root,'',clearSession,selectedPublication?{kind:'publication',id:selectedPublication}:{});
  }else if(view==='discover'){await renderDiscoveryProviders(root,'',clearSession,candidate=>{pendingDirectDownload=candidate;navigate('direct');},candidate=>{pendingIrcDownload=candidate;navigate('irc');});
  }else if(view==='direct'){await renderDirectDownloads(root,'',clearSession,pendingDirectDownload||{});pendingDirectDownload=null;
  }else if(view==='blocklist'){await blocklistPage(root);
  }else if(view==='publication'){await publicationDetails(root);
  }else if(view==='add'){openMagazineAdd({api,pageHost:root,onAdded:result=>{if(result?.publicationId){selectedPublication=result.publicationId;navigate('publication');}}});
  }else if(view==='magazines'){await magazineHome(root);
  }else if(view==='calendar'){await magazineCalendar(root);
   }else if(view==='backups'){
 await secureBackupControls(root);
 const panel=card('Backups','Local database snapshots exclude credentials, configuration and media. Configuration saves keep their own backups. Encrypted backups can be verified here and applied at the next restart, with rollback protection.'),button=el('button','Back up now','primary'),result=el('p');button.onclick=async()=>{button.disabled=true;try{const saved=await api('backups',{method:'POST',body:'{}'});result.textContent='Verified backup: runtime/backups/'+saved.name;await draw();}catch(e){result.textContent=e.message;}finally{button.disabled=false;}};panel.append(button,result);root.append(panel);const grid=el('div',undefined,'grid');root.append(grid);const draw=async()=>{grid.replaceChildren();for(const b of (await api('backups')).items){const item=card(b.name,b.createdAt+(b.encrypted?' · Encrypted full backup':' · '+b.files+' databases'));if(b.encrypted){const link=el('a','Download');link.href=appBase+'/api/v1/backups/'+b.name;link.download=b.name;item.append(link);}grid.append(item);}if(!grid.childElementCount)grid.append(el('p','No database snapshots created from this page yet.'));compactRows(grid);};await draw();
 }else if(view==='logs'){await systemLogs(root);
 }else if(view==='updates'){await updatesPage(root);
 }else if(view==='tasks'){
 await scheduledTasks(root);await renderMagazineAddRecovery(root,api);
 }else if(view==='system'){const status=await api('status');root.append(card('Import policy',`Torrent retention: ${status.torrentRetention}. Source import: ${status.sourceImport}. The original torrent keeps seeding until its seed goal is met. Verified library copies are separate files.`));await systemOverview(root);
  }else if(view==='telegram'){await renderTelegram(root,'',clearSession);
  }else if(view==='catalogue'){
    const [pubs,editions,issues,monitors,parents]=await Promise.all(
      ['publications','editions','issues','monitors','publication-monitors'].map(apiGet));
    const metrics=el('div',undefined,'metrics');
    metrics.append(metric(pubs.items.length,'Publications'),metric(editions.items.length,'Editions'),metric(issues.items.length,'Catalogued issues'));
    const byEdition=new Map(editions.items.map(item=>[item.id,item])),byPub=new Map(pubs.items.map(item=>[item.id,item]));
    const byIssue=new Map(monitors.items.map(item=>[item.issueId,item])),byParent=new Map(parents.items.map(item=>[item.editionId,item]));
    const search=el('input'),toolbar=el('div',undefined,'toolbar'),grid=el('div',undefined,'grid');
    search.type='search';
    search.placeholder='Filter issues by title or cover label';
    search.setAttribute('aria-label','Filter catalogue');
    toolbar.append(search,exportButton(issues.items));
    root.append(metrics,toolbar,grid);
    const draw=()=>{
      grid.replaceChildren();
      const query=search.value.trim().toLowerCase();
      for(const issue of issues.items){
        const edition=byEdition.get(issue.document.editionId),pub=byPub.get(edition?.document.publicationId);
        const title=pub?.document.title||'Unknown publication';
        if(!(title+' '+issue.document.coverLabel+' '+(issue.document.number||'')).toLowerCase().includes(query))continue;
        const node=card(issue.document.coverLabel,(edition?.document.label||'Unknown edition')+' · Issue '+(issue.document.number||'unassigned'));
        const edit=el('button','Correct metadata');
        edit.onclick=()=>openIssueCorrection(issue,title,edition?.document.label);
        const current=byIssue.get(issue.id),parent=byParent.get(edition?.id),enabled=isIssueMonitored(current,parent);
        const toggle=el('button',enabled?'Unmonitor issue':'Monitor issue');
        toggle.setAttribute('aria-pressed',String(enabled));
        toggle.onclick=async()=>{
          toggle.disabled=true;
          try{
            const payload=issueMonitorPayload({issue,monitor:current,publicationMonitor:parent,publicationTitle:pub?.document.aliases?.[0]||title,enabled:!enabled});
            await api('monitors',{method:'PUT',body:JSON.stringify(payload)});
            if(sequence===renderSequence){publicationFilter=search.value;await render();}
          }catch(error){$('message').textContent=error.message;toggle.disabled=false;}
        };
        node.append(el('span',title,'pill'),el('p',issue.document.status,'muted'),edit,toggle);
        if(current)node.append(el('p',current.status,'muted'));
        grid.append(node);
      }
      if(!grid.childElementCount)grid.append(el('p','No issues match this filter.'));
    };
    search.value=publicationFilter;
    publicationFilter='';
    search.oninput=()=>{draw();compactRows(grid);};
    draw();
  }else if(view==='notifications'){
    const {items}=await api('notifications');root.append(el('p','Import completions and jobs needing attention. Marking a notification read does not change its download.','muted'));for(const item of items){const node=card(item.title,`${item.at} · ${item.state}`);node.prepend(el('span',item.read_at?'Read':'Unread','pill'));if(!item.read_at){const read=el('button','Mark read');read.onclick=async()=>{read.disabled=true;try{await api('notifications/'+item.id+'/read',{method:'POST'});await render();}catch(error){$('message').textContent=error.message;read.disabled=false;}};node.append(read);}root.append(node);}if(!items.length)root.append(el('p','No notifications yet. New job transitions will appear here.'));
  }else if(view==='manual'){
    const [issueList,editionList,publicationList]=await Promise.all([api('issues'),api('editions'),api('publications')]);const catalogue={issues:issueList.items,editions:editionList.items,publications:publicationList.items};const form=el('form'),select=el('select');select.id='manual-issue';select.required=true;const label=el('label','Matching magazine issue');label.htmlFor=select.id;const fileLabel=el('label','Document path'),input=el('input');input.id='manual-path';fileLabel.htmlFor=input.id;input.required=true;input.placeholder='Magazine folder/issue.pdf';const confirmLabel=el('label',' I checked that this document belongs to the selected issue'),confirm=el('input');confirm.type='checkbox';confirm.required=true;confirmLabel.prepend(confirm);const submit=el('button','Verify and copy','primary');submit.type='submit';const status=el('p');status.setAttribute('role','status');const refillIssues=()=>fillImportIssueSelect(select,input.value,catalogue,{createOption:text=>el('option',text)});const resetConfirmation=()=>{confirm.checked=false;status.textContent='';};select.onchange=resetConfirmation;input.oninput=()=>{refillIssues();resetConfirmation();};refillIssues();form.append(label,select,fileLabel,input,browseControl(input,true),confirmLabel,submit,status);root.append(bulkImportPanel(catalogue),packInventory(input),el('p','The source stays untouched. Magarr inspects the document and verifies the copied bytes. Issue lists only include magazines similar to the file name. Select each file separately when reviewing a pack.','muted'),form);form.onsubmit=async event=>{event.preventDefault();submit.disabled=true;status.textContent='Verifying document and copy…';try{const result=await api('manual-import',{method:'POST',body:JSON.stringify({issueId:select.value,relativePath:input.value,confirmed:confirm.checked})});status.textContent=result.alreadyImported?'Existing verified copy reused.':'Document verified and copied into the library.';}catch(error){status.textContent=error.message;}finally{submit.disabled=false;}};
   }else if(view==='cutoff'){
 const [data,issues,editions,pubs,monitors,parents]=await Promise.all(['cutoff-unmet','issues','editions','publications','monitors','publication-monitors'].map(apiGet));const grid=el('div',undefined,'grid');root.append(el('p','Upgrade searches use your quality profile and monitoring settings. Existing copies and torrents are retained. Unknown quality requires review.','muted'),grid);for(const item of data.items){const issue=issues.items.find(i=>i.id===item.issueId),edition=editions.items.find(e=>e.id===issue?.document.editionId),pub=pubs.items.find(p=>p.id===edition?.document.publicationId),monitor=monitors.items.find(m=>m.issueId===item.issueId),parent=parents.items.find(m=>m.editionId===edition?.id);const node=card((pub?.document.title||item.issueId)+(issue?' · '+issue.document.coverLabel:''),item.profile+' · Score '+(item.score===null?'Unknown':item.score)+' / '+item.cutoff+(item.formatCutoff?' · Format cutoff '+item.formatCutoff.toUpperCase():''));node.prepend(el('span',item.status,'pill'));const interactive=el('button','Interactive search');interactive.onclick=()=>{const query=monitor?.query||((pub?.document.title||'')+' '+(issue?.document.number||issue?.document.coverLabel||'')).trim();releaseSearchContext={issueId:item.issueId,query,profileId:monitor?.parentEditionId?parent?.profileId||monitor?.profileId:monitor?.profileId,protocol:monitor?.protocol||'auto',indexerId:monitor?.indexerId};releaseQuery=query;navigate('search');};node.append(interactive);if(item.status==='Cutoff unmet'){const search=el('button','Search upgrade');search.disabled=!isIssueMonitored(monitor,parent);search.onclick=async()=>{if(search.disabled)return;search.disabled=true;try{const result=await api('monitors/search-upgrades',{method:'POST',body:JSON.stringify({issueIds:[item.issueId]})});search.textContent=result.queued.length?'Upgrade search queued':'Skipped — check monitoring and cutoff';}catch(error){search.textContent=error.message;search.disabled=false;}};node.append(search);}grid.append(node);}if(!data.items.length)grid.append(el('p','No imported issues below an enabled upgrade cutoff.'));
 }else if(view==='backlog'){
    const {items}=await api('backlog');const metrics=el('div',undefined,'metrics');for(const state of ['available','missing','in-progress','attention'])metrics.append(metric(items.filter(i=>i.status===state).length,state));root.append(metrics,el('p','Based on catalogued issues and saved import records. This is not a prediction of every issue a publisher has released or a fresh disk integrity scan.','muted'));
    const issueAction=async(item,edit)=>{
      const [children,parents,profiles]=await Promise.all([
        api('monitors'),api('publication-monitors'),edit?api('profiles'):null
      ]);
      if(sequence!==renderSequence||!authenticated)return;
      const monitor=children.items.find(m=>m.issueId===item.issueId);
      const publicationMonitor=parents.items.find(m=>m.editionId===item.editionId);
      const payload=issueMonitorPayload({issue:{...item,id:item.issueId},publicationTitle:item.publication,
        monitor,publicationMonitor,enabled:isIssueMonitored(monitor,publicationMonitor)});
      if(!edit){
        releaseSearchContext=payload;
        releaseQuery=payload.query;
        navigate('search');
        return;
      }
      const dialog=el('dialog'),close=el('button','Close');
      const record={...payload,revision:payload.expectedRevision,status:'Saving creates an individual issue override.'};
      const editor=monitorEditor(record,profiles.items);
      editor.querySelector('h2').textContent=item.publication+' · '+item.coverLabel;
      close.onclick=()=>dialog.close();
      dialog.onclose=()=>{
        dialog.remove();
        if(sequence===renderSequence&&record.revision!==payload.expectedRevision)render();
      };
      dialog.append(editor,close);
      document.body.append(dialog);
      dialog.showModal();
      polishLayout();
    };
    renderWantedIssues(root,api,{items,onInteractiveSearch:item=>issueAction(item,false),onManageMonitor:item=>issueAction(item,true)});
  }else if(view==='search'){
    const form=el('form'),label=el('label','Search magazines');label.htmlFor='release-query';const input=el('input');input.id='release-query';input.required=true;input.minLength=2;input.maxLength=150;input.placeholder='e.g. MagPi 137';input.value=releaseQuery;releaseQuery='';const searchContext=releaseSearchContext;releaseSearchContext=null;const button=el('button','Search','primary');button.type='submit';const protocol=el('select');protocol.setAttribute('aria-label','Download source');for(const [value,text] of [['torrent','Prowlarr (torrent)'],['usenet','Usenet (Newznab / Prowlarr)'],['auto','Torrent and Usenet']]){const option=el('option',text);option.value=value;protocol.append(option);}const tracker=el('select');tracker.setAttribute('aria-label','Indexer');protocol.onchange=()=>loadIndexerOptions(tracker,protocol.value);if(searchContext)protocol.value=searchContext.protocol;const profileChoice=el('select');profileChoice.setAttribute('aria-label','Quality profile');for(const profile of (await api('profiles')).items){const option=el('option',profile.document.name);option.value=profile.document.id;option.selected=profile.document.id===(searchContext?.profileId||'magazine-pdf');profileChoice.append(option);}form.append(label,input,protocol,tracker,profileChoice,button);await loadIndexerOptions(tracker,protocol.value);if(searchContext?.indexerId)tracker.value=String(searchContext.indexerId);if(searchContext)setTimeout(()=>{if(form.isConnected)form.requestSubmit();},0);root.append(form,el('p','Magazine-category results are checked against your catalogue and quality profile. Unknown issues and VIP listings require review. Matched releases use your configured download client. Torrents keep seeding until their seed goal is met; imports are verified copies only.','muted'));const results=el('div',undefined,'grid');root.append(results);
    form.onsubmit=async event=>{event.preventDefault();if(button.disabled)return;button.disabled=true;results.replaceChildren(el('p','Searching selected indexer…'));try{const data=await api('search',{method:'POST',body:JSON.stringify({query:input.value,profileId:profileChoice.value,...(searchContext&&input.value===searchContext.query?{issueId:searchContext.issueId}:{}),protocol:protocol.value,indexerId:tracker.value?(tracker.value==='all'?'all':Number(tracker.value)):null})});renderReleaseResults(results,data,{indexers:[...tracker.options].filter(o=>/^\d+$/.test(o.value)).map(o=>({id:Number(o.value),name:o.textContent})),renderActions:(item,node,updateItem)=>{if(item.eligible){const grab=el('button','Download / check upgrade');grab.onclick=async()=>{grab.disabled=true;try{const job=await api('grab',{method:'POST',body:JSON.stringify({resultId:item.id,upgrade:true})});grab.textContent=job.existing?'Existing acquisition retained; no upgrade submitted':job.state;}catch(error){grab.textContent=error.message;}finally{grab.disabled=false;}};node.append(grab);}else if(item.decision!=='rejected'){releaseReview(item,node,updateItem);if(item.protocol==='torrent'&&item.quality.eligible&&!item.quality.review&&item.quality.format==='pdf'){const inspect=el('button','Download for inspection');inspect.type='button';inspect.onclick=()=>{const warning=el('p','This queues an inspection torrent that keeps seeding until its seed goal is met. It will not enter the library until you verify its identity and use Library Import.');const confirm=el('button','Confirm inspection-only download');confirm.type='button';confirm.onclick=async()=>{confirm.disabled=true;try{const job=await api('grab-inspection',{method:'POST',body:JSON.stringify({resultId:item.id,confirmed:true})});warning.textContent=job.existing?'Existing acquisition retained.':'Inspection download '+job.state+'. Follow progress in Downloads.';}catch(error){warning.textContent=error.message;}finally{confirm.disabled=false;}};inspect.replaceWith(warning,confirm);};node.append(inspect);}}if(item.protocol==='torrent'&&!item.blocked&&item.releaseKind==='pack'){const pack=el('button','Review pack files');pack.type='button';pack.onclick=()=>openPackReview({api,resultId:item.id,onGrabbed:()=>navigate('queue')});node.append(pack);}if(!item.blocked&&Number.isSafeInteger(item.size)&&item.size>0){const block=el('button','Block release');block.onclick=()=>blockRelease(item,block.closest('tr')||node,updateItem);node.append(block);}}});}catch(error){results.replaceChildren(el('p',error.message));}finally{button.disabled=false;}};
  }else if(view==='acquisitions'){
    await renderAcquisitionHistory(root,api);
  }else if(view==='library'||view==='queue'){
    let items;
    if(view==='library'){
      const [library]=await Promise.all([api('library'),libraryScanControls(root)]);
      items=library.items;
    }else items=queueItems??(await api('jobs')).items;
    if(sequence!==renderSequence)return;
    if(view==='queue'){
      queueLifecycle.snapshot(items);
      items=items.filter(j=>isQueuedJob(j)||showReviewedPacks&&j.pack&&j.state==='pack-reviewed');
      const label=el('label',' Show reviewed packs for additional file imports'),toggle=el('input');
      toggle.type='checkbox';
      toggle.checked=showReviewedPacks;
      toggle.onchange=()=>{
        showReviewedPacks=toggle.checked;
        localStorage.setItem('magarr-show-reviewed-packs',String(showReviewedPacks));
        render();
      };
      label.prepend(toggle);
      root.append(label);
    }
    const grid=el('div',undefined,'grid');
    root.append(el('p',view==='library'?`${items.length} recorded files. Multiple sources may contain the same issue.`:
      'Torrent and Usenet jobs. For Direct, IRC or Telegram transfers, use the links under Queue. Original torrents keep seeding until their seed goal is met.','muted'),grid);
    for(const item of items){const node=card(item.title||item.issueId,`${item.protocol} · ${item.issueId||''}`);node.dataset.jobId=item.id;node.dataset.protocol=item.protocol;node.dataset.issue=item.issueId||'Unassigned';node.dataset.size=item.import?.size||item.inspection?.size||'';node.dataset.pages=item.import?.pages||item.inspection?.pages||'';node.prepend(el('span',item.state,'pill'));if(item.diagnostics)node.append(el('h3',item.diagnostics.title),el('p',item.diagnostics.action),el('p',item.diagnostics.retention,'muted'));else if(item.error)node.append(el('p',item.error+' · Attempts: '+item.attempts));if(view==='queue'||view==='acquisitions'){const history=el('button','Show history');history.onclick=async()=>{try{const data=await api('jobs/'+item.id+'/history');const list=el('div');for(const event of data.items)list.append(el('p',event.at+' · '+event.event,'muted'));history.replaceWith(list);}catch(error){$('message').textContent=error.message;}};node.append(history);if(item.diagnostics?.canRetry){const retry=el('button','Retry reconciliation');retry.onclick=async()=>{retry.disabled=true;try{await api('jobs/'+item.id+'/retry',{method:'POST'});await render();}catch(error){$('message').textContent=error.message;retry.disabled=false;}};node.append(retry);}}if(item.pack){node.append(el('p','Magazine pack: documents require explicit file-to-issue mapping before import.'));if(['pack-awaiting-review','pack-reviewed'].includes(item.state)){const review=el('button','Map pack files');review.type='button';review.onclick=()=>openPackImportDialog(item.id);node.append(review);}}if(item.inspectionOnly){node.append(el('p',item.inspectionResolution?'Inspection completed through manual import for '+item.inspectionResolution.issueId+'. The torrent and original are retained.':'Inspection only: no catalogue identity or library import assigned. Inspect the PDF, then use Manual import after verifying its metadata.','muted'));if(item.inspection)node.append(el('p',`${item.inspection.pages} pages · ${(item.inspection.size/1048576).toFixed(1)} MiB`),el('p',`SHA-256 ${item.inspection.sha256}`,'path'));}if(item.import){if(item.parentTorrentId){const packFiles=el('button','Review parent pack files');packFiles.type='button';packFiles.onclick=()=>openPackImportDialog(item.parentTorrentId);node.append(packFiles);}if(view==='library'){const organize=el('button','Reorganize copy');organize.type='button';organize.onclick=()=>openLibraryReorganize({api,jobId:item.id,onApplied:render});node.append(organize);}node.append(el('p',`${item.import.pages??'Unknown'} pages · ${(item.import.size/1048576).toFixed(1)} MiB`),el('p',item.import.destination,'path'),el('p',`SHA-256 ${item.import.sha256}`,'path'));}grid.append(node);}if(!items.length)grid.append(el('p',view==='queue'?'No active acquisitions. Completed torrents continue seeding.':'No downloads recorded yet.'));
  }else if(view==='history'){
    const {items}=await api('changes?limit=100');root.append(el('p','Latest 100 catalogue changes. Local corrections and publisher refreshes remain separate.','muted'));for(const item of items.reverse()){const node=card(`${item.action} · ${item.id}`,`${item.created_at} · Revision ${item.revision}`);node.append(el('p',`Source: ${item.evidence.provider}`));root.append(node);}
  }else if(view==='settings'){
    await buildSettings(root,settingsPage);
  }
  if(sequence!==renderSequence||view!==requested||!authenticated)return;const pageHost=el('section');pageHost.id='content';pageHost.setAttribute('aria-busy','true');pageHost.append(root);$('content').replaceWith(pageHost);pageHost.hidden=false;$('login').hidden=true;arrLayout();if(view==='settings'&&['media','clients','indexers','general'].includes(settingsPage))await editableSettings(settingsPage);if(sequence!==renderSequence||!authenticated)return;if(view==='settings'&&settingsPage==='clients'){await renderDownloadClientSettings(pageHost,api);if(sequence!==renderSequence||!authenticated)return;await renderPackSettings(pageHost,api);if(sequence!==renderSequence||!authenticated)return;await clientPathMappings();if(sequence!==renderSequence||!authenticated)return;const panel=card('Additional download clients','Configure and manage channel and direct transfers.');for(const [label,target] of [['Telegram channels and login','telegram'],['Direct / Mega downloads','direct'],['IRC downloads','irc']]){const button=el('button',label);button.onclick=()=>navigate(target);panel.append(button);}pageHost.append(panel);}if(view==='settings'&&settingsPage==='indexers')await renderSourcePolicy(pageHost,api,{onSaved:render});if(sequence!==renderSequence||!authenticated)return;if(view==='settings'&&settingsPage==='media')await renderRootFolders(pageHost,api);if(sequence!==renderSequence||!authenticated)return;if(view==='settings'&&settingsPage==='metadata')await renderMetadataSources(pageHost,api);if(sequence!==renderSequence||!authenticated)return;if(view==='settings'&&settingsPage==='formats')await customFormatSettings();if(sequence!==renderSequence||!authenticated)return;if(view==='settings'&&settingsPage==='tags')await tagSettings();if(sequence!==renderSequence||!authenticated)return;if(view==='settings'&&settingsPage==='connect')await connectSettings();if(sequence!==renderSequence||!authenticated)return;if(view==='settings'&&settingsPage==='lists')await importListSettings();if(sequence!==renderSequence||!authenticated)return;if(view==='settings'&&settingsPage==='monitoring')await rssSettings();if(sequence!==renderSequence||!authenticated)return;if(view==='settings'&&settingsPage==='profiles')await delayProfileControls();if(sequence!==renderSequence||!authenticated)return;if(sequence!==renderSequence)return;polishLayout();pageHost.setAttribute('aria-busy','false');if(view==='queue')void refreshDownloadProgress();
}catch(error){if(sequence!==renderSequence||view!==requested||!authenticated)return;$('message').textContent=error.message;$('content').replaceChildren(el('p',names[requested]+' could not be loaded. Use Refresh to try again.'));$('content').hidden=false;$('login').hidden=true;$('content').setAttribute('aria-busy','false');}}
$('login-form').onsubmit=async event=>{event.preventDefault();loginAttempted=true;const button=event.submitter,enteredToken=$('token').value.trim();$('token').value='';button.disabled=true;try{const response=await fetch(appBase+'/api/v1/session',{method:'POST',credentials:'same-origin',headers:{Authorization:'Bearer '+enteredToken,'Content-Type':'application/json'},body:'{}'});if(!response.ok)throw new Error(response.status===401?'The access token was not accepted.':'Sign-in failed. Try again.');authenticated=true;await render();}catch(error){clearSession();$('message').textContent=error.message;}finally{button.disabled=false;}};
$('refresh').onclick=render;$('lock').onclick=lock;$('cancel-edit').onclick=()=>$('edit').close();
$('edit-form').onsubmit=async event=>{event.preventDefault();const button=event.submitter;button.disabled=true;try{const precision=$('date-precision').value,date=$('cover-date').value.trim();const patterns={year:/^\d{4}$/,month:/^\d{4}-(0[1-9]|1[0-2])$/,day:/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/};if(patterns[precision]?!patterns[precision].test(date):!!date)throw new Error('The cover date must agree with its precision. Leave it empty for unknown, season and range.');if(precision==='day'&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)throw new Error('Enter a real calendar date.');const values={coverLabel:$('cover-label').value.trim(),number:$('issue-number').value.trim()||null,coverDate:date||null,datePrecision:precision,kind:$('issue-kind').value};const patch=Object.fromEntries(Object.entries(values).filter(([key,value])=>value!==editing.document[key]));if(!Object.keys(patch).length){$('edit-message').textContent='No values changed.';return;}await api(`issues/${editing.id}/overrides`,{method:'PATCH',body:JSON.stringify({expectedRevision:editing.revision,patch,provenance:{provider:'local-user',record:$('correction-evidence').value.trim(),retrievedAt:new Date().toISOString()}})});$('edit').close();await render();}catch(error){$('edit-message').textContent=error.message;}finally{button.disabled=false;}};










$('restore-source').onclick=async()=>{const button=$('restore-source');button.disabled=true;try{const note=$('correction-evidence').value.trim();if(note.length<10)throw new Error('Add an evidence note explaining why the source values should be restored.');const keys=['coverLabel','number','coverDate','datePrecision','kind'].filter(key=>Object.hasOwn(editing.overrides,key));await api('issues/'+editing.id+'/clear-overrides',{method:'POST',body:JSON.stringify({expectedRevision:editing.revision,keys,provenance:{provider:'local-user',record:note,retrievedAt:new Date().toISOString()}})});$('edit').close();await render();}catch(error){$('edit-message').textContent=error.message;}finally{button.disabled=false;}};

const settingsSections={
 media:'Media Management',profiles:'Profiles',quality:'Quality',formats:'Custom Formats',
 indexers:'Indexers',clients:'Download Clients',lists:'Import Lists',connect:'Connect',
 metadata:'Metadata',sources:'Sources',monitoring:'Monitoring',tags:'Tags',general:'General',ui:'UI'
};
Object.assign(names,{add:'Add New',irc:'IRC Downloads',reader:'Reader access',metadata:'Metadata',discover:'Discover',direct:'Direct Downloads',blocklist:'Blocklist',logs:'Logs',updates:'Updates',tasks:'Tasks',backups:'Backups',cutoff:'Cutoff Unmet',acquisitions:'History',publication:'Publication',magazines:'Magazines',calendar:'Calendar',system:'Status',queue:'Queue',backlog:'Missing',catalogue:'Issues',search:'Search Releases',manual:'Library Import',library:'Files',telegram:'Telegram',notifications:'Notifications'});
function navigate(next,section=''){
 if(next==='publication'&&selectedPublication)sessionStorage.setItem('magarr-publication',selectedPublication);
 view=next;
 settingsPage=section;
 $('heading').textContent=names[next]||next;
 const segment=next==='publication'?selectedPublication:section;
 location.hash=next+(segment?'/'+encodeURIComponent(segment):'');
 buildNavigation();
 render();
}
function isQueuedJob(job){
 return !['imported','inspected','reviewed','pack-reviewed'].includes(job?.state);
}
function queueStatus(items){
 const jobs=(Array.isArray(items)?items:[]).filter(isQueuedJob);
 return {count:jobs.length,errors:jobs.some(job=>job?.state==='failed'),warnings:jobs.some(job=>job?.state==='attention')};
}
function queueBadgeCount(items){
 return queueStatus(items).count;
}
function sidebarKind({errors=false,warnings=false}={}){
 if(errors) return 'danger';
 if(warnings) return 'warning';
 return 'info';
}
function healthBadge(report){
 const items=Array.isArray(report?.items)?report.items:[];
 const level=item=>item?.type||item?.severity;
 const errors=items.some(item=>level(item)==='error');
 const warnings=items.some(item=>level(item)==='warning');
 return {count:items.length,kind:sidebarKind({errors,warnings})};
}
const sidebarBadges={queue:{count:0,kind:'info'},health:{count:0,kind:'info'}};
let sidebarBadgePending=null,sidebarBadgeAgain=false;
function sidebarBadgeNode(key){
 const entry=sidebarBadges[key];
 if(!entry?.count) return null;
 const nouns={queue:['queue item','queue items'],wanted:['missing issue','missing issues'],health:['health issue','health issues']};
 const [singular,plural]=nouns[key];
 const badge=el('span',String(entry.count),'nav-badge '+entry.kind);
 badge.setAttribute('aria-label',entry.count===1?'1 '+singular:entry.count+' '+plural);
 return badge;
}
function applySidebarBadges(){
 const nav=document.querySelector('nav');
 if(!nav) return;
 for(const button of nav.querySelectorAll('button[data-nav-badge]')){
  const next=sidebarBadgeNode(button.dataset.navBadge);
  const existing=button.querySelector('.nav-badge');
  if(!next){existing?.remove();continue;}
  if(existing) existing.replaceWith(next);else button.append(next);
 }
}
async function refreshSidebarBadges(){
 if(!authenticated) return;
 if(sidebarBadgePending){sidebarBadgeAgain=true;return sidebarBadgePending;}
 sidebarBadgePending=(async()=>{
  try{
   do{
    sidebarBadgeAgain=false;
    const [jobs,health]=await Promise.allSettled([api('jobs'),api('health')]);
    if(!authenticated) return;
    if(jobs.status==='fulfilled'){const status=queueStatus(jobs.value?.items);sidebarBadges.queue={count:status.count,kind:sidebarKind(status)};}
    if(health.status==='fulfilled') sidebarBadges.health=healthBadge(health.value);
    applySidebarBadges();
   }while(sidebarBadgeAgain&&authenticated);
  }finally{sidebarBadgePending=null;}
 })();
 return sidebarBadgePending;
}
function buildNavigation(){
 // Radarr PageSidebar LINKS. Movie nouns are magazines. Magazine-only children stay.
 const nav=document.querySelector('nav');nav.replaceChildren();
 const svg=markup=>`<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${markup}</svg>`;
 const icons={magazines:svg('<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 0-3 3z"/><path d="M5 4v16"/>'),calendar:svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),activity:svg('<path d="M3 12h4l2-6 4 12 2-6h6"/>'),wanted:svg('<path d="M12 3l8 3v6c0 4.5-3.2 7.2-8 9-4.8-1.8-8-4.5-8-9V6z"/>'),settings:svg('<circle cx="12" cy="12" r="3"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.8 5.8l1.6 1.6M16.6 16.6l1.6 1.6M18.2 5.8l-1.6 1.6M7.4 16.6l-1.6 1.6"/>'),system:svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>')};
 const links=[
  {title:'Magazines',to:'magazines',icon:icons.magazines,children:[
    {title:'Add New',to:'add'},
    {title:'Library Import',to:'manual'},
    {title:'Discover',to:'discover'},
    {title:'Issues',to:'catalogue'},
    {title:'Metadata',to:'metadata'},
    {title:'Search Releases',to:'search'},
    {title:'Files',to:'library'}
  ]},
  {title:'Calendar',to:'calendar',icon:icons.calendar},
  {title:'Activity',to:'queue',icon:icons.activity,children:[
    {title:'Queue',to:'queue',badge:'queue'},
    {title:'History',to:'acquisitions'},
    {title:'Blocklist',to:'blocklist'},
    {title:'Direct Downloads',to:'direct'},
    {title:'IRC Downloads',to:'irc'},
    {title:'Telegram',to:'telegram'},
    {title:'Notifications',to:'notifications'},
    {title:'Metadata History',to:'history'}
  ]},
  {title:'Wanted',to:'backlog',icon:icons.wanted,children:[
    {title:'Missing',to:'backlog'},
    {title:'Cutoff Unmet',to:'cutoff'}
  ]},
  {title:'Settings',to:'settings',icon:icons.settings,children:Object.entries(settingsSections).map(([section,title])=>({title,to:'settings',section}))},
  {title:'System',to:'system',icon:icons.system,children:[
    {title:'Status',to:'system',badge:'health'},
    {title:'Tasks',to:'tasks'},
    {title:'Backup',to:'backups'},
    {title:'Updates',to:'updates'},
    {title:'Events',to:'logs'}
  ]}
 ];
 const groups={magazines:['magazines','add','publication','catalogue','search','library','manual','metadata','discover'],calendar:['calendar'],queue:['queue','acquisitions','blocklist','direct','irc','telegram','notifications','history'],backlog:['backlog','cutoff'],settings:['settings'],system:['system','tasks','backups','updates','logs']};
 let activeParent='magazines';
 for(const [key,views] of Object.entries(groups)) if(views.includes(view)) activeParent=key;
 const samePage=(link)=>link.to==='settings'?view==='settings'&&settingsPage===(link.section||''):view===link.to;
 const appendItem=(link,child)=>{
  const b=el('button',undefined,child?'nav-sub':'nav-main');b.type='button';
  if(link.icon){const mark=el('span',undefined,'nav-icon');mark.innerHTML=link.icon;b.append(mark);}
  b.append(document.createTextNode(link.title));
  const parentOpen=!child&&activeParent===link.to;
  const selected=samePage(link)&&(child||!link.children?.some(samePage));
  b.classList.toggle('active',selected);
  b.classList.toggle('active-parent',parentOpen);
  b.setAttribute('aria-current',selected?'page':'false');
  let badgeKey='';
  if(child) badgeKey=link.badge||'';
  else if(parentOpen) badgeKey=link.badge||'';
  else badgeKey=link.badge||link.children?.find(childLink=>childLink.badge)?.badge||'';
  if(badgeKey){b.dataset.navBadge=badgeKey;const badge=sidebarBadgeNode(badgeKey);if(badge)b.append(badge);}
  b.onclick=()=>navigate(link.to,link.section||'');
  nav.append(b);
 };
 for(const link of links){
  appendItem(link,false);
  if(link.children&&activeParent===link.to) for(const child of link.children) appendItem(child,true);
 }
}
async function tagSettings(){
 const pageHost=$('content'),pageSequence=renderSequence;
 const [record,publications]=await Promise.all([api('tags'),api('publications')]);
 const panel=card('Tags','Organize publications and filter the magazine library. Removing a tag keeps its publications and files.'),list=el('div'),add=el('button','Add tag'),message=el('p');message.setAttribute('role','status');
 function editor(tag){
  const dialog=el('dialog',undefined,'bulk-editor'),form=el('form'),label=el('input');label.value=tag?.label||'';label.required=true;label.maxLength=50;const name=el('label','Tag name');name.append(label);form.append(name);
  const selection=el('fieldset');selection.append(el('legend','Publications'));const boxes=[];
  for(const publication of publications.items){const checkbox=el('input');checkbox.type='checkbox';checkbox.checked=tag?.publicationIds.includes(publication.id)||false;boxes.push([publication.id,checkbox]);const row=el('label',publication.document.title);row.prepend(checkbox);selection.append(row);}
  const save=el('button','Save','primary'),cancel=el('button','Cancel'),error=el('p');save.type='submit';cancel.type='button';cancel.onclick=()=>dialog.close();error.setAttribute('role','status');form.append(selection,save,cancel,error);dialog.append(el('h2',tag?'Edit tag':'Add tag'),form);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
  form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{const item={id:tag?.id||'tag-'+crypto.randomUUID(),label:label.value,publicationIds:boxes.filter(([,box])=>box.checked).map(([id])=>id)};await api('tags',{method:'PUT',body:JSON.stringify({expectedRevision:record.revision,items:[...record.items.filter(t=>t.id!==item.id),item]})});dialog.close();await render();}catch(e){error.textContent=e.message;save.disabled=false;}};
 }
 for(const tag of record.items){const row=card(tag.label,tag.publicationIds.length+' publications'),edit=el('button','Edit'),remove=el('button','Remove tag');edit.onclick=()=>editor(tag);remove.onclick=()=>{const dialog=el('dialog'),confirm=el('button','Remove tag'),cancel=el('button','Cancel');dialog.append(el('h2','Remove '+tag.label+'?'),el('p','Only the tag and its assignments will be removed. Publications and files remain.'),confirm,cancel);cancel.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();confirm.onclick=async()=>{confirm.disabled=true;try{await api('tags',{method:'PUT',body:JSON.stringify({expectedRevision:record.revision,items:record.items.filter(t=>t.id!==tag.id)})});dialog.close();await render();}catch(e){message.textContent=e.message;dialog.close();}};document.body.append(dialog);dialog.showModal();};row.append(edit,remove);list.append(row);}
 if(!record.items.length)list.append(el('p','No tags yet. Add a tag to organize publications.'));add.onclick=()=>editor();panel.append(list,add,message);pageHost.append(panel);
}
async function connectSettings(){if(view==='settings'&&settingsPage==='connect')await renderConnectSettings($('content'),api);}
async function importListSettings(){if(view==='settings'&&settingsPage==='lists')await renderImportListSettings($('content'),api,{onSaved:render});}
async function rssSettings(){
 const pageHost=$('content'),pageSequence=renderSequence;
 const settings=await api('rss');if(view!=='settings'||settingsPage!=='monitoring')return;
 const panel=card('RSS Sync','Check recent releases for enabled issue monitors. Each monitor keeps its source and quality profile. Up to five eligible downloads are submitted per source group; existing jobs and completed cutoffs are skipped.'),form=el('form'),enabled=el('input'),interval=el('input'),save=el('button','Save RSS settings','primary'),sync=el('button','Sync now'),status=el('p');enabled.type='checkbox';enabled.checked=settings.enabled;interval.type='number';interval.min=15;interval.max=1440;interval.required=true;interval.value=settings.intervalMinutes;
 for(const [text,input]of [['Enable RSS Sync',enabled],['Interval (minutes)',interval]]){const label=el('label',text);label.append(input);form.append(label);}sync.type='button';sync.disabled=!settings.enabled;status.textContent='Status: '+settings.status+(settings.lastRunAt?' · Last sync: '+displayTime(settings.lastRunAt):'')+(settings.lastResults!==undefined?' · '+settings.lastResults+' results; '+settings.lastSubmitted+' submitted':'');form.append(save,sync,status);panel.append(form);pageHost.append(panel);
 form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{await api('rss',{method:'PUT',body:JSON.stringify({enabled:enabled.checked,intervalMinutes:Number(interval.value),expectedRevision:settings.revision})});await render();}catch(error){status.textContent=error.message;save.disabled=false;}};sync.onclick=async()=>{sync.disabled=true;try{await api('rss',{method:'POST',body:'{}'});status.textContent='RSS sync queued for the next worker cycle.';}catch(error){status.textContent=error.message;}finally{sync.disabled=false;}};
}
async function buildSettings(root,section){
 // Do not build a hidden form (or fetch indexer inventories) for every issue on unrelated pages.
 if(section==='media')root.append(namingPanel());
 if(section==='indexers')root.append(connectionPanel());
 if(section==='metadata')root.append(catalogueImportPanel(),publisherPanel());
 if(section==='general'){
  const status=await api('status');
  const node=card('Import policy','Applies to imports, upgrades, duplicates and failed downloads.');
  node.append(el('p','Torrent retention: '+status.torrentRetention),
    el('p','Original files are never moved or deleted. Library imports use separate verified copies.'));
  root.append(node);
 }
 if(['profiles','quality'].includes(section)){
  for(const profile of (await api('profiles')).items)root.append(profileEditor(profile));
 }
 if(section!=='monitoring')return;
 const [profiles,monitors,publications,editions,parents]=await Promise.all(
  ['profiles','monitors','publications','editions','publication-monitors'].map(apiGet));
 const titles=new Map(publications.items.map(p=>[p.id,p.document]));
 const byEdition=new Map(parents.items.map(p=>[p.editionId,p]));
 function summary(record,publication){
  const node=card(record.title||record.issueId,record.status||(record.enabled?'Enabled':'Disabled'));
  node.classList.add('monitor-card');
  const edit=el('button','Edit monitoring');
  edit.onclick=()=>{
   const dialog=el('dialog'),close=el('button','Close'),before=record.revision;
   dialog.append(monitorEditor(record,profiles.items,publication),close);
   close.onclick=()=>dialog.close();
   dialog.onclose=()=>{
    dialog.remove();
    if(node.isConnected&&record.revision!==before)render();
   };
   document.body.append(dialog);
   dialog.showModal();
   polishLayout();
  };
  node.append(edit);
  root.append(node);
 }
 root.append(el('h2','Publication monitors'));
 for(const edition of editions.items){
  const pub=titles.get(edition.document.publicationId);
  summary({editionId:edition.id,enabled:false,mode:'future',query:(pub?.aliases?.[0]||pub?.title||'').slice(0,100),
   profileId:'magazine-pdf',intervalMinutes:360,protocol:'torrent',...byEdition.get(edition.id),
   title:(pub?.title||'Publication')+' · '+edition.document.label},true);
 }
 root.append(el('h2','Issue monitors'));
 for(const monitor of monitors.items)summary(monitor,false);
 if(!monitors.items.length)root.append(el('p','Enable an issue from the catalogue to configure its monitor here.'));
}

async function magazineHome(root){
 const [p,e,i,j,tags]=await Promise.all(['publications','editions','issues','library','tags'].map(apiGet));
 const savedView=libraryViewPreferences(localStorage);const bar=el('div',undefined,'arr-toolbar'),filter=el('input');filter.type='search';filter.placeholder='Filter magazines';filter.setAttribute('aria-label','Filter magazines');filter.value=magazineFilter;const mode=el('select');mode.setAttribute('aria-label','View');for(const title of ['Posters','Table'])mode.append(el('option',title));const sort=el('select');sort.setAttribute('aria-label','Sort');for(const title of ['Title','Issue count'])sort.append(el('option',title));const tagFilter=el('select');tagFilter.setAttribute('aria-label','Filter by tag');const allTags=el('option','All tags');allTags.value='';tagFilter.append(allTags);for(const tag of tags.items){const option=el('option',tag.label);option.value=tag.id;tagFilter.append(option);}mode.value=savedView.mode;sort.value=savedView.sort;tagFilter.value=tags.items.some(t=>t.id===savedView.tagId)?savedView.tagId:'';const direction=el('button',savedView.descending?'Descending':'Ascending');direction.type='button';direction.setAttribute('aria-label','Sort direction');let descending=savedView.descending;bar.append(filter,mode,sort,direction,tagFilter);root.append(bar);
 const edit=el('button','Edit Magazines');edit.onclick=()=>bulkMagazineEditor(p.items,e.items);const add=el('button','Add New');add.onclick=()=>navigate('add');bar.prepend(add,edit);
 const grid=el('div',undefined,'publication-grid');const posterSelection=bindPosterSelect(grid,{onEdit:ids=>{const chosen=new Set(ids);bulkMagazineEditor(p.items.filter(item=>chosen.has(item.id)),e.items.filter(item=>chosen.has(item.document.publicationId)));}});root.append(posterSelection.bar,grid);
 const coverage=new Map(p.items.map(pub=>[pub.id,{owned:0,total:0}]));
 const editionOwners=new Map(e.items.map(edition=>[edition.id,edition.document.publicationId]));
 const imported=new Set(j.items.filter(job=>job.import?.sha256).map(job=>job.issueId));
 for(const issue of i.items){
  const counts=coverage.get(editionOwners.get(issue.document.editionId));
  if(counts){counts.total++;if(imported.has(issue.id))counts.owned++;}
 }
 const tagsById=new Map(tags.items.map(t=>[t.id,new Set(t.publicationIds)]));
 const draw=()=>{
  const asTable=mode.value==='Table',tagged=tagsById.get(tagFilter.value);
  const pubs=searchMagazines(p.items,filter.value).filter(pub=>!tagged||tagged.has(pub.id));
  if(sort.value==='Issue count')pubs.sort((a,b)=>coverage.get(a.id).total-coverage.get(b.id).total);
  else if(filter.value.trim())pubs.sort((a,b)=>a.document.title.localeCompare(b.document.title));
  if(descending)pubs.reverse();
  grid.replaceChildren();
  grid.className=asTable?'publication-list':'publication-grid';
  const rows=document.createDocumentFragment();
  for(const pub of pubs){
   const {owned,total}=coverage.get(pub.id),title=pub.document.title;
   const meter=el('progress'),summary=el('span',owned+' / '+total+' issues in library');
   meter.max=Math.max(1,total);
   meter.value=owned;
   meter.setAttribute('aria-label',title+' library coverage');
   const open=()=>{selectedPublication=pub.id;navigate('publication');};
   if(asTable){
    const row=el('tr'),details=el('button','Details'),cell=el('td'),action=el('td');
    details.onclick=open;
    cell.append(summary,meter);
    action.append(details);
    row.append(el('td',title),cell,action);
    rows.append(row);
   }else{
    const tile=el('article',undefined,'publication-tile'),button=el('button',undefined,'publication-open');
    tile.dataset.publicationId=pub.id;
    tile.dataset.title=title;
    button.type='button';
    button.onclick=open;
    const poster=el('span',undefined,'publication-poster'),cover=el('img');
    cover.src=appBase+'/api/v1/covers/'+encodeURIComponent(pub.id);
    cover.alt='';
    cover.loading='lazy';
    cover.onerror=()=>cover.remove();
    poster.setAttribute('aria-hidden','true');
    poster.append(cover,el('strong',title));
    button.append(poster,el('strong',title),summary,meter);
    tile.append(button);
    rows.append(tile);
   }
  }
  if(!pubs.length){
   const empty=el('div',undefined,'empty-library');
   empty.append(el('h2',p.items.length?'No magazines match your filter':'Your magazine library is empty'),
    el('p',p.items.length?'Try another title or clear your tag filter.':'Use Add New to find a title and choose which issues to monitor.'));
   const action=el('button',p.items.length?'Clear filters':'Add a magazine','primary');
   action.onclick=()=>{if(!p.items.length)return navigate('add');magazineFilter=filter.value=tagFilter.value='';saveView();};
   empty.append(action);
   grid.append(empty);
  }else if(asTable){
   const table=el('table',undefined,'arr-table'),thead=el('thead'),head=el('tr'),tbody=el('tbody');
   for(const name of ['Title','Library coverage','Actions'])head.append(el('th',name));
   thead.append(head);
   tbody.append(rows);
   table.append(thead,tbody);
   grid.append(table);
   enhanceTable(table);
  }else grid.append(rows);
  posterSelection.refresh();
 };
 edit.disabled=!e.items.length;
 filter.oninput=()=>{magazineFilter=filter.value;draw();};const saveView=()=>{saveLibraryViewPreferences(localStorage,{mode:mode.value,sort:sort.value,tagId:tagFilter.value,descending});draw();};mode.onchange=sort.onchange=tagFilter.onchange=saveView;direction.onclick=()=>{descending=!descending;direction.textContent=descending?'Descending':'Ascending';saveView();};draw();root.append(el('p',`${p.items.length} magazines · ${e.items.length} editions · ${i.items.length} issues`,'muted'));
}
const apiGet=route=>api(route);
async function magazineCalendar(root){
 const [issues,editions,pubs,library,monitors,parents,cutoffs,jobs]=await Promise.all(['issues','editions','publications','library','monitors','publication-monitors','cutoff-unmet','jobs'].map(apiGet));let options=calendarOptions();const cutoffIds=new Set(cutoffs.items.map(i=>i.issueId));const downloadingIds=new Set((jobs.items||[]).filter(job=>isQueuedJob(job)&&job.issueId).map(job=>job.issueId));
 const localToday=()=>{
  const now=new Date();
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
 };
 const input=el('input');
 const bar=el('div',undefined,'arr-toolbar'),previous=el('button','Previous month'),today=el('button','This month'),next=el('button','Next month'),mode=el('select'),filter=el('select');mode.setAttribute('aria-label','Calendar view');filter.setAttribute('aria-label','Calendar filter');
 for(const text of ['Month','Week','Day','Agenda'])mode.append(el('option',text));
 for(const text of ['All','Monitored','Missing','Downloaded'])filter.append(el('option',text));
 const saved=localStorage.getItem('magarr-calendar-view');
 mode.value=['Month','Week','Day','Agenda'].includes(saved)?saved:'Month';
 let anchor=localToday();
 const configureDate=()=>{
  const short=['Week','Day'].includes(mode.value);
  input.type=short?'date':'month';
  input.value=short?anchor:anchor.slice(0,7);
  previous.textContent='Previous '+(short?mode.value.toLowerCase():'month');
  next.textContent='Next '+(short?mode.value.toLowerCase():'month');
  today.textContent=short?'Today':'This month';
  input.setAttribute('aria-label',short?'Cover date':'Cover month');
 };
 configureDate();
 const basis=el('select');basis.setAttribute('aria-label','Calendar date source');for(const [value,title]of [['cover','Cover dates'],['release','Release dates']]){const option=el('option',title);option.value=value;basis.append(option);}basis.value=localStorage.getItem('magarr-calendar-basis')==='release'?'release':'cover';
 bar.append(previous,today,input,next,mode,filter,basis);root.append(bar,el('p','Cover dates retain their recorded precision. Release dates show confirmed or explicitly estimated dates only; unknown release dates are excluded.','muted'));const list=el('div');root.append(list);
 const parentById=new Map(parents.items.map(p=>[p.editionId,p]));
 const byTitle=new Map(pubs.items.map(p=>[p.id,p]));
 const publicationByEdition=new Map(editions.items.map(e=>[e.id,byTitle.get(e.document.publicationId)]));
 const owned=new Set(library.items.filter(j=>j.import?.sha256).map(j=>j.issueId));
 const monitored=new Set(monitors.items.filter(m=>isIssueMonitored(m,parentById.get(m.parentEditionId))).map(m=>m.issueId));
 const label=issue=>{const pub=publicationByEdition.get(issue.document.editionId);return {pub,title:(pub?.document.title||'Magazine')+' · '+issue.document.coverLabel};};
 const entry=issue=>{const {pub,title}=label(issue),presentation=calendarEntryPresentation({owned:owned.has(issue.id),downloading:downloadingIds.has(issue.id),monitored:monitored.has(issue.id),available:issueIsAvailable(issue,localToday()),kind:issue.document.kind,cutoffUnmet:cutoffIds.has(issue.id)},options),button=el('button',presentation.showDetails?title:pub?.document.title||'Magazine',presentation.className);if(presentation.showCover&&pub){const image=el('img');image.src=appBase+'/api/v1/covers/'+encodeURIComponent(pub.id);image.alt=pub.document.title+' cover';image.loading='lazy';image.onerror=()=>image.remove();button.prepend(image);}for(const marker of presentation.markers)button.append(el('small',' · '+marker));if(basis.value==='release')button.append(el('small',issue.document.releaseDateStatus==='estimated'?' · Estimated release':' · Confirmed release'));button.title=title+' · '+presentation.statusLabel;button.onclick=()=>{if(pub){selectedPublication=pub.id;navigate('publication');}};return button;};
 const draw=()=>{list.replaceChildren();if(!input.value)return;const selected=calendarIssues(issues.items,basis.value).filter(i=>options.showUnmonitored||monitored.has(i.id)).filter(i=>filter.value==='All'||filter.value==='Monitored'&&monitored.has(i.id)||filter.value==='Missing'&&!owned.has(i.id)||filter.value==='Downloaded'&&owned.has(i.id)),model=['Week','Day'].includes(mode.value)?calendarPeriod(selected,input.value,mode.value,displayPreferences().weekStart):calendarMonth(selected,input.value,displayPreferences().weekStart);
  if(['Month','Week'].includes(mode.value)){
   const grid=el('div',undefined,'calendar-month'),prefs=displayPreferences(),current=localToday();
   for(const day of (mode.value==='Week'?model.cells.map(cell=>calendarColumnHeader(cell.date,prefs)):weekDays(prefs.weekStart)))grid.append(el('div',day,'calendar-weekday'));
   for(const cell of model.cells){
    const day=el('section',undefined,'calendar-day'+(cell.inMonth?'':' outside-month'));
    day.setAttribute('aria-label',cell.date);
    if(cell.date===current)day.setAttribute('aria-current','date');
    const time=el('time',String(cell.day));
    time.dateTime=cell.date;
    if(cell.issues.length||cell.date===current)time.dataset.label=formatLongDate(cell.date,prefs);
    day.append(time);
    for(const issue of cell.issues)day.append(entry(issue));
    grid.append(day);
   }
   list.append(grid);
  }
  else{
   const agenda=el('div',undefined,'calendar-list');
   if(mode.value==='Agenda')model.cells=model.cells.filter(cell=>cell.inMonth);
   for(const cell of model.cells.filter(c=>mode.value==='Day'||c.issues.length)){
    const row=el('section');
    row.append(el('h3',formatLongDate(cell.date,displayPreferences())));
    for(const issue of cell.issues)row.append(entry(issue));
    agenda.append(row);
   }
   list.append(agenda);
  }
  if(model.monthly.length){
   const monthly=el('section',undefined,'calendar-monthly');
   monthly.append(el('h2','Month-dated issues'));
   for(const issue of model.monthly)monthly.append(entry(issue));
   list.append(monthly);
  }
  if(!model.monthly.length&&!model.cells.some(c=>c.issues.length))list.prepend(el('p','No catalogued issues match this period and filter.'));
 };
 const exportCalendar=el('a','Export calendar');
 exportCalendar.download='magarr-calendar.ics';
 const setExport=()=>{exportCalendar.href=appBase+'/api/v1/calendar.ics?basis='+basis.value+'&includeUnmonitored='+options.showUnmonitored;};
 renderCalendarOptions(bar,{onChange:value=>{options=value;setExport();draw();}});
 setExport();
 bar.append(exportCalendar);
 root.append(el('p','Calendar export includes verified exact dates only. Month-only and estimated dates are omitted. External subscriptions require an authenticated client; credentials are never embedded in the URL.','muted'));
 input.onchange=()=>{if(input.value)anchor=input.type==='month'?input.value+'-01':input.value;draw();};
 filter.onchange=draw;
 basis.onchange=()=>{localStorage.setItem('magarr-calendar-basis',basis.value);setExport();draw();};
 mode.onchange=()=>{localStorage.setItem('magarr-calendar-view',mode.value);configureDate();draw();};
 const shift=delta=>{
  const date=new Date(anchor+'T12:00:00Z');
  if(['Week','Day'].includes(mode.value))date.setUTCDate(date.getUTCDate()+delta*(mode.value==='Week'?7:1));
  else{date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()+delta);}
  anchor=date.toISOString().slice(0,10);
  configureDate();
  draw();
 };
 previous.onclick=()=>shift(-1);
 next.onclick=()=>shift(1);
 today.onclick=()=>{anchor=localToday();configureDate();draw();};
 draw();
}

function compactRows(grid){
 const cards=[...grid.children].filter(n=>n.matches('article.card'));if(!cards.length)return;
 const table=el('table',undefined,'arr-table'),head=el('thead'),hr=el('tr');const fileTable=['queue','acquisitions','library'].includes(view);for(const name of view==='queue'?['Status','Release','Protocol','Issue','Size','Client','Progress','Speed','Time left','Client state','Details','Actions']:fileTable?['Status','Release / File','Protocol','Issue','Size','Pages','Details','Actions']:view==='catalogue'?['Publication','Cover label','Edition / Number','Actions']:['notifications','history'].includes(view)?['Status','Event','Time / Revision','Actions']:['Status','Title','Information','Actions'])hr.append(el('th',name));head.append(hr);const body=el('tbody');table.append(head,body);
 for(const card of cards){const row=el('tr'),status=el('td'),title=el('td'),info=el('td'),actions=el('td');const badge=card.querySelector('.pill'),heading=card.querySelector('h2'),subtitle=card.querySelector('p');if(badge)status.append(badge);if(heading)title.append(heading);if(subtitle)info.append(subtitle);for(const button of [...card.children].filter(n=>n.tagName==='BUTTON'))actions.append(button);if(card.childElementCount){const details=el('details'),summary=el('summary','Details');details.append(summary,...card.childNodes);info.append(details);}if(view==='queue'){row.dataset.downloadJob=card.dataset.jobId;row.append(status,title,el('td',card.dataset.protocol||'—'),el('td',card.dataset.issue||'—'),el('td',card.dataset.size?(Number(card.dataset.size)/1048576).toFixed(1)+' MiB':'—'));for(const field of ['client','progress','speed','eta','state']){const cell=el('td','Loading…');cell.dataset.transferField=field;row.append(cell);}row.append(info,actions);}else if(fileTable){row.append(status,title,el('td',card.dataset.protocol||'—'),el('td',card.dataset.issue||'—'),el('td',card.dataset.size?(Number(card.dataset.size)/1048576).toFixed(1)+' MiB':'—'),el('td',card.dataset.pages||'—'),info,actions);}else row.append(status,title,info,actions);body.append(row);card.remove();}grid.append(table);enhanceTable(table);
}
function arrLayout(){
 document.body.dataset.view=view;buildNavigation();if(['notifications','history'].includes(view))compactRows($('content'));$('heading').textContent=view==='settings'&&settingsPage?settingsSections[settingsPage]:names[view];
 document.title=$('heading').textContent+' · '+instanceName;
 if(view==='settings'){
  const content=$('content'),children=[...content.children];
  if(!settingsPage){content.replaceChildren();const grid=el('div',undefined,'settings-index');for(const [key,title] of Object.entries(settingsSections)){const b=el('button',undefined,'settings-tile');b.append(el('h2',title),el('p',({media:'Naming, file management settings and root folders',profiles:'Document preferences and upgrade cutoffs',quality:'PDF eligibility and size limits',formats:'Custom Formats and Settings',indexers:'Indexers and indexer options',clients:'Download clients, download handling and remote path mappings',sources:'Discovery and direct-download providers',metadata:'Catalogue import and publisher sources',monitoring:'Publication and issue monitoring',general:'Security and retention',ui:'Appearance and display',tags:'Organize and filter publications',connect:'Webhook notifications and delivery history',lists:'Scheduled magazine catalogue lists and exclusions'})[key]));b.onclick=()=>navigate('settings',key);grid.append(b);}content.append(grid);return;}
  if(settingsPage==='sources'){content.replaceChildren();const panel=card('Sources','Provider preferences and credentials are managed in the web interface.');for(const [title,target]of [['Discovery providers','discover'],['Direct download providers','direct'],['IRC transfer settings','irc'],['OPDS reader access','reader']]){const button=el('button',title);button.onclick=()=>navigate(target);panel.append(button);}const metadataLink=el('button','Magazine metadata sources');metadataLink.onclick=()=>navigate('settings','metadata');panel.append(metadataLink);content.append(panel);return;}
  if(settingsPage==='metadata'){const button=el('button','Review metadata sources and locked fields');button.onclick=()=>navigate('metadata');content.prepend(button);}
  if(['profiles','quality'].includes(settingsPage))for(const child of children){
 if(settingsPage==='quality'){child.querySelector('h2').textContent+=' — Size limits';for(const input of child.querySelectorAll('input')){if(input.id.endsWith('-minMiB')||input.id.endsWith('-maxMiB'))continue;input.hidden=true;const label=input.id?child.querySelector('label[for="'+input.id+'"]'):null;if(label)label.hidden=true;else if(input.closest('label'))input.closest('label').hidden=true;}for(const fieldset of child.querySelectorAll('fieldset'))fieldset.hidden=true;}
 else{const form=child.querySelector('form'),dialog=el('dialog'),close=el('button','Close'),edit=el('button','Edit profile');close.type='button';dialog.append(el('h2',child.querySelector('h2').textContent),form,close);close.onclick=()=>dialog.close();dialog.addEventListener('close',()=>dialog.remove());edit.onclick=()=>{document.body.append(dialog);dialog.showModal();polishLayout();};child.append(el('p','PDF · document preferences · upgrade cutoff'),edit);}
 }
 if(settingsPage==='ui'){const panel=card('Style','Display preferences apply to this browser.'),select=el('select');select.setAttribute('aria-label','Theme');for(const theme of ['Dark','Light']){const o=el('option',theme);o.selected=(localStorage.getItem('magarr-theme')||'Dark')===theme;select.append(o);}select.onchange=()=>{localStorage.setItem('magarr-theme',select.value);document.body.classList.toggle('light',select.value==='Light');};panel.append(select);const density=el('select');density.setAttribute('aria-label','Table density');for(const label of ['Compact','Comfortable']){const option=el('option',label);option.selected=label===(localStorage.getItem('magarr-density')||'Compact');density.append(option);}density.onchange=()=>{localStorage.setItem('magarr-density',density.value);polishLayout();};const rows=el('select');rows.setAttribute('aria-label','Default rows per page');for(const n of [25,50,100]){const o=el('option',String(n));o.selected=String(n)===(localStorage.getItem('magarr-page-size')||'25');rows.append(o);}rows.onchange=()=>localStorage.setItem('magarr-page-size',rows.value);panel.append(el('label','Table density'),density,el('label','Default rows per page'),rows);addDisplayPreferences(panel);content.append(panel);}
 }
 if(['catalogue','backlog','cutoff','library','queue','acquisitions','search'].includes(view))document.querySelectorAll('#content .grid').forEach(grid=>{grid.classList.add('arr-rows');compactRows(grid);});
}
document.body.classList.toggle('light',localStorage.getItem('magarr-theme')==='Light');
const topbar=el('header',undefined,'topbar');topbar.setAttribute('aria-label','Application');const menu=el('button','☰','sidebar-toggle');menu.type='button';menu.setAttribute('aria-label','Menu');const logo=el('a',undefined,'top-logo');const logoImage=el('img');logoImage.src=appBase+'/magarr-icon.png';logoImage.alt='';logoImage.width=32;logoImage.height=32;const brandName=el('span',instanceName,'brand-name');logo.append(logoImage,brandName);logo.title=instanceName;logo.href='#magazines';logo.onclick=e=>{e.preventDefault();navigate('magazines');};const globalSearch=el('input');globalSearch.type='search';globalSearch.placeholder='Search magazines';globalSearch.setAttribute('aria-label','Global magazine search');const searchBox=el('div',undefined,'global-magazine-search'),suggestions=el('div',undefined,'magazine-search-results');suggestions.id='magazine-search-results';searchBox.append(globalSearch,suggestions);const globalMagazineSearch=attachMagazineSearch({input:globalSearch,popup:suggestions,isAuthenticated:()=>authenticated,load:async (query,preview)=>{
 const local=(await api('publications')).items;
 preview(local);
 let result;try{const responses=await Promise.allSettled([api('publication-discovery?query='+encodeURIComponent(query)),api('metadata-sources/identity?query='+encodeURIComponent(query))]);if(responses.every(r=>r.status==='rejected'))throw Error('Title sources unavailable');result=responses[0].status==='fulfilled'?responses[0].value:{items:[],partialFailure:true};if(responses[1].status==='fulfilled'){const seen=new Set(result.items.map(item=>normalizeMagazineName(item.title)));result={...result,items:[...result.items,...responses[1].value.items.filter(item=>!seen.has(normalizeMagazineName(item.title))).map(item=>({id:item.id,title:item.title,source:'Wikidata',sourceUrl:item.sourceUrl,aliases:item.aliases||[],coverage:'Identity candidate; review edition and source before adding.'}))]};}else result.partialFailure=true;}catch(error){if(!authenticated)throw error;return {items:local,warnings:['External title search is unavailable; showing library matches only.']};}const existing=new Set(local.flatMap(record=>[record.document.title,...(record.document.aliases||[])].map(normalizeMagazineName)));return {items:[...local,...result.items.filter(item=>!existing.has(normalizeMagazineName(item.title))).map(item=>({...item,discovery:true,candidate:item,document:{title:item.title,aliases:item.aliases||[]}}))],warnings:result.partialFailure?['Some magazine sources did not respond; results may be incomplete.']:[]};},select:record=>{const plan=guidedAddPlan(record);if(plan.action==='guided-add')openMagazineAdd({api,candidate:plan.candidate,query:globalSearch.value||plan.candidate.title,onAdded:result=>{selectedPublication=result.publicationId;navigate('publication');}});else if(plan.action==='open'){selectedPublication=plan.publicationId;navigate('publication');}}});const topTools=el('div',undefined,'top-tools');mountHeaderMenu(topTools);topbar.append(menu,logo,searchBox,topTools);document.body.prepend(topbar);buildNavigation();$('heading').textContent=names[view];
const mobile=matchMedia('(max-width:768px)');
function mountHeaderMenu(host){
 const menu=el('div',undefined,'header-actions');
 const button=el('button',undefined,'header-actions-button');
 button.type='button';
 button.setAttribute('aria-label','Menu Button');
 button.setAttribute('aria-haspopup','menu');
 button.setAttribute('aria-expanded','false');
 button.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><circle cx="12" cy="8" r="3.2"/><path d="M5 19c.6-3.2 3.2-5 7-5s6.4 1.8 7 5"/></svg>';
 const list=el('div',undefined,'header-actions-menu');
 list.hidden=true;
 list.setAttribute('role','menu');
 function hide(){list.hidden=true;button.setAttribute('aria-expanded','false');}
 button.onclick=event=>{event.stopPropagation();const open=list.hidden;if(open){list.hidden=false;button.setAttribute('aria-expanded','true');}else hide();};
 document.addEventListener('click',event=>{if(!menu.contains(event.target))hide();});
 function item(label,action){const node=el('button',label,'header-actions-item');node.type='button';node.setAttribute('role','menuitem');node.onclick=event=>{event.stopPropagation();hide();action();};return node;}
 function rule(){const node=el('div',undefined,'header-actions-separator');node.setAttribute('role','separator');return node;}
 const logout=$('lock');
 logout.textContent='Logout';
 logout.classList.add('header-actions-item');
 logout.setAttribute('role','menuitem');
 const signOut=logout.onclick;
 logout.onclick=event=>{event.stopPropagation();hide();signOut?.call(logout,event);};
 list.append(
  item('Keyboard Shortcuts',()=>$('shortcuts').showModal()),
  rule(),
  item('Restart',async()=>{try{await api('system/restart',{method:'POST',body:'{}'});$('message').textContent='Magarr is restarting.';}catch(error){$('message').textContent=error.message;}}),
  item('Shutdown',async()=>{try{await api('shutdown',{method:'POST',body:'{}'});$('message').textContent='Magarr is shutting down.';}catch(error){$('message').textContent=error.message;}}),
  rule(),
  logout
 );
 menu.append(button,list);
 host.append(menu);
}
async function stepPublication(direction){
 if(view!=='publication'||!selectedPublication)return;
 const items=(await api('publications')).items||[];
 const index=items.findIndex(item=>item.id===selectedPublication);
 const next=items[index+direction];
 if(!next)return;
 selectedPublication=next.id;
 navigate('publication');
}
document.addEventListener('keydown',event=>{
 const typing=event.target&&['INPUT','SELECT','TEXTAREA'].includes(event.target.tagName);
 if(event.key==='?'&&!typing){event.preventDefault();$('shortcuts').showModal();return;}
 if(event.key==='s'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!typing){event.preventDefault();globalSearch.focus();return;}
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();document.querySelector('#content button.primary[type=submit],#content button[type=submit]')?.click();return;}
 if((event.ctrlKey||event.metaKey)&&event.key==='Home'){event.preventDefault();window.scrollTo(0,0);return;}
 if((event.ctrlKey||event.metaKey)&&event.key==='End'){event.preventDefault();window.scrollTo(0,document.documentElement.scrollHeight);return;}
 if(!typing&&view==='publication'&&(event.key==='ArrowRight'||event.key==='ArrowLeft')){event.preventDefault();void stepPublication(event.key==='ArrowRight'?1:-1);}
});
const sidebar=$('sidebar'),main=document.querySelector('main');
menu.setAttribute('aria-controls','sidebar');
function showNavigation(open){
 const expanded=mobile.matches&&open;
 document.body.classList.toggle('nav-open',expanded);
 menu.setAttribute('aria-expanded',String(expanded));
 sidebar.inert=mobile.matches&&!expanded;
 main.inert=expanded;
 if(expanded)sidebar.querySelector('[aria-current=page],.active-parent')?.focus();
}
showNavigation(false);
menu.onclick=()=>showNavigation(!document.body.classList.contains('nav-open'));
mobile.addEventListener('change',()=>showNavigation(false));
$('nav-backdrop').onclick=()=>{showNavigation(false);menu.focus();};
sidebar.addEventListener('click',event=>{
 if(event.target.closest('button')&&mobile.matches){showNavigation(false);$('heading').focus();}
},true);
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&document.body.classList.contains('nav-open')){
  showNavigation(false);
  menu.focus();
 }
});
document.addEventListener('focusin',event=>{
 if(document.body.classList.contains('nav-open')&&!sidebar.contains(event.target)&&event.target!==menu)showNavigation(false);
});
function readRoute(){
 showNavigation(false);
 const [route,segment='']=location.hash.slice(1).split('/');
 const next=Object.hasOwn(names,route)?route:'magazines';
 const section=next==='settings'&&Object.hasOwn(settingsSections,segment)?segment:'';
 const publication=next==='publication'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(segment)?segment:selectedPublication;
 if(next===view&&section===settingsPage&&publication===selectedPublication)return;
 selectedPublication=publication;
 view=next;
 settingsPage=section;
 buildNavigation();
 render();
}
let selectedPublication=sessionStorage.getItem('magarr-publication')||'';
window.addEventListener('hashchange',readRoute);
readRoute();
// Restore the HttpOnly browser session without exposing its token to JavaScript.
(async()=>{try{const response=await fetch(appBase+"/api/v1/session",{credentials:"same-origin"});if(loginAttempted)return;if(response.ok){authenticated=true;await render();}else clearSession();}catch{if(!loginAttempted)clearSession();}})();


let releaseQuery='';
function editCatalogueRecord(record,publicationId=null){
 const isEdition=!!publicationId,dialog=el('dialog',undefined,'bulk-editor'),form=el('form'),inputs={},fields=isEdition?[['label','Edition name'],['language','Language code'],['market','Market']]:[['title','Title'],['publisher','Publisher'],['aliases','Aliases (comma separated)']];
 for(const [key,title]of fields){const label=el('label',title),input=el('input');input.value=key==='aliases'?(record?.document.aliases||[]).join(', '):record?.document[key]||'';input.required=['title','label','language'].includes(key);input.maxLength=key==='aliases'?1000:200;label.append(input);inputs[key]=input;form.append(label);}
 const save=el('button','Save','primary'),cancel=el('button','Cancel'),message=el('p');save.type='submit';cancel.type='button';cancel.onclick=()=>dialog.close();message.setAttribute('role','status');form.append(el('p','Changes are local overrides. Existing files are not renamed or moved. Review monitoring queries after changing titles or aliases.','muted'),save,cancel,message);dialog.append(el('h2',record?'Edit '+(isEdition?'edition':'publication'):'Add edition'),form);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
 form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{const patch=Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,key==='aliases'?input.value.split(',').map(s=>s.trim()).filter(Boolean):input.value.trim()||null]));
  if(record)await api((isEdition?'editions':'publications')+'/'+record.id+'/overrides',{method:'PATCH',body:JSON.stringify({expectedRevision:record.revision,patch})});
  else await api('editions',{method:'POST',body:JSON.stringify({...patch,publicationId})});
  dialog.close();await render();
 }catch(error){message.textContent=error.message;save.disabled=false;}};
}
async function publicationDetails(root){
 const requestedPublication=selectedPublication,pageSequence=renderSequence;const [pubs,editions,issues,library,publicationMonitors,issueMonitors,cutoffs]=await Promise.all(['publications','editions','issues','library','publication-monitors','monitors','cutoff-unmet'].map(apiGet));if(pageSequence!==renderSequence)return;const cutoffIds=new Set(cutoffs.items.filter(i=>i.status==='Cutoff unmet').map(i=>i.issueId));const pub=requestedPublication?pubs.items.find(p=>p.id===requestedPublication):pubs.items[0];if(!pub){root.append(el('p','This magazine is no longer in the catalogue. Return to Magazines to select another.'));return;}selectedPublication=pub.id;sessionStorage.setItem('magarr-publication',pub.id);
 const hero=el('div',undefined,'publication-detail'),image=el('img');image.src=appBase+'/api/v1/covers/'+encodeURIComponent(pub.id);image.alt=pub.document.title+' cover';image.onerror=()=>image.remove();const info=el('div');info.append(el('h2',pub.document.title),el('p',pub.document.publisher||'Publisher not recorded'),el('p',(pub.document.aliases||[]).join(' · '),'muted'));const metadataButton=el('button','Metadata sources');metadataButton.onclick=()=>navigate('metadata');info.append(metadataButton);const edit=el('button','Manage issues');edit.onclick=()=>{publicationFilter=pub.document.title;navigate('catalogue');};const editionsForPub=editions.items.filter(e=>e.document.publicationId===pub.id);
 const byEdition=new Map(editionsForPub.map(e=>[e.id,e]));
 const relevant=issues.items.filter(i=>byEdition.has(i.document.editionId));
 const byParent=new Map(publicationMonitors.items.map(m=>[m.editionId,m]));
 const byIssue=new Map(issueMonitors.items.map(m=>[m.issueId,m]));
 const files=new Map();
 for(const job of library.items){
  if(!job.import?.sha256)continue;
  if(!files.has(job.issueId))files.set(job.issueId,[]);
  files.get(job.issueId).push(job);
 }
 info.append(el('p',editionsForPub.map(e=>e.document.label).join(' · '),'muted'),el('p',publicationMonitors.items.some(m=>m.enabled&&editionsForPub.some(e=>e.id===m.editionId))?'Monitored':'Not monitored'));const search=el('button','Search releases');search.onclick=()=>{releaseQuery=pub.document.title;navigate('search');};const addIssue=el('button','Add issue');addIssue.onclick=()=>catalogueEditor(editionsForPub);const editPublication=el('button','Edit publication'),addEdition=el('button','Add edition');editPublication.onclick=()=>editCatalogueRecord(pub);addEdition.onclick=()=>editCatalogueRecord(null,pub.id);info.append(editPublication,addEdition,edit,addIssue,search);for(const edition of editionsForPub){const editEdition=el('button','Edit '+edition.document.label);editEdition.onclick=()=>editCatalogueRecord(edition,pub.id);info.append(editEdition);}hero.append(image,info);root.append(hero);
 const [coverage]=await Promise.all([
  api('metadata-coverage?publicationId='+encodeURIComponent(pub.id)),
  renderRootFolders(root,api,{publicationId:pub.id})
 ]);
 if(pageSequence!==renderSequence)return;
 const coveragePanel=card('Metadata coverage',coverage.notice);coveragePanel.append(el('p','Sources: '+(coverage.sourceProviders.join(', ')||'No sourced records')),el('p','Latest catalogued issue: '+(coverage.latestCataloguedIssue?.coverLabel||'None')),el('p',coverage.bindings?.length?'Edition-specific refresh configuration is shown below.':coverage.automaticRefresh.supported?'Publisher refresh: '+(coverage.automaticRefresh.enabled?'daily while monitored':'not scheduled')+' · Last success: '+(coverage.automaticRefresh.lastSuccessAt?displayTime(coverage.automaticRefresh.lastSuccessAt):'Not checked'):'Automatic latest-issue updates: no publisher adapter'));for(const binding of coverage.bindings||[]){coveragePanel.append(el('p',binding.provider+' · '+(binding.completed?'Completed; refresh paused':binding.scheduled?'Scheduled':'Manual')+' · '+(binding.autoApply?'Reviewed automatic additions':'Review before import')+' · Last checked: '+(binding.lastCheckedAt?displayTime(binding.lastCheckedAt):'Never')),el('p',binding.coverage,'muted'));for(const archive of binding.archives||[])coveragePanel.append(el('p',archive.cachedIssues+' '+archive.kind+' back-issue records cached across '+archive.cachedPages+' pages'+(archive.sourceTotal===null?'':'; source total '+archive.sourceTotal)+'. '+(archive.sourceTraversalComplete?'Advertised archive exhausted.':'Archive traversal in progress.')+' Full publication history remains unverified.','muted'));if(binding.lastError)coveragePanel.append(el('p','Source error: '+binding.lastError.code));}for(const forecast of coverage.forecasts||[])if(forecast.status==='estimated')coveragePanel.append(el('p',forecast.edition+': estimated next cover period '+forecast.expectedCoverPeriod.start+' to '+forecast.expectedCoverPeriod.end+'. This is not a confirmed issue or release date.','muted'));const sourceSettings=el('button','Configure metadata sources');sourceSettings.onclick=()=>navigate('settings','metadata');coveragePanel.append(sourceSettings);root.append(coveragePanel);
 renderPublicationActions(info,{publicationId:pub.id,issues:relevant,bindings:coverage.bindings,api,onExpand:open=>{for(const d of $('content').querySelectorAll('.publication-detail~details'))d.open=open;},onHistory:async publicationId=>{const dialog=el('dialog',undefined,'bulk-editor'),close=el('button','Close');close.type='button';close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();dialog.append(el('h2',pub.document.title+' — History'),close);document.body.append(dialog);dialog.showModal();await renderAcquisitionHistory(dialog,api,{publicationId});},onMonitoring:async()=>{const profiles=await api('profiles');if(pageSequence!==renderSequence)return;const dialog=el('dialog',undefined,'bulk-editor'),close=el('button','Close');close.type='button';close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();dialog.append(el('h2',pub.document.title+' — Monitoring'),close);for(const edition of editionsForPub){const existing=publicationMonitors.items.find(m=>m.editionId===edition.id);dialog.append(monitorEditor({editionId:edition.id,enabled:false,mode:'future',query:pub.document.title,profileId:'magazine-pdf',intervalMinutes:360,protocol:'auto',...existing,title:edition.document.label},profiles.items,true));}document.body.append(dialog);dialog.showModal();}});
 const groups=new Map();
 for(const issue of relevant){
  const year=issue.document.coverDate?.slice(0,4)||'Undated';
  if(!groups.has(year))groups.set(year,[]);
  groups.get(year).push(issue);
 }
 if(!groups.size)root.append(el('p','No issues catalogued yet. Use Add issue or configure metadata sources.','muted'));
 const years=[...groups.keys()].sort((a,b)=>a==='Undated'?1:b==='Undated'?-1:b.localeCompare(a));
 const prefs=displayPreferences();
 for(const year of years){
  const section=el('details'),group=groups.get(year);
  section.append(el('summary',year+' · '+group.length+(group.length===1?' issue':' issues')));
  root.append(section);
  const populate=()=>{
   if(!section.open||section.childElementCount>1||pageSequence!==renderSequence)return;
   const yearActions=el('div'),table=el('table',undefined,'arr-table'),head=el('tr'),thead=el('thead'),tbody=el('tbody');
   section.append(yearActions);
   for(const h of ['Issue','Cover label','Edition','Status','Actions'])head.append(el('th',h));
   thead.append(head);
   table.append(thead,tbody);
   const yearIssues=[];
   for(const issue of group){
    const edition=byEdition.get(issue.document.editionId),monitor=byIssue.get(issue.id),parent=byParent.get(edition.id);
    const monitored=isIssueMonitored(monitor,parent),copies=files.get(issue.id)||[];
    const verified=['publisher-verified','user-verified'].includes(issue.document.status);
    const status=copies.length?'available':verified?'missing':'metadata-review';
    yearIssues.push({...issue,publicationTitle:pub.document.title,monitor:monitor||null,publicationMonitor:parent||null,
      monitored,metadataStatus:issue.document.status,status});
    const row=el('tr'),actions=el('td');
    for(const value of [issue.document.number||'—',issue.document.coverLabel,edition.document.label,
      copies.length?'Downloaded':verified?'Missing':'Metadata review'])row.append(el('td',value));
    actions.append(renderIssueActions({
     issue,monitor,publicationMonitor:parent,monitored,publicationTitle:pub.document.title,files:copies,
     upgradeAvailable:cutoffIds.has(issue.id),
     onQueueUpgradeSearch:input=>api('monitors/search-upgrades',{method:'POST',body:JSON.stringify(input)}),
     onMonitor:input=>api('monitors',{method:'PUT',body:JSON.stringify(input)}),
     onQueueSearch:input=>api('monitors/search',{method:'POST',body:JSON.stringify(input)}),
     onInteractiveSearch:input=>{releaseSearchContext=input;releaseQuery=input.query;navigate('search');},
     onEditMetadata:record=>openIssueCorrection(record,pub.document.title,edition.document.label),
     onFileDate:issueId=>api('file-date',{method:'POST',body:JSON.stringify({issueId})}),
     onChanged:()=>{if(pageSequence===renderSequence)return render();}
    }));
    row.append(actions);
    tbody.append(row);
   }
   renderYearGroupActions(yearActions,{year,api,onChanged:()=>render(),issues:yearIssues});
   section.append(table);
   enhanceTable(table,'year-'+year);
  };
  section.ontoggle=populate;
  section.open=yearGroupExpanded(year,years,prefs);
  populate();
 }
}
async function editableSettings(section){
 const pageHost=$('content'),pageSequence=renderSequence;
 const data=await api('ui-settings');if(view!=='settings'||settingsPage!==section)return;const kind=['clients','indexers'].includes(section)?'connections':'settings',record=data[kind],document=structuredClone(record.document),panel=card(kind==='settings'?'Configuration':'Connections','Saved changes apply after restarting Magarr. Existing jobs and original files are retained.'),form=el('form'),inputs=[],credentialInputs=[];
 const field=(parent,key,label,value,type='text')=>{const l=el('label',label),input=el('input');input.type=type;input.value=value??'';l.append(input);parent.append(l);return input;};
 if(kind==='settings'){
  for(const [key,label] of section==='media'?[['downloadRoot','Download folder'],['libraryRoot','Library root folder'],['namingTemplate','Issue naming template']]:[['port','Port'],['pdfinfo','PDF inspector path'],['rarInspector','UnRAR inspector path (blank uses installed WinRAR)']]){const input=field(form,key,label,document[key]??data.effective[key],key==='port'?'number':'text');inputs.push(()=>{if(input.value.trim())document[key]=key==='port'?Number(input.value):input.value.trim();else delete document[key];});}
  if(section==='general'){
   const levelLabel=el('label','Log level'),level=el('select');for(const value of ['debug','info','warn','error']){const option=el('option',value);option.value=value;option.selected=value===data.effective.logLevel;level.append(option);}levelLabel.append(level);form.append(levelLabel);const logDays=field(form,'logRetentionDays','Log retention (days)',data.effective.logRetentionDays,'number');logDays.min=1;logDays.max=90;inputs.push(()=>{document.logLevel=level.value;document.logRetentionDays=Number(logDays.value);});

   const bindLabel=el('label','Bind address'),bind=el('select');for(const [value,label]of [['127.0.0.1','Local computer only'],['0.0.0.0','All interfaces (LAN)']]){const option=el('option',label);option.value=value;option.selected=value===data.effective.bindAddress;bind.append(option);}bindLabel.append(bind);form.append(bindLabel);
   for(const [key,label]of [['instanceName','Instance name'],['urlBase','URL Base (blank or /magarr)']]){const input=field(form,key,label,data.effective[key]);inputs.push(()=>{document[key]=input.value.trim();});}
   const hostAliases=el('textarea');hostAliases.value=(data.effective.allowedHosts||[]).join('\n');hostAliases.setAttribute('aria-label','Allowed host aliases');const aliasLabel=el('label','Allowed host aliases (one exact hostname or hostname:port per line)');aliasLabel.append(hostAliases);form.append(aliasLabel,el('p','Use exact LAN hostnames, including the port where needed. No wildcards or URLs. Authentication and HTTPS requirements still apply.','muted'));inputs.push(()=>{document.allowedHosts=hostAliases.value.split(/[\n,]+/).map(v=>v.trim()).filter(Boolean);});form.append(el('h3','HTTPS'));
   const tlsLabel=el('label',' Enable native HTTPS'),tlsEnabled=el('input');tlsEnabled.type='checkbox';tlsEnabled.checked=data.effective.sslEnabled;tlsLabel.prepend(tlsEnabled);form.append(tlsLabel);inputs.push(()=>{document.sslEnabled=tlsEnabled.checked;});
   for(const [key,label]of [['sslPort','HTTPS port'],['sslCertificatePath','PEM certificate / chain file'],['sslKeyPath','PEM private key file']]){const input=field(form,key,label,data.effective[key],key==='sslPort'?'number':'text');inputs.push(()=>{document[key]=key==='sslPort'?Number(input.value):input.value.trim()||null;});}
   form.append(el('p','Native HTTPS runs alongside local HTTP. Supply a valid certificate and matching unencrypted PEM key readable by Magarr. Forward the HTTPS port for direct remote access and set Public HTTPS URL. Plain HTTP remains restricted to private networks.','muted'));
   form.append(el('h3','Backups'));
   for(const [key,label,max]of [['backupIntervalDays','Backup interval (days; 0 disables scheduling)',365],['backupRetentionDays','Backup retention (days; 0 keeps all)',3650]]){const input=field(form,key,label,data.effective[key],'number');input.min='0';input.max=String(max);input.step='1';inputs.push(()=>{document[key]=Number(input.value);});}
   form.append(el('p','Database snapshots are saved in runtime/backups. Retention keeps the newest complete backup and never deletes media. Credentials and connection settings are excluded.','muted'));
   const publicUrl=field(form,'publicUrl','Public HTTPS URL',data.effective.publicUrl),proxies=field(form,'trustedProxies','Trusted proxy IP addresses',(data.effective.trustedProxies||[]).join(', '));
   form.append(el('p','For remote access, configure an HTTPS reverse proxy and enter its exact IP address. Separate multiple proxy addresses with commas. Authentication remains required on every interface.','muted'));
   inputs.push(()=>{document.bindAddress=bind.value;document.publicUrl=publicUrl.value.trim()||null;document.trustedProxies=proxies.value.split(',').map(value=>value.trim()).filter(Boolean);});
  }
  if(section==='media'){const sidecarLabel=el('label','Write magazine JSON and OPF sidecars'),sidecars=el('input');sidecars.type='checkbox';sidecars.checked=data.effective.metadataSidecars;sidecarLabel.append(sidecars);form.append(sidecarLabel);inputs.push(()=>{document.metadataSidecars=sidecars.checked;});const reserve=field(form,'minimumFreeSpaceMiB','Minimum free space after import (MiB)',data.effective.minimumFreeSpaceMiB,'number');reserve.min=0;reserve.max=1048576;reserve.step=1;inputs.push(()=>{document.minimumFreeSpaceMiB=Number(reserve.value);});form.append(el('p','Copies pause if the destination cannot retain this free-space reserve. Existing files are kept; a value of zero still checks that the copy fits.','muted'));const mappings=el('div');mappings.append(el('h3','Remote Path Mappings'));const rows=[];const addRow=(value={})=>{const row=el('div',undefined,'mapping-row'),remote=field(row,'remote','Remote path',value.remote),local=field(row,'local','Local path',value.local),remove=el('button','Remove mapping');remove.type='button';remove.onclick=()=>{row.remove();rows.splice(rows.findIndex(x=>x.row===row),1);};row.append(remove);rows.push({row,remote,local});mappings.append(row);};for(const mapping of document.sourceMappings||[])addRow(mapping);const add=el('button','Add mapping');add.type='button';add.onclick=()=>addRow();form.append(mappings,add);inputs.push(()=>{document.sourceMappings=rows.filter(r=>r.remote.value||r.local.value).map(r=>({remote:r.remote.value.trim(),local:r.local.value.trim()}));});}
 }else{
  for(const service of section==='clients'?['qbittorrent','sabnzbd']:['prowlarr','newznab']){const group=el('fieldset');group.append(el('legend',service));const current=document[service]||{},enabled=el('input');enabled.type='checkbox';enabled.checked=Object.keys(current).length>0;const label=el('label',' Enable connection');label.prepend(enabled);group.append(label);const map={};const fields=service==='qbittorrent'?['baseUrl','usernameEnv','passwordEnv','cookieEnv']:service==='prowlarr'?['baseUrl','apiKeyEnv','indexerId','category']:service==='newznab'?['baseUrl','apiKeyEnv','apiPath']:['baseUrl','apiKeyEnv'];for(const key of fields)map[key]=field(group,key,({baseUrl:'Server URL',apiKeyEnv:'API key environment variable',usernameEnv:'Username environment variable',passwordEnv:'Password environment variable',cookieEnv:'Cookie environment variable',indexerId:'Default indexer ID',category:'Category',apiPath:'API path'})[key],current[key]);for(const [key,input]of Object.entries(map)){input.dataset.service=service;input.dataset.configKey=key;}const secretFields={};for(const key of service==='qbittorrent'?['username','password','cookie']:['apiKey']){const input=field(group,key,({username:'Username',password:'Password',cookie:'Session cookie (alternative to username/password)',apiKey:'API key'})[key],'','password');input.autocomplete='new-password';input.placeholder=current[key+'Env']?'Saved — leave blank to keep':'Enter only when configuring this connection';secretFields[key]=input;}credentialInputs.push(()=>enabled.checked?{service,values:Object.fromEntries(Object.entries(secretFields).filter(([,input])=>input.value).map(([key,input])=>[key,input.value]))}:null);group.append(el('p','Credentials are saved privately on this PC and never displayed. Leave blank to keep saved credentials. Environment-variable references remain available for advanced setups.','muted'));inputs.push(()=>{if(!enabled.checked){delete document[service];return;}document[service]={};for(const [key,input]of Object.entries(map))if(input.value.trim())document[service][key]=['indexerId','category'].includes(key)?Number(input.value):input.value.trim();});form.append(group);}
 }
 const save=el('button','Save changes','primary'),message=el('p');save.type='submit';message.setAttribute('role','status');form.append(save,message);panel.append(form);pageHost.prepend(panel);
 if(section==='media'){const watchHost=el('div');panel.append(watchHost);renderLibraryWatchSettings(watchHost,{policy:data.effective.libraryWatch,onSave:async policy=>{const result=await api('ui-settings',{method:'PUT',body:JSON.stringify({kind:'settings',document:{...document,libraryWatch:policy},expectedRevision:record.revision})});record.revision=result.revision;document.libraryWatch=result.document.libraryWatch;}});const extraHost=el('div');panel.append(extraHost);renderExtraFileSettings(extraHost,{policy:data.effective.extraFiles,onSave:async policy=>{const result=await api('ui-settings',{method:'PUT',body:JSON.stringify({kind:'settings',document:{...document,extraFiles:policy},expectedRevision:record.revision})});record.revision=result.revision;document.extraFiles=result.document.extraFiles;}});}
 form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{for(const apply of inputs)apply();const result=await api('ui-settings',{method:'PUT',body:JSON.stringify({kind,document,expectedRevision:record.revision,credentials:Object.fromEntries(credentialInputs.map(read=>read()).filter(v=>v&&Object.keys(v.values).length).map(v=>[v.service,v.values]))})});record.revision=result.revision;Object.assign(document,result.document);for(const input of form.querySelectorAll('[data-service]'))input.value=result.document[input.dataset.service]?.[input.dataset.configKey]??'';for(const input of form.querySelectorAll('input[type=password]')){input.value='';input.placeholder='Saved — leave blank to keep';}message.textContent='Saved and backed up. Restart Magarr to apply. No active job, torrent or original file was changed.';}catch(e){message.textContent=e.message;}finally{save.disabled=false;}};
 if(pageSequence!==renderSequence)return;if(section==='general')await authenticationSettings();if(pageSequence!==renderSequence)return;
 if(section==='clients')await failedDownloadControls();if(pageSequence!==renderSequence)return;if(section==='general')await outboundProxyControls();
 if(section==='indexers')await indexerStatistics();
}

const enhancedTables=new WeakMap();
function enhanceTable(table,key='table'){const saved=Number(localStorage.getItem('magarr-page-size'));let filters=[];if(['queue','acquisitions','library'].includes(view))filters=['torrent','usenet','manual'].map(id=>({id,label:id==='usenet'?'Usenet':id==='torrent'?'Torrent':'Manual imports',predicate:row=>row.cells[2]?.textContent.toLowerCase()===id}));if(view==='publication')filters=['downloaded','missing','metadata review'].map(id=>({id:id.replace(' ','-'),label:id[0].toUpperCase()+id.slice(1),predicate:row=>row.cells[3]?.textContent.toLowerCase()===id}));const controller=enhancePersistentTable(table,{viewId:view+':'+(settingsPage||'')+':'+key,defaultPageSize:[10,25,50,100].includes(saved)?saved:25,filters});if(controller)enhancedTables.set(table,controller);return controller;}

function addDisplayPreferences(panel){
 const current=displayPreferences(),form=el('form');form.append(el('h3','Dates and accessibility'));
 const definitions=[['long-date-format','Long date format',[['locale','Browser locale'],['dmy','Day month year'],['mdy','Month day year']],current.longDate],['calendar-column-header','Week calendar column headers',[['weekday','Weekday'],['weekday-dmy','Weekday DD/MM'],['weekday-mdy','Weekday MM/DD']],current.calendarHeader],['year-group-expansion','Publication year groups initially expanded',[['latest','Latest dated year'],['all','All years'],['none','None']],current.yearExpansion],['date-format','Date format',[['locale','Browser locale'],['iso','YYYY-MM-DD'],['dmy','DD/MM/YYYY'],['mdy','MM/DD/YYYY']],current.date],['time-format','Time format',[['locale','Browser locale'],['12','12-hour'],['24','24-hour']],current.time],['week-start','First day of week',[['1','Monday'],['0','Sunday'],['6','Saturday']],String(current.weekStart)],['relative-dates','Relative timestamps',[['false','Exact date and time'],['true','Relative (for example, 2 hours ago)']],String(current.relative)],['accessible-colors','Color accessibility',[['false','Standard'],['true','Blue / orange with status symbols']],String(current.accessible)]];
 for(const [key,title,options,value]of definitions){const label=el('label',title),select=el('select');for(const [id,text]of options){const option=el('option',text);option.value=id;option.selected=id===value;select.append(option);}select.onchange=()=>{localStorage.setItem('magarr-'+key,select.value);document.body.classList.toggle('accessible-colors',displayPreferences().accessible);};label.append(select);form.append(label);}panel.append(form,el('p','Preferences are saved in this browser. Cover dates retain their original precision; display settings do not alter magazine metadata.','muted'));
}
function polishLayout(){
 document.body.classList.toggle('accessible-colors',displayPreferences().accessible);
 document.body.classList.toggle('comfortable',localStorage.getItem('magarr-density')==='Comfortable');
 for(const form of document.querySelectorAll('#content form,dialog form')){
  if(!form.closest('dialog')&&view!=='settings'&&view!=='manual')continue;
  form.classList.add('arr-form');
  for(const label of [...form.querySelectorAll('label')]){
   if(label.closest('fieldset')?.querySelector('legend')?.textContent==='Accepted document formats'||label.closest('.form-row')||label.hidden)continue;
   const nested=label.querySelector('input,select,textarea'),control=nested||label.nextElementSibling;
   if(!control?.matches('input,select,textarea')||control.hidden)continue;
   const row=el('div',undefined,'form-row');label.before(row);const caption=el('span',[...label.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim()||control.getAttribute('aria-label')||label.textContent.trim());
   if(nested){for(const n of [...label.childNodes])if(n!==nested)n.remove();label.append(caption,nested);row.append(label);}
   else{row.append(label,control);}
   if(control.type==='checkbox')row.classList.add('check-row');
  }
 }
 if(view==='settings'){
  for(const group of document.querySelectorAll('#content>article>form>fieldset')){
   if(group.dataset.arrStyled)continue;group.dataset.arrStyled='true';const legend=group.querySelector('legend'),title=({qbittorrent:'qBittorrent',sabnzbd:'SABnzbd',prowlarr:'Prowlarr',newznab:'Newznab'})[legend?.textContent];if(!title)continue;
   const details=el('details',undefined,'provider-settings'),summary=el('summary',title),enabled=group.querySelector('input[type=checkbox]');details.append(summary,el('p',enabled?.checked?'Custom connection configured':'Connection disabled','muted'));const body=el('div');for(const child of [...group.children])if(child!==legend)body.append(child);const advanced=el('details'),summaryAdvanced=el('summary','Advanced credential references');advanced.append(summaryAdvanced);for(const input of body.querySelectorAll('[data-config-key$=Env]')){const row=input.closest('.form-row')||input.closest('label');if(row)advanced.append(row);}body.append(advanced);details.append(body);group.replaceWith(details);
  }
 }
 for(const badge of document.querySelectorAll('.pill')){badge.classList.toggle('good',/^(imported|Downloaded|available|Read|Enabled)$/.test(badge.textContent));badge.classList.toggle('warning',/missing|attention|Review|Cutoff/i.test(badge.textContent));}
}
async function systemOverview(root){
 const [info,report]=await Promise.all([api('system-status'),api('health')]),health=card('Health',report.scope);const healthTable=el('table',undefined,'arr-table'),healthHead=el('tr');for(const name of ['Status','Message','Actions'])healthHead.append(el('th',name));healthTable.append(healthHead);for(const item of report.items){const row=el('tr'),action=el('td'),link=el('a','Open');link.href=item.target;action.append(link);row.append(el('td',item.severity),el('td',item.message),action);healthTable.append(row);}health.append(report.items.length?healthTable:el('p','All checked local health conditions passed.'),el('p','Checked '+displayTime(report.checkedAt),'muted'));
 const space=card('Disk Space'),table=el('table',undefined,'arr-table'),head=el('thead'),hr=el('tr'),body=el('tbody');for(const name of ['Location','Path','Free Space','Total Space','Used'])hr.append(el('th',name));head.append(hr);const size=n=>(n/1073741824).toFixed(1)+' GiB';for(const disk of info.disks){const row=el('tr');for(const value of [disk.label,disk.path,disk.unavailable?'Unavailable':size(disk.free),disk.unavailable?'Unavailable':size(disk.total)])row.append(el('td',value));const usage=el('td');if(!disk.unavailable&&disk.total>0){const percent=Math.min(100,Math.max(0,Math.round((1-disk.free/disk.total)*100))),meter=el('progress');meter.max=100;meter.value=percent;meter.setAttribute('aria-label',disk.label+' used space');usage.append(meter,el('span',' '+percent+'%'));}else usage.textContent='Unavailable';row.append(usage);body.append(row);}table.append(head,body);space.append(table);const about=card('About'),aboutLogo=el('img',undefined,'about-logo');aboutLogo.src=appBase+'/magarr-logo.png';aboutLogo.alt='Magarr';about.append(aboutLogo);about.append(el('p','Version '+info.version+' · Node '+info.node),el('p','Uptime '+Math.floor(info.uptimeSeconds/60)+' minutes · '+info.mode),el('p','Browser sessions: 30 days · Authentication required · Signed update checks'));root.prepend(health,space,about);
}
async function clientPathMappings(){
 const pageHost=$('content'),pageSequence=renderSequence;
 const data=await api('ui-settings');if(view!=='settings'||settingsPage!=='clients')return;const panel=card('Remote Path Mappings','Translate a download client path to a local folder. Mapping never moves files.'),form=el('form'),rows=el('div'),entries=[];let revision=data.settings.revision;const document=structuredClone(data.settings.document);
 const add=(mapping={})=>{const row=el('div',undefined,'mapping-row');const remote=el('input'),local=el('input');remote.value=mapping.remote||'';local.value=mapping.local||'';remote.setAttribute('aria-label','Remote path');local.setAttribute('aria-label','Local path');remote.placeholder='Remote path';local.placeholder='Local path';const remove=el('button','Remove mapping');remove.type='button';const entry={row,remote,local};remove.onclick=()=>{row.remove();entries.splice(entries.indexOf(entry),1);};entries.push(entry);row.append(remote,local,remove);rows.append(row);};for(const mapping of document.sourceMappings||[])add(mapping);
 const plus=el('button','Add mapping'),save=el('button','Save mappings','primary'),message=el('p');plus.type='button';plus.onclick=()=>add();save.type='submit';message.setAttribute('role','status');form.append(rows,plus,save,message);panel.append(form);pageHost.append(panel);
 form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{document.sourceMappings=entries.map(r=>({remote:r.remote.value.trim(),local:r.local.value.trim()}));const result=await api('ui-settings',{method:'PUT',body:JSON.stringify({kind:'settings',document,expectedRevision:revision})});revision=result.revision;message.textContent='Mappings saved. Restart Magarr to apply.';}catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
}
async function systemLogs(root){
 const panel=card('Log Files','Structured lifecycle and API diagnostics. Request bodies, credentials, URLs and provider responses are not logged. Download-specific details are in Activity → History.'),level=el('select'),status=el('p'),container=el('div');level.setAttribute('aria-label','Log level filter');for(const value of ['all','debug','info','warn','error']){const option=el('option',value);option.value=value;level.append(option);}panel.append(level,status,container);root.append(panel);
 const draw=async()=>{try{const data=await api('logs'+(level.value==='all'?'':'?level='+level.value));status.textContent='Configured level: '+data.logLevel+' · '+data.retentionDays+' days · newest 500 entries shown. Configure logging in General settings.';container.replaceChildren();const table=el('table',undefined,'arr-table'),head=el('thead'),hr=el('tr'),body=el('tbody');for(const title of ['Time','Level','Event','HTTP status','Operation'])hr.append(el('th',title));head.append(hr);for(const item of data.items){const row=el('tr');for(const value of [displayTime(item.at),item.level,item.event,item.status??'—',item.operation??'—'])row.append(el('td',String(value)));body.append(row);}table.append(head,body);container.append(data.items.length?table:el('p','No matching entries.'));if(data.items.length)enhanceTable(table);}catch(error){status.textContent=error.message;}};level.onchange=draw;await draw();
}
async function scheduledTasks(root){await renderTaskCommands(root,api);root.append(el('p','Tasks show actual execution state and duration. Existing cache, monitoring and completion rules still apply. Edit issue policies in Settings → Monitoring.','muted'));}

async function updatesPage(root){
 const panel=card('Updates','Magarr checks signed release information from https://magarr.media. Installing an update is a separate action.'),status=el('p'),details=el('p'),check=el('button','Check for updates','primary');status.setAttribute('role','status');panel.append(status,details,check);root.append(panel);
 const draw=value=>{status.textContent=({not_configured:'Update publishing is not configured yet. The release signing key will be installed with the public beta.',not_checked:'Not checked yet',available:'Update available: '+value.release?.version,current:'You are running the latest published version',unavailable:'The update service could not provide valid signed release information.'})[value.status]||value.status;details.textContent='Installed: '+value.currentVersion+(value.lastCheckedAt?' · Last check: '+displayTime(value.lastCheckedAt):'');check.disabled=value.status==='not_configured';};
 check.onclick=async()=>{check.disabled=true;try{draw(await api('updates',{method:'POST',body:'{}'}));}catch(error){status.textContent=error.message;check.disabled=false;}};draw(await api('updates'));
}

async function secureBackupControls(root){
 const panel=card('Encrypted backup','Includes databases, settings, API credentials and saved Telegram access. Keep the backup password separately; Magarr does not store it. Browser sessions and media are excluded. Configured TLS certificate/key files are included in this encrypted backup.'),form=el('form'),password=el('input'),confirm=el('input'),save=el('button','Create encrypted backup','primary'),message=el('p');
 for(const input of [password,confirm]){input.type='password';input.minLength=12;input.maxLength=1024;input.required=true;input.autocomplete='new-password';}for(const [text,input]of [['Backup password',password],['Confirm password',confirm]]){const label=el('label',text);label.append(input);form.append(label);}form.append(save,message);panel.append(form);root.append(panel);
 form.onsubmit=async event=>{event.preventDefault();if(password.value!==confirm.value){message.textContent='Passwords do not match.';return;}save.disabled=true;const secret=password.value;password.value=confirm.value='';try{const result=await api('backups/secure',{method:'POST',body:JSON.stringify({password:secret})}),link=el('a','Download encrypted backup');link.href=appBase+'/api/v1/backups/'+result.name;link.download=result.name;message.replaceChildren(link);}catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
 const restore=card('Stage encrypted restore','Decrypt and verify a backup into a separate protected folder. This does not replace the running installation. Monitoring, webhook delivery and Telegram automation are disabled in the restored data; network access defaults to localhost.'),restoreForm=el('form'),file=el('input'),restorePassword=el('input'),button=el('button','Verify and stage restore'),result=el('p');file.type='file';file.accept='.magarr';file.required=true;file.setAttribute('aria-label','Encrypted backup file');restorePassword.type='password';restorePassword.autocomplete='new-password';restorePassword.name='magarr-backup-decryption-password';restorePassword.required=true;restorePassword.minLength=12;restorePassword.maxLength=1024;restorePassword.setAttribute('aria-label','Backup password for restore');restoreForm.append(file,restorePassword,button,result);restore.append(restoreForm);root.append(restore);
 restoreForm.onsubmit=async event=>{event.preventDefault();button.disabled=true;const secret=restorePassword.value;restorePassword.value='';try{const selected=file.files[0];if(!selected||selected.size>128*1024*1024)throw Error('Select a backup no larger than 128 MiB');const envelope=JSON.parse(await selected.text()),restored=await api('backups/restore-stage',{method:'POST',body:JSON.stringify({envelope,password:secret})});result.textContent='Backup verified. Applying it restores configuration and credentials, signs browsers out, and leaves automation disabled. Original media remains untouched.';const apply=el('button','Apply verified restore at next restart');apply.type='button';apply.onclick=async()=>{apply.disabled=true;try{await api('backups/restore-apply',{method:'POST',body:JSON.stringify({id:restored.id,confirmed:true})});result.textContent='Restore queued for the next Magarr restart. Previous configuration is retained for rollback. Sign in with the restored credentials afterward.';apply.remove();}catch(error){result.textContent=error.message;apply.disabled=false;}};result.append(apply);}catch(error){result.textContent=error.message;}finally{button.disabled=false;}};
}
async function authenticationSettings(){
 const pageHost=$('content'),pageSequence=renderSequence;
 const current=await api('auth/settings');if(view!=='settings'||settingsPage!=='general')return;
 const panel=card('Security','Set a username and password for browser access. Password changes sign out other browser sessions; this browser stays signed in.'),form=el('form'),username=el('input'),password=el('input'),confirm=el('input'),save=el('button',current.enabled?'Change login':'Enable username and password','primary'),status=el('p');
 username.value=current.username;username.autocomplete='username';username.maxLength=100;username.required=true;password.type=confirm.type='password';password.autocomplete=confirm.autocomplete='new-password';password.minLength=confirm.minLength=12;password.maxLength=confirm.maxLength=1024;password.required=confirm.required=true;
 for(const [label,input]of [['Username',username],['New password',password],['Confirm password',confirm]]){const row=el('label',label);row.append(input);form.append(row);}status.setAttribute('role','status');const currentPassword=el('input');currentPassword.type='password';currentPassword.autocomplete='current-password';currentPassword.required=current.enabled;if(current.enabled){const label=el('label','Current password');label.append(currentPassword);form.prepend(label);}form.append(el('p','Use at least 12 characters. Password recovery is available on the sign-in screen.','muted'),save,status);panel.append(form);pageHost.append(panel);
 form.onsubmit=async event=>{event.preventDefault();if(password.value!==confirm.value){status.textContent='Passwords do not match.';return;}save.disabled=true;try{await api('auth/settings',{method:'PUT',body:JSON.stringify({username:username.value,...(current.enabled?{currentPassword:currentPassword.value}:{}),password:password.value,passwordConfirmation:confirm.value})});password.value=confirm.value='';save.textContent='Change login';status.textContent='Login saved. This browser is signed in for 30 days; other sessions were revoked.';await loadLoginOptions();await render();$('message').textContent='Login saved. Other sessions were revoked; this browser remains signed in.';}catch(error){status.textContent=error.message;}finally{save.disabled=false;}};
 const keyPanel=card('API Key','Use this key for integrations. Regenerating it immediately invalidates the old key and other browser sessions.'),key=el('input'),reveal=el('button','Reveal API key'),rotate=el('button','Regenerate API key'),keyStatus=el('p');key.type='password';key.readOnly=true;key.autocomplete='off';key.setAttribute('aria-label','API key');reveal.onclick=async()=>{try{const result=await api('auth/api-key');key.value=result.apiKey;key.type='text';keyStatus.textContent='Keep this key private.';}catch(error){keyStatus.textContent=error.message;}};rotate.onclick=()=>{const dialog=el('dialog'),confirm=el('button','Regenerate','primary'),cancel=el('button','Cancel'),message=el('p');dialog.append(el('h2','Regenerate API key?'),el('p','Update any integrations using the old key afterward. Other browser sessions will be signed out. This browser will remain signed in.'),confirm,cancel,message);cancel.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();confirm.onclick=async()=>{confirm.disabled=true;try{const result=await api('auth/api-key',{method:'POST',body:JSON.stringify({confirmed:true})});key.value=result.apiKey;key.type='text';keyStatus.textContent='New API key saved. The old key and other sessions have been revoked.';dialog.close();}catch(error){message.textContent=error.message;confirm.disabled=false;}};document.body.append(dialog);dialog.showModal();};keyPanel.append(key,reveal,rotate,keyStatus);pageHost.append(keyPanel);
}
const authenticationUi=bindAuthentication({document,base:appBase,onAttempt:()=>{loginAttempted=true;},onAuthenticated:async()=>{authenticated=true;await render();}});
async function loadLoginOptions(){return authenticationUi.load();}
void loadLoginOptions();
async function bulkMagazineEditor(publications,editions){
 try{
  const [monitors,profiles]=await Promise.all([api('publication-monitors'),api('profiles')]);
  const dialog=el('dialog',undefined,'bulk-editor'),form=el('form'),message=el('p'),table=el('table',undefined,'arr-table'),head=el('thead'),heading=el('tr'),body=el('tbody'),selected=new Map();
  dialog.append(el('h2','Edit Magazines'),el('p','Select editions to update. Unchanged fields retain their current values. Enabling monitoring allows future automatic searches and downloads. Original files and torrents are retained.'));
  for(const text of ['Select','Publication / edition','Monitored','Profile'])heading.append(el('th',text));head.append(heading);table.append(head,body);
  for(const edition of editions){const pub=publications.find(p=>p.id===edition.document.publicationId),current=monitors.items.find(m=>m.editionId===edition.id),row=el('tr'),cell=el('td'),check=el('input');check.type='checkbox';check.setAttribute('aria-label','Select '+(pub?.document.title||edition.id)+' '+edition.document.label);selected.set(edition.id,{check,current});cell.append(check);row.append(cell,el('td',(pub?.document.title||edition.id)+' · '+edition.document.label),el('td',current?.enabled?'Yes':'No'),el('td',current?.profileId||'Default'));body.append(row);}
  const all=el('button','Select all'),none=el('button','Select none');all.type=none.type='button';all.onclick=()=>{for(const {check}of selected.values())check.checked=true;};none.onclick=()=>{for(const {check}of selected.values())check.checked=false;};form.append(all,none,table);
  const fields={};
  for(const [key,title,choices]of [['enabled','Monitored',[['true','Yes'],['false','No']]],['mode','Monitor issues',[['future','Newly catalogued issues'],['all','All issues'],['missing','Missing issues'],['existing','Existing files'],['latest','Latest dated issue'],['first','First dated issue'],['none','None']]],['profileId','Quality profile',profiles.items.map(p=>[p.document.id,p.document.name])],['protocol','Download source',[['torrent','Torrent'],['usenet','Usenet'],['auto','Torrent and Usenet']]]]){
   const label=el('label',title),select=el('select'),keep=el('option','No change');keep.value='';select.append(keep);for(const [value,text]of choices){const option=el('option',text);option.value=value;select.append(option);}label.append(select);form.append(label);fields[key]=select;
  }
  const kindChanges=issueKindControls(form,{optional:true});const save=el('button','Apply to selected','primary'),cancel=el('button','Cancel');save.type='submit';cancel.type='button';cancel.onclick=()=>dialog.close();form.append(save,cancel,message);dialog.append(form);document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
  void renderBulkLibraryOptions(form,{api,publicationIds:()=>editions.filter(e=>selected.get(e.id)?.check.checked).map(e=>e.document.publicationId)}).catch(error=>{if(dialog.isConnected)message.textContent=error.message;});
  form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{
   const items=[...selected].filter(([,v])=>v.check.checked).map(([editionId,v])=>({editionId,expectedRevision:v.current?.revision||0}));
   if(!items.length)throw Error('Select at least one edition.');
   const patch=Object.fromEntries(Object.entries(fields).filter(([,input])=>input.value!=='').map(([key,input])=>[key,key==='enabled'?input.value==='true':input.value]));const kinds=kindChanges.value();if(kinds)patch.issueKinds=kinds;if(!Object.keys(patch).length)throw Error('Choose at least one setting to change.');
   await api('publication-monitors/bulk',{method:'PUT',body:JSON.stringify({items,patch})});dialog.close();await render();
  }catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
 }catch(error){$('message').textContent=error.message;}
}
function openIssueCorrection(issue,title='',editionLabel=''){
 editing=issue;$('cover-label').value=issue.document.coverLabel;$('issue-number').value=issue.document.number||'';$('cover-date').value=issue.document.coverDate||'';$('date-precision').value=issue.document.datePrecision;$('issue-kind').value=issue.document.kind;$('correction-evidence').value='';$('edit-context').textContent=title+' · '+editionLabel+' · '+issue.document.status;$('edit-message').textContent='';$('override-details').replaceChildren();for(const key of ['coverLabel','number','coverDate','datePrecision','kind'])$('override-details').append(el('p',key+': source '+(issue.base?.[key]??'Unknown')+(Object.hasOwn(issue.overrides||{},key)?' · local '+(issue.overrides[key]??'Unknown'):' · no local override')));$('restore-source').disabled=!['coverLabel','number','coverDate','datePrecision','kind'].some(key=>Object.hasOwn(issue.overrides||{},key));$('edit').showModal();
}
function catalogueEditor(editions=null,candidate=null){
 if(!editions)return openMagazineAdd({api,candidate,query:candidate?(globalSearch.value||candidate.title):'',onAdded:result=>{selectedPublication=result.publicationId;navigate('publication');}});
 const issue=!!editions,dialog=el('dialog',undefined,'bulk-editor'),form=el('form',undefined,'arr-form'),fields={},message=el('p');dialog.append(el('h2',issue?'Add issue':'Add New Magazine'));
 const field=(key,title,value='',required=true)=>{const label=el('label',title),input=el('input');input.value=value;input.required=required;input.maxLength=key==='evidence'?1000:200;label.append(input);form.append(label);fields[key]=input;};
 const select=(key,title,choices)=>{const label=el('label',title),input=el('select');for(const [value,text]of choices){const option=el('option',text);option.value=value;input.append(option);}label.append(input);form.append(label);fields[key]=input;};
 if(issue){select('editionId','Edition',editions.map(e=>[e.id,e.document.label]));field('coverLabel','Cover label');field('number','Issue number','',false);select('datePrecision','Date precision',[['unknown','Unknown'],['month','Month'],['day','Day'],['year','Year']]);field('coverDate','Cover date (YYYY, YYYY-MM or YYYY-MM-DD)','',false);select('kind','Issue type',[['regular','Regular'],['special','Special'],['supplement','Supplement'],['combined','Combined']]);field('evidence','Evidence / publisher source');const label=el('label',' I have checked the issue identity and date against the evidence above'),verified=el('input');verified.type='checkbox';label.prepend(verified);form.append(label);fields.verified=verified;form.append(el('p','Verified regular issues may become eligible for automatic matching when monitoring is enabled. Special and combined releases still need supported import handling.','muted'));}
 else{field('title','Magazine title',candidate?.title||'');field('publisher','Publisher',candidate?.publisher||'',false);field('aliases','Alternative titles (comma separated)','',false);field('label','Edition name');field('language','Language code',candidate?.language||'und');field('market','Market / country code','',false);form.append(el('p','A new magazine starts unmonitored. Add its issues from the publication details page, or import a catalogue from Metadata settings.','muted'));}
 if(candidate){const source=el('a','View source metadata');source.href=candidate.sourceUrl;source.target='_blank';source.rel='noopener noreferrer';form.prepend(el('p','Found through '+candidate.source+'. Review the title, edition and language before adding. Issues and downloads are not added automatically.','muted'),source);}
 if(candidate?.source==='Pocketmags'){const preview=el('button','Preview latest issue metadata'),details=el('div');preview.type='button';preview.onclick=async()=>{preview.disabled=true;try{const data=await api('publication-issues/preview',{method:'POST',body:JSON.stringify({sourceUrl:candidate.sourceUrl})});details.replaceChildren(el('p','Retailer-supplied metadata; not publisher verified. No issues have been added.','muted'),el('p','Latest listed cover: '+(data.latestIssue?.coverLabel||'Unknown')),el('p','Retailer on-sale date: '+(data.latestIssue?.onSaleDate||'Unknown')),el('p','Estimated next issue: '+(data.nextIssue?.estimatedOnSaleDate||'Unknown')));}catch(error){details.replaceChildren(el('p',error.message));}finally{preview.disabled=false;}};form.append(preview,details);}
 const save=el('button',issue?'Add issue':'Add magazine','primary'),cancel=el('button','Cancel');save.type='submit';cancel.type='button';cancel.onclick=()=>dialog.close();form.append(save,cancel,message);dialog.append(form);document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
 form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{const input=Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,key==='verified'?input.checked:input.value.trim()]));if(!issue){input.aliases=input.aliases.split(',').map(x=>x.trim()).filter(Boolean);if(candidate)input.source=candidate.sourceUrl;}const result=await api(issue?'issues':'publications',{method:'POST',body:JSON.stringify(input)});dialog.close();if(issue)await render();else{selectedPublication=result.publicationId;navigate('publication');}}catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
}
async function failedDownloadControls(){
 const pageHost=$('content'),pageSequence=renderSequence;
 const data=await api('ui-settings'),panel=card('Failed Download Handling','Blocklist a failed Usenet release and, when this is enabled, search for a different NZB. SABnzbd, NZBGet, Download Station, and NZBVortex use the same rule. Uncertain or active submissions are reconciled first. Failed jobs, archives, original files and torrents are retained.'),form=el('form'),enabled=el('input'),limit=el('input'),save=el('button','Save failed-download settings','primary'),message=el('p');enabled.type='checkbox';enabled.checked=data.effective.autoRedownloadFailed;limit.type='number';limit.min=1;limit.max=10;limit.required=true;limit.value=data.effective.maximumFailedReplacements;
 for(const [title,input]of [['Automatically replace failed downloads',enabled],['Maximum replacements per issue',limit]]){const label=el('label',title);label.append(input);form.append(label);}form.append(save,message);panel.append(form);pageHost.append(panel);
 form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{const result=await api('ui-settings',{method:'PUT',body:JSON.stringify({kind:'settings',document:{...data.settings.document,autoRedownloadFailed:enabled.checked,maximumFailedReplacements:Number(limit.value)},expectedRevision:data.settings.revision})});data.settings=result;message.textContent='Saved. Restart Magarr to apply. Existing client jobs remain unchanged.';}catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
}
async function indexerStatistics(){
 const pageHost=$('content'),pageSequence=renderSequence;
 {
 const settings=await api('ui-settings'),panel=card('Usenet release age','Minimum age delays very recent posts. Retention rejects posts older than your provider supports. Zero disables that limit. Missing or future upload dates require review when either limit is enabled.'),form=el('form'),inputs=[];
 for(const [key,title,maximum]of [['usenetMinimumAgeMinutes','Minimum age (minutes)',10080],['usenetRetentionDays','Retention (days)',36500]]){const label=el('label',title),input=el('input');input.type='number';input.min=0;input.max=maximum;input.step=1;input.required=true;input.value=settings.effective[key];label.append(input);form.append(label);inputs.push([key,input]);}
 const save=el('button','Save age limits','primary'),message=el('p');form.append(save,message);panel.append(form);pageHost.append(panel);
 form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{const document={...settings.settings.document,...Object.fromEntries(inputs.map(([key,input])=>[key,Number(input.value)]))};const result=await api('ui-settings',{method:'PUT',body:JSON.stringify({kind:'settings',document,expectedRevision:settings.settings.revision})});settings.settings=result;message.textContent='Saved. Restart Magarr to apply these limits.';}catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
 }
 const panel=card('Indexer Statistics','Search totals since statistics collection began. Query text, credentials and release links are not recorded.'),table=el('table',undefined,'arr-table'),head=el('thead'),row=el('tr'),body=el('tbody');
 for(const title of ['Source','Searches','Failures','Results','Average response','Last search'])row.append(el('th',title));head.append(row);table.append(head,body);
 const {items}=await api('search-statistics');for(const item of items){const tr=el('tr');for(const value of [item.source,item.searches,item.failures,item.results,item.averageDurationMs+' ms',displayTime(item.lastSearchAt)])tr.append(el('td',String(value)));body.append(tr);}panel.append(items.length?table:el('p','No searches recorded yet.'));pageHost.append(panel);
}
async function customFormatSettings(){
 const pageHost=$('content'),pageSequence=renderSequence;
 const [{items},library]=await Promise.all([api('profiles'),api('custom-formats/library')]);
 items.unshift({library:true,revision:library.revision,document:{name:'Shared library',customFormats:library.items.map(item=>({...item,score:0}))}});
 for(const record of items){
  const isLibrary=!!record.library;
  const panel=card(record.document.name+' — Custom Formats','Named rules add or subtract preference points. All / Any controls how conditions combine. Rules never override file, identity or retention checks.'),form=el('form'),list=el('div'),rules=[];
  const field=(parent,labelText,value,type='text')=>{const label=el('label',labelText),input=el('input');input.type=type;input.value=value??'';label.append(input);parent.append(label);return input;};
  const select=(parent,labelText,options,value)=>{const label=el('label',labelText),input=el('select');for(const [key,text]of options){const option=el('option',text);option.value=key;option.selected=key===value;input.append(option);}label.append(input);parent.append(label);return input;};
  const addRule=(rule={id:crypto.randomUUID(),name:'',score:0,mode:'all',conditions:[]})=>{
   const box=el('fieldset',undefined,'custom-format-rule'),name=field(box,'Name',rule.name),score=field(box,'Score',rule.score,'number'),mode=select(box,'Match',[['all','All conditions'],['any','Any condition']],rule.mode),conditions=el('div'),rows=[];name.required=true;name.maxLength=100;score.min='-1000';score.max='1000';score.step='1';score.required=true;
   const entry={id:rule.id,box,name,score,mode,rows};rules.push(entry);
   const linked=!isLibrary&&library.items.some(item=>item.id===rule.id);if(isLibrary)score.parentElement.hidden=true;if(linked){name.disabled=mode.disabled=true;box.append(el('p','Linked definition: edit its conditions in Shared library. This profile controls its score.','muted'));}
   const addCondition=(condition={type:'title',value:'',negate:false})=>{
    const row=el('div',undefined,'custom-condition'),type=select(row,'Condition',[['title','Release title contains'],['format','Document format'],['minSize','Minimum size (MiB)'],['maxSize','Maximum size (MiB)']],condition.type),value=field(row,'Value',['minSize','maxSize'].includes(condition.type)?condition.value/1048576:condition.value),negate=field(row,'Negate',null,'checkbox'),remove=el('button','Remove condition');negate.checked=condition.negate;value.required=true;remove.type='button';if(linked)type.disabled=value.disabled=negate.disabled=remove.disabled=true;const entry={row,type,value,negate};rows.push(entry);remove.onclick=()=>{rows.splice(rows.indexOf(entry),1);row.remove();};row.append(remove);conditions.append(row);
   };
   for(const condition of rule.conditions)addCondition(condition);
   const add=el('button','Add condition'),remove=el('button','Remove custom format');add.type=remove.type='button';add.disabled=linked;add.onclick=()=>addCondition();remove.onclick=()=>{rules.splice(rules.indexOf(entry),1);box.remove();};box.append(conditions,add,remove);list.append(box);
  };
  for(const rule of record.document.customFormats||[])addRule(rule);
  if(!isLibrary){
  const transfer=el('details'),transferTitle=el('summary','Import / Export'),exportButton=el('button','Export saved formats'),json=el('textarea'),mode=select(transfer,'Import mode',[['merge','Merge by ID (replace matching rules)'],['replace','Replace all rules in this profile']],'merge'),importButton=el('button','Import formats'),transferMessage=el('p');
  exportButton.type=importButton.type='button';json.rows=8;json.maxLength=262144;json.setAttribute('aria-label','Custom format JSON');json.placeholder='Paste a Magarr custom format export';transfer.prepend(transferTitle);transfer.append(exportButton,json,importButton,transferMessage);panel.append(transfer);
  exportButton.onclick=async()=>{try{json.value=JSON.stringify(await api('custom-formats/export?profileId='+encodeURIComponent(record.document.id)),null,2);transferMessage.textContent='Saved rules exported. Copy this JSON to another profile or Magarr installation.';}catch(error){transferMessage.textContent=error.message;}};
  importButton.onclick=async()=>{importButton.disabled=true;try{if(json.value.length>262144)throw Error('Format import is too large');const result=await api('custom-formats/import',{method:'POST',body:JSON.stringify({profileId:record.document.id,expectedRevision:record.revision,mode:mode.value,document:JSON.parse(json.value)})});record.revision=result.revision;record.document=result.document;rules.length=0;list.replaceChildren();for(const rule of record.document.customFormats||[])addRule(rule);transferMessage.textContent='Custom formats imported and saved.';}catch(error){transferMessage.textContent=error.message;}finally{importButton.disabled=false;}};
  }
  const add=el('button','Add custom format'),save=el('button','Save custom formats','primary'),message=el('p');add.type='button';save.type='submit';add.onclick=()=>addRule();form.append(list,add,save,message);panel.append(form);pageHost.append(panel);
  if(isLibrary)panel.prepend(el('p','Saving a definition updates every profile using its ID. Profile scores are retained. Remove a definition from all profiles before deleting it.','muted'));
  else if(library.items.length){const selector=select(form,'Shared definition',library.items.map(item=>[item.id,item.name]),library.items[0].id),link=el('button','Add shared definition');link.type='button';link.onclick=()=>{if(rules.some(rule=>rule.id===selector.value)){message.textContent='This definition is already in the profile.';return;}addRule({...library.items.find(item=>item.id===selector.value),score:0});};form.append(link);}
  form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{
   const customFormats=rules.map(rule=>({id:rule.id,name:rule.name.value.trim(),score:Number(rule.score.value),mode:rule.mode.value,conditions:rule.rows.map(c=>({type:c.type.value,value:['minSize','maxSize'].includes(c.type.value)?Math.round(Number(c.value.value)*1048576):c.value.value.trim(),negate:c.negate.checked}))}));
   if(isLibrary){await api('custom-formats/library',{method:'PUT',body:JSON.stringify({items:customFormats.map(({score,...definition})=>definition),expectedRevision:record.revision})});await render();}
   else{const result=await api('profiles',{method:'PUT',body:JSON.stringify({document:{...record.document,customFormats},expectedRevision:record.revision})});record.revision=result.revision;record.document.customFormats=customFormats;message.textContent='Custom formats saved. New searches and upgrades use these scores.';}
  }catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
 }
}

async function libraryScanControls(pageHost){
 const pageSequence=renderSequence;
 const panel=card('Refresh & Scan','Check library copies against their saved hashes and find untracked documents. A scan never moves or changes files.');
 const scan=el('button','Refresh & Scan'),identify=el('button','Identify untracked files'),refresh=el('button','Refresh results');
 const status=el('p'),results=el('div');
 status.setAttribute('role','status');
 identify.disabled=true;
 panel.append(scan,identify,refresh,status,results);
 pageHost.append(panel);
 let issues,identifying=false;
 const addRegistration=(actions,item)=>{
  const choose=el('button','Match issue');
  actions.append(choose);
  choose.onclick=async()=>{
   choose.disabled=true;
   try{
    issues??=(await api('issues')).items;
    if(!actions.isConnected)return;
    const select=el('select'),empty=el('option','Choose issue'),confirm=el('input'),register=el('button','Register existing file');
    select.setAttribute('aria-label','Issue for '+item.relativePath);
    empty.value='';
    select.append(empty);
    for(const issue of issues){
     const option=el('option',issue.id+' · '+issue.document.coverLabel);
     option.value=issue.id;
     select.append(option);
    }
    confirm.type='checkbox';
    register.disabled=true;
    const label=el('label',' I verified this file’s issue identity');
    label.prepend(confirm);
    select.onchange=()=>{confirm.checked=false;register.disabled=true;};
    confirm.onchange=()=>{register.disabled=!select.value||!confirm.checked;};
    register.onclick=async()=>{
     if(!select.value||!confirm.checked||register.disabled)return;
     register.disabled=select.disabled=confirm.disabled=true;
     try{
      await api('library/register',{method:'POST',body:JSON.stringify({relativePath:item.relativePath,rootFolderId:item.rootFolderId,issueId:select.value,confirmed:true})});
      actions.replaceChildren(el('span','Registered; file unchanged. Refresh to update Files.'));
     }catch(error){status.textContent=error.message;register.disabled=select.disabled=confirm.disabled=false;}
    };
    choose.replaceWith(select,label,register);
    select.focus();
   }catch(error){status.textContent=error.message;choose.disabled=false;}
  };
 };
 const draw=data=>{
  scan.disabled=data.state==='running';
  identify.disabled=scan.disabled||!data.items.some(item=>item.status==='untracked'&&!item.proposal);
  status.textContent=(data.skipped?'Skipped by rescan policy':data.state)+(data.completedAt?' · '+displayTime(data.completedAt):'')+
   (data.truncated||data.resultsTruncated?' · Scan limit reached; some files were not checked.':'');
  results.replaceChildren();
  if(!data.items.length)return;
  const table=el('table',undefined,'arr-table'),head=el('thead'),tr=el('tr'),body=el('tbody');
  for(const name of ['File','Issue','Status','Registration'])tr.append(el('th',name));
  head.append(tr);
  for(const item of data.items){
   const row=el('tr'),actions=el('td');
   for(const value of [item.relativePath||'Outside current library',item.issueId||'Unassigned',item.status])row.append(el('td',value));
   if(item.proposal)actions.append(el('p',(item.proposal.registered?'Registered':'Needs review')+': '+((item.proposal.reasons||[]).join(', ')||item.proposal.decision)));
   if(item.status==='untracked'&&!item.proposal?.registered)addRegistration(actions,item);
   row.append(actions);
   body.append(row);
  }
  table.append(head,body);
  results.append(table);
  enhancePersistentTable(table,{viewId:'library.scan'});
 };
 const load=async(start=false)=>{
  const wasRunning=scan.disabled,wasDisabled=identify.disabled;
  scan.disabled=refresh.disabled=identify.disabled=true;
  try{draw(await api('library/scan',start?{method:'POST',body:'{}'}:{}));}
  catch(error){status.textContent=error.message;scan.disabled=wasRunning;identify.disabled=wasDisabled;}
  finally{refresh.disabled=false;}
 };
 refresh.onclick=()=>load();
 scan.onclick=()=>load(true);
 identify.onclick=async()=>{
  if(identifying){identifying=false;identify.disabled=true;identify.textContent='Stopping…';return;}
  if(!window.confirm('Identify untracked files and register confident matches in the library? Files stay in place. Ambiguous matches require manual review.'))return;
  identifying=true;
  scan.disabled=refresh.disabled=true;
  identify.textContent='Stop identification';
  let accepted=0,review=0,unknown=0;
  try{
   while(identifying&&panel.isConnected&&pageSequence===renderSequence){
    const data=await api('library/identify',{method:'POST',body:JSON.stringify({registerAccepted:true,limit:10})});
    accepted+=data.accepted;review+=data.review;unknown+=data.unknown;
    status.textContent=accepted+' registered · '+review+' need review · '+unknown+' unrecognized · '+data.remaining+' queued';
    if(!data.processed||!data.remaining)break;
   }
   if(panel.isConnected&&pageSequence===renderSequence){
    draw(await api('library/scan'));
    status.textContent+=' · '+accepted+' registered · '+review+' need review · '+unknown+' unrecognized';
   }
  }catch(error){status.textContent=error.message;scan.disabled=identify.disabled=false;}
  finally{identifying=false;refresh.disabled=false;identify.textContent='Identify untracked files';}
 };
 await load();
}

async function delayProfileControls(){
 const pageHost=$('content'),pageSequence=renderSequence;
 let [settings,profiles,tags]=await Promise.all([api('delay-profiles'),api('profiles'),api('tags')]);const panel=card('Delay Profiles','Wait before automatic grabs to allow better releases to appear. Manual downloads bypass the delay. Missing upload dates use the first time Magarr saw the release.'),form=el('form'),rows=[];
 for(const profile of profiles.items){const current=settings.items.find(item=>item.profileId===profile.document.id)||{torrentMinutes:0,usenetMinutes:0,bypassScore:null},group=el('fieldset'),fields={};group.append(el('legend',profile.document.name));for(const [key,title]of [['torrentMinutes','Torrent delay (minutes)'],['usenetMinutes','Usenet delay (minutes)'],['bypassScore','Bypass at preference score (blank disables)']]){const input=el('input'),label=el('label',title);input.type='number';input.min=0;input.max=key==='bypassScore'?1000:10080;input.step=1;input.required=key!=='bypassScore';input.value=current[key]??'';label.append(input);group.append(label);fields[key]=input;}const prefLabel=el('label','Preferred protocol at equal quality'),preferred=el('select');for(const value of ['none','torrent','usenet']){const option=el('option',value);option.value=value;option.selected=value===(current.preferredProtocol||'none');preferred.append(option);}prefLabel.append(preferred);group.append(prefLabel);fields.preferredProtocol=preferred;const tagLabel=el('label','Apply delay to tags (no selection means all magazines)'),tagInput=el('select');tagInput.multiple=true;for(const tag of tags.items){const option=el('option',tag.label);option.value=tag.id;option.selected=(current.tagIds||[]).includes(tag.id);tagInput.append(option);}tagLabel.append(tagInput);group.append(tagLabel);fields.tagIds=tagInput;form.append(group);rows.push({profileId:profile.document.id,fields});}
 const save=el('button','Save delay profiles','primary'),message=el('p');form.append(save,message);panel.append(form);pageHost.append(panel);form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{settings=await api('delay-profiles',{method:'PUT',body:JSON.stringify({expectedRevision:settings.revision,items:rows.map(({profileId,fields})=>({profileId,...Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,key==='preferredProtocol'?input.value:key==='tagIds'?[...input.selectedOptions].map(option=>option.value):key==='bypassScore'&&input.value===''?null:Number(input.value)]))}))})});message.textContent='Saved. Applies immediately to automatic downloads.';}catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
}

async function outboundProxyControls(){
 const pageHost=$('content'),pageSequence=renderSequence;
 let data=await api('outbound-proxy');const panel=card('Proxy',data.scope),form=el('form'),fields={};for(const [key,title,type]of [['enabled','Use proxy','checkbox'],['url','Proxy URL (HTTP or HTTPS)','url'],['bypass','Bypass hosts (comma separated)','text'],['username','Proxy username (blank keeps saved)','text'],['password','Proxy password (blank keeps saved)','password'],['clearCredentials','Clear saved proxy credentials','checkbox']]){const label=el('label',title),input=el('input');input.type=type;input.autocomplete='off';if(type==='checkbox')input.checked=!!data[key];else input.value=data[key]||'';label.append(input);form.append(label);fields[key]=input;}
 const save=el('button','Save proxy','primary'),message=el('p',data.credentialsConfigured?'Credentials are stored.':'No proxy credentials stored.');form.append(save,message);panel.append(form);pageHost.append(panel);form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{data=await api('outbound-proxy',{method:'PUT',body:JSON.stringify({expectedRevision:data.revision,...Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.type==='checkbox'?input.checked:input.value]))})});fields.username.value='';fields.password.value='';fields.clearCredentials.checked=false;message.textContent='Saved. Restart Magarr to apply.';}catch(error){message.textContent=error.message;}finally{save.disabled=false;}};
}

let progressHost=null;
async function refreshDownloadProgress(){
 const host=$('content');
 if(progressHost===host||!authenticated||view!=='queue'||document.hidden||host.getAttribute('aria-busy')==='true'||!host.querySelector('table'))return;
 progressHost=host;
 try{
  const data=await api('download-progress');
  if(!host.isConnected||view!=='queue'||!authenticated)return;
  for(const table of host.querySelectorAll('table')){
   const controller=enhancedTables.get(table);
   updateDownloadProgress(table,data,{rows:controller?.rows,renderProgress:renderQueueProgress});
   controller?.redraw();
  }
 }catch(error){if(host.isConnected&&view==='queue'&&authenticated)$('message').textContent=error.message;}
 finally{if(progressHost===host)progressHost=null;}
}
setInterval(refreshDownloadProgress,15000);

const queueLifecycle=createQueueLifecycle({
 getPage:()=>authenticated&&view==='queue'&&!document.hidden&&$('content').getAttribute('aria-busy')!=='true'?$('content'):null,
 loadJobs:()=>api('jobs'),
 safeToRefresh:host=>!document.querySelector('dialog[open]')&&!host.querySelector('details[open],td button:disabled,form')&&
  !(host.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea')),
 onDeferred:host=>{
  if(host.querySelector('[data-queue-pending]'))return;
  const note=el('p','Queue changes are ready. They will appear after you finish the current action.','muted');
  note.dataset.queuePending='true';
  host.prepend(note);
 },
 applyJobs:async queueItems=>{
  const expectedSequence=renderSequence+1,scroll=window.scrollY;
  const snapshots=[...$('content').querySelectorAll('table')].map(t=>({
   state:enhancedTables.get(t)?.capture(),left:t.parentElement.scrollLeft
  }));
  await render({queueItems});
  if(!authenticated||view!=='queue'||renderSequence!==expectedSequence)return;
  [...$('content').querySelectorAll('table')].forEach((table,i)=>{
   if(!snapshots[i]?.state)return;
   enhancedTables.get(table)?.restore(snapshots[i].state);
   table.parentElement.scrollLeft=snapshots[i].left;
  });
  window.scrollTo({top:scroll});
 },
 onError:error=>{if(authenticated&&view==='queue')$('message').textContent=error.message;}
});
setInterval(()=>{void queueLifecycle.poll();if(authenticated&&!document.hidden)void refreshSidebarBadges();},15000);
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden){void queueLifecycle.poll();void refreshDownloadProgress();if(authenticated)void refreshSidebarBadges();}
});
