const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const steps={catalogue:'Save catalogue records',tags:'Assign tags','root-folder':'Assign library folder',details:'Fetch the issue list',issues:'Store the issue list',configuration:'Configure metadata and monitoring',search:'Finish search setup'};
const failures={details:'The issue list could not be confirmed.',issues:'The issue list could not be stored.','root-folder':'The library folder could not be set.',configuration:'Monitoring could not be set up.',monitoring:'Monitoring could not be set up.',source:'The issue source could not be linked.',cover:'The cover could not be fetched.',search:'The first search could not be started.',tags:'The tags could not be assigned.',catalogue:'The magazine could not be saved.'};
const failure=item=>failures[item.lastError?.stage]||failures[item.stage]||'Setting up this magazine did not finish.';
const reasons={already_in_library:'already in the library',duplicate_in_list:'twice in the list',interrupted:'interrupted'};
const retryRequest=item=>({method:'POST',body:JSON.stringify({draftId:item.draftId,confirmed:true})});
// The additions Magarr is still working on, on the Tasks page: the queue, anything that needs Retry, and lists added in one go.
export async function renderMagazineAddRecovery(host,api,{schedule=setTimeout,pollMs=3000}={}){
 const section=el('section'),notice=el('p'),content=el('div');notice.setAttribute('role','status');section.append(el('h2','Incomplete magazine additions'),notice,content);host.append(section);let busy=false,generation=0;const opened=new Set();
 async function draw(){const current=++generation,wasConnected=section.isConnected;const status=await api('magazine-add/status');if(current!==generation||wasConnected&&!section.isConnected)return;content.replaceChildren();
  const items=status.items||[],attention=status.attention||[],batches=(status.batches||[]).filter(batch=>!batch.finished||opened.has(batch.batchId));
  if(!items.length&&!attention.length&&!batches.length){content.append(el('p','No incomplete magazine additions.'));return;}
  if(items.some(item=>item.suspended))content.append(el('p','Retry resumes the previously confirmed add choices. It may enable monitoring, scheduled metadata updates or the search you selected when adding. It does not create a second publication.'));
  for(const batch of batches){const card=el('article'),show=el('button',opened.has(batch.batchId)?'Hide titles':'Show titles'),list=el('div');show.type='button';card.append(el('h3','List of '+batch.total+' magazines'),el('p',batch.done+' of '+batch.total+' done'+(batch.skipped?' · '+batch.skipped+' skipped':'')+(batch.failed?' · '+batch.failed+' failed':'')+(batch.attention?' · '+batch.attention+' need attention':'')),show,list);
   const titles=async()=>{const detail=await api('magazine-add/bulk/'+encodeURIComponent(batch.batchId));if(!section.isConnected)return;list.replaceChildren();for(const row of detail.items)list.append(el('p',row.title+' · '+({complete:'added',working:'added, fetching issues',attention:'added, needs attention',queued:'waiting',skipped:'skipped',failed:'failed'}[row.progress]||row.progress)+(row.reason?' ('+(reasons[row.reason]||row.reason)+')':'')));};
   show.onclick=async()=>{if(opened.has(batch.batchId)){opened.delete(batch.batchId);list.replaceChildren();show.textContent='Show titles';return;}opened.add(batch.batchId);show.textContent='Hide titles';try{await titles();}catch(error){notice.textContent=error.message||'Could not load the list.';}};
   if(opened.has(batch.batchId))titles().catch(()=>{});content.append(card);}
  const retryButton=(item,card)=>{const retry=el('button','Retry confirmed addition');retry.type='button';retry.onclick=async()=>{if(busy||!section.isConnected)return;busy=true;retry.disabled=true;notice.textContent='Trying again…';try{await api('magazine-add/retry',retryRequest(item));if(!section.isConnected)return;await draw();notice.textContent='';}catch(error){if(section.isConnected){notice.textContent=error.message||'Recovery failed. Check the pending step and retry.';try{await draw();}catch{}}}finally{busy=false;retry.disabled=false;}};card.append(retry);};
  for(const item of items){const card=el('article');card.append(el('h3',item.title),el('p',(item.state==='running'?'Working on: ':'Pending step: ')+(steps[item.stage]||item.stage)));if(item.suspended)card.append(el('p','Paused after restore. Explicit retry is required.'+(item.reason?' Reason: '+item.reason:'')));if(item.lastError)card.append(el('p','Last error: '+item.lastError.code+(item.lastError.at?' · '+item.lastError.at:'')));if(item.nextAttemptAt&&!item.suspended)card.append(el('p','Next attempt: '+new Date(item.nextAttemptAt).toLocaleTimeString()));if(item.suspended)retryButton(item,card);content.append(card);}
  for(const item of attention){const card=el('article');card.append(el('h3',item.title),el('p',failure(item)));if(item.lastError)card.append(el('p','Last error: '+item.lastError.code+(item.lastError.at?' · '+item.lastError.at:'')));if(item.nextAttemptAt)card.append(el('p','Next attempt: '+new Date(item.nextAttemptAt).toLocaleString()));retryButton(item,card);content.append(card);}
  // The list moves on by itself while Magarr is working.
  if(items.some(item=>!item.suspended)||batches.some(batch=>!batch.finished))schedule(()=>{if(section.isConnected&&!busy)draw().catch(()=>{});},pollMs);
 }
 try{await draw();}catch(error){notice.textContent=error.message||'Could not load magazine add recovery status.';}
}
// On the magazine's own page: a line while its issues are still being fetched, and one line with Retry when they
// could not be. `fetching:false` leaves the first to a page that already shows it.
export function watchAddProgress({api,publicationId,host,onArrived=()=>{},connected=()=>true,fetching=true,pollMs=3000,schedule=setTimeout}){
 const line=el('p'),retry=el('button','Retry');line.className='muted magazine-add-progress';line.setAttribute('role','status');line.hidden=true;retry.type='button';host.append(line);
 let waiting=false,stopped=false,busy=false;
 const check=async()=>{
  if(stopped||!connected())return false;
  let status;try{status=await api('magazine-add/status');}catch{if(waiting&&!stopped)schedule(check,pollMs);return waiting;}
  if(stopped||!connected())return false;
  const own=item=>item.publicationId===publicationId,working=(status.items||[]).find(item=>own(item)&&!item.suspended),stuck=(status.attention||[]).find(own)||(status.items||[]).find(item=>own(item)&&item.suspended);
  if(working){line.replaceChildren();line.textContent=working.stage==='root-folder'?'Setting the library folder…':'Fetching issues…';line.hidden=!fetching;waiting=true;schedule(check,pollMs);return true;}
  const arrived=waiting;waiting=false;
  if(stuck){line.replaceChildren();line.textContent=(stuck.suspended?'Paused after a restore.':failure(stuck))+' ';retry.disabled=false;retry.onclick=async()=>{if(busy||stopped||!connected())return;busy=true;retry.disabled=true;try{await api('magazine-add/retry',retryRequest(stuck));await check();}catch(error){line.textContent=(error.message||failure(stuck))+' ';line.append(retry);retry.disabled=false;}finally{busy=false;}};line.append(retry);line.hidden=false;}
  else line.hidden=true;
  if(arrived)await onArrived();
  return false;
 };
 return {line,check,stop(){stopped=true;}};
}
