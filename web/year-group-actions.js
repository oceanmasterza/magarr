import {issueMonitorPayload} from './issue-actions.js';

// Keep year bucketing and eligibility identical to src/year-group-actions.mjs.
// This file does not import that module: the browser only serves files from web/.

function coverDateOf(issue){
 if(issue?.document&&typeof issue.document==='object'&&Object.hasOwn(issue.document,'coverDate'))return issue.document.coverDate;
 return issue?.coverDate;
}
export function coverYearKey(issue){
 const date=coverDateOf(issue);
 if(typeof date!=='string'||date.length===0)return 'Undated';
 return date.slice(0,4);
}
function issueId(issue){return issue?.id||issue?.issueId||null;}
function eachIssue(issues){return Array.isArray(issues)?issues:[];}
export function issueIdsForYear(issues,year){
 const key=String(year),ids=[];
 for(const issue of eachIssue(issues)){
  if(coverYearKey(issue)!==key)continue;
  const id=issueId(issue);
  if(id&&!ids.includes(id))ids.push(id);
 }
 return ids;
}
const verifiedMetadata=new Set(['publisher-verified','user-verified']);
const libraryStatuses=new Set(['missing','available','in-progress','attention','metadata-review']);
function metadataStatus(issue){
 if(typeof issue?.metadataStatus==='string'&&issue.metadataStatus)return issue.metadataStatus;
 const value=issue?.document?.status;
 if(typeof value==='string'&&value&&!libraryStatuses.has(value))return value;
 return null;
}
function searchEligible(issue){
 if((issue?.status??issue?.libraryStatus)!=='missing'||issue?.monitored!==true)return false;
 const metadata=metadataStatus(issue);
 return metadata===null||verifiedMetadata.has(metadata);
}
export function searchEligibleIssueIds(issues,year){
 const key=String(year),ids=[];
 for(const issue of eachIssue(issues)){
  if(coverYearKey(issue)!==key||!searchEligible(issue))continue;
  const id=issueId(issue);
  if(id&&!ids.includes(id))ids.push(id);
 }
 return ids;
}
function explicitlyEnabled(issue){
 const monitor=issue?.monitor;
 return monitor?.enabled===true&&!monitor.parentEditionId;
}
export function monitorCandidateIds(issues,year){
 const key=String(year),ids=[];
 for(const issue of eachIssue(issues)){
  if(coverYearKey(issue)!==key||explicitlyEnabled(issue)||issue?.monitored===true)continue;
  const id=issueId(issue);
  if(id&&!ids.includes(id))ids.push(id);
 }
 return ids;
}
export function yearGroupSelection(issues,year){
 const key=String(year);
 return {year:key,issueIds:issueIdsForYear(issues,key),searchIssueIds:searchEligibleIssueIds(issues,key),enableIssueIds:monitorCandidateIds(issues,key),retainsExistingFiles:true,keepsOutsideYearOptOuts:true};
}
export function yearMonitorPlan(issues,year){return yearGroupSelection(issues,year);}

function monitorPutBody(request){
 return {issueId:request.issueId,expectedRevision:Number.isInteger(request.expectedRevision)&&request.expectedRevision>=0?request.expectedRevision:0,enabled:true,query:request.query,profileId:request.profileId,protocol:request.protocol,indexerId:request.indexerId??null,intervalMinutes:request.intervalMinutes};
}
export function yearMonitorRequests(issues,year){
 const plan=yearMonitorPlan(issues,year),byId=new Map();
 for(const issue of eachIssue(issues)){const id=issueId(issue);if(id&&!byId.has(id))byId.set(id,issue);}
 const requests=[];
 for(const id of plan.enableIssueIds){
  const issue=byId.get(id);if(!issue)continue;
  const record=issue.id?issue:{...issue,id};
  requests.push(issueMonitorPayload({issue:record,monitor:issue.monitor||null,publicationMonitor:issue.publicationMonitor||null,publicationTitle:issue.publicationTitle||issue.publication||'',enabled:true}));
 }
 return {...plan,requests};
}
export async function applyYearMonitor(api,plan){
 const requests=Array.isArray(plan?.requests)?plan.requests:[];
 let succeeded=0;
 for(const request of requests){
  if(typeof plan?.connected==='function'&&plan.connected()===false)return {succeeded,stopped:true};
  try{
   await api('monitors',{method:'PUT',body:JSON.stringify(monitorPutBody(request))});
   succeeded++;
  }catch(error){
   const failure=new Error(succeeded+' '+(succeeded===1?'issue':'issues')+' monitored before an error: '+(error?.message||error));
   failure.succeeded=succeeded;
   throw failure;
  }
 }
 return {succeeded,stopped:false};
}

