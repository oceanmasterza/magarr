// Settings → General, in the order of Sonarr's page: Host, Security, Proxy, Logging, Backups.
// One Save writes whatever changed; a change that moves or closes the address asks first.
import {confirmAction} from './form-controls.js';
import {helpText} from './settings-cards.js';
import {authMessages} from './auth-ui.js';
const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
const restartHelp='Requires restart to take effect';
const localNames=['localhost','127.0.0.1','[::1]','::1'];
const hostList=text=>text.split(/[\n,]+/).map(value=>value.trim()).filter(Boolean);

// What a change to the host settings does to the address in use. `place` is the browser's location.
export function accessChanges(before,after,place,{loginEnabled=true}={}){
 const warnings=[],secure=place.protocol==='https:',usedPort=Number(place.port||(secure?443:80)),direct=usedPort===(secure?before.sslPort:before.port),local=localNames.includes(place.hostname);
 if(before.bindAddress!==after.bindAddress){
  if(after.bindAddress==='127.0.0.1')warnings.push(local?'Other computers will no longer reach Magarr.':'Magarr will answer on its own computer only. This browser is on another computer and will lose access.');
  else warnings.push('Other computers on the network will reach Magarr.'+(loginEnabled?'':' No username and password are set: set them under Security first.'));
 }
 if(before.port!==after.port)warnings.push('The port changes from '+before.port+' to '+after.port+'. Bookmarks and other apps that use the old address must be changed.');
 if((before.urlBase||'')!==(after.urlBase||''))warnings.push('The address path changes from '+(before.urlBase||'/')+' to '+(after.urlBase||'/')+'.');
 if(before.sslEnabled&&!after.sslEnabled&&secure&&direct)warnings.push('HTTPS is switched off. This page is open over HTTPS and its address will stop working.');
 if(after.sslEnabled&&before.sslPort!==after.sslPort&&before.sslEnabled)warnings.push('The HTTPS port changes from '+before.sslPort+' to '+after.sslPort+'.');
 const name=place.hostname.toLowerCase(),listed=list=>(list||[]).some(host=>host===name||host===name+':'+usedPort);
 if(!local&&!/^[\d.]+$|:/.test(name)&&listed(before.allowedHosts)&&!listed(after.allowedHosts))warnings.push('“'+place.hostname+'” is removed from the allowed host names. This page is open under that name and will be refused.');
 let address=null;
 if(direct){const port=secure?after.sslPort:after.port,standard=port===(secure?443:80);address=place.protocol+'//'+place.hostname+(standard?'':':'+port)+(after.urlBase||'')+'/';if(secure&&!after.sslEnabled)address='http://'+place.hostname+(after.port===80?'':':'+after.port)+(after.urlBase||'')+'/';}
 const current=place.protocol+'//'+place.hostname+(place.port?':'+place.port:'')+(before.urlBase||'')+'/';
 return {warnings,address:address&&address!==current?address:null};
}

