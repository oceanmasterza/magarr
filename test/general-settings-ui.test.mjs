import test from 'node:test';
import assert from 'node:assert/strict';
import {renderGeneralSettings,accessChanges} from '../web/general-settings.js';

class Node{constructor(tag){this.tagName=tag;this.children=[];this.parent=null;this.text='';this._value=null;this.className='';}get isConnected(){return this.root||!!this.parent?.isConnected;}get value(){return this._value??(this.tagName==='select'?(this.children.find(n=>n.selected)||this.children[0])?.value:'')??'';}set value(v){this._value=String(v);}get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}set textContent(t){this.text=String(t);this.children=[];}append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}setAttribute(k,v){(this.attributes??={})[k]=v;}select(){this.selected=true;}}
const all=n=>[n,...n.children.flatMap(all)];
const place=(href)=>{const url=new URL(href);return {protocol:url.protocol,hostname:url.hostname,port:url.port,href};};
const base={bindAddress:'127.0.0.1',port:8787,urlBase:'',sslEnabled:false,sslPort:9898,allowedHosts:[]};

test('a change to the host settings says what it does to the address in use',()=>{
 assert.deepEqual(accessChanges(base,{...base},place('http://127.0.0.1:8787/')),{warnings:[],address:null});
 assert.deepEqual(accessChanges(base,{...base,port:9000},place('http://127.0.0.1:8787/')),{warnings:['The port changes from 8787 to 9000. Bookmarks and other apps that use the old address must be changed.'],address:'http://127.0.0.1:9000/'});
 assert.deepEqual(accessChanges(base,{...base,urlBase:'/magarr'},place('http://localhost:8787/')),{warnings:['The address path changes from / to /magarr.'],address:'http://localhost:8787/magarr/'});
 const lan={...base,bindAddress:'0.0.0.0',allowedHosts:['shelf.lan:8787']};
 // From another computer: closing the network side locks this browser out, and it is said so.
 assert.deepEqual(accessChanges(lan,{...lan,bindAddress:'127.0.0.1'},place('http://192.0.2.10:8787/')).warnings,['Magarr will answer on its own computer only. This browser is on another computer and will lose access.']);
 assert.deepEqual(accessChanges(lan,{...lan,bindAddress:'127.0.0.1'},place('http://localhost:8787/')).warnings,['Other computers will no longer reach Magarr.']);
 assert.deepEqual(accessChanges(base,{...base,bindAddress:'0.0.0.0'},place('http://localhost:8787/'),{loginEnabled:false}).warnings,['Other computers on the network will reach Magarr. No username and password are set: set them under Security first.']);
 assert.deepEqual(accessChanges(base,{...base,bindAddress:'0.0.0.0'},place('http://localhost:8787/')).warnings,['Other computers on the network will reach Magarr.']);
 assert.deepEqual(accessChanges(lan,{...lan,allowedHosts:[]},place('http://shelf.lan:8787/')).warnings,['“shelf.lan” is removed from the allowed host names. This page is open under that name and will be refused.']);
 assert.deepEqual(accessChanges(lan,{...lan,allowedHosts:[]},place('http://192.0.2.10:8787/')).warnings,[]);
 // Behind a reverse proxy the browser's address is the proxy's: no new address is promised.
 assert.deepEqual(accessChanges(base,{...base,port:9000},place('https://magarr.example.net/')).address,null);
 const tls={...base,sslEnabled:true};
 assert.deepEqual(accessChanges(tls,{...tls,sslPort:9443},place('https://shelf.lan:9898/')),{warnings:['The HTTPS port changes from 9898 to 9443.'],address:'https://shelf.lan:9443/'});
 assert.deepEqual(accessChanges(tls,{...tls,sslEnabled:false},place('https://shelf.lan:9898/')),{warnings:['HTTPS is switched off. This page is open over HTTPS and its address will stop working.'],address:'http://shelf.lan:8787/'});
});

