import {enhancePersistentTable} from './table-preferences.js';

export function renderWantedIssues(host,api,{items=[],onInteractiveSearch,onManageMonitor,onQueued=()=>{},storage=globalThis.localStorage,document=globalThis.document}={}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);return n;},panel=el('section'),bar=el('div'),selected=new Set(),boxes=new Map();bar.className='arr-toolbar';
 const selectPage=el('button','Select this page'),clear=el('button','Clear selection'),search=el('button','Search selected'),confirm=el('button','Confirm automatic searches'),cancel=el('button','Cancel'),selection=el('p'),message=el('p'),review=el('div');
 for(const button of [selectPage,clear,search,confirm,cancel])button.type='button';message.setAttribute('role','status');selection.setAttribute('aria-live','polite');review.hidden=true;const notice=el('p');review.append(notice,confirm,cancel);bar.append(selectPage,clear,search);panel.append(bar,selection,review,message);
 const searchAll=el('button','Search monitored missing');
 searchAll.type='button';
 searchAll.title='Review automatic searches for every monitored missing issue, including other pages.';
 bar.append(searchAll);
 const table=el('table'),head=el('thead'),headers=el('tr'),body=el('tbody');table.className='arr-table';for(const text of ['Selection','Publication','Edition','Issue','Cover label','Status','Monitored','Metadata','Actions'])headers.append(el('th',text));head.append(headers);table.append(head,body);panel.append(table);host.append(panel);
 let busy=false,reviewIds=null;
 const eligible=item=>item.status==='missing'&&item.monitored===true;
 const byId=new Map(items.filter(i=>i.status!=='available').map(i=>[i.issueId,i]));
 const eligibleIds=[...byId.values()].filter(eligible).map(item=>item.issueId);
 const update=()=>{
  selection.textContent=selected.size+' selected across all pages. Only monitored missing issues can be queued.';
  search.disabled=clear.disabled=busy||!selected.size;
  searchAll.disabled=selectPage.disabled=busy||!eligibleIds.length;
  confirm.disabled=cancel.disabled=busy;
  for(const [id,box]of boxes){box.checked=selected.has(id);box.disabled=busy||!eligible(byId.get(id));}
 };
 const action=(label,callback,item)=>{
  const button=el('button',label);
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
 for(const item of byId.values()){
  const row=el('tr');row.dataset.issueId=item.issueId;row.dataset.status=item.status;row.dataset.monitored=String(item.monitored);const selectionCell=el('td'),box=el('input');box.type='checkbox';box.setAttribute('aria-label','Select '+item.publication+' '+item.coverLabel);boxes.set(item.issueId,box);box.onchange=()=>{if(busy||!eligible(item))return;box.checked?selected.add(item.issueId):selected.delete(item.issueId);review.hidden=true;reviewIds=null;update();};selectionCell.append(box);row.append(selectionCell);
  for(const text of [item.publication,item.edition,item.number||'—',item.coverLabel,item.status,item.monitored?'Yes':'No',item.metadataStatus])row.append(el('td',text));
  const actions=el('td');
  if(onInteractiveSearch)actions.append(action('Interactive search',onInteractiveSearch,item));
  if(onManageMonitor)actions.append(action('Monitoring',onManageMonitor,item));
  row.append(actions);body.append(row);
 }
 const controller=enhancePersistentTable(table,{viewId:'wanted.missing',storage,filters:[{id:'monitored-missing',label:'Monitored missing',predicate:row=>row.dataset.status==='missing'&&row.dataset.monitored==='true'},{id:'unmonitored',label:'Unmonitored',predicate:row=>row.dataset.monitored==='false'},{id:'attention',label:'Attention',predicate:row=>row.dataset.status==='attention'},{id:'in-progress',label:'In progress',predicate:row=>row.dataset.status==='in-progress'},{id:'metadata-review',label:'Metadata review',predicate:row=>row.dataset.status==='metadata-review'}]});
 selectPage.onclick=()=>{if(busy)return;for(const row of body.rows){const item=byId.get(row.dataset.issueId);if(eligible(item))selected.add(item.issueId);}review.hidden=true;reviewIds=null;update();};clear.onclick=()=>{if(busy)return;selected.clear();review.hidden=true;reviewIds=null;update();};cancel.onclick=()=>{if(!busy){review.hidden=true;reviewIds=null;}};
 search.onclick=()=>{if(busy||!selected.size||panel.isConnected===false)return;reviewIds=[...selected];notice.textContent='Queue '+reviewIds.length+' selected monitored missing issues? Searches run one at a time and may automatically download eligible releases. All existing torrents and original files are retained.';review.hidden=false;};
 searchAll.onclick=()=>{
  if(busy||!eligibleIds.length||panel.isConnected===false)return;
  for(const id of eligibleIds)selected.add(id);
  update();
  search.onclick();
  notice.textContent='All pages and filters: '+notice.textContent;
 };
 confirm.onclick=async()=>{if(busy||!reviewIds?.length||panel.isConnected===false)return;busy=true;update();let queued=0,skipped=0;try{for(let offset=0;offset<reviewIds.length;offset+=100){if(panel.isConnected===false)break;const batch=reviewIds.slice(offset,offset+100),result=await api('monitors/search',{method:'POST',body:JSON.stringify({issueIds:batch})});for(const id of result.queued||[])selected.delete(id);queued+=(result.queued||[]).length;skipped+=(result.skipped||[]).length;message.textContent=queued+' searches queued; '+skipped+' skipped because monitoring or acquisition state changed.';}review.hidden=true;reviewIds=null;if(panel.isConnected!==false)await onQueued({queued,skipped});}catch(error){review.hidden=true;reviewIds=null;message.textContent=queued+' searches queued before an error: '+error.message+'. Successful batches were cleared from the selection; review the remaining selection before retrying.';}finally{busy=false;update();}};
 if(!byId.size)message.textContent=items.length?'All catalogued issues have a recorded verified import.':'Add a magazine to start tracking missing issues.';
 update();return {panel,table,controller,controls:{selectPage,clear,search,searchAll,confirm,cancel,selection,message,review},selected,boxes};
}
