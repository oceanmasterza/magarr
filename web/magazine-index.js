// The Magazines index: what each magazine shows, the filters and sorts of Sonarr's series index, the totals under
// the list and the dialog that deletes the selected magazines.
import {issueReleased,issueDueDate,issueDateKey,localDate,plural,formatSize} from './issue-order.mjs';

export const indexSorts=['Title','Publisher','Issue count','Missing','Latest Issue','Next Issue','Size on Disk'];
export const indexFilters=[['all','All'],['monitored','Monitored Only'],['unmonitored','Unmonitored Only'],['missing','Missing Issues']];
export const posterSizes=['Small','Medium','Large'];

// One row per magazine. `files` are the library's imported copies.
export function indexRows({publications=[],editions=[],issues=[],files=[],publicationMonitors=[],today=localDate()}){
 const rows=new Map(publications.map(publication=>[publication.id,{id:publication.id,publication,title:publication.document.title,publisher:publication.document.publisher||'',editions:0,total:0,owned:0,missing:0,sizeBytes:0,fileCount:0,latest:'',latestLabel:'',next:'',nextLabel:'',monitored:false}]));
 const owner=new Map();for(const edition of editions){const row=rows.get(edition.document.publicationId);if(!row)continue;owner.set(edition.id,row);row.editions++;}
 for(const monitor of publicationMonitors)if(monitor.enabled&&owner.has(monitor.editionId))owner.get(monitor.editionId).monitored=true;
 const copies=new Map(),seen=new Set();
 for(const job of files){const file=job.import;if(!file?.sha256)continue;const key=job.issueId+'\n'+file.sha256+'\n'+file.destination;if(seen.has(key))continue;seen.add(key);if(!copies.has(job.issueId))copies.set(job.issueId,[]);copies.get(job.issueId).push(file);}
 for(const issue of issues){
  const row=owner.get(issue.document.editionId);if(!row)continue;row.total++;
  const own=copies.get(issue.id),released=issueReleased(issue,today),date=issueDateKey(issue);
  if(own){row.owned++;row.fileCount+=own.length;for(const file of own)row.sizeBytes+=Number.isFinite(file.size)?file.size:0;}else if(released)row.missing++;
  if(!date)continue;
  if(released){if(date>row.latest){row.latest=date;row.latestLabel=issue.document.coverLabel||'';row.latestDate=issue.document.coverDate;}}
  else{const due=issueDueDate(issue)||date;if(!row.next||due<row.next){row.next=due;row.nextLabel=issue.document.coverLabel||'';row.nextDate=due;}}
 }
 return [...rows.values()];
}
export function filterIndex(rows,filter){
 if(filter==='monitored')return rows.filter(row=>row.monitored);
 if(filter==='unmonitored')return rows.filter(row=>!row.monitored);
 if(filter==='missing')return rows.filter(row=>row.monitored&&row.missing>0);
 return rows;
}
const byTitle=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const sortKeys={Publisher:row=>row.publisher,'Issue count':row=>row.total,Missing:row=>row.missing,'Latest Issue':row=>row.latest,'Next Issue':row=>row.next,'Size on Disk':row=>row.sizeBytes};
// A magazine with no value for the chosen column goes last in either direction; equal values fall back to the title.
export function sortIndex(rows,sort='Title',descending=false){
 const key=sortKeys[sort],direction=descending?-1:1;
 return [...rows].sort((a,b)=>{
  if(key){
   const x=key(a),y=key(b),emptyX=x===''||x===null||x===undefined,emptyY=y===''||y===null||y===undefined;
   if(emptyX!==emptyY)return emptyX?1:-1;
   const order=typeof x==='number'?x-y:byTitle.compare(String(x),String(y));
   if(order)return order*direction;
   return byTitle.compare(a.title,b.title);
  }
  return byTitle.compare(a.title,b.title)*direction;
 });
}
export function indexTotals(rows){
 const sum=key=>rows.reduce((total,row)=>total+row[key],0),files=sum('fileCount');
 return [plural(rows.length,'magazine'),plural(sum('editions'),'edition'),plural(sum('total'),'issue'),plural(files,'issue file'),...(files?[formatSize(sum('sizeBytes'))]:[])].join(' · ');
}

// Sonarr's Delete Selected Series dialog.
export function openMassDelete({document=globalThis.document,api,publications,onDeleted=()=>{}}){
 const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);if(className)node.className=className;return node;};
 const dialog=el('dialog',undefined,'bulk-editor magazine-delete'),form=el('form',undefined,'arr-form'),files=el('input'),label=el('label'),list=el('ul'),status=el('p'),close=el('button','Cancel'),confirm=el('button','Delete','danger');
 files.type='checkbox';close.type='button';confirm.type='submit';status.setAttribute('role','status');
 label.append(files,el('span','Delete Issue Files'));const row=el('div',undefined,'form-row check-row');row.append(label,el('small','Delete the issue files in the library','muted'));
 for(const publication of publications)list.append(el('li',publication.document.title));
 const actions=el('div',undefined,'actions');actions.append(close,confirm);
 form.append(row,el('p','Are you sure you want to delete '+plural(publications.length,'selected magazine')+'?'),list,status,actions);
 dialog.append(el('h2','Delete Selected Magazines'),form);
 close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();
 form.onsubmit=async event=>{
  event.preventDefault();if(confirm.disabled||!publications.length)return;confirm.disabled=true;files.disabled=true;
  const result={deleted:[],failed:[],filesDeleted:0,filesFailed:0},deleteFiles=files.checked===true;
  for(const publication of publications){
   status.textContent='Deleting '+(result.deleted.length+result.failed.length+1)+' of '+publications.length;
   try{const done=await api('publications/'+encodeURIComponent(publication.id),{method:'DELETE',body:JSON.stringify({confirmed:true,deleteFiles})});result.deleted.push(publication.id);result.filesDeleted+=done?.files?.deleted||0;result.filesFailed+=done?.files?.failed||0;}
   catch(error){result.failed.push({id:publication.id,title:publication.document.title,message:error.message});}
  }
  if(result.failed.length){status.textContent=result.failed.map(item=>item.title+': '+item.message).join(' · ');close.textContent='Close';if(result.deleted.length)await onDeleted(result);return;}
  dialog.close();await onDeleted(result);
 };
 document.body.append(dialog);dialog.showModal();
 return {dialog,controls:{files,confirm,close,status,form,list}};
}