function setup({login={enabled:true,username:'reader'},proxy={revision:2,enabled:false,url:'',bypass:'localhost,127.0.0.1,[::1]',credentialsConfigured:false},restartRequired=true}={}){
 const calls=[],asked=[],answers=[],went=[],copied=[],browsed=[];
 const effective={...base,instanceName:'Magarr',publicUrl:null,sslCertificatePath:null,sslKeyPath:null,trustedProxies:[],logLevel:'info',logRetentionDays:14,backupFolder:null,backupIntervalDays:7,backupRetentionDays:28,pdfinfo:'C:\\tools\\pdfinfo.exe'};
 const state={settings:{revision:'rev-1',document:{port:8787,pdfinfo:'C:\\tools\\pdfinfo.exe',minimumFreeSpaceMiB:500}},effective};
 let fail=null;
 const api=async(route,options)=>{
  if(!options)return route==='ui-settings'?structuredClone(state):route==='outbound-proxy'?proxy:route==='auth/settings'?login:route==='auth/api-key'?{apiKey:'key-one'}:{folder:'D:\\Magarr\\backups',items:[]};
  const input=JSON.parse(options.body);calls.push({route,method:options.method,input});if(fail?.route===route)throw Object.assign(Error(fail.message),{code:fail.code});
  if(route==='ui-settings')return {document:input.document,revision:'rev-2',restartRequired};
  if(route==='outbound-proxy')return {...proxy,...input,revision:3,credentialsConfigured:!!input.username};
  if(route==='auth/api-key')return {apiKey:'key-two',rotated:true};
  return {};
 };
 const host=new Node('main');host.root=true;
 const options={confirm:async question=>{asked.push(question);return answers.length?answers.shift():true;},addBrowse:(input,settings)=>browsed.push(settings.label+':'+settings.mode),place:place('http://127.0.0.1:8787/'),clipboard:{writeText:async text=>{copied.push(text);}},onLoginSaved:async()=>{calls.push({route:'login-saved'});},wait:async()=>{},go:address=>went.push(address)};
 return {calls,asked,answers,went,copied,browsed,host,api,options,setFail:value=>{fail=value;}};
}
const field=(form,title)=>all(form).find(n=>n.tagName==='label'&&n.text===title).children[0];
const status=form=>form.children.at(-1).textContent;
const submit=form=>form.onsubmit({preventDefault(){}});

test('General is laid out as Host, Security, Proxy, Logging, Backups with one line of help a field',async()=>{
 const before=globalThis.document;globalThis.document={createElement:tag=>new Node(tag)};
 try{
  const {host,api,options,browsed,calls}=setup(),form=await renderGeneralSettings(host,api,options);
  assert.deepEqual(all(form).filter(n=>n.tagName==='h2').map(n=>n.text),['Host','Security','Proxy','Logging','Backups','File Inspection']);
  assert.deepEqual(all(form.children[0]).filter(n=>n.tagName==='label').map(n=>n.text),['Bind Address','Port Number','URL Base','Instance Name','Application URL','Enable SSL','SSL Port','SSL Cert Path','SSL Key Path','Allowed Host Names','Trusted Proxies']);
  assert.deepEqual(all(form).filter(n=>n.tagName==='label'&&n.className.includes('advanced-setting')).map(n=>n.text),['Application URL','Allowed Host Names','Trusted Proxies','Log Retention']);
  const help=all(form).filter(n=>n.className.startsWith('help-text')).map(n=>n.text);
  assert.ok(help.every(text=>text.length<=110&&!/\n/.test(text)),'a help text is longer than one line');
  assert.equal(help.filter(text=>text==='Requires restart to take effect').length,4);
  assert.ok(help.includes('For reverse proxy support, default is empty'));assert.ok(help.includes('Use \',\' as a separator, and \'*.\' as a wildcard for subdomains'));
  assert.equal(all(form).filter(n=>n.tagName==='p'&&!n.className.startsWith('help-text')&&!n.className.startsWith('form-status')).length,0);
  // SSL and proxy fields appear only when switched on; the current password only when a login exists.
  assert.equal(field(form,'SSL Port').fieldLabel.hidden,true);field(form,'Enable SSL').checked=true;field(form,'Enable SSL').onchange();assert.equal(field(form,'SSL Port').fieldLabel.hidden,false);assert.equal(field(form,'SSL Cert Path').fieldHelp.hidden,false);
  assert.equal(field(form,'Proxy Address').fieldLabel.hidden,true);assert.equal(field(form,'Current Password').fieldLabel.hidden,false);
  assert.equal(field(form,'API Key').value,'key-one');assert.equal(field(form,'API Key').readOnly,true);
  assert.equal(field(form,'Folder').placeholder,'D:\\Magarr\\backups');
  assert.deepEqual(browsed,['SSL Cert Path:file','SSL Key Path:file','Backups folder:directory','PDF Inspector Path:file','UnRAR Path:file']);
  assert.equal(all(form).filter(n=>n.tagName==='button'&&/^Save/.test(n.text)).length,1);
  field(form,'Enable SSL').checked=false;await submit(form);assert.equal(status(form),'Nothing was changed.');assert.equal(calls.length,0);
 }finally{globalThis.document=before;}
});

