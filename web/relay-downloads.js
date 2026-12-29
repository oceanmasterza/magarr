import {client,request,retryDelay} from './api-client.js';
import {errorCodeMessage} from './api-errors.js';
const messages={
 relay_plugin_disabled:'Relay is turned off. Turn on Relay XDCC in Settings → Plugins.',
 relay_disabled:'Relay downloads are turned off. Save the Relay settings to turn them on.',
 relay_busy:'Relay is busy. Try again in a moment.',
 relay_jobs_active:'Finish or cancel active Relay jobs before switching modes or servers.',
 relay_local_url_required:'Enter a local Relay URL such as http://127.0.0.1:8788.',
 invalid_relay_settings:'Check the Relay settings.',
 relay_api_key_required:'Enter the key from Relay’s LAN access screen.',
 relay_unavailable:'Relay is not reachable. Check that it is running and the URL is correct.',
 relay_http_401:'Relay rejected the API key.',
 invalid_relay_server:'That address is not a Relay XDCC server.',
 relay_issue_required:'Choose the issue this download belongs to.',
 invalid_relay_filename:'Enter the exact filename ending in .pdf, .epub, .cbz, .cbr, .zip, .rar or .tar.',
 invalid_relay_request:'Choose a network, then enter the bot nickname and pack number.',
 relay_invalid_dcc_settings:'Check the DCC settings.',
 relay_integrated_unavailable:'The integrated Relay engine is not running. Restart Magarr, then open this page again.',
 relay_insufficient_space:'Not enough free disk space to copy this download into the Relay downloads folder. Free some space, then retry.',
 relay_trigger_requires_integrated:'Channel requests from search results need the integrated Relay engine. Switch the Relay mode to Integrated with Magarr.',
 relay_trigger_invalid:'That search result cannot be requested. Choose the result again.',
 relay_network_required:'Choose a saved IRC network.',
 relay_bot_required:'Enter the bot nickname, using only letters, digits and the IRC nickname characters.',
 relay_pack_required:'Enter the pack number as a whole number, 1 or more.',
 relay_document_outside_job:'The downloaded document is not in this job’s own folder, so it was not imported.',
 source_outside_registered_roots:'The Relay download folder is not registered for import. Restart Magarr and retry.',
 relay_archive_document_count:'The archive must contain exactly one magazine document.',
 relay_archive_invalid:'The downloaded archive could not be opened. Retry the download or choose another bot.',
 invalid_relay_limits:'Priority must be 0 to 100.',
 relay_invalid_request:'Relay rejected the request. Check the bot nickname and pack number.',
 relay_unknown_network:'Choose a saved IRC network.',
 relay_network_in_use:'Finish or cancel jobs on this network before changing it.',
 relay_invalid_network:'Check the network name, server, port, nickname and channels (each starting with #).',
 relay_connection_failed:'Could not connect to IRC. Check the server, TLS port, nickname, channels and password.',
 relay_unknown_job:'Relay no longer has this job.',
 relay_action_unavailable:'Relay cannot do that while the job is in its current state.',
 relay_submission_pending:'Relay has not confirmed this request yet.',
 relay_server_changed:'This job belongs to a different Relay server.',
 relay_unrar_required:'Install WinRAR 7.23 or newer to unpack RAR downloads.',
 invalid_relay_action:'Relay cannot do that to this job.',
 invalid_relay_state:'This job is already finished or being imported.',
 relay_job_mismatch:'Relay reported a different file than the one requested, so nothing was imported.',
 relay_completion_invalid:'The finished file does not match the request (name, size or checksum), so nothing was imported.',
 relay_file_unavailable:'Relay no longer has the finished file. Retry the download.',
 relay_file_size_mismatch:'The copied file has the wrong size. Retry to copy it again.',
 relay_file_hash_mismatch:'The copied file failed its checksum. Retry to copy it again.',
 relay_document_changed:'The unpacked document changed on disk. Retry the download.',
 relay_import_failed:'The file was downloaded but could not be imported. Retry, or check the issue.',
 irc_downloads_disabled:'Channel search uses the IRC Downloads tab. Turn on “Enable IRC downloads” in its settings, then search again.',
 not_found:'Relay does not know that request. Reload the page and try again.',
 ENOENT:'The finished file is no longer in Relay’s download folder, so it cannot be imported. Cancel this row and queue the download again.'
};
// The engine reports connection faults in the operating system's words; say them plainly.
const plain=text=>/ENOTFOUND|EAI_AGAIN/.test(text)?'The IRC server name could not be found. Check the server of this network under IRC networks.':/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ECONNRESET/.test(text)?'The IRC server could not be reached. Check the server and TLS port of this network under IRC networks, then retry.':/certificate|CERT_|self.signed/i.test(text)?'The IRC server’s TLS certificate was not accepted. Check the server name of this network under IRC networks.':text;
export const say=value=>Object.hasOwn(messages,value)?messages[value]:/^relay_http_\d+$/.test(value)?'Relay rejected the request (HTTP '+value.slice(11)+').':/^[a-z0-9_]+$/i.test(value)?errorCodeMessage(value):plain(String(value));

