// Starts an import and follows it to the end. Magarr accepts the import at once and copies in the
// background, so the page shows what is happening instead of waiting on a long copy.
import {apiErrorMessage} from './api-errors.js';

export function importProgressText(state){
  // Windows reserves the whole file before it copies, so the size of the copy so far says nothing; the file size does.
  if(state?.phase==='copying')return state.size>=1048576?'Copying '+(state.size>=1073741824?(state.size/1073741824).toFixed(1)+' GB':Math.round(state.size/1048576)+' MB')+' to the library…':'Copying to the library…';
  if(state?.phase==='verifying')return 'Checking the copy…';
  if(state?.phase==='waiting')return 'Waiting for another import to finish…';
  return 'Checking the file…';
}

export async function runImport(api,input,{onProgress=()=>{},wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),interval=700}={}){
  let state=await api('manual-import',{method:'POST',body:JSON.stringify({...input,background:true})});
  for(;;){
    // An answer without a ticket is a finished import.
    if(!state||typeof state.id!=='string'||!['waiting','running','imported','failed'].includes(state.state))return state;
    if(state.state==='imported')return state.result;
    if(state.state==='failed')throw Object.assign(new Error(apiErrorMessage(state.error?.status||500,state.error?.code)),{status:state.error?.status||500,code:state.error?.code});
    onProgress(importProgressText(state),state);
    await wait(interval);
    state=await api('manual-import/status?id='+encodeURIComponent(state.id));
  }
}