test('one Save writes what changed, asks before moving the address, and offers the restart',async()=>{
 const before=globalThis.document;globalThis.document={createElement:tag=>new Node(tag)};
 try{
  // A setting that applies at once: no question, no restart.
  let s=setup({restartRequired:false}),form=await renderGeneralSettings(s.host,s.api,s.options);
  field(form,'Log Level').value='debug';await submit(form);
  assert.equal(s.calls.length,1);assert.equal(s.calls[0].route,'ui-settings');assert.equal(s.calls[0].input.kind,'settings');assert.equal(s.calls[0].input.expectedRevision,'rev-1');
  assert.deepEqual(s.calls[0].input.document,{port:8787,pdfinfo:'C:\\tools\\pdfinfo.exe',minimumFreeSpaceMiB:500,bindAddress:'127.0.0.1',instanceName:'Magarr',urlBase:'',publicUrl:null,sslEnabled:false,sslPort:9898,sslCertificatePath:null,sslKeyPath:null,allowedHosts:[],trustedProxies:[],logLevel:'debug',logRetentionDays:14,backupFolder:null,backupIntervalDays:7,backupRetentionDays:28});
  assert.equal(status(form),'Settings saved.');assert.deepEqual(s.asked,[]);
  await submit(form);assert.equal(status(form),'Nothing was changed.');assert.equal(s.calls.length,1);
  field(form,'Interval').value='0';field(form,'Folder').value=' E:\\Backups ';await submit(form);assert.equal(s.calls[1].input.expectedRevision,'rev-2');assert.equal(s.calls[1].input.document.backupIntervalDays,0);assert.equal(s.calls[1].input.document.backupFolder,'E:\\Backups');

  // The port: asked first; No saves nothing.
  s=setup();form=await renderGeneralSettings(s.host,s.api,s.options);
  field(form,'Port Number').value='9000';field(form,'URL Base').value='/magarr';s.answers.push(false);await submit(form);
  assert.equal(s.calls.length,0);assert.deepEqual(s.asked,[{title:'Save Changes',message:'The port changes from 8787 to 9000. Bookmarks and other apps that use the old address must be changed. The address path changes from / to /magarr. After the restart Magarr is at http://127.0.0.1:9000/magarr/',confirmText:'Save'}]);
  // Yes saves; the restart is offered, and declined here.
  s.answers.push(true,false);await submit(form);
  assert.equal(s.calls.length,1);assert.equal(s.calls[0].input.document.port,9000);assert.equal(s.calls[0].input.document.urlBase,'/magarr');
  assert.deepEqual(s.asked.at(-1),{title:'Restart Magarr',message:'Magarr requires a restart to apply changes, do you want to restart now?',confirmText:'Restart Now'});
  assert.equal(status(form),'Settings saved. Magarr requires a restart to apply changes.');assert.deepEqual(s.went,[]);
  // Restart Now: Magarr restarts and the page moves to the new address.
  field(form,'Port Number').value='9001';s.answers.push(true,true);await submit(form);
  assert.deepEqual(s.calls.at(-1),{route:'system/restart',method:'POST',input:{}});assert.deepEqual(s.went,['http://127.0.0.1:9001/magarr/#settings/general']);

  // A refused save says why and offers no restart.
  s=setup();form=await renderGeneralSettings(s.host,s.api,s.options);s.setFail({route:'ui-settings',message:'Port 9000 is used by another program.'});
  field(form,'Port Number').value='9000';await submit(form);assert.equal(status(form),'Port 9000 is used by another program.');assert.equal(s.asked.length,1);assert.deepEqual(s.went,[]);

  // The proxy alone.
  s=setup();form=await renderGeneralSettings(s.host,s.api,s.options);
  field(form,'Use Proxy').checked=true;field(form,'Use Proxy').onchange();assert.equal(field(form,'Proxy Address').fieldLabel.hidden,false);
  field(form,'Proxy Address').value=' http://proxy.test:3128 ';field(form,'Ignored Addresses').value='localhost,*.lan';[...all(form)].filter(n=>n.tagName==='label'&&n.text==='Username')[1].children[0].value='user';s.answers.push(false);await submit(form);
  assert.deepEqual(s.calls,[{route:'outbound-proxy',method:'PUT',input:{expectedRevision:2,enabled:true,url:'http://proxy.test:3128',bypass:'localhost,*.lan',username:'user',password:'',clearCredentials:false}}]);
  assert.equal(status(form),'Proxy saved. Magarr requires a restart to apply changes.');
 }finally{globalThis.document=before;}
});

