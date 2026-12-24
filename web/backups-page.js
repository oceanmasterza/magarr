// System → Backup: make, download, restore and delete backups. Each button says what it does in its own title.
import {confirmAction} from './form-controls.js';
import {backupFileName} from './backup-names.mjs';
import {formRow,modalForm,footerButton,helpText} from './settings-cards.js';
const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
export function backupSize(bytes){if(!Number.isFinite(bytes)||bytes<0)return '';if(bytes<1024)return bytes+' B';if(bytes<1048576)return (bytes/1024).toFixed(1)+' KiB';return (bytes/1048576).toFixed(1)+' MiB';}
const replaced='The databases are replaced the next time Magarr starts. Magazines, downloads and torrents are not touched. Monitoring and automatic downloads stay off afterwards until they are switched on again.';
const replacedAll='The databases, settings and saved credentials are replaced the next time Magarr starts. Magazines, downloads and torrents are not touched. Monitoring and automatic downloads stay off afterwards until they are switched on again.';
export async function renderBackupPage(root,api,{base='',displayTime=value=>new Date(value).toLocaleString(),confirm=confirmAction}={}){
 const toolbar=el('div',undefined,'arr-toolbar'),backupNow=el('button','Backup Now','primary'),restore=el('button','Restore Backup'),encrypted=el('button','Encrypted Backup'),message=el('p'),tableHost=el('div');
 backupNow.type=restore.type=encrypted.type='button';message.setAttribute('role','status');
 backupNow.title='Save a copy of the databases. Passwords, settings and magazines are not in it';
 restore.title='Restore from an encrypted backup file on this computer';
 encrypted.title='Make a password-protected file that also holds the settings and saved credentials';
 toolbar.append(backupNow,restore,encrypted);root.append(toolbar,message,tableHost);
 let limit=64*1048576,version='';const shown=item=>backupFileName(item,version);
 // After a backup was checked into a separate folder: the one step that replaces anything.
 const offerApply=(staged,body,footer,status,text)=>{
  if(!staged?.id)return;const apply=footerButton('Restore',{className:'danger',title:'Replace the current data with this backup at the next restart'});body.append(helpText(text));footer.prepend(apply);
  apply.onclick=async()=>{apply.disabled=true;try{await api('backups/restore-apply',{method:'POST',body:JSON.stringify({id:staged.id,confirmed:true})});status.textContent='Restore queued. Restart Magarr to apply it.';}catch(error){status.textContent=error.message;apply.disabled=false;}};
 };
 const restoreSnapshot=item=>{
  const {dialog,form,body,footer,status,show}=modalForm('Restore Backup','backup-dialog'),check=footerButton('Check Backup',{className:'primary',type:'submit',title:'Check every file of this backup. Nothing is replaced yet'}),cancel=footerButton('Cancel');
  body.append(el('p','Are you sure you want to restore the backup “'+shown(item)+'”?'));cancel.onclick=()=>dialog.close();footer.append(cancel,check);
  form.onsubmit=async event=>{event.preventDefault();check.disabled=true;status.textContent='Checking…';try{const staged=await api('backups/restore-stage',{method:'POST',body:JSON.stringify({name:item.name})});status.textContent='The backup is complete. Nothing has been replaced yet.';check.hidden=true;offerApply(staged,body,footer,status,replaced);}catch(error){status.textContent=error.message;check.disabled=false;}};
  show();
 };
 const restoreFile=()=>{
  const {dialog,form,body,footer,status,show}=modalForm('Restore Backup','backup-dialog'),file=el('input'),password=el('input'),check=footerButton('Check Backup',{className:'primary',type:'submit',title:'Decrypt and check this backup. Nothing is replaced yet'}),cancel=footerButton('Cancel');
  file.type='file';file.accept='.magarr';file.required=true;password.type='password';password.autocomplete='off';password.required=true;password.maxLength=1024;
  formRow(body,'Backup File',file,'An encrypted backup made by Magarr (.magarr)');formRow(body,'Backup Password',password);
  cancel.onclick=()=>dialog.close();footer.append(cancel,check);
  form.onsubmit=async event=>{
   event.preventDefault();const selected=file.files?.[0],secret=password.value;
   if(!selected){status.textContent='Choose the backup file.';return;}
   if(selected.size>limit*2){status.textContent='This file is too large to be a Magarr encrypted backup. Nothing was changed.';return;}
   let envelope;try{envelope=JSON.parse(await selected.text());}catch{status.textContent='This file is damaged or is not a Magarr encrypted backup. Nothing was changed.';return;}
   check.disabled=true;password.value='';status.textContent='Checking…';
   try{const staged=await api('backups/restore-stage',{method:'POST',body:JSON.stringify({envelope,password:secret})});status.textContent='The backup is complete. Nothing has been replaced yet.';check.hidden=true;offerApply(staged,body,footer,status,replacedAll);}catch(error){status.textContent=error.message;check.disabled=false;}
  };
  show();
 };
 const makeEncrypted=()=>{
  const {dialog,form,body,footer,status,show}=modalForm('Encrypted Backup','backup-dialog'),password=el('input'),again=el('input'),save=footerButton('Create',{className:'primary',type:'submit'}),cancel=footerButton('Cancel');
  for(const input of [password,again]){input.type='password';input.maxLength=1024;input.required=true;input.autocomplete='new-password';}
  formRow(body,'Backup Password',password,'At least 12 characters. The backup cannot be opened without it');formRow(body,'Password Confirmation',again);
  cancel.onclick=()=>dialog.close();footer.append(cancel,save);
  form.onsubmit=async event=>{
   event.preventDefault();if(password.value.length<12){status.textContent='The password needs at least 12 characters.';return;}if(password.value!==again.value){status.textContent='The password and its confirmation are not the same.';return;}
   save.disabled=true;const secret=password.value;password.value=again.value='';status.textContent='Saving backup…';
   try{const result=await api('backups/secure',{method:'POST',body:JSON.stringify({password:secret})});const link=el('a','Download '+result.name);link.href=base+'/api/v1/backups/'+encodeURIComponent(result.name);link.download=result.name;status.replaceChildren(link);await draw();}catch(error){status.textContent=error.message;}finally{save.disabled=false;}
  };
  show();
 };
 async function draw(){
  const [data,system]=await Promise.all([api('backups'),api('system-status').catch(()=>({}))]);if(Number.isFinite(data.limitBytes))limit=data.limitBytes;version=system?.version||'';tableHost.replaceChildren();
  if(data.unavailable){tableHost.append(el('p','The backup folder cannot be used: '+data.folder+'. Choose another under Settings → General.','alert danger'));return;}
  if(!data.items.length){const empty=el('div',undefined,'empty-state');empty.append(el('p','No backups are available'));tableHost.append(empty);return;}
  const table=el('table',undefined,'arr-table'),head=el('tr'),body=el('tbody');for(const name of ['Type','Name','Size','Time','Actions'])head.append(el('th',name));table.append(head,body);
  for(const item of data.items){
   const row=el('tr'),nameCell=el('td'),actions=el('td',undefined,'cell-actions'),open=el('button','Restore'),download=el('a','Download'),remove=el('button','Delete','danger'),address=base+'/api/v1/backups/'+encodeURIComponent(item.name),fileName=shown(item);
   open.type=remove.type='button';open.setAttribute('aria-label','Restore backup '+shown(item));open.title=item.encrypted?'Restore from this encrypted backup. Its file and password are asked for':'Check this backup and restore the databases from it';open.onclick=()=>item.encrypted?restoreFile():restoreSnapshot(item);
   download.href=address;download.download=fileName;download.title=item.encrypted?'Download this encrypted backup file':'Download this backup as a ZIP file';download.setAttribute('aria-label','Download backup '+shown(item));
   const link=el('a',fileName);link.href=address;link.download=fileName;nameCell.append(link);
   remove.setAttribute('aria-label','Delete backup '+shown(item));remove.title='Delete this backup';
   remove.onclick=async()=>{if(!await confirm({title:'Delete Backup',message:'Are you sure you want to delete the backup “'+shown(item)+'”?'}))return;remove.disabled=true;try{await api('backups/'+encodeURIComponent(item.name),{method:'DELETE'});message.textContent='Backup deleted: '+shown(item)+'.';await draw();}catch(error){message.textContent=error.message;remove.disabled=false;}};
   actions.append(download,open,remove);row.append(el('td',item.encrypted?'Encrypted':'Databases','cell-nowrap'),nameCell,el('td',backupSize(item.size),'cell-nowrap'),el('td',displayTime(item.createdAt),'cell-nowrap'),actions);body.append(row);
  }
  const viewport=el('div',undefined,'table-viewport');viewport.append(table);tableHost.append(viewport);
 }
 backupNow.onclick=async()=>{backupNow.disabled=true;message.textContent='Saving backup…';try{const saved=await api('backups',{method:'POST',body:'{}'});message.textContent='Backup saved: '+saved.name+'.';await draw();}catch(error){message.textContent=error.message;}finally{backupNow.disabled=false;}};
 restore.onclick=restoreFile;encrypted.onclick=makeEncrypted;
 await draw();
}
