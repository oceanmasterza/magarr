// System > Tasks, after Sonarr: Scheduled (Name, Interval, Last Execution, Last Duration, Next Execution, run) and Queue.
import {retryDelay} from './api-client.js';
const units=[[86400,'a day','days'],[3600,'an hour','hours'],[60,'a minute','minutes'],[1,'a second','seconds']];
// "15 minutes", "a day", "6 hours": the interval in its largest whole unit.
export function formatInterval(seconds){
 if(!Number.isFinite(seconds)||seconds<=0)return '—';
 for(const [size,one,many] of units){if(seconds<size)continue;const count=Math.round(seconds/size*10)/10;return count===1?one:count+' '+many;}
 return '—';
}
export function formatDuration(ms){
 if(!Number.isFinite(ms)||ms<0)return '—';
 const total=Math.round(ms/1000),pad=value=>String(value).padStart(2,'0');
 return pad(Math.floor(total/3600))+':'+pad(Math.floor(total/60)%60)+':'+pad(total%60);
}
const stateNames={succeeded:'Completed',failed:'Failed',skipped:'Nothing to do',running:'Running',interrupted:'Interrupted','never-run':'Never'};
export const taskState=state=>stateNames[state]||'Unknown';
const errorNames={task_failed:'Failed',task_reported_failure:'Failed',process_interrupted:'Interrupted'};
export async function renderTaskCommands(host,api,{document=globalThis.document,pollMs=2000,formatTime=value=>new Date(value).toLocaleString()}={}){
 const el=(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(className)n.className=className;return n;},panel=el('section'),notice=el('p'),table=el('table'),history=el('div');
 panel.className='task-commands';table.className='arr-table task-table';notice.setAttribute('role','status');panel.append(el('h2','Scheduled'),notice,table,history);host.append(panel);
 let stopped=false,timer=null,loading=false,seenConnected=panel.isConnected;const mountDeadline=Date.now()+60000,pending=new Set();let drawn='',failures=0,failure='';
 const live=()=>!stopped&&panel.isConnected,date=value=>value===null||value===undefined?'Never':formatTime(value);
 async function refresh(initial=false){
  if(stopped||(!initial&&!live())||loading)return;loading=true;
  try{
   const data=await api('tasks');if(stopped||(!initial&&!live()))return;
   failures=0;if(failure&&notice.textContent===failure)notice.textContent='';failure='';
   const current=JSON.stringify([data,[...pending]]);if(current===drawn)return;drawn=current;
   table.replaceChildren();const head=el('tr');for(const label of ['Name','Interval','Last Execution','Last Duration','Next Execution','Actions'])head.append(el('th',label));table.append(head);
   for(const item of data.items){
    const row=el('tr'),actions=el('td'),run=el('button',undefined,'icon-button icon-run'),busy=item.running||pending.has(item.id),problem=!item.running&&errorNames[item.lastError];
    run.type='button';run.disabled=!item.enabled||busy;run.title=!item.enabled?'Disabled':busy?'Running':'Run now';run.setAttribute('aria-label',run.title+': '+item.name);
    for(const value of [item.name,item.enabled?formatInterval(item.intervalSeconds):'Disabled',date(item.lastStartedAt)+(problem?' · '+problem:''),formatDuration(item.lastDurationMs),item.running?'Now':!item.enabled||item.nextRunAt===null||item.nextRunAt===undefined?'—':date(item.nextRunAt)])row.append(el('td',value));
    if(problem)row.children[2].className='task-failed';
    run.onclick=async()=>{
     if(run.disabled||!live())return;pending.add(item.id);run.disabled=true;notice.textContent='';
     try{const result=await api('tasks/run',{method:'POST',body:JSON.stringify({id:item.id})});if(live())notice.textContent=item.name+': '+taskState(result.state);}
     catch(e){if(!stopped&&(initial||live()))notice.textContent=e.message;}
     finally{pending.delete(item.id);await refresh();}
    };
    actions.append(run);row.append(actions);table.append(row);
   }
   history.replaceChildren(el('h2','Queue'));
   const runs=el('table');runs.className='arr-table task-table';const headings=el('tr');for(const label of ['Name','Trigger','Status','Started','Ended','Duration'])headings.append(el('th',label));runs.append(headings);
   for(const item of data.runs||[]){const row=el('tr');for(const value of [item.name,item.trigger==='manual'?'Manual':'Scheduled',taskState(item.state),date(item.startedAt),item.finishedAt===null||item.finishedAt===undefined?'—':date(item.finishedAt),formatDuration(item.durationMs)])row.append(el('td',value));runs.append(row);}
   history.append(data.runs?.length?runs:el('p','No tasks have run','muted'));
  }catch(e){failures++;if(live())notice.textContent=failure=e.message;}finally{loading=false;}
 }
 const poll=async()=>{if(stopped)return;if(!panel.isConnected){if(!seenConnected&&Date.now()<mountDeadline)timer=setTimeout(poll,pollMs);return;}seenConnected=true;if(!document.hidden)await refresh();if(live())timer=setTimeout(poll,retryDelay(pollMs,failures));};
 await refresh(true);if(!stopped)timer=setTimeout(poll,pollMs);
 return {panel,refresh,stop(){stopped=true;clearTimeout(timer);}};
}
