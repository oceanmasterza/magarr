// The page toolbar of a magazine, in the order of Sonarr's series page.
export function renderPublicationActions(host,{document=globalThis.document,publicationId,issues=[],bindings=[],api,onHistory,onMonitoring,onExpand,onRename,onManage,onAddIssue,onEdit,onDelete,statusHost=host,rightHost=null,toolbar=false}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;},bar=el('div'),right=el('div'),status=el('p');
 bar.className=right.className=toolbar?'page-toolbar-group':'arr-toolbar';status.setAttribute('role','status');status.className='publication-actions-status';
 const add=(label,handler,target=bar)=>{const b=el('button',label);b.type='button';if(toolbar)b.className='page-toolbar-button';if(!handler){b.disabled=true;target.append(b);return b;}b.onclick=async()=>{if(b.disabled)return;b.disabled=true;status.textContent='';try{await handler();}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};target.append(b);return b;};
 const separator=()=>{const s=el('span');s.className='page-toolbar-separator';bar.append(s);};
 const refresh=add('Refresh & Scan',async()=>{
  let failed=0;for(const mapping of bindings.filter(b=>!b.completed)){try{await api('metadata-sources/preview',{method:'POST',body:JSON.stringify({mappingId:mapping.id})});}catch{failed++;}}
  const result=await api('library/verify-publication',{method:'POST',body:JSON.stringify({publicationId})});
  const counts=Object.entries(result?.counts||{}).filter(([,count])=>count).map(([key,count])=>count+' '+key);
  status.textContent=[...(counts.length?counts:['No issue files']),...(failed?[failed+(failed===1?' source failed':' sources failed')]:[]),...(result?.truncated?['limit reached']:[])].join(' · ');
 });refresh.title='Refresh information and scan disk';
 const search=add('Search Monitored',async()=>{const ids=issues.map(i=>i.id);let queued=0;for(let at=0;at<ids.length;at+=100){const r=await api('monitors/search',{method:'POST',body:JSON.stringify({issueIds:ids.slice(at,at+100)})});queued+=r.queued.length;status.textContent=queued===1?'1 search queued':queued+' searches queued';}if(!ids.length)status.textContent='No issues';});
 separator();
 if(onRename)add('Preview Rename',onRename);
 if(onManage)add('Manage Issues',onManage);
 if(onAddIssue)add('Add Issue',onAddIssue);
 add('History',onHistory&&(()=>onHistory(publicationId)));
 separator();
 add('Issue Monitoring',onMonitoring&&(()=>onMonitoring()));
 if(onEdit)add('Edit',onEdit);
 if(onDelete)add('Delete',onDelete);
 const expandHost=rightHost?right:bar;
 if(!rightHost)separator();
 add('Expand All',onExpand&&(()=>onExpand(true)),expandHost);add('Collapse All',onExpand&&(()=>onExpand(false)),expandHost);
 host.append(bar);if(rightHost)rightHost.append(right);statusHost.append(status);
 return {bar,right,status,controls:{refresh,search}};
}
