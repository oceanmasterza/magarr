import {failureText} from './source-health.mjs';
// Download clients and indexers that failed at least twice in a row, with their names. One failed poll is not shown.
export function failingSources({health,prefix,names={}}={}){return health?health.list(prefix).filter(row=>row.failures>=2).map(row=>({id:row.id.slice(prefix.length),name:names[row.id.slice(prefix.length)],reason:row.reason,detail:row.detail})).filter(row=>typeof row.name==='string'&&row.name):[];}
// Read-only health checks. Nothing is asked here: failingClients and failingIndexers are what polls, searches and
// the scheduled check (connection-checks.mjs) have recorded.
const additionStep=item=>({details:'its issue list could not be confirmed',issues:'its issue list could not be stored','root-folder':'its library folder could not be set',configuration:'its monitoring could not be set up',source:'its issue source could not be linked',cover:'its cover could not be fetched',monitoring:'its monitoring could not be set up',search:'its first search could not be started',tags:'its tags could not be assigned'})[item.lastError?.stage||item.stage]||'its setup did not finish';
export function systemHealth({roots=[],disks=[],jobs=[],clients=[],tasks=[],additions=[],profileCount=0,damagedRecords=0,recovered=[],dataFolder=null,minimumFreeSpaceMiB=0,pdfInspector,failingConnections=[],titleServer=null,failingClients=[],failingIndexers=[],noDownloadClient=false,noIndexer=false,checkedAt=new Date().toISOString()}={}){
 const items=[],add=(id,severity,message,target,wiki)=>items.push({id,severity,message,target,wikiUrl:'https://magarr.media/wiki/health-checks.html#'+wiki});
 for(const root of roots){if(!root.available)add('root:'+root.id,'error',root.label+' is unavailable.','#settings/media','root-folder-unavailable');else if(Number.isFinite(root.freeSpace)&&root.freeSpace<minimumFreeSpaceMiB*1048576)add('space:'+root.id,'warning',root.label+' is below the configured free-space reserve.','#settings/media','free-space');}
 for(const disk of disks.filter(d=>d.label==='Downloads')){if(disk.unavailable)add('download-path','error','The download folder is unavailable.','#settings/media','download-folder-unavailable');else if(Number.isFinite(disk.free)&&disk.free<minimumFreeSpaceMiB*1048576)add('download-space','warning','The download folder is below the configured free-space reserve.','#settings/media','free-space');}
 const attention=jobs.filter(j=>j.state==='attention'&&!j.removedFromList).length;if(attention)add('acquisitions','warning',attention+(attention===1?' download needs attention.':' downloads need attention.'),'#queue','downloads-need-attention');
 // As upstream DownloadClientStatusCheck and IndexerStatusCheck: an error when every one is down, a warning otherwise.
 const enabledClients=clients.filter(c=>c.enabled).length;
 for(const client of failingClients)add('client:'+client.id,enabledClients&&failingClients.length>=enabledClients?'error':'warning','Download client '+client.name+' is unavailable. '+failureText(client.reason),'#settings/clients','download-client-unavailable');
 for(const indexer of failingIndexers)add('indexer:'+indexer.id,'warning','Indexer '+indexer.name+' is unavailable. '+failureText(indexer.reason),'#settings/indexers','indexer-unavailable');
 if(noDownloadClient)add('no-download-client','warning','No download client is available.','#settings/clients','no-download-client');
 if(noIndexer)add('no-indexer','warning','No indexer is available.','#settings/indexers','no-indexer');
 const pending=clients.filter(c=>c.restartRequired).length;if(pending)add('clients-restart','warning',pending+(pending===1?' download client change needs':' download client changes need')+' a restart.','#settings/clients','download-client-restart');
 // Magazines that were added, but whose background steps (issue list, folder, source) did not complete.
 if(additions.length)add('magazine-additions','warning',additions.length===1?'"'+additions[0].title+'" was added, but '+additionStep(additions[0])+'.':additions.length+' magazines were added, but their setup did not finish.','#tasks','magazine-added-not-finished');
 if(damagedRecords)add('damaged-records','error',damagedRecords+' saved magazine records are damaged and hidden. Restore a backup taken before the damage.','#backups','damaged-records');
 // Every save goes to this disk. With less than 100 MB a backup or a larger save can fail half-way.
 if(dataFolder&&Number.isFinite(dataFolder.free)&&dataFolder.free<104857600)add('data-space','error','The disk with the Magarr data folder has less than 100 MB free. Changes and backups can fail until space is freed.','#system','data-folder-space');
 // What start-up did to data files it could not use (store-recovery.mjs).
 for(const notice of recovered){
  const id='file:'+(notice.keptAs||notice.file);
  if(notice.kind==='replaced')add(id,'warning',notice.file+' was damaged and a new one was started. The damaged file is kept as '+notice.keptAs+'.','#backups','data-file-damaged');
  else if(notice.kind==='cleared')add(id,'warning',notice.file+' was damaged and was emptied. '+notice.label+' starts without its saved data.','#system','data-file-damaged');
  else if(notice.kind==='restored')add(id,'warning',notice.file+' was damaged. '+(notice.savedAt?'The copy saved at '+notice.savedAt:'The last saved copy')+' is in use; the damaged file is kept as '+notice.keptAs+'.','#settings/general','data-file-damaged');
  else if(notice.kind==='unavailable')add(id,'error',notice.file+' could not be opened ('+notice.reason+') and was not changed. '+notice.label+' runs without its saved data until Magarr restarts.','#system','data-file-unavailable');
  else if(notice.kind==='api-key')add(id,'warning','The API key file was damaged and a new API key was made. Programs that used the old key need the new one.','#settings/general','data-file-damaged');
  else if(notice.kind==='read-only')add(id,'error',notice.file+' is read-only, so changes cannot be saved. Allow Magarr to write to it and restart Magarr.','#system','data-file-unavailable');
  else if(notice.kind==='emptied')add(id,'error',notice.file+' was an empty file when Magarr started.'+(notice.searchesOff?' The download history is gone, so automatic searches are off until the next start.':'')+' Restore a backup.','#backups','data-file-damaged');
 }
 if(!profileCount)add('profiles','error','No quality profiles are configured.','#settings/profiles','no-quality-profiles');
 // Only a definite false is reported: callers that do not know leave it undefined.
 if(pdfInspector===false)add('pdf-inspector','error','The PDF inspector (Poppler pdfinfo) is not set up, so PDF issues cannot be checked or imported. Run Magarr setup again, or enter the PDF inspector path under Settings → General.','#settings/general','pdf-inspector');
 if(failingConnections.length)add('connections','warning','Notifications unavailable due to failures: '+failingConnections.map(item=>item.name).join(', '),'#settings/connect','notifications-failing');
 // What the last search showed; the server is not asked here.
 if(titleServer?.configured&&titleServer.state==='unreachable')add('title-server','warning','The Magarr title server is not answering. Add New and Bulk Import list titles from your library and your other sources until it does.','#discover','title-server');
 if(titleServer?.configured&&titleServer.state==='certificate')add('title-server','warning','The Magarr title server answered with a certificate this copy of Magarr does not expect. Install the current Magarr to use the title server again.','#discover','title-server');
 for(const task of tasks.filter(t=>t.enabled&&['failed','interrupted'].includes(t.state)))add('task:'+task.id,'warning',task.name+' '+(task.state==='failed'?'failed on its last run.':'was interrupted during its last run.'),'#tasks','task-failed');
 return {checkedAt,status:items.some(i=>i.severity==='error')?'error':items.length?'warning':'healthy',items,scope:'Folders, free space, downloads, profiles, tasks, and download clients and indexers that keep failing.'};
}