// Small builders for the shared form, table and notice classes. The IRC Downloads tab uses the same ones.
let serial=0;
export const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined&&text!==null&&text!=='')node.textContent=String(text);if(className)node.className=className;return node;};
export function control(tag,label,attributes={}){const node=el(tag);node.id='irc-field-'+(++serial);node.setAttribute('aria-label',label);Object.assign(node,attributes);return node;}
export function formRow(label,field,help,check=false){
 const row=el('div',undefined,'form-row'+(check?' check-row':''));
 if(check){const wrapper=el('label');wrapper.append(field,' '+label);row.append(wrapper);}
 else{const title=el('label',label);title.htmlFor=field.id;row.append(title,field);}
 if(help){const text=el('p',help,'help-text');text.id=field.id+'-help';field.setAttribute('aria-describedby',text.id);row.append(text);}
 return row;
}
export function fieldset(title,...children){const group=el('fieldset');group.append(el('legend',title),...children);return group;}
export function button(label,kind='',type='button'){const node=el('button',label,kind);node.type=type;return node;}
export function iconButton(glyph,title){const node=button(glyph,'icon-button');node.title=title;node.setAttribute('aria-label',title);return node;}
// A form's own buttons sit inside its field set, under the last field, primary first.
export function actionsRow(...buttons){const row=el('div',undefined,'button-row');row.append(...buttons);return row;}
// Shows one problem under the field it is about, marks that field and moves focus to it. No field: above the form's buttons.
export function showProblem(form,field,message){
 for(const node of form.querySelectorAll('.irc-field-error'))node.remove();for(const node of form.querySelectorAll('[aria-invalid]'))node.removeAttribute('aria-invalid');
 if(!message)return false;const text=el('p',message,'form-error irc-field-error');text.setAttribute('role','alert');
 if(field){field.setAttribute('aria-invalid','true');const hidden=field.closest('details');if(hidden)hidden.open=true;(field.closest('.form-row')||form).append(text);field.focus();}
 else{const buttons=form.querySelector('.button-row');if(buttons)buttons.before(text);else form.append(text);text.scrollIntoView({block:'nearest'});}
 return true;
}
export function table(headers){
 const wrap=el('div',undefined,'table-viewport'),grid=el('table',undefined,'arr-table'),head=el('thead'),line=el('tr'),body=el('tbody');
 for(const header of headers){const cell=el('th',header);cell.scope='col';if(header==='Actions'){cell.className='cell-actions';}line.append(cell);}
 head.append(line);grid.append(head,body);wrap.append(grid);return {wrap,body};
}
export function emptyState(text,...actions){const box=el('div',undefined,'empty-state');box.append(el('p',text),...actions);return box;}
export function notify(node,text,kind='info'){node.textContent=text||'';node.className=text?'alert '+kind:'';node.hidden=!text;}
export function pill(text,kind=''){return el('span',text,'pill'+(kind?' '+kind:''));}
export const size=bytes=>{const value=Number(bytes)||0;return value>=1073741824?(value/1073741824).toFixed(2)+' GiB':value>=1048576?(value/1048576).toFixed(1)+' MiB':value>=1024?Math.round(value/1024)+' KiB':value+' B';};
export function progressCell(received,total){
 const cell=el('td',undefined,'cell-nowrap');
 if(total>0){const bar=el('progress');bar.max=100;bar.value=Math.min(100,Math.round((received||0)/total*100));bar.setAttribute('aria-label','Progress');cell.append(bar,' '+bar.value+'% · '+size(received)+' of '+size(total));}
 else cell.append(received?size(received):'Waiting');
 return cell;
}
export const duration=seconds=>seconds>=3600?Math.floor(seconds/3600)+' h '+Math.round(seconds%3600/60)+' min':seconds>=60?Math.round(seconds/60)+' min':Math.round(seconds)+' s';
// One label for the issue pickers on both tabs.
export function issueLabel(issue){const d=issue.document||{};return [...new Set([d.publicationTitle||d.title,d.coverLabel||d.label].filter(Boolean))].join(' — ')||issue.id;}
export function issueSelect(issues,label,selected=''){
 const select=control('select',label),blank=el('option',issues.length?'Choose an issue':'No issues in the library yet');blank.value='';select.append(blank);
 for(const issue of issues){const option=el('option',issueLabel(issue));option.value=issue.id;select.append(option);}
 if(selected&&!issues.some(issue=>issue.id===selected)){const option=el('option',selected);option.value=selected;select.append(option);}
 select.value=selected||'';return select;
}
// Page actions go in the shell's toolbar when it has one, otherwise in a toolbar row at the top of the screen.
export function pageAction(root,label,handler){
 let bar=document.getElementById('page-actions');const node=button(label,bar?'page-toolbar-button':'');
 if(!bar){bar=root.querySelector(':scope>.arr-toolbar');if(!bar){bar=el('div',undefined,'arr-toolbar');root.prepend(bar);}}
 node.onclick=handler;bar.append(node);return node;
}

