// Delete one library file, and rename library files to the current naming format with a preview first
// (Sonarr: Delete Episode File, Preview Rename and Organize). Both act on library copies only.

const node=(document,tag,text,className)=>{const item=document.createElement(tag);if(text!==undefined)item.textContent=String(text);if(className)item.className=className;return item;};
const post=(api,route,body)=>api(route,{method:'POST',body:JSON.stringify(body)});

// Whether a deleted file goes to the recycling bin. Asked when the file details open, so a click never waits for it.
export function libraryFileOptions(api){return api('library/files/options').catch(()=>({recycleBin:false}));}

export function deleteQuestion(file,options){
  return "Are you sure you want to delete '"+file+"'?"+(options?.recycleBin?' It is moved to the recycling bin.':' This cannot be undone.')+' The download is not touched.';
}
export function deleteResultText(result){
  return (result.reason==='missing'?'The file was no longer on disk.':result.recycled?'Moved to the recycling bin.':'Deleted.')+(result.unmonitored?' The issue is no longer monitored.':'');
}

// A Delete button for one file in File details.
export function fileDeleteButton({document=globalThis.document,api,record,options,confirm=text=>globalThis.confirm(text),onDeleted=()=>{}}){
  const file=record.import?.destination||'',wrap=node(document,'p'),button=node(document,'button','Delete file'),status=node(document,'span');
  button.type='button';status.setAttribute('role','status');
  button.onclick=async()=>{
    if(button.disabled||!confirm(deleteQuestion(file,await options)))return;
    button.disabled=true;status.textContent=' Deleting…';
    try{const result=await post(api,'library/files/delete',{jobId:record.id,confirmed:true});status.textContent=' '+deleteResultText(result);await onDeleted(result);}
    catch(error){status.textContent=' '+(error.message||String(error));button.disabled=false;}
  };
  wrap.append(button,status);
  return wrap;
}

// Preview Rename: the files whose path the naming format changes, each with a box, then Rename.
export async function openRenamePreview({document=globalThis.document,api,publicationId,onRenamed=()=>{}}={}){
  const dialog=node(document,'dialog',undefined,'modal rename-preview'),shell=node(document,'div'),header=node(document,'header',undefined,'modal-header'),body=node(document,'div',undefined,'modal-body'),footer=node(document,'footer',undefined,'modal-footer'),status=node(document,'p','Loading…'),list=node(document,'div'),rename=node(document,'button','Rename','primary'),close=node(document,'button','Close');
  status.setAttribute('role','status');rename.type=close.type='button';rename.disabled=true;
  close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();
  header.append(node(document,'h2','Preview Rename'));body.append(status,list);footer.append(close,rename);shell.append(header,body,footer);dialog.append(shell);
  document.body.append(dialog);dialog.showModal();
  let boxes=[];
  const count=()=>{rename.disabled=!boxes.some(box=>box.checked);};
  const load=async()=>{
    const preview=await post(api,'library/rename/preview',publicationId?{publicationId}:{});
    list.replaceChildren();boxes=[];
    if(!preview.items.length){status.textContent='No files to rename.';rename.disabled=true;return;}
    status.textContent='Naming pattern: '+preview.namingPattern+(preview.truncated?' · showing '+preview.items.length+' of '+preview.total+' files':'');
    const all=node(document,'input');all.type='checkbox';all.checked=true;all.setAttribute('aria-label','Select all files');
    const table=node(document,'table',undefined,'arr-table'),head=node(document,'tr'),first=node(document,'th');first.append(all);head.append(first,node(document,'th','Existing path'),node(document,'th','New path'));table.append(head);
    for(const item of preview.items){
      const row=node(document,'tr'),cell=node(document,'td'),box=node(document,'input');
      box.type='checkbox';box.value=item.jobId;box.checked=!item.blocked;box.disabled=!!item.blocked;box.setAttribute('aria-label','Rename '+item.existingPath);box.onchange=count;
      if(!item.blocked)boxes.push(box);
      cell.append(box);row.append(cell,node(document,'td',item.existingPath),node(document,'td',item.blocked?'The new path is too long or not allowed.':item.newPath));table.append(row);
    }
    all.onchange=()=>{for(const box of boxes)box.checked=all.checked;count();};
    list.append(table);count();
  };
  rename.onclick=async()=>{
    const jobIds=boxes.filter(box=>box.checked).map(box=>box.value);
    if(!jobIds.length||rename.disabled)return;
    rename.disabled=true;status.textContent='Renaming '+jobIds.length+' file'+(jobIds.length===1?'':'s')+'…';
    try{
      const result=await post(api,'library/rename/apply',{jobIds,confirmed:true});
      await load();
      status.textContent=result.renamed.length+' renamed'+(result.skipped.length?', '+result.skipped.length+' not renamed'+(result.skipped.some(item=>item.reason==='destination_conflict')?' (a different file already has the new name)':result.skipped.some(item=>item.reason==='library_file_in_use')?' (the file is open in another program)':''):'')+'.';
      await onRenamed(result);
    }catch(error){status.textContent=error.message||String(error);count();}
  };
  try{await load();}catch(error){status.textContent=error.message||String(error);}
  return dialog;
}
