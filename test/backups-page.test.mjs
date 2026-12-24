import test from 'node:test';
import assert from 'node:assert/strict';
import {renderBackupPage,backupSize} from '../web/backups-page.js';
import {backupFileName} from '../web/backup-names.mjs';
// A backup is shown under a dated name, in this PC's own time.
const secureName=backupFileName({createdAt:'2027-01-15T08:01:40.000Z',encrypted:true}),snapshotName=backupFileName({createdAt:'2027-01-15T08:00:00.000Z'});

class Node{constructor(tag){this.tagName=tag;this.children=[];this.parent=null;this.text='';this._value=null;this.className='';}get value(){return this._value??'';}set value(v){this._value=String(v);}get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}set textContent(t){this.text=String(t);this.children=[];}append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}prepend(...nodes){for(const n of nodes)n.parent=this;this.children.unshift(...nodes);}replaceChildren(...nodes){for(const n of this.children)n.parent=null;this.children=[];this.text='';this.append(...nodes);}setAttribute(k,v){(this.attributes??={})[k]=v;}remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}}
const all=n=>[n,...n.children.flatMap(all)];

test('sizes are shown in the unit that fits',()=>{assert.equal(backupSize(0),'0 B');assert.equal(backupSize(1023),'1023 B');assert.equal(backupSize(327680),'320.0 KiB');assert.equal(backupSize(5*1048576),'5.0 MiB');assert.equal(backupSize(null),'');assert.equal(backupSize(undefined),'');});