const nickPattern=/^[a-zA-Z_\[\]{}^`|][a-zA-Z0-9_\[\]{}^`|\\-]{0,29}$/;
// Says in plain words what is wrong with a network before it is sent; the server only answers "invalid network".
export function networkProblem({name,host,port,nick,channels,username}){
 const no=(field,message)=>({field,message});
 if(!name.trim())return no('name','Enter a name for this network, such as the name of the IRC network.');
 if(name.length>80)return no('name','Use a network name of 80 characters or fewer.');
 if(!host.trim())return no('host','Enter the IRC server, such as irc.example.net.');
 if(/^[a-z]+:\/\//i.test(host))return no('host','Enter only the server name, without irc:// or ircs:// in front.');
 if(!/^[a-zA-Z0-9.:_-]+$/.test(host)||host.length>253)return no('host','The IRC server may contain only letters, digits, dots and hyphens, such as irc.example.net. Put the port in the TLS port field.');
 if(!Number.isInteger(port)||port<1||port>65535)return no('port','Enter the TLS port as a whole number from 1 to 65535. Most networks use 6697.');
 if(!nick)return no('nick','Enter the nickname Relay uses on this network.');
 if(!nickPattern.test(nick))return no('nick','The nickname must start with a letter and use only letters, digits and _ - [ ] { } ^ ` |, up to 30 characters.');
 if(channels.length>20)return no('channels','Enter 20 channels or fewer.');
 const bad=channels.find(channel=>!/^[#&+!][^ ,:]+$/.test(channel)||channel.length>100);
 if(bad!==undefined)return no('channels','“'+bad+'” is not a channel name. Each channel starts with # and has no spaces, such as #magazines.');
 if(username&&(/\s/.test(username)||username.length>80))return no('username','The account name cannot contain spaces.');
 return null;
}
export function queueProblem({networkId,bot,pack,filename,issueId,priority,trigger}){
 const no=(field,message)=>({field,message});
 if(!networkId)return no('networkId','Choose a network from the IRC networks table.');
 if(!bot||!/^[\w\[\]{}^`|\\-]{1,64}$/.test(bot))return no('bot',messages.relay_bot_required);
 if(!trigger&&(!Number.isSafeInteger(pack)||pack<1))return no('pack',messages.relay_pack_required);
 if(!/^[^\\/:*?"<>|]+\.(pdf|epub|cbz|cbr|tar|zip|rar)$/i.test(filename)||filename.length>180)return no('filename',messages.invalid_relay_filename);
 if(!issueId)return no('issueId',messages.relay_issue_required);
 if(!Number.isInteger(priority)||priority<0||priority>100)return no('priority',messages.invalid_relay_limits);
 return null;
}
const jobStates={submitting:['Sending request','info'],downloading:['Downloading','info'],paused:['Paused','warning'],attention:['Needs attention','warning'],importing:['Copying to library','info'],completed:['Imported','good'],failed:['Failed','danger'],cancelled:['Cancelled','']};
const jobActions={paused:['resume','cancel'],attention:['retry','cancel'],failed:['retry'],cancelled:['retry'],downloading:['pause','cancel'],submitting:['cancel']};
// A job that is not running can be taken off the list; its files stay.
const removableStates=['completed','failed','cancelled','attention'];
const actionIcons={pause:['❚❚','Pause','paused.'],resume:['▶','Resume','resumed.'],cancel:['✕','Cancel','cancelled. Anything already downloaded is kept.'],retry:['↻','Retry','trying again.']};
const remoteStates={queued:'Waiting to start',waiting:'Waiting for the bot',connecting:'Connecting',requested:'Requested from the bot',resuming:'Resuming',verifying:'Verifying'};
const networkStates={connected:['Connected','good'],connecting:['Connecting','info'],error:['Connection failed','danger'],idle:['Not connected','']};

export async function renderRelayDownloads(root,token,options={}){
 const base=document.querySelector('meta[name=magarr-base]')?.content||'',authorization=token?{Authorization:'Bearer '+token}:{};
 const call=async(path,method='GET',body)=>{const response=await (path==='issues'?client.read:request)(base+'/api/v1/'+path,{method,credentials:'same-origin',headers:{'Content-Type':'application/json',...authorization},...(body?{body:JSON.stringify(body)}:{})});let value={};try{value=await response.json();}catch{}if(!response.ok)throw Object.assign(Error(value.error?say(value.error)+(value.detail?' '+value.detail+'.':''):'Relay did not answer (HTTP '+response.status+'). Reload the page and try again.'),{code:value.error||''});return value;};
 const api=(route='',method,body)=>call('relay-downloads'+route,method,body);
 const panel=el('section',undefined,'card irc-relay');root.append(panel);
 let generation=0;
 async function build(savedMessage=''){
  const current=++generation;panel.saveChanges=null;panel.replaceChildren(el('h2','Relay'),el('p','Requests files from XDCC bots on IRC. Add an IRC network under IRC networks, then connect to it.'));
  let enabled=false;try{enabled=!!(await call('plugins')).relay;}catch{}
  if(!enabled){const open=button('Open Plugins settings','primary');open.onclick=()=>{location.hash='settings/plugins';};panel.append(emptyState('Relay is a plugin and is turned off. Turn on Relay XDCC under Settings → Plugins, then come back to this page.',open));return;}
  const notice=el('p');notice.setAttribute('role','status');notice.hidden=true;
  const tell=(text,kind)=>{notify(notice,text,kind);notice.scrollIntoView({block:'nearest'});};
  let initial;try{initial=await api();}catch(error){notify(notice,error.message,'danger');panel.append(notice);return;}
  const integrated=initial.settings.mode==='integrated';let saved=[],issues=[];
  try{issues=(await call('issues')).items||[];}catch{}

  // Relay engine: integrated or a standalone Relay app on this computer. Saved from the page toolbar (Save Changes).
  const mode=control('select','Relay mode');for(const [value,title] of [['integrated','Integrated with Magarr'],['external','Connect to standalone Relay']]){const option=el('option',title);option.value=value;mode.append(option);}mode.value=initial.settings.mode;
  const url=control('input','Relay URL',{type:'url',value:initial.settings.url||'',placeholder:'http://127.0.0.1:8788'}),apiKey=control('input','Relay API key',{type:'password',autocomplete:'off'});
  const urlRow=formRow('Relay URL',url,'The address of the Relay app on this computer.'),keyRow=formRow('Relay API key',apiKey,initial.settings.hasApiKey?'A key is saved. Leave this blank to keep it.':'The key shown on Relay’s LAN access screen.');
  const test=button('Test connection'),engine=el('form',undefined,'arr-form');engine.noValidate=true;
  engine.append(fieldset('Relay engine',formRow('Mode',mode,'Integrated runs Relay inside Magarr. Standalone uses a Relay app that is already running on this computer.'),urlRow,keyRow,actionsRow(test)));
  const showMode=()=>{urlRow.hidden=keyRow.hidden=mode.value!=='external';};mode.onchange=showMode;showMode();
  engine.onsubmit=async event=>{
   event.preventDefault();
   if(mode.value==='external'&&!url.value.trim()){showProblem(engine,url,messages.relay_local_url_required);return;}
   if(mode.value==='external'&&!apiKey.value&&!initial.settings.hasApiKey){showProblem(engine,apiKey,messages.relay_api_key_required);return;}
   try{await api('/settings','PUT',{mode:mode.value,url:url.value.trim(),apiKey:apiKey.value,enabled:true});await build('Relay engine settings saved.');}
   catch(error){showProblem(engine,error.code==='relay_local_url_required'?url:error.code==='relay_api_key_required'?apiKey:null,error.message);}
  };

  // Saved IRC networks as a table, with the add and edit form under it.
  const networks=table(['Name','Server','Channels','Nickname','Status','Actions']),networkEmpty=emptyState(integrated?'No IRC network yet. Add the network and channel your bots are in; Relay connects when you press Connect.':'No networks were reported. Add them in the standalone Relay app, then press Test connection under Advanced.');
  const addNetwork=button('Add network','primary'),profile=el('form',undefined,'arr-form');profile.hidden=true;profile.noValidate=true;
  const fields={name:control('input','Network name',{type:'text',maxLength:80}),host:control('input','IRC server',{type:'text',placeholder:'irc.example.net'}),port:control('input','TLS port',{type:'number',min:1,max:65535,value:'6697'}),nick:control('input','Nickname',{type:'text',maxLength:30}),channels:control('input','Channels',{type:'text',placeholder:'#magazines'}),username:control('input','Account name',{type:'text'}),password:control('input','Password',{type:'password',autocomplete:'new-password'})};
  const profileTitle=el('legend','Add network'),profileSet=el('fieldset'),passwordRow=formRow('Password (optional)',fields.password,'Only for networks where the nickname is registered.'),cancelProfile=button('Cancel');let editing='';
  profileSet.append(profileTitle,formRow('Network name',fields.name,'Any name you will recognize.'),formRow('IRC server',fields.host,'The server name only. Relay always connects with TLS.'),formRow('TLS port',fields.port,'Most networks use 6697.'),formRow('Nickname',fields.nick,'The name bots and other users see.'),formRow('Channels',fields.channels,'Separate several channels with commas. Most bots only answer users who are in their channel.'),formRow('Account name (optional)',fields.username),passwordRow,actionsRow(button('Save network','primary','submit'),cancelProfile));
  profile.append(profileSet);
  const openProfile=item=>{editing=item?.id||'';profileTitle.textContent=item?'Edit network':'Add network';for(const key of Object.keys(fields))fields[key].value=key==='channels'?(item?.channels||[]).join(', '):key==='password'?'':item?.[key]??(key==='port'?6697:'');passwordRow.querySelector('.help-text').textContent=item?.hasPassword?'A password is saved. Leave this blank to keep it.':'Only for networks where the nickname is registered.';showProblem(profile,null,'');profile.hidden=false;fields.name.focus();};
  addNetwork.onclick=()=>openProfile(null);cancelProfile.onclick=()=>{profile.hidden=true;};
  const queueNetwork=control('select','IRC network'),form=el('form',undefined,'arr-form'),needNetwork=el('p','Add download appears here once an IRC network is saved.','help-text');
  function populate(list){
   saved=Array.isArray(list)?list:[];const chosen=queueNetwork.value;networks.body.replaceChildren();
   for(const item of saved){
    const row=el('tr'),state=networkStates[item.status]||[item.status||'Unknown',''],status=el('td'),actions=el('td',undefined,'cell-actions'),badge=pill(state[0],state[1]);
    if(item.error){badge.title=String(item.error);status.append(badge,el('p',plain(String(item.error)),'help-text'));}else status.append(badge);
    if(integrated){const connect=button(item.status==='connected'?'Reconnect':'Connect','small'),edit=iconButton('✎','Edit '+item.name);
     connect.onclick=async()=>{connect.disabled=true;tell('Connecting to '+item.name+'…');try{populate((await api('/connect','POST',{id:item.id})).networks);tell('Connected to '+item.name+'.','success');}catch(error){tell(item.name+': '+error.message,'danger');connect.disabled=false;}};
     edit.onclick=()=>openProfile(item);actions.append(connect,edit);}
    row.append(el('td',item.name),el('td',item.host+':'+item.port,'cell-nowrap'),el('td',(item.channels||[]).join(', ')||'None'),el('td',item.nick),status,actions);networks.body.append(row);
   }
   networks.wrap.hidden=!saved.length;networkEmpty.hidden=!!saved.length;form.hidden=!saved.length;needNetwork.hidden=!!saved.length;
   const blank=el('option','Choose a network');blank.value='';queueNetwork.replaceChildren(blank,...saved.map(item=>{const option=el('option',item.name);option.value=item.id;return option;}));
   queueNetwork.value=saved.some(item=>item.id===chosen)?chosen:saved.length===1?saved[0].id:'';
  }
  profile.onsubmit=async event=>{
   event.preventDefault();const data={name:fields.name.value.trim(),host:fields.host.value.trim(),port:Number(fields.port.value),nick:fields.nick.value.trim(),channels:fields.channels.value.split(',').map(value=>value.trim()).filter(Boolean),username:fields.username.value.trim(),password:fields.password.value};
   const problem=networkProblem(data);if(showProblem(profile,problem&&fields[problem.field],problem?.message))return;
   try{populate((await api('/network','POST',{...data,id:editing})).networks);profile.hidden=true;tell('Network saved. Press Connect in its row to check it.','success');}catch(error){showProblem(profile,null,error.message);}
  };
  test.onclick=async()=>{test.disabled=true;try{const result=await api('/test','POST',{});populate(result.networks);tell('Relay '+result.version+' is ready.','success');}catch(error){tell(error.message,'danger');}finally{test.disabled=false;}};
  const networkHead=el('div',undefined,'irc-block-head'),networkSection=el('section',undefined,'irc-block');networkHead.append(el('h3','IRC networks'));if(integrated)networkHead.append(addNetwork);
  networkSection.append(networkHead,networks.wrap,networkEmpty,profile);

  // Passive (reverse) DCC: off until the user turns it on and names the interface to listen on.
  const dcc=el('form',undefined,'arr-form');dcc.hidden=!integrated;dcc.noValidate=true;
  if(integrated)try{
   const now=await api('/dcc'),passive=control('input','Accept passive DCC',{type:'checkbox',checked:!!now.passiveEnabled}),secure=control('input','Accept secure DCC',{type:'checkbox',checked:!!now.secureEnabled}),listenOn=control('select','Listen on this network interface');
   for(const address of new Set([...(now.interfaces||[]),now.bindAddress])){const option=el('option',address==='127.0.0.1'?'Not chosen':address);option.value=address;listenOn.append(option);}listenOn.value=now.bindAddress;
   const publicAddress=control('input','Public IPv4 address',{type:'text',value:now.publicAddress||'',placeholder:'203.0.113.10'}),portStart=control('input','First forwarded TCP port',{type:'number',min:1024,max:65535,value:now.portStart}),portEnd=control('input','Last forwarded TCP port',{type:'number',min:1024,max:65535,value:now.portEnd});
   dcc.append(fieldset('Passive and secure DCC',formRow('Accept passive (reverse) DCC',passive,'For bots behind a firewall. Relay opens one TCP port per transfer, accepts only the bot’s address, and closes the port when the transfer starts.',true),formRow('Listen on this network interface',listenOn,'The address of this computer on your network.'),formRow('Public IPv4 address',publicAddress,'The address bots connect to, usually your router’s internet address.'),formRow('First forwarded TCP port',portStart),formRow('Last forwarded TCP port',portEnd,'Forward this port range on your router to this computer.'),formRow('Accept secure (TLS) DCC',secure,'Receive encrypted transfers from bots that offer them.',true),actionsRow(button('Save DCC settings','primary','submit'))));
   dcc.onsubmit=async event=>{
    event.preventDefault();
    if(passive.checked&&listenOn.value==='127.0.0.1'){showProblem(dcc,listenOn,'Choose the network interface of this computer before turning on passive DCC.');return;}
    if(passive.checked&&!/^\d{1,3}(\.\d{1,3}){3}$/.test(publicAddress.value.trim())){showProblem(dcc,publicAddress,'Enter your public IPv4 address, such as 203.0.113.10, before turning on passive DCC.');return;}
    if(!(Number(portStart.value)>=1024&&Number(portEnd.value)<=65535&&Number(portStart.value)<=Number(portEnd.value))){showProblem(dcc,portStart,'Enter a port range from 1024 to 65535, with the first port not above the last.');return;}
    try{await api('/dcc','PUT',{passiveEnabled:passive.checked,bindAddress:listenOn.value,publicAddress:publicAddress.value.trim(),portStart:Number(portStart.value),portEnd:Number(portEnd.value),secureEnabled:secure.checked});showProblem(dcc,null,'');tell('DCC settings saved.','success');}catch(error){showProblem(dcc,null,error.message);}
   };
  }catch(error){dcc.append(fieldset('Passive and secure DCC',el('p',error.message,'alert danger')));}

  // Add a download: an XDCC pack, or a channel request filled in from a search result.
  const bot=control('input','Bot nickname',{type:'text',maxLength:64}),pack=control('input','Pack number',{type:'number',min:1}),filename=control('input','Exact magazine filename',{type:'text',maxLength:180}),issue=issueSelect(issues,'Issue',options.issueId||''),priority=control('input','Priority',{type:'number',min:0,max:100,value:'0'});
  form.noValidate=true;let pendingTrigger=null;const queueFields={networkId:queueNetwork,bot,pack,filename,issueId:issue,priority};
  const issueHelp=issues.length?'The finished document is inspected and copied into this issue using your library naming settings.':'There are no issues to import into yet. Add a magazine first under Magazines → Add New.';
  form.append(fieldset('Add download',formRow('IRC network',queueNetwork,'A network from the IRC networks table.'),formRow('Bot nickname',bot,'The bot that offers the file.'),formRow('Pack number',pack,'The number after # in the bot’s list. Not needed for a search result.'),formRow('Exact magazine filename',filename,'Ending in .pdf, .epub, .cbz, .cbr, .zip, .rar or .tar.'),formRow('Issue',issue,issueHelp),formRow('Priority (0–100)',priority,'Higher numbers start first.'),actionsRow(button('Queue download','primary','submit'))));
  const clearTrigger=()=>{pendingTrigger=null;pack.disabled=false;};bot.oninput=filename.oninput=queueNetwork.onchange=clearTrigger;
  form.onsubmit=async event=>{
   event.preventDefault();const values={networkId:queueNetwork.value,bot:bot.value.trim(),filename:filename.value.trim(),issueId:issue.value,priority:Number(priority.value||0)};
   if(pendingTrigger)values.trigger=pendingTrigger;else values.pack=Number(pack.value);
   const problem=queueProblem(values);if(showProblem(form,problem&&queueFields[problem.field],problem?.message))return;
   try{const queued=await api('/queue','POST',values);tell(['failed','cancelled'].includes(queued.state)?'This request is already in the Relay downloads table as '+queued.state+'. Use Retry in its row.':'Queued. Progress is in the Relay downloads table.','success');await draw(true);}catch(error){showProblem(form,null,error.message);}
  };

  // Channel search runs on the IRC Downloads connection. A result is a channel request ("!bot filename"), so it fills
  // Add download with the network, bot and filename and needs no pack number; only the issue is left to choose.
  const search=el('form',undefined,'arr-form'),query=control('input','Search the IRC channel',{type:'search',maxLength:120,placeholder:'Magazine title'}),searchRow=el('div',undefined,'input-row'),found=el('div');searchRow.append(query,button('Search','primary','submit'));search.noValidate=true;
  search.hidden=found.hidden=!integrated;search.append(fieldset('Search the IRC channel',el('p','Sends a search to the channel set on the IRC Downloads tab and lists what the bots offer. Nothing is downloaded until you queue it.','help-text'),searchRow),found);
  search.onsubmit=async event=>{
   event.preventDefault();found.replaceChildren();if(showProblem(search,query.value.trim()?null:query,query.value.trim()?'':'Enter a magazine title to search for.'))return;
   found.replaceChildren(el('p','Searching the channel. This can take up to two minutes.','alert info'));
   try{
    const value=await call('irc-downloads/search','POST',{query:query.value.trim()});
    if(!value.items.length){found.replaceChildren(emptyState('No bot in '+value.source.channel+' offered a match. Try a shorter title.'));return;}
    const results=table(['Title','Format','Size','Bot','Actions']);
    for(const item of value.items){
     const row=el('tr'),name=el('td',[item.title,item.author].filter(Boolean).join(' — ')||item.filename,'cell-truncate'),actions=el('td',undefined,'cell-actions'),use=button('Download with Relay','small');name.title=item.filename||'';
     use.onclick=()=>{
      const network=saved.find(n=>n.host.toLowerCase()===value.source.server.toLowerCase()&&(n.channels||[]).some(c=>c.toLowerCase()===value.source.channel.toLowerCase()));
      if(!network){openProfile(null);fields.name.value=fields.host.value=value.source.server;fields.port.value=value.source.port;fields.channels.value=value.source.channel;tell('Relay has no saved network for '+value.source.server+' with the channel '+value.source.channel+'. Enter a nickname, save the network, connect, then choose the result again.','warning');profile.scrollIntoView({block:'center'});fields.nick.focus();return;}
      queueNetwork.value=network.id;bot.value=item.server;filename.value=item.filename;pack.value='';pack.disabled=true;pendingTrigger={channel:value.source.channel,text:item.full};
      tell('Choose the issue under Add download, then queue it.');form.scrollIntoView({block:'center'});issue.focus();
     };
     actions.append(use);row.append(name,el('td',item.format,'cell-nowrap'),el('td',item.size,'cell-nowrap'),el('td',item.server,'cell-nowrap'),actions);results.body.append(row);
    }
    found.replaceChildren(el('p',value.items.length+' results from '+value.source.channel+' on '+value.source.server+(value.truncated?' (more were hidden)':'')+'.','help-text'),results.wrap);
   }catch(error){
    const problem=el('div',undefined,'alert warning irc-alert-action');problem.append(el('span',error.message));
    if(error.code==='irc_downloads_disabled'&&options.onIrcSettings){const go=button('Open IRC settings','small');go.onclick=()=>options.onIrcSettings();problem.append(go);}
    found.replaceChildren(problem);
   }
  };

  // Jobs, drawn like the Queue.
  const jobs=table(['Filename','Status','Progress','Speed','Time left','Actions']),jobsEmpty=emptyState('No Relay downloads yet. A download you queue under Add download appears here with its progress.'),jobSection=el('section',undefined,'irc-block');jobSection.append(el('h3','Relay downloads'),jobs.wrap,jobsEmpty);let drawn='',failures=0,liveCells=new Map();
  const cellsFor=job=>[progressCell(job.receivedBytes,job.totalBytes),el('td',job.state==='downloading'&&job.speed?size(job.speed)+'/s':'','cell-nowrap'),el('td',job.state==='downloading'&&job.eta?duration(job.eta):'','cell-nowrap')];
  async function draw(force=false){
   let status;try{status=await api();failures=0;}catch(error){failures++;if(force)tell(error.message,'danger');return;}
   if(current!==generation)return;
   // Progress alone changes only the numbers, so a button that is about to be pressed stays where it is.
   const snapshot=JSON.stringify(status.items.map(job=>[job.id,job.title,job.state,job.relayState,job.workerError,job.workerMessage,job.remoteStatus]));
   if(snapshot===drawn&&!force){for(const job of status.items){const fresh=cellsFor(job);liveCells.get(job.id)?.forEach((cell,index)=>cell.replaceWith(fresh[index]));liveCells.set(job.id,fresh);}return;}
   drawn=snapshot;liveCells=new Map();jobs.body.replaceChildren();
   for(const job of status.items){
    const row=el('tr'),name=el('td',job.title,'cell-truncate'),waiting=job.state==='downloading'&&remoteStates[job.relayState],state=waiting?[waiting,'info']:jobStates[job.state]||[job.state,''],stateCell=el('td'),actions=el('td',undefined,'cell-actions');name.title=job.title||'';stateCell.append(pill(state[0],state[1]));
    const detail=job.workerError?say(/^[a-z0-9_]+$/i.test(job.workerError)?job.workerError:job.workerMessage||job.workerError):job.state==='downloading'?job.remoteStatus:'';if(detail)stateCell.append(el('p',detail,'help-text'));
    for(const action of jobActions[job.state]||[]){const [glyph,title,done]=actionIcons[action],act=iconButton(glyph,title+' '+job.title);act.onclick=async()=>{act.disabled=true;try{await api('/'+job.id+'/'+action,'POST',{});tell(job.title+': '+done,'success');await draw(true);}catch(error){tell(job.title+': '+error.message,'danger');act.disabled=false;}};actions.append(act);}
    if(removableStates.includes(job.state)){const remove=button('Remove','small');remove.title='Remove '+job.title+' from this list. Downloaded files are kept.';remove.onclick=async()=>{remove.disabled=true;try{await api('/'+job.id+'/remove','POST',{});tell(job.title+': removed from the list. Downloaded files are kept.','success');await draw(true);}catch(error){tell(job.title+': '+error.message,'danger');remove.disabled=false;}};actions.append(remove);}
    const numbers=cellsFor(job);liveCells.set(job.id,numbers);row.append(name,stateCell,...numbers,actions);jobs.body.append(row);
   }
   jobs.wrap.hidden=!status.items.length;jobsEmpty.hidden=!!status.items.length;
  }
  // Rarely needed settings stay closed until asked for, or until the engine needs attention.
  const advanced=el('details',undefined,'irc-advanced'),summary=el('summary','Advanced');advanced.append(summary,dcc,engine);advanced.open=!integrated&&!initial.settings.hasApiKey;
  panel.saveChanges=()=>{advanced.open=true;engine.requestSubmit();};
  panel.append(notice,jobSection,search,networkSection,needNetwork,form,advanced);populate([]);
  if(integrated)await test.onclick();else if(initial.settings.hasApiKey)void test.onclick(); // fills the network list without waiting on a slow standalone Relay
  else notify(notice,'Enter the Relay URL and API key under Advanced → Relay engine, then press Save Changes.','warning');
  if(integrated&&notice.className==='alert success')notify(notice,'');
  await draw();if(savedMessage)notify(notice,savedMessage,'success');
  let seen=false,waits=0;const poll=async()=>{if(current!==generation)return;if(panel.isConnected){seen=true;if(!document.hidden)await draw();}else if(seen||++waits>30)return;setTimeout(poll,retryDelay(1000,failures));};setTimeout(poll,1000);
 }
 await build();
 return panel;
}
