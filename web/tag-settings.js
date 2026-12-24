import {confirmAction} from './form-controls.js';
import {cardGrid,settingsCard,addCard,formRow,modalForm,footerButton,helpText} from './settings-cards.js';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const kinds=[['publications','magazine','magazines'],['delayProfiles','delay profile','delay profiles'],['connections','connection','connections'],['downloadClients','download client','download clients'],['indexers','indexer','indexers']];
// "2 magazines", "1 connection" … or "No links" for a tag nothing uses.
export const tagLinks=usage=>{const links=kinds.filter(([key])=>usage?.[key]>0).map(([key,one,many])=>usage[key]+' '+(usage[key]===1?one:many));return links.length?links:['No links'];};
const settingsUse=usage=>kinds.slice(1).some(([key])=>usage?.[key]>0);
export async function renderTagSettings(host,api,{confirm=confirmAction,onChanged=()=>{}}={}){
 const panel=el('section'),message=el('p');panel.className='card';message.setAttribute('role','status');host.append(panel);let record,usage,publications,busy=false;const live=()=>panel.isConnected;
 async function load(){[record,usage,publications]=await Promise.all([api('tags'),api('tags/usage'),api('publications')]);}
 try{await load();}catch(e){panel.append(el('p',e.message));return panel;}if(!live())return panel;
 const usageOf=id=>usage.items.find(item=>item.id===id);
 async function save(items,status,dialog){if(busy||!live())return false;busy=true;try{await api('tags',{method:'PUT',body:JSON.stringify({expectedRevision:record.revision,items})});await load();if(live()){dialog?.close();draw();onChanged();}return true;}catch(e){if(live())status.textContent=e.message;return false;}finally{busy=false;}}
 function openDialog(tag){
  const {dialog,form:shell,body,footer,status,show}=modalForm(tag?'Edit Tag - '+tag.label:'Add Tag','tag-dialog');
  const label=el('input');label.value=tag?.label||'';label.required=true;label.maxLength=50;formRow(body,'Label',label,'1 to 50 letters, numbers, spaces, hyphens or underscores.');
  const used=tag&&usageOf(tag.id);if(used&&settingsUse(used))body.append(helpText('Used by '+tagLinks({...used,publications:0}).join(', ')+'.'));
  const selection=el('fieldset');selection.append(el('legend','Magazines'));const boxes=[];
  for(const publication of [...publications.items].sort((a,b)=>String(a.document.title).localeCompare(String(b.document.title)))){const checkbox=el('input');checkbox.type='checkbox';checkbox.checked=tag?.publicationIds.includes(publication.id)||false;boxes.push([publication.id,checkbox]);formRow(selection,publication.document.title,checkbox);}
  if(boxes.length)body.append(selection);
  shell.onsubmit=event=>{event.preventDefault();const item={id:tag?.id||'tag-'+crypto.randomUUID(),label:label.value,publicationIds:boxes.filter(([,box])=>box.checked).map(([id])=>id)};return save(tag?record.items.map(old=>old.id===item.id?item:old):[...record.items,item],status,dialog);};
  if(tag){const remove=footerButton('Delete',{className:'danger'}),blocked=settingsUse(used);remove.disabled=blocked;remove.title=blocked?'Cannot delete a tag that is in use':'';
   remove.onclick=async()=>{if(!await confirm({title:'Delete Tag',message:'Are you sure you want to delete the tag “'+tag.label+'”?'+(tag.publicationIds.length?' It is removed from '+tagLinks({publications:tag.publicationIds.length})[0]+'.':'')}))return;return save(record.items.filter(old=>old.id!==tag.id),status,dialog);};footer.append(remove);}
  const cancel=footerButton('Cancel');cancel.onclick=()=>dialog.close();footer.append(cancel,footerButton('Save',{className:'primary',type:'submit'}));show();
 }
 function draw(){
  panel.replaceChildren(el('h2','Tags'),message);message.textContent='';const grid=cardGrid();
  for(const tag of record.items)grid.append(settingsCard({name:tag.label,label:'Edit tag '+tag.label,onOpen:()=>openDialog(tag),labels:tagLinks(usageOf(tag.id)).map(text=>[text,''])}));
  grid.append(addCard('Add tag',()=>openDialog()));panel.append(grid);
  const unused=record.items.filter(tag=>!usageOf(tag.id)?.inUse);
  if(unused.length){const clear=el('button','Delete Unused Tags');clear.type='button';clear.title='Delete the '+unused.length+' tag'+(unused.length===1?'':'s')+' with no links';
   clear.onclick=async()=>{if(!await confirm({title:'Delete Unused Tags',message:'Delete '+unused.map(tag=>'“'+tag.label+'”').join(', ')+'?'}))return;const ids=new Set(unused.map(tag=>tag.id));return save(record.items.filter(tag=>!ids.has(tag.id)),message);};panel.append(clear);}
 }
 draw();return panel;
}
