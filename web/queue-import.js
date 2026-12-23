// A finished download handed to the queue by a source without its own review screen (for example
// Telegram) waits in state awaiting-review until the user confirms which issue it is.
// Torrent, Usenet and manual jobs are not handed off this way; Direct and IRC review on their own pages.
const reviewedElsewhere=new Set(['torrent','usenet','manual','direct','irc']);
export function needsQueueImport(job){
 return job?.state==='awaiting-review'&&job.pack!==true&&typeof job.protocol==='string'&&!reviewedElsewhere.has(job.protocol);
}
export function queueImportChoices({issues=[],editions=[],publications=[]}={}){
 return issues.map(issue=>{
  const edition=editions.find(row=>row.id===issue.document?.editionId),publication=publications.find(row=>row.id===edition?.document?.publicationId);
  return {id:issue.id,label:[publication?.document?.title,edition?.document?.label,issue.document?.coverLabel||issue.id].filter(Boolean).join(' · ')};
 });
}
export function renderQueueImport(host,job,{api,loadCatalogue,onImported=()=>{},document=globalThis.document}){
 const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
 const open=el('button','Review and import');open.type='button';
 open.onclick=async()=>{
  if(open.disabled)return;open.disabled=true;
  const dialog=el('dialog'),close=el('button','Close'),status=el('p'),select=el('select'),confirm=el('input'),confirmLabel=el('label',' I verified the issue identity'),copy=el('button','Import copy');
  dialog.className='bulk-editor';close.type=copy.type='button';confirm.type='checkbox';confirmLabel.prepend(confirm);status.setAttribute('role','status');select.setAttribute('aria-label','Confirmed catalogue issue');
  close.onclick=()=>dialog.close();dialog.onclose=()=>{dialog.remove();open.disabled=false;};
  dialog.append(el('h2','Review and import'),el('p',job.title||job.id),el('p','Pick the magazine issue this file is. Magarr copies and verifies it into the library; the downloaded file is kept.'),select,confirmLabel,copy,status,close);
  document.body.append(dialog);dialog.showModal();
  let busy=false;const update=()=>{copy.disabled=busy||!select.value||!confirm.checked;};select.onchange=confirm.onchange=update;copy.disabled=true;select.disabled=true;status.textContent='Loading catalogue…';
  copy.onclick=async()=>{
   if(copy.disabled||busy)return;busy=true;update();status.textContent='Verifying and copying…';
   try{const result=await api('jobs/'+encodeURIComponent(job.id)+'/import',{method:'POST',body:JSON.stringify({issueId:select.value,confirmed:true})});dialog.close();await onImported(result);}
   catch(error){status.textContent=error.message;}finally{busy=false;update();}
  };
  try{
   const choices=queueImportChoices(await loadCatalogue()),blank=el('option','Select the matching issue');blank.value='';select.append(blank);
   for(const choice of choices){const option=el('option',choice.label);option.value=choice.id;select.append(option);}
   select.value=job.issueId&&choices.some(choice=>choice.id===job.issueId)?job.issueId:'';select.disabled=false;
   status.textContent=choices.length?'':'The catalogue has no issues yet. Add the magazine first, then import this file.';
  }catch(error){status.textContent=error.message;}
  update();
 };
 host.append(open);return open;
}
