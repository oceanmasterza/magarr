import {runImport} from './import-run.js';
export async function renderManualImportPreview(host,{api,issueId,relativePath,onImported=()=>{},document=globalThis.document}){
 const live=()=>host.isConnected&&host.closest?.('dialog')?.open!==false;
 const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
 const panel=el('section'),status=el('p','Inspecting selected document…');status.setAttribute('role','status');panel.append(status);if(!live())return null;host.append(panel);
 try{
  const preview=await api('manual-import/preview',{method:'POST',body:JSON.stringify({issueId,relativePath})});if(!live())return null;
  status.textContent=preview.blockers.length?preview.blockers.join(' '):'Inspection passed. Review the mapping and destination before copying.';
  for(const text of [relativePath,'Catalogue issue: '+issueId,'Format: '+preview.format+' · Size: '+preview.size+' bytes · Pages: '+(preview.pages??'Unknown'),'Destination: '+preview.destination,'Existing copy: '+preview.existingCopy,'SHA-256: '+preview.sha256])panel.append(el('p',text));
  const confirm=el('input'),label=el('label',' I verified this document belongs to the selected issue'),copy=el('button','Copy reviewed document');confirm.type='checkbox';label.append(confirm);copy.type='button';copy.disabled=true;panel.append(label,copy);let busy=false;
  confirm.onchange=()=>{copy.disabled=busy||!confirm.checked||!preview.previewId||preview.blockers.length>0;};
  copy.onclick=async()=>{if(!live()||busy||copy.disabled||!confirm.checked)return;busy=true;copy.disabled=confirm.disabled=true;try{const result=await runImport(api,{issueId,relativePath,previewId:preview.previewId,confirmed:true},{onProgress:text=>{if(live())status.textContent=text;}});if(live()){status.textContent='Copied to the library.';onImported(result);}}catch(error){if(live())status.textContent=error.message;}finally{busy=false;}};
  return {panel,preview,controls:{confirm,copy,status}};
 }catch(error){if(live())status.textContent=error.message;return {panel,controls:{status}};}
}
