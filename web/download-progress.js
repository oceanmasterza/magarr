function torrentStateLabel(item){if(!item)return 'Unknown';if(item.activity==='paused'&&item.seeding)return 'paused seeding';if(item.activity&&item.activity!=='unknown')return item.activity;return item.clientState||item.status||'Unknown';}
export function updateDownloadProgress(root,data,{rows=null,renderProgress=null}={}){
 const items=new Map(data.items.map(item=>[item.jobId,item]));
 for(const row of rows||root.querySelectorAll('[data-download-job]')){
  const item=items.get(row.dataset.downloadJob);
  for(const cell of row.querySelectorAll('[data-transfer-field]')){
   const field=cell.dataset.transferField;
   if(!item){cell.textContent='Unknown';continue;}
   if(field==='progress'){
    if(renderProgress){renderProgress(cell,item,document);continue;}
    if(!Number.isFinite(item.percent)){cell.textContent=item.status==='available'?'Unknown':item.status;continue;}
    const bar=document.createElement('progress');
    bar.max=100;
    bar.value=item.percent;
    bar.setAttribute('aria-label','Download progress');
    cell.replaceChildren(bar,document.createTextNode(' '+item.percent.toFixed(1)+'%'));
   }else if(field==='client')cell.textContent=item.client;
   else if(field==='state')cell.textContent=torrentStateLabel(item);
   else if(field==='eta')cell.textContent=!Number.isFinite(item.etaSeconds)?'Unknown':item.etaSeconds<60?item.etaSeconds+'s':Math.floor(item.etaSeconds/3600)+'h '+Math.floor(item.etaSeconds%3600/60)+'m';
   else if(field==='speed')cell.textContent=!Number.isFinite(item.speedBytesPerSecond)?'Unknown':(item.speedBytesPerSecond/1048576).toFixed(2)+' MiB/s';
  }
 }
}
