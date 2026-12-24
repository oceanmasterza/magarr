import {enhancePersistentTable} from './table-preferences.js';
import {issueDateKey,formatIssueDate,plural,sortByDateNewestFirst} from './issue-order.mjs';

const statusLabels={missing:'Missing','in-progress':'In progress',attention:'Needs attention','metadata-review':'Metadata review',available:'Downloaded'};
const metadataLabels={forecast:'Estimated','publisher-verified':'Publisher verified','user-verified':'Verified by you',unverified:'Unverified'};
const metadataTitles={forecast:'Forecast from the publication schedule; not confirmed by the publisher yet.','publisher-verified':'Confirmed against the publisher catalogue.','user-verified':'Confirmed or edited by you.',unverified:'Not confirmed by any source yet.'};
export function renderWantedIssues(host,api,{items=[],onInteractiveSearch,onManageMonitor,onDirectDownload,onUnmonitorSelected,onManualImport,checkIndexers=false,onQueued=()=>{},toolbarHost=null,dateSettings={},storage=globalThis.localStorage,document=globalThis.document}={}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);return n;},panel=el('section'),bar=el('div'),selected=new Set(),boxes=new Map();bar.className='arr-toolbar';
 const selectPage=el('button','Select Page'),clear=el('button','Clear Selection'),search=el('button','Search Selected'),confirm=el('button','Confirm automatic searches'),cancel=el('button','Cancel'),selection=el('p'),message=el('p'),review=el('div');
 for(const button of [selectPage,clear,search,confirm,cancel])button.type='button';message.setAttribute('role','status');selection.setAttribute('aria-live','polite');review.hidden=true;const notice=el('p');const reviewActions=el('div');reviewActions.className='button-row';reviewActions.append(confirm,cancel);confirm.className='primary';review.className='wanted-review';review.append(notice,reviewActions);panel.className='wanted-issues';selection.className='muted';const separator=()=>{const n=el('span');n.className='page-toolbar-separator';return n;};const indexerNotice=el('p');indexerNotice.className='alert warning';indexerNotice.hidden=true;bar.append(search);panel.append(...(toolbarHost?[]:[bar]),indexerNotice,selection,review,message);
 const searchAll=el('button','Search All');
 searchAll.type='button';
 searchAll.title='Review automatic searches for every monitored missing issue, including other pages.';
 bar.append(searchAll);
 const unmonitor=el('button','Unmonitor Selected'),manual=el('button','Manual Import');unmonitor.type=manual.type='button';
 manual.title='Copy a document you already have into the library.';
 if(onUnmonitorSelected)bar.append(separator(),unmonitor);if(onManualImport){bar.append(separator(),manual);manual.onclick=()=>onManualImport();}
 bar.append(separator(),selectPage,clear);
 // On the page the buttons sit in the toolbar, as on Sonarr's Wanted.
 if(toolbarHost){bar.className='page-toolbar-group';for(const button of [selectPage,clear,search,searchAll,unmonitor,manual])button.className='page-toolbar-button';toolbarHost.append(bar);}
 const table=el('table'),head=el('thead'),headers=el('tr'),body=el('tbody');table.className='arr-table';for(const text of ['Selection','Magazine','Edition','Issue','Issue title','Cover date','Status','Actions'])headers.append(el('th',text));headers.children[0]?.setAttribute?.('aria-label','Selection');head.append(headers);table.append(head,body);panel.append(table);host.append(panel);
 let busy=false,reviewIds=null,indexerMissing=false;
 const eligible=item=>item.status==='missing'&&item.monitored===true;
 // As in Sonarr, Wanted lists what is out: an issue whose date is still to come is not missing yet.
 const byId=new Map(sortByDateNewestFirst(items.filter(i=>i.status!=='available'&&i.released!==false)).map(i=>[i.issueId,i]));
 const eligibleIds=[...byId.values()].filter(eligible).map(item=>item.issueId);
 const update=()=>{
  selection.textContent=selected.size?plural(selected.size,'issue')+' selected':'';
  search.disabled=clear.disabled=unmonitor.disabled=busy||!selected.size;
  searchAll.disabled=selectPage.disabled=busy||!eligibleIds.length;searchAll.title=eligibleIds.length?'Review automatic searches for every monitored missing issue, including other pages.':'No missing issue is monitored. Turn on monitoring for a magazine or an issue first.';search.title=unmonitor.title=selected.size?'':'Select one or more monitored missing issues first.';
  confirm.disabled=cancel.disabled=busy;
  for(const [id,box]of boxes){box.checked=selected.has(id);box.disabled=busy||!eligible(byId.get(id));}
 };
 const action=(label,callback,item,icon)=>{
  const button=el('button',icon?undefined:label);if(icon){button.className='icon-button icon-'+icon;button.setAttribute('aria-label',label);}
  button.type='button';
  button.onclick=async()=>{
   if(busy||button.disabled||panel.isConnected===false)return;
   button.disabled=true;
   try{await callback(item);}
   catch(error){message.textContent=error.message;}
   finally{button.disabled=false;}
  };
  return button;
 };
 const data=item=>({issueId:item.issueId,status:item.status,monitored:String(item.monitored)});
 const cellsOf=item=>[[item.publication],[item.edition==='Edition unspecified'?'—':item.edition,'cell-nowrap'],[item.number||'—','cell-nowrap'],[item.coverLabel,'cell-nowrap'],[formatIssueDate(item.coverDate,dateSettings),'cell-nowrap'],[(statusLabels[item.status]||item.status)+(item.monitored?'':' · Unmonitored'),'cell-nowrap',metadataTitles[item.metadataStatus]]];
 const sortOf=item=>{const values=[];values[5]=issueDateKey(item);return values;};
 const createRow=item=>{
  const row=el('tr');Object.assign(row.dataset,data(item));const selectionCell=el('td'),box=el('input');box.type='checkbox';box.setAttribute('aria-label','Select '+item.publication+' '+item.coverLabel);boxes.set(item.issueId,box);box.onchange=()=>{if(busy||!eligible(item))return;box.checked?selected.add(item.issueId):selected.delete(item.issueId);review.hidden=true;reviewIds=null;update();};selectionCell.append(box);row.append(selectionCell);
  for(const [text,kind,title] of cellsOf(item)){const cell=el('td',text);if(kind)cell.className=kind;if(title)cell.title=title;row.append(cell);}
  const actions=el('td'),actionRow=actions;actions.className='cell-actions';
  if(onInteractiveSearch){const b=action('Interactive Search',onInteractiveSearch,item,'interactive');b.title='Search every source for '+item.publication+' '+item.coverLabel+' and choose a release yourself';actionRow.append(b);}
  if(onManageMonitor){const b=action('Monitoring',onManageMonitor,item,'monitoring');b.title='Change monitoring for '+item.publication+' '+item.coverLabel;actionRow.append(b);}
  if(onDirectDownload){const b=action('Add direct download',onDirectDownload,item,'download');b.title='Paste a link to a file for '+item.publication+' '+item.coverLabel+' on the Direct Downloads page';actionRow.append(b);}
  row.append(actions);
  box.checked=selected.has(item.issueId);box.disabled=busy||!eligible(item);
  return row;
 };
 const actionText=(onInteractiveSearch?'Interactive Search':'')+(onManageMonitor?'Monitoring':'')+(onDirectDownload?'Add direct download':'');
 const records=[...byId.values()].map(item=>({dataset:data(item),create:()=>createRow(item),sortValues:sortOf(item),values:['',...cellsOf(item).map(([text])=>text),actionText].map(String)}));
 const controller=enhancePersistentTable(table,{viewId:'wanted.missing',storage,records,filters:[{id:'monitored-missing',label:'Monitored missing',predicate:row=>row.dataset.status==='missing'&&row.dataset.monitored==='true'},{id:'unmonitored',label:'Unmonitored',predicate:row=>row.dataset.monitored==='false'},{id:'attention',label:'Attention',predicate:row=>row.dataset.status==='attention'},{id:'in-progress',label:'In progress',predicate:row=>row.dataset.status==='in-progress'},{id:'metadata-review',label:'Metadata review',predicate:row=>row.dataset.status==='metadata-review'}]});
 selectPage.onclick=()=>{if(busy)return;for(const row of body.rows){const item=byId.get(row.dataset.issueId);if(eligible(item))selected.add(item.issueId);}review.hidden=true;reviewIds=null;update();};clear.onclick=()=>{if(busy)return;selected.clear();review.hidden=true;reviewIds=null;update();};cancel.onclick=()=>{if(!busy){review.hidden=true;reviewIds=null;}};
 search.onclick=()=>{if(busy||!selected.size||panel.isConnected===false)return;reviewIds=[...selected];notice.textContent='Queue '+reviewIds.length+' selected monitored missing issues? Searches run one at a time and may automatically download eligible releases.';if(indexerMissing)notice.textContent+=' No indexer is set up yet (Settings → Indexers), so these searches will find no torrent or Usenet release until you add one.';review.hidden=false;};
 unmonitor.onclick=async()=>{if(busy||!selected.size||!onUnmonitorSelected||panel.isConnected===false)return;busy=true;review.hidden=true;reviewIds=null;update();const ids=[...selected];try{const result=await onUnmonitorSelected(ids.map(id=>byId.get(id)));for(const id of ids)selected.delete(id);{const changed=result?.changed??ids.length;message.textContent=changed+(changed===1?' issue is':' issues are')+' no longer monitored.';}}catch(error){message.textContent=error.message;}finally{busy=false;update();}};
 if(checkIndexers)Promise.all([Promise.resolve().then(()=>api('ui-settings')),Promise.resolve().then(()=>api('indexer-instances')).catch(()=>null)]).then(([data,own])=>{const connections=data?.connections?.document;if(!connections||connections.prowlarr||connections.newznab||own?.items?.length)return;indexerMissing=true;const link=el('a','Settings → Indexers');link.href='#settings/indexers';indexerNotice.replaceChildren(document.createTextNode('No indexer is set up yet, so a search cannot find torrent or Usenet releases. Add one under '),link,document.createTextNode('.'));indexerNotice.hidden=false;}).catch(()=>{});
 searchAll.onclick=()=>{
  if(busy||!eligibleIds.length||panel.isConnected===false)return;
  for(const id of eligibleIds)selected.add(id);
  update();
  search.onclick();
  notice.textContent='All pages and filters: '+notice.textContent;
 };
 confirm.onclick=async()=>{if(busy||!reviewIds?.length||panel.isConnected===false)return;busy=true;update();let queued=0,skipped=0;try{for(let offset=0;offset<reviewIds.length;offset+=100){if(panel.isConnected===false)break;const batch=reviewIds.slice(offset,offset+100),result=await api('monitors/search',{method:'POST',body:JSON.stringify({issueIds:batch})});for(const id of result.queued||[])selected.delete(id);queued+=(result.queued||[]).length;skipped+=(result.skipped||[]).length;message.textContent=queued+' searches queued; '+skipped+' skipped because monitoring or acquisition state changed.';}review.hidden=true;reviewIds=null;if(panel.isConnected!==false)await onQueued({queued,skipped});}catch(error){review.hidden=true;reviewIds=null;message.textContent=queued+' searches queued before an error: '+error.message+'. Successful batches were cleared from the selection; review the remaining selection before retrying.';}finally{busy=false;update();}};
 if(!byId.size){const empty=el('div');empty.className='empty-state';empty.append(el('p','No missing issues'));panel.append(empty);}
 update();return {panel,table,controller,controls:{selectPage,clear,search,searchAll,unmonitor,manual,confirm,cancel,selection,message,review,indexerNotice},selected,boxes};
}