export async function renderGeneralSettings(host,api,{confirm=confirmAction,addBrowse=()=>{},place=globalThis.location,clipboard=globalThis.navigator?.clipboard,onLoginSaved=async()=>{},wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),go=address=>{globalThis.location.href=address;}}={}){
 const form=el('form',undefined,'arr-form general-settings'),status=el('p',undefined,'form-status');status.setAttribute('role','status');host.append(form);
 const live=()=>form.isConnected;
 let data,proxy,login,key='',backups;
 try{[data,proxy,login,backups]=await Promise.all([api('ui-settings'),api('outbound-proxy'),api('auth/settings'),api('backups').catch(()=>({}))]);}catch(error){form.append(el('p',error.message));return form;}
 try{key=(await api('auth/api-key')).apiKey||'';}catch{key='';}
 if(!live())return form;
 const effective=data.effective,record=data.settings;
 const section=title=>{const part=el('section',undefined,'card');part.append(el('h2',title));form.append(part);return part;};
 const row=(parent,title,node,help,{advanced=false}={})=>{const label=el('label',title,(node.type==='checkbox'?'form-row check-row':'form-row')+(advanced?' advanced-setting':''));label.append(node);parent.append(label);node.fieldLabel=label;if(help){node.fieldHelp=helpText(help);if(advanced)node.fieldHelp.className+=' advanced-setting';parent.append(node.fieldHelp);}return node;};
 const input=(parent,title,value,{type='text',help,advanced,min,max}={})=>{const node=el('input');node.type=type;if(type==='checkbox')node.checked=!!value;else node.value=value??'';if(min!==undefined)node.min=String(min);if(max!==undefined)node.max=String(max);if(type==='number')node.step='1';return row(parent,title,node,help,{advanced});};
 const select=(parent,title,value,options,settings={})=>{const node=el('select');for(const [id,text] of options){const option=el('option',text);option.value=id;option.selected=id===value;node.append(option);}return row(parent,title,node,settings.help,settings);};
 const show=(nodes,visible)=>{for(const node of nodes){node.fieldLabel.hidden=!visible;if(node.fieldHelp)node.fieldHelp.hidden=!visible;}};

 // Host
 const hostPart=section('Host');
 const bind=select(hostPart,'Bind Address',effective.bindAddress,[['127.0.0.1','This computer only (127.0.0.1)'],['0.0.0.0','All network interfaces (0.0.0.0)']],{help:restartHelp});
 const port=input(hostPart,'Port Number',effective.port,{type:'number',min:1,max:65535,help:restartHelp});
 const urlBase=input(hostPart,'URL Base',effective.urlBase,{help:'For reverse proxy support, default is empty'});
 const instanceName=input(hostPart,'Instance Name',effective.instanceName,{help:'Instance name in the browser tab and in notifications'});
 const publicUrl=input(hostPart,'Application URL',effective.publicUrl,{advanced:true,help:'This application\'s external address, as https:// and a host name'});
 const ssl=input(hostPart,'Enable SSL',effective.sslEnabled,{type:'checkbox',help:restartHelp});
 const sslPort=input(hostPart,'SSL Port',effective.sslPort,{type:'number',min:1,max:65535});
 const sslCert=input(hostPart,'SSL Cert Path',effective.sslCertificatePath,{help:'Path to the PEM certificate file'});
 const sslKey=input(hostPart,'SSL Key Path',effective.sslKeyPath,{help:'Path to the PEM private key file, without a password'});
 addBrowse(sslCert,{api,host:sslCert.fieldLabel,mode:'file',files:'certificates',label:'SSL Cert Path',title:'Choose the certificate file'});
 addBrowse(sslKey,{api,host:sslKey.fieldLabel,mode:'file',files:'certificates',label:'SSL Key Path',title:'Choose the private key file'});
 const sslFields=[sslPort,sslCert,sslKey];ssl.onchange=()=>show(sslFields,ssl.checked);show(sslFields,ssl.checked);
 const allowedHosts=el('textarea');allowedHosts.value=(effective.allowedHosts||[]).join('\n');allowedHosts.rows=3;row(hostPart,'Allowed Host Names',allowedHosts,'Other names this computer is opened under, one per line, with the port when it is not 80 or 443',{advanced:true});
 const proxies=input(hostPart,'Trusted Proxies',(effective.trustedProxies||[]).join(', '),{advanced:true,help:'IP addresses of reverse proxies in front of Magarr. Use \',\' as a separator'});

 // Security
 const securityPart=section('Security');
 const username=input(securityPart,'Username',login.username||'');username.autocomplete='username';username.maxLength=100;
 const currentPassword=input(securityPart,'Current Password','',{type:'password'});currentPassword.autocomplete='current-password';show([currentPassword],login.enabled);
 const password=input(securityPart,'Password','',{type:'password',help:'At least 12 characters. A new password signs out every other browser'});
 const confirmation=input(securityPart,'Password Confirmation','',{type:'password'});
 for(const node of [password,confirmation]){node.autocomplete='new-password';node.maxLength=1024;}
 const keyBox=el('input');keyBox.type='text';keyBox.readOnly=true;keyBox.value=key;keyBox.autocomplete='off';row(securityPart,'API Key',keyBox);
 const keyActions=el('div',undefined,'form-actions'),copy=el('button','Copy to Clipboard'),reset=el('button','Reset API Key','danger'),keyStatus=el('p',undefined,'form-status');copy.type=reset.type='button';keyStatus.setAttribute('role','status');reset.title='The old key stops working at once and every other browser is signed out';
 copy.onclick=async()=>{try{await clipboard.writeText(keyBox.value);keyStatus.textContent='Copied.';}catch{keyBox.select?.();keyStatus.textContent='Copying is not allowed here. The key is selected: press Ctrl+C.';}};
 reset.onclick=async()=>{if(!await confirm({title:'Reset API Key',message:'Are you sure you want to reset your API Key? Apps that use the old key must be given the new one, and every other browser is signed out.',confirmText:'Reset'}))return;reset.disabled=true;try{keyBox.value=(await api('auth/api-key',{method:'POST',body:JSON.stringify({confirmed:true})})).apiKey;keyStatus.textContent='The API key was reset.';}catch(error){keyStatus.textContent=error.message;}finally{reset.disabled=false;}};
 keyActions.append(copy,reset);securityPart.append(keyActions,keyStatus);

 // Proxy
 const proxyPart=section('Proxy');
 const useProxy=input(proxyPart,'Use Proxy',proxy.enabled,{type:'checkbox',help:restartHelp});
 const proxyUrl=input(proxyPart,'Proxy Address',proxy.url||'',{help:'http:// or https://, the host name and the port'});
 const proxyUser=input(proxyPart,'Username','',{help:'You only need to enter a username and password if one is required. Leave them blank otherwise.'});proxyUser.autocomplete='off';
 const proxyPassword=input(proxyPart,'Password','',{type:'password'});proxyPassword.autocomplete='new-password';
 if(proxy.credentialsConfigured)proxyUser.placeholder=proxyPassword.placeholder='Saved. Leave empty to keep.';
 const clearProxy=input(proxyPart,'Remove the saved username and password',false,{type:'checkbox'});show([clearProxy],proxy.credentialsConfigured);
 const bypass=input(proxyPart,'Ignored Addresses',proxy.bypass||'',{help:'Use \',\' as a separator, and \'*.\' as a wildcard for subdomains'});
 const proxyFields=[proxyUrl,proxyUser,proxyPassword,bypass];useProxy.onchange=()=>{show(proxyFields,useProxy.checked);show([clearProxy],useProxy.checked&&proxy.credentialsConfigured);};useProxy.onchange();

 // Logging
 const logPart=section('Logging');
 const logLevel=select(logPart,'Log Level',effective.logLevel,[['debug','Debug'],['info','Info'],['warn','Warn'],['error','Error']],{help:'Debug logging should only be enabled temporarily'});
 const logDays=input(logPart,'Log Retention',effective.logRetentionDays,{type:'number',min:1,max:90,advanced:true,help:'Days to keep log entries'});

 // Backups
 const backupPart=section('Backups');
 const backupFolder=input(backupPart,'Folder',effective.backupFolder||'',{help:'Empty uses the Backups folder in Magarr\'s data folder'});if(backups?.folder&&!effective.backupFolder)backupFolder.placeholder=backups.folder;
 addBrowse(backupFolder,{api,host:backupFolder.fieldLabel,mode:'directory',allowCreate:true,label:'Backups folder',title:'Choose the folder for backups'});
 const backupInterval=input(backupPart,'Interval',effective.backupIntervalDays,{type:'number',min:0,max:365,help:'Interval between automatic backups, in days. 0 makes none'});
 const backupRetention=input(backupPart,'Retention',effective.backupRetentionDays,{type:'number',min:0,max:3650,help:'Automatic backups older than the retention period, in days, are deleted. 0 keeps all'});

 // File inspection (Magarr only)
 const toolPart=section('File Inspection');
 const pdfinfo=input(toolPart,'PDF Inspector Path',record.document.pdfinfo??effective.pdfinfo??'',{help:'The pdfinfo program of Poppler. PDF issues cannot be imported without it'});
 const rar=input(toolPart,'UnRAR Path',record.document.rarInspector??effective.rarInspector??'',{help:'Empty uses an installed WinRAR'});
 addBrowse(pdfinfo,{api,host:pdfinfo.fieldLabel,mode:'file',files:'programs',label:'PDF Inspector Path',title:'Choose the PDF inspector (pdfinfo)'});
 addBrowse(rar,{api,host:rar.fieldLabel,mode:'file',files:'programs',label:'UnRAR Path',title:'Choose the UnRAR program'});

 const save=el('button','Save','primary');save.type='submit';form.append(save,status);

 const number=node=>node.value===''?NaN:Number(node.value);
 const readDocument=()=>{
  const document=structuredClone(record.document);
  Object.assign(document,{bindAddress:bind.value,instanceName:instanceName.value.trim(),urlBase:urlBase.value.trim(),publicUrl:publicUrl.value.trim()||null,sslEnabled:ssl.checked,sslPort:number(sslPort),sslCertificatePath:sslCert.value.trim()||null,sslKeyPath:sslKey.value.trim()||null,allowedHosts:hostList(allowedHosts.value),trustedProxies:hostList(proxies.value),logLevel:logLevel.value,logRetentionDays:number(logDays),backupFolder:backupFolder.value.trim()||null,backupIntervalDays:number(backupInterval),backupRetentionDays:number(backupRetention)});
  for(const [name,node,convert] of [['port',port,Number],['pdfinfo',pdfinfo,String],['rarInspector',rar,String]]){if(node.value.trim())document[name]=convert(node.value.trim());else delete document[name];}
  return document;
 };
 const view=document=>({bindAddress:document.bindAddress,port:document.port??before.port,urlBase:document.urlBase,sslEnabled:document.sslEnabled,sslPort:document.sslPort,allowedHosts:document.allowedHosts});
 // What the running server uses until its next start.
 const before={bindAddress:effective.bindAddress,port:effective.port,urlBase:effective.urlBase||'',sslEnabled:!!effective.sslEnabled,sslPort:effective.sslPort,allowedHosts:effective.allowedHosts||[]};
 const print=document=>JSON.stringify(Object.entries(document).sort(([a],[b])=>a<b?-1:1));let shown=print(readDocument());
 const proxyChanged=()=>useProxy.checked!==!!proxy.enabled||proxyUrl.value.trim()!==(proxy.url||'')||bypass.value.trim()!==(proxy.bypass||'')||proxyUser.value!==''||proxyPassword.value!==''||clearProxy.checked;
 // A browser may fill in the current password by itself; that alone is not a change.
 const loginChanged=()=>password.value!==''||confirmation.value!==''||username.value.trim()!==(login.username||'');
 const loginProblem=()=>{
  if(!username.value.trim())return 'Enter a username.';
  if(!password.value)return login.enabled?'Enter a password. To change only the username, enter the current password as the new one.':'Enter a password of at least 12 characters.';
  if(password.value.length<12)return 'The password needs at least 12 characters.';
  if(password.value!==confirmation.value)return 'The password and its confirmation are not the same.';
  if(login.enabled&&!currentPassword.value)return 'Enter the current password.';
  return '';
 };
 let saving=false;
 form.onsubmit=async event=>{
  event.preventDefault();if(saving||!live())return;
  const document=readDocument(),parts={settings:print(document)!==shown,proxy:proxyChanged(),login:loginChanged()};
  if(!parts.settings&&!parts.proxy&&!parts.login){status.textContent='Nothing was changed.';return;}
  if(parts.login){const problem=loginProblem();if(problem){status.textContent=problem;return;}}
  const access=parts.settings?accessChanges(before,view(document),place,{loginEnabled:login.enabled||parts.login}):{warnings:[],address:null};
  if(access.warnings.length&&!await confirm({title:'Save Changes',message:access.warnings.join(' ')+(access.address?' After the restart Magarr is at '+access.address:''),confirmText:'Save'}))return;
  saving=true;save.disabled=true;status.textContent='Saving…';const done=[];let restart=false;
  try{
   if(parts.settings){const result=await api('ui-settings',{method:'PUT',body:JSON.stringify({kind:'settings',document,expectedRevision:record.revision})});record.revision=result.revision;record.document=result.document;shown=print(document);restart||=result.restartRequired!==false;done.push('Settings saved.');}
   if(parts.proxy){proxy=await api('outbound-proxy',{method:'PUT',body:JSON.stringify({expectedRevision:proxy.revision,enabled:useProxy.checked,url:proxyUrl.value.trim(),bypass:bypass.value.trim(),username:proxyUser.value,password:proxyPassword.value,clearCredentials:clearProxy.checked})});proxyUser.value=proxyPassword.value='';clearProxy.checked=false;restart=true;done.push('Proxy saved.');}
   if(parts.login){const sent={username:username.value.trim(),password:password.value,passwordConfirmation:confirmation.value};if(login.enabled)sent.currentPassword=currentPassword.value;try{await api('auth/settings',{method:'PUT',body:JSON.stringify(sent)});}catch(error){throw authMessages[error.code]?Error(authMessages[error.code]):error;}login={enabled:true,username:sent.username};password.value=confirmation.value=currentPassword.value='';show([currentPassword],true);done.push('Username and password saved. Other browsers were signed out.');await onLoginSaved();}
  }catch(error){if(live())status.textContent=[...done,error.message].join(' ');saving=false;save.disabled=false;return;}
  saving=false;save.disabled=false;if(!live())return;
  if(!restart){status.textContent=done.join(' ');return;}
  status.textContent=[...done,'Magarr requires a restart to apply changes.'].join(' ');
  if(!await confirm({title:'Restart Magarr',message:'Magarr requires a restart to apply changes, do you want to restart now?',confirmText:'Restart Now'}))return;
  try{await api('system/restart',{method:'POST',body:'{}'});}catch(error){status.textContent=[...done,'Magarr could not restart itself: '+error.message].join(' ');return;}
  status.textContent='Magarr is restarting.'+(access.address?' This page moves to '+access.address:'');
  await wait(8000);go(access.address?access.address+'#settings/general':place.href);
 };
 return form;
}
