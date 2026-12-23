// Read-only health checks. Connectivity is explicitly excluded unless tested on demand.
export function systemHealth({roots=[],disks=[],jobs=[],clients=[],tasks=[],profileCount=0,damagedRecords=0,minimumFreeSpaceMiB=0,pdfInspector,checkedAt=new Date().toISOString()}={}){
 const items=[],add=(id,severity,message,target)=>items.push({id,severity,message,target});
 for(const root of roots){if(!root.available)add('root:'+root.id,'error',root.label+' is unavailable.','#settings/media');else if(Number.isFinite(root.freeSpace)&&root.freeSpace<minimumFreeSpaceMiB*1048576)add('space:'+root.id,'warning',root.label+' is below the configured free-space reserve.','#settings/media');}
 for(const disk of disks.filter(d=>d.label==='Downloads')){if(disk.unavailable)add('download-path','error','The download folder is unavailable.','#settings/media');else if(Number.isFinite(disk.free)&&disk.free<minimumFreeSpaceMiB*1048576)add('download-space','warning','The download folder is below the configured free-space reserve.','#settings/media');}
 const attention=jobs.filter(j=>j.state==='attention').length;if(attention)add('acquisitions','warning',attention+' acquisitions require attention.','#queue');
 const pending=clients.filter(c=>c.restartRequired).length;if(pending)add('clients-restart','warning',pending+' download client changes require a restart.','#settings/clients');
 if(damagedRecords)add('damaged-records','error',damagedRecords+' saved magazine records are damaged and hidden. Restore a backup taken before the damage.','#backups');
 if(!profileCount)add('profiles','error','No quality profiles are configured.','#settings/profiles');
 // Only a definite false is reported: callers that do not know leave it undefined.
 if(pdfInspector===false)add('pdf-inspector','error','The PDF inspector (Poppler pdfinfo) is not set up, so PDF issues cannot be checked or imported. Run Magarr setup again, or enter the PDF inspector path under Settings → General.','#settings/general');
 for(const task of tasks.filter(t=>t.enabled&&['failed','interrupted'].includes(t.state)))add('task:'+task.id,'warning',task.name+' '+(task.state==='failed'?'failed on its last run.':'was interrupted during its last run.'),'#tasks');
 return {checkedAt,status:items.some(i=>i.severity==='error')?'error':items.length?'warning':'healthy',items,scope:'Local paths, free-space reserve, saved acquisition state, configuration and task outcomes. Provider connectivity is tested separately.'};
}