test('the login is changed only with a complete entry, and the API key is copied and reset',async()=>{
 const before=globalThis.document;globalThis.document={createElement:tag=>new Node(tag)};
 try{
  const s=setup({restartRequired:false}),form=await renderGeneralSettings(s.host,s.api,s.options);
  // The browser filling in the current password is not a change.
  field(form,'Current Password').value='filled-by-the-browser';await submit(form);assert.equal(status(form),'Nothing was changed.');
  field(form,'Password').value='short';await submit(form);assert.equal(status(form),'The password needs at least 12 characters.');
  field(form,'Password').value='long-enough-password';field(form,'Password Confirmation').value='another-password';await submit(form);assert.equal(status(form),'The password and its confirmation are not the same.');
  field(form,'Password Confirmation').value='long-enough-password';field(form,'Current Password').value='';await submit(form);assert.equal(status(form),'Enter the current password.');assert.equal(s.calls.length,0);
  // A wrong current password is said in words, and the entry stays for another try.
  s.setFail({route:'auth/settings',message:'Request failed (400).',code:'current_password_incorrect'});field(form,'Current Password').value='not-the-password';await submit(form);assert.equal(status(form),'The current password is not correct.');assert.equal(field(form,'Password').value,'long-enough-password');s.setFail(null);s.calls.length=0;
  field(form,'Current Password').value='the-old-password';field(form,'Log Level').value='warn';await submit(form);
  assert.deepEqual(s.calls.map(call=>call.route),['ui-settings','auth/settings','login-saved']);
  assert.deepEqual(s.calls[1].input,{username:'reader',password:'long-enough-password',passwordConfirmation:'long-enough-password',currentPassword:'the-old-password'});
  assert.equal(field(form,'Password').value,'');assert.equal(field(form,'Current Password').value,'');
  assert.match(status(form),/^Settings saved\. Username and password saved\. Other browsers were signed out\./);
  const button=text=>all(form).find(n=>n.tagName==='button'&&n.text===text),keyStatus=()=>all(form).filter(n=>n.className==='form-status')[0].textContent;
  await button('Copy to Clipboard').onclick();assert.deepEqual(s.copied,['key-one']);assert.equal(keyStatus(),'Copied.');
  s.answers.push(false);await button('Reset API Key').onclick();assert.equal(field(form,'API Key').value,'key-one');assert.equal(s.asked.at(-1).title,'Reset API Key');assert.equal(s.asked.at(-1).confirmText,'Reset');
  s.answers.push(true);await button('Reset API Key').onclick();assert.equal(field(form,'API Key').value,'key-two');assert.deepEqual(s.calls.at(-1),{route:'auth/api-key',method:'POST',input:{confirmed:true}});assert.equal(keyStatus(),'The API key was reset.');
  // No login yet: no current password is asked for.
  const fresh=setup({login:{enabled:false,username:''}}),first=await renderGeneralSettings(fresh.host,fresh.api,fresh.options);
  assert.equal(field(first,'Current Password').fieldLabel.hidden,true);field(first,'Username').value='reader';await submit(first);assert.equal(status(first),'Enter a password of at least 12 characters.');
  field(first,'Password').value=field(first,'Password Confirmation').value='long-enough-password';await submit(first);assert.deepEqual(fresh.calls[0].input,{username:'reader',password:'long-enough-password',passwordConfirmation:'long-enough-password'});assert.equal(field(first,'Current Password').fieldLabel.hidden,false);
 }finally{globalThis.document=before;}
});