export function renderYearGroupActions(host,{year,issues=[],api,onChanged,document=globalThis.document}={}){
 if(!document?.createElement)throw new Error('A document is required to render year group actions');
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);return n;};
 const panel=el('div'),bar=el('div'),review=el('div'),notice=el('p'),message=el('p');
 panel.className='year-group-actions';bar.className='arr-toolbar';
 const monitor=el('button','Monitor this year'),search=el('button','Search this year'),confirm=el('button','Confirm automatic searches'),cancel=el('button','Cancel');
 for(const button of [monitor,search,confirm,cancel])button.type='button';
 review.hidden=true;review.append(notice,confirm,cancel);message.setAttribute('role','status');message.setAttribute('aria-live','polite');
 bar.append(monitor,search);panel.append(bar,review,message);host.append(panel);
 let busy=false,reviewIds=null;
 const detached=()=>host.isConnected===false;
 const update=()=>{monitor.disabled=busy;search.disabled=busy;confirm.disabled=busy;cancel.disabled=busy;};
 const retention='Existing torrents and original files are retained.';
 monitor.onclick=async()=>{
  if(busy||detached())return;
  const plan=yearMonitorRequests(issues,year);
  if(!plan.requests.length){message.textContent='No issues in '+year+' need monitoring. '+retention;return;}
  busy=true;update();
  try{
   const result=await applyYearMonitor(api,{...plan,connected:()=>host.isConnected!==false});
   if(!detached())message.textContent=result.succeeded+' '+(result.succeeded===1?'issue':'issues')+' monitored for '+year+'. '+retention;
   if(!detached()&&result.succeeded&&onChanged)await onChanged(result);
  }catch(error){
   message.textContent=(error?.message||String(error))+'. '+retention;
  }finally{busy=false;update();}
 };
 search.onclick=()=>{
  if(busy||detached())return;
  const ids=searchEligibleIssueIds(issues,year);
  if(!ids.length){review.hidden=true;reviewIds=null;message.textContent='No monitored missing issues in this year. Nothing was searched.';return;}
  reviewIds=ids;
  notice.textContent='Queue '+ids.length+' monitored missing issues for '+year+'? Searches run one at a time and may automatically download eligible releases. All existing torrents and original files are retained.';
  review.hidden=false;
 };
 cancel.onclick=()=>{if(busy)return;review.hidden=true;reviewIds=null;};
 confirm.onclick=async()=>{
  if(busy||review.hidden||!reviewIds?.length||detached())return;
  const allowed=new Set(searchEligibleIssueIds(issues,year)),ids=reviewIds.filter(id=>allowed.has(id));
  if(!ids.length){review.hidden=true;reviewIds=null;message.textContent='No monitored missing issues in this year. Nothing was searched.';return;}
  busy=true;update();
  let queued=0,skipped=0;
  try{
   for(let offset=0;offset<ids.length;offset+=100){
    if(host.isConnected===false)break;
    const batch=ids.slice(offset,offset+100);
    const result=await api('monitors/search',{method:'POST',body:JSON.stringify({issueIds:batch})});
    queued+=(result?.queued||[]).length;skipped+=(result?.skipped||[]).length;
    message.textContent=queued+' searches queued; '+skipped+' skipped because monitoring or acquisition state changed.';
   }
   review.hidden=true;reviewIds=null;
   if(host.isConnected!==false&&onChanged)await onChanged({queued,skipped});
  }catch(error){
   review.hidden=true;reviewIds=null;
   message.textContent=queued+' searches queued before an error: '+(error?.message||error)+'. '+retention;
  }finally{busy=false;update();}
 };
 update();
 return {panel,controls:{monitor,search,confirm,cancel,review,notice,message}};
}