test('the Backup page lists backups with their size and restores, downloads and deletes each',async()=>{
 const before=globalThis.document,body=new Node('body');globalThis.document={createElement:tag=>new Node(tag),body};
 try{
  const calls=[],asked=[];let answer=true,fail=null;
  let items=[{name:'secure-backup-1800000100000.magarr',createdAt:'2027-01-15T08:01:40.000Z',encrypted:true,size:2097152},{name:'backup-1800000000000',createdAt:'2027-01-15T08:00:00.000Z',files:8,size:327680}];
  const api=async(route,options)=>{if(!options)return {items,folder:'D:\\Backups',limitBytes:67108864};calls.push({route,method:options.method,input:options.body?JSON.parse(options.body):undefined});if(fail)throw Error(fail);
   if(route==='backups')return {name:'backup-1800000200000'};if(route==='backups/restore-stage')return {id:'stage-1',files:8};if(route==='backups/secure')return {name:'secure-backup-1800000300000.magarr'};if(options.method==='DELETE')items=items.filter(item=>'backups/'+encodeURIComponent(item.name)!==route);return {};};
  const root=new Node('section');await renderBackupPage(root,api,{base:'/magarr',displayTime:value=>'T:'+value,confirm:async question=>{asked.push(question);return answer;}});
  const toolbar=root.children[0].children;assert.deepEqual(toolbar.map(button=>button.text),['Backup Now','Restore Backup','Encrypted Backup']);assert.ok(toolbar.every(button=>button.title.length>20&&button.title.length<100));
  // No paragraph of explanation on the page.
  assert.equal(all(root).filter(n=>n.tagName==='p'&&n.text).length,0);
  const rows=()=>all(root).filter(n=>n.tagName==='tr').slice(1);
  assert.deepEqual(rows().map(row=>row.children.slice(0,4).map(cell=>cell.textContent)),[['Encrypted',secureName,'2.0 MiB','T:2027-01-15T08:01:40.000Z'],['Databases',snapshotName,'320.0 KiB','T:2027-01-15T08:00:00.000Z']]);
  const actions=row=>Object.fromEntries(row.children[4].children.map(node=>[node.text,node]));
  const snapshot=actions(rows()[1]);
  assert.equal(snapshot.Download.href,'/magarr/api/v1/backups/backup-1800000000000');assert.equal(snapshot.Download.download,snapshotName);assert.equal(snapshot.Restore.disabled,undefined);
  // Restore a snapshot: checked first, replaced only on a second, separate press.
  snapshot.Restore.onclick();let dialog=all(body).find(n=>n.tagName==='dialog'),form=all(dialog).find(n=>n.tagName==='form'),status=()=>all(dialog).find(n=>n.className==='form-status').textContent,footer=()=>all(dialog).find(n=>n.className==='modal-footer').children;
  assert.ok(all(dialog).some(n=>n.text==='Are you sure you want to restore the backup “'+snapshotName+'”?'));assert.deepEqual(footer().map(n=>n.text),['Cancel','Check Backup']);
  await form.onsubmit({preventDefault(){}});assert.deepEqual(calls.at(-1),{route:'backups/restore-stage',method:'POST',input:{name:'backup-1800000000000'}});assert.equal(status(),'The backup is complete. Nothing has been replaced yet.');
  assert.deepEqual(footer().filter(n=>!n.hidden).map(n=>n.text),['Restore','Cancel']);assert.ok(all(dialog).some(n=>/^The databases are replaced the next time Magarr starts\. Magazines, downloads and torrents are not touched\./.test(n.text)));
  await footer()[0].onclick();assert.deepEqual(calls.at(-1),{route:'backups/restore-apply',method:'POST',input:{id:'stage-1',confirmed:true}});assert.equal(status(),'Restore queued. Restart Magarr to apply it.');footer()[1].onclick();assert.equal(all(body).some(n=>n.tagName==='dialog'),false);
  // A damaged snapshot: the reason is shown and nothing can be applied.
  snapshot.Restore.onclick();dialog=all(body).find(n=>n.tagName==='dialog');form=all(dialog).find(n=>n.tagName==='form');fail='This backup is damaged or is not a Magarr backup. Nothing was changed.';await form.onsubmit({preventDefault(){}});assert.equal(status(),fail);assert.deepEqual(footer().map(n=>n.text),['Cancel','Check Backup']);fail=null;dialog.close();
  // Restore from a file: a file that is not a backup is refused here, without sending it.
  toolbar[1].onclick();dialog=all(body).find(n=>n.tagName==='dialog');form=all(dialog).find(n=>n.tagName==='form');const fields=all(dialog).filter(n=>n.tagName==='label').map(n=>n.children[0]);assert.deepEqual(all(dialog).filter(n=>n.tagName==='label').map(n=>n.text),['Backup File','Backup Password']);
  const sent=calls.length;await form.onsubmit({preventDefault(){}});assert.equal(status(),'Choose the backup file.');
  fields[1].value='the backup password';fields[0].files=[{size:20,text:async()=>'not json {'}];await form.onsubmit({preventDefault(){}});assert.equal(status(),'This file is damaged or is not a Magarr encrypted backup. Nothing was changed.');
  fields[0].files=[{size:200*1048576,text:async()=>'{}'}];await form.onsubmit({preventDefault(){}});assert.equal(status(),'This file is too large to be a Magarr encrypted backup. Nothing was changed.');assert.equal(calls.length,sent);
  fields[0].files=[{size:40,text:async()=>'{"type":"magarr-encrypted-backup"}'}];await form.onsubmit({preventDefault(){}});assert.deepEqual(calls.at(-1),{route:'backups/restore-stage',method:'POST',input:{envelope:{type:'magarr-encrypted-backup'},password:'the backup password'}});assert.equal(fields[1].value,'');
  assert.ok(all(dialog).some(n=>/^The databases, settings and saved credentials are replaced/.test(n.text)));dialog.close();
  // Encrypted backup: the password is checked before anything is sent.
  toolbar[2].onclick();dialog=all(body).find(n=>n.tagName==='dialog');form=all(dialog).find(n=>n.tagName==='form');const [password,again]=all(dialog).filter(n=>n.tagName==='label').map(n=>n.children[0]);
  password.value='short';await form.onsubmit({preventDefault(){}});assert.equal(status(),'The password needs at least 12 characters.');password.value='a-long-backup-password';again.value='another-password';await form.onsubmit({preventDefault(){}});assert.equal(status(),'The password and its confirmation are not the same.');
  again.value='a-long-backup-password';await form.onsubmit({preventDefault(){}});assert.deepEqual(calls.at(-1),{route:'backups/secure',method:'POST',input:{password:'a-long-backup-password'}});const link=all(dialog).find(n=>n.tagName==='a');assert.equal(link.href,'/magarr/api/v1/backups/secure-backup-1800000300000.magarr');assert.equal(password.value,'');dialog.close();
  // Delete asks first.
  answer=false;await actions(rows()[1]).Delete.onclick();assert.equal(calls.at(-1).method,'POST');assert.deepEqual(asked.at(-1),{title:'Delete Backup',message:'Are you sure you want to delete the backup “'+snapshotName+'”?'});
  answer=true;await actions(rows()[1]).Delete.onclick();assert.deepEqual(calls.at(-1),{route:'backups/backup-1800000000000',method:'DELETE',input:undefined});assert.equal(rows().length,1);assert.equal(root.children[1].textContent,'Backup deleted: '+snapshotName+'.');
  await toolbar[0].onclick();assert.equal(root.children[1].textContent,'Backup saved: backup-1800000200000.');
  // An unusable folder is said so; an empty list uses Sonarr's words.
  const broken=new Node('section');await renderBackupPage(broken,async()=>({items:[],folder:'Z:\\gone',unavailable:true}),{});assert.ok(all(broken).some(n=>n.text==='The backup folder cannot be used: Z:\\gone. Choose another under Settings → General.'));
  const empty=new Node('section');await renderBackupPage(empty,async()=>({items:[]}),{});assert.ok(all(empty).some(n=>n.text==='No backups are available'));
 }finally{globalThis.document=before;}
});
