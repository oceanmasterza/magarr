// System > Log Files, as in Sonarr: the files Magarr writes, each with a download link, and Clear.
import {formatSize,plural} from './issue-order.mjs';
import {confirmAction} from './form-controls.js';
export async function renderLogFiles(host,api,{document=globalThis.document,appBase='',formatTime=value=>new Date(value).toLocaleString(),confirm=confirmAction,toolbarHost=null}={}){
 const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);if(className)node.className=className;return node;};
 const panel=el('section',undefined,'log-files'),status=el('p'),list=el('div'),refresh=el('button','Refresh'),clear=el('button','Clear'),bar=el('div',undefined,toolbarHost?'page-toolbar-group':'arr-toolbar');
 status.setAttribute('role','status');refresh.type=clear.type='button';if(toolbarHost)refresh.className=clear.className='page-toolbar-button';
 bar.append(refresh,clear);(toolbarHost||panel).append(bar);panel.append(status,list);host.append(panel);
 let busy=false;
 const draw=async()=>{
  const data=await api('log-files');
  list.replaceChildren();clear.disabled=!data.items.length;
  if(!data.items.length){list.append(el('p','No log files','muted'));return data;}
  const table=el('table',undefined,'arr-table'),head=el('tr');for(const name of ['Filename','Last Write Time','Size','Actions'])head.append(el('th',name));table.append(head);
  for(const item of data.items){
   const row=el('tr'),actions=el('td',undefined,'cell-actions'),download=el('a','Download');
   download.href=appBase+'/api/v1/log-files/'+encodeURIComponent(item.name);download.download=item.name;download.setAttribute('aria-label','Download '+item.name);
   const size=el('td',formatSize(item.size)),time=el('td',formatTime(item.lastWriteTime));size.dataset.sortValue=String(item.size).padStart(15,'0');time.dataset.sortValue=item.lastWriteTime;
   actions.append(download);row.append(el('td',item.name),time,size,actions);table.append(row);
  }
  list.append(table);return data;
 };
 const run=async action=>{if(busy)return;busy=true;refresh.disabled=true;status.textContent='';try{await action();}catch(error){status.textContent=error.message;}finally{busy=false;refresh.disabled=false;}};
 refresh.onclick=()=>run(draw);
 clear.onclick=()=>run(async()=>{
  if(!await confirm({title:'Clear Log Files',message:'Are you sure you want to delete all log files?',confirmText:'Clear'}))return;
  const result=await api('log-files',{method:'DELETE',body:'{}'});await draw();
  if(result.kept)status.textContent=plural(result.kept,'log file is','log files are')+' in use and '+(result.kept===1?'was':'were')+' kept';
 });
 await run(draw);
 return {panel,controls:{refresh,clear,status,list}};
}
