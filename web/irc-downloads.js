import {renderRelayDownloads,el,control,formRow,fieldset,button,iconButton,actionsRow,showProblem,table,emptyState,notify,pill,progressCell,issueSelect,pageAction} from './relay-downloads.js';
import {errorCodeMessage} from './api-errors.js';
import {client,request,retryDelay} from './api-client.js';
const hostPattern=/^([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
const whole=(value,low,high)=>Number.isInteger(value)&&value>=low&&value<=high;
// Says in plain words which setting is wrong before it is sent; the server only answers "invalid settings".
export function ircSettingsProblem(s){
 const no=(field,message)=>({field,message});
 if(!s.server)return no('server','Enter the IRC host, such as irc.example.net.');
 if(/^[a-z]+:\/\//i.test(s.server))return no('server','Enter only the host name, without irc:// or ircs:// in front.');
 if(!hostPattern.test(s.server))return no('server','Enter the IRC host as a name such as irc.example.net, without a port. Put the port in the Port field.');
 if(!whole(s.port,1024,65535))return no('port','Enter the TLS port as a whole number from 1024 to 65535. Most networks use 6697.');
 if(!/^#[a-zA-Z0-9_-]{1,60}$/.test(s.channel))return no('channel','Enter one channel starting with #, using letters, digits, _ and - only, such as #magazines.');
 if(!/^[a-zA-Z][a-zA-Z0-9_-]{2,23}$/.test(s.nickname))return no('nickname','The nickname must be 3 to 24 characters, start with a letter, and use only letters, digits, _ and -.');
 if(s.connectAddress&&!hostPattern.test(s.connectAddress)&&!/^[0-9a-fA-F.:]+$/.test(s.connectAddress))return no('connectAddress','The connection address must be a host name or an IP address, or blank.');
 if(!whole(s.maxFileMiB,1,2048))return no('maxFileMiB','Maximum file size must be a whole number from 1 to 2048 MiB.');
 if(!whole(s.minimumFreeSpaceMiB,128,1048576))return no('minimumFreeSpaceMiB','Minimum free space must be a whole number of MiB, 128 or more.');
 if(!whole(s.timeoutMinutes,1,120))return no('timeoutMinutes','Transfer timeout must be a whole number from 1 to 120 minutes.');
 if(!whole(s.minimumRequestIntervalSeconds,60,3600))return no('minimumRequestIntervalSeconds','Time between requests must be a whole number from 60 to 3600 seconds.');
 return null;
}
export function ircQueueProblem({mode,command,bot,pack,filename,confirmed}){
 const no=(field,message)=>({field,message});
 if(mode==='book'&&!/^![^\s]+ .+$/.test(command))return no('command','Enter the full request as the bot lists it: an exclamation mark, the bot name, a space, then the filename.');
 if(mode==='xdcc'&&!/^[\w\[\]{}^`|\\-]{1,64}$/.test(bot))return no('bot','Enter the bot nickname, using only letters, digits and the IRC nickname characters.');
 if(mode==='xdcc'&&(!Number.isSafeInteger(pack)||pack<1))return no('pack','Enter the pack number as a whole number, 1 or more.');
 if(!/^[^\\/:*?"<>|]+\.(pdf|epub|cbz|cbr)$/i.test(filename))return no('filename','Enter the exact remote filename ending in .pdf, .epub, .cbz or .cbr.');
 if(!confirmed)return no('confirmed','Tick the box to confirm that you checked the request and the filename.');
 return null;
}
const turnedOff='IRC downloads are turned off. Tick Enable IRC downloads under IRC settings and press Save Changes, then try again.';
const jobStates={queued:['Queued','info'],downloading:['Downloading','info'],'awaiting-review':['Ready to import','warning'],completed:['Imported','good'],failed:['Failed','danger'],cancelled:['Cancelled','']};

export async function renderIrcDownloads(root,token,onUnauthorized=()=>{},initial={}){
 const base=document.querySelector('meta[name=magarr-base]')?.content||'',authorization=token?{Authorization:'Bearer '+token}:{};
 const page=el('div',undefined,'irc-page'),tabs=el('div',undefined,'module-tabs'),ircTab=button('IRC Downloads'),relayTab=button('Relay'),ircPane=el('div',undefined,'irc-pane'),relayPane=el('div',undefined,'irc-pane');
 tabs.setAttribute('role','tablist');tabs.append(ircTab,relayTab);page.append(tabs,ircPane,relayPane);root.append(page);
 let active='irc',relayPanel=null,saveButton=null,settings=null;
 const show=name=>{active=name;for(const [tab,pane,key] of [[ircTab,ircPane,'irc'],[relayTab,relayPane,'relay']]){const on=key===name;tab.classList.toggle('active',on);tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(on));pane.hidden=!on;}try{sessionStorage.setItem('magarr-irc-tab',name);}catch{}};
 ircTab.onclick=()=>show('irc');relayTab.onclick=()=>show('relay');
 let remembered='irc';try{remembered=sessionStorage.getItem('magarr-irc-tab')||'irc';}catch{}
 // A reviewed channel request opens the IRC tab; otherwise the tab used last. The issue a search started from is chosen on both tabs.
 show(initial.request?'irc':initial.tab==='relay'||remembered==='relay'?'relay':'irc');

 const notice=el('p');notice.setAttribute('role','status');notice.hidden=true;
 const tell=(text,kind)=>{notify(notice,text,kind);notice.scrollIntoView({block:'nearest'});};
 const api=async(route='',method='GET',body)=>{const response=await request(base+'/api/v1/irc-downloads'+route,{method,credentials:'same-origin',headers:{'Content-Type':'application/json',...authorization},...(body?{body:JSON.stringify(body)}:{})});let result={};try{result=await response.json();}catch{}if(!response.ok){if(response.status===401)onUnauthorized();throw Object.assign(Error(result.error?errorCodeMessage(result.error):'IRC Downloads did not answer (HTTP '+response.status+'). Reload the page and try again.'),{code:result.error||''});}return result;};
 const reach=node=>()=>{show('irc');const hidden=node.closest('details');if(hidden)hidden.open=true;node.scrollIntoView({block:'start'});node.querySelector('input:not([type=checkbox]),select')?.focus({preventScroll:true});};
 const relayOptions={issueId:initial.issueId,onIrcSettings:()=>reach(settings)()};
 let record;
 try{record=await api();}catch(error){notify(notice,error.message,'danger');ircPane.append(notice);relayPanel=await renderRelayDownloads(relayPane,token,{issueId:initial.issueId});return;}
 const intro=el('p','IRC Downloads joins one channel on an IRC network, searches it, and receives the magazine file a bot sends. Start under IRC settings: enter the network host, the channel and a nickname, tick Enable IRC downloads, and press Save Changes. ');
 const guide=el('a','Read the guide');guide.href='https://magarr.media/wiki/irc-downloads.html';guide.target='_blank';guide.rel='noopener noreferrer';intro.append(guide,'.');
 const limits=el('p','It receives active DCC only. For bots that send by passive (reverse) or secure DCC, or networks that need a password, use the Relay tab.','help-text');
 const setupNeeded=emptyState('IRC downloads are turned off. Enter the host, channel and nickname under IRC settings, tick Enable IRC downloads, and press Save Changes.');
 const toSettings=button('Go to IRC settings','primary');setupNeeded.append(toSettings);

 // Settings: one form, one field per row, saved from the page toolbar (Save Changes).
 settings=el('form',undefined,'arr-form');settings.noValidate=true;
 const s=record.settings,inputs={enabled:control('input','Enable IRC downloads',{type:'checkbox',checked:!!s.enabled}),server:control('input','Host',{type:'text',value:s.server,placeholder:'irc.example.net'}),port:control('input','Port',{type:'number',min:1024,max:65535,value:s.port}),channel:control('input','Channel',{type:'text',value:s.channel,placeholder:'#magazines'}),nickname:control('input','Nickname',{type:'text',value:s.nickname,maxLength:24}),connectAddress:control('input','Connection address',{type:'text',value:s.connectAddress||''}),maxFileMiB:control('input','Maximum file size (MiB)',{type:'number',min:1,max:2048,value:s.maxFileMiB}),minimumFreeSpaceMiB:control('input','Minimum free space (MiB)',{type:'number',min:128,value:s.minimumFreeSpaceMiB}),timeoutMinutes:control('input','Transfer timeout (minutes)',{type:'number',min:1,max:120,value:s.timeoutMinutes}),minimumRequestIntervalSeconds:control('input','Time between requests (seconds)',{type:'number',min:60,max:3600,value:s.minimumRequestIntervalSeconds})};
 const trust=control('textarea','Trusted IRC certificate (PEM)',{rows:5,value:s.trustedCertificatePem||''}),tls=control('input','Use TLS',{type:'checkbox',checked:true,disabled:true});
 const certificate=el('p','','help-text irc-fingerprint'),showCertificate=()=>{certificate.textContent=record.certificate?'Trusted SHA-256: '+record.certificate.fingerprint256+' · Valid until '+record.certificate.validTo:'';certificate.hidden=!record.certificate;};showCertificate();
 const advanced=el('details',undefined,'irc-advanced');advanced.append(el('summary','Advanced'),
  fieldset('Limits',formRow('Maximum file size (MiB)',inputs.maxFileMiB,'Larger offers are refused.'),formRow('Minimum free space (MiB)',inputs.minimumFreeSpaceMiB,'Transfers do not start when the download drive has less than this free.'),formRow('Transfer timeout (minutes)',inputs.timeoutMinutes),formRow('Time between requests (seconds)',inputs.minimumRequestIntervalSeconds,'At least 60, so the network is not flooded.')),
  fieldset('Connection',formRow('Connection address (optional)',inputs.connectAddress,'A fixed public address to connect to instead of looking up the host.'),formRow('Trusted IRC certificate (PEM, optional)',trust,'Leave blank for networks with a public certificate. For a self-signed network, paste its certificate; the host name, expiry and exact certificate are then checked.'),certificate));
 settings.append(fieldset('IRC settings',formRow('Enable IRC downloads',inputs.enabled,'Lets Magarr connect to the network below when you search or queue a transfer.',true),formRow('Host',inputs.server,'The IRC server name. It is also the name the TLS certificate must match.'),formRow('Port',inputs.port,'The TLS port, usually 6697.'),formRow('Channel',inputs.channel,'One channel, starting with #.'),formRow('Nickname',inputs.nickname,'The name bots and other users see.'),formRow('Use TLS',tls,'Always on. Plain-text IRC is not supported.',true)),advanced);
 settings.onsubmit=async event=>{
  event.preventDefault();const values={expectedRevision:record.settings.revision,trustedCertificatePem:trust.value.trim()};
  for(const [key,input] of Object.entries(inputs))values[key]=input.type==='checkbox'?input.checked:input.type==='number'?Number(input.value):input.value.trim();
  const problem=ircSettingsProblem(values);if(showProblem(settings,problem&&inputs[problem.field],problem?.message))return;
  try{record={...record,...await api('/settings','PUT',values)};showCertificate();refreshSetup();tell(record.settings.enabled?'IRC settings saved. You can now search '+record.settings.channel+'.':'IRC settings saved. IRC downloads are still turned off.','success');}
  catch(error){showProblem(settings,/certificate/.test(error.code)?trust:null,error.message);}
 };

 // Add a transfer: a channel request ("!bot filename") or an XDCC pack, confirmed by the user.
 const add=el('form',undefined,'arr-form');add.noValidate=true;
 const mode=control('select','Request type');for(const [value,title] of [['book','Channel request (!bot filename)'],['xdcc','XDCC pack number']]){const option=el('option',title);option.value=value;mode.append(option);}mode.value=initial.request?.mode||'book';
 const command=control('input','Full request',{type:'text',value:initial.request?.command||'',placeholder:'!BotName Magazine Title 2026-01.pdf'}),bot=control('input','XDCC bot',{type:'text',value:initial.request?.bot||''}),pack=control('input','XDCC pack number',{type:'number',min:1,value:initial.request?.pack||''}),filename=control('input','Exact remote filename',{type:'text',value:initial.filename||''}),confirmed=control('input','I checked this request and filename',{type:'checkbox'});
 const commandRow=formRow('Full request',command,'Exactly as the bot lists it. It is sent only to the channel in IRC settings.'),botRow=formRow('XDCC bot',bot,'The bot that offers the pack.'),packRow=formRow('XDCC pack number',pack,'The number after # in the bot’s list.'),addFields={command,bot,pack,filename,confirmed};
 const toggle=()=>{commandRow.hidden=mode.value!=='book';botRow.hidden=packRow.hidden=mode.value!=='xdcc';confirmed.checked=false;};mode.onchange=toggle;toggle();
 for(const input of [command,bot,pack,filename])input.oninput=()=>{confirmed.checked=false;};
 add.append(fieldset('Add transfer',formRow('Request type',mode),commandRow,botRow,packRow,formRow('Exact remote filename',filename,'Ending in .pdf, .epub, .cbz or .cbr. An offer with another name is refused.'),formRow('I checked this request and filename',confirmed,'Each transfer uses its own connection, and cancelling it leaves everything else alone.',true),actionsRow(button('Queue transfer','primary','submit'))));
 const offNotice=()=>{const box=el('div',undefined,'alert warning irc-alert-action'),go=button('Open IRC settings','small');go.onclick=reach(settings);box.append(el('span',turnedOff),go);return box;};
 add.onsubmit=async event=>{
  event.preventDefault();add.querySelector('.irc-alert-action')?.remove();const values={mode:mode.value,command:command.value.trim(),bot:bot.value.trim(),pack:Number(pack.value),filename:filename.value.trim(),confirmed:confirmed.checked};
  if(!record.settings.enabled){showProblem(add,null,'');add.querySelector('.button-row').before(offNotice());return;}
  const problem=ircQueueProblem(values);if(showProblem(add,problem&&addFields[problem.field],problem?.message))return;
  try{const queued=await api('/queue','POST',{request:values.mode==='book'?{mode:'book',command:values.command}:{mode:'xdcc',bot:values.bot,pack:values.pack},filename:values.filename,confirmed:true});confirmed.checked=false;tell(queued.alreadyQueued?'This request is already in the IRC transfers table.':'Queued. Progress is in the IRC transfers table.','success');await draw(true);}
  catch(error){showProblem(add,null,error.message);}
 };

 // Channel search. A result only fills the Add transfer form; nothing is queued until the user confirms it.
 const find=el('form',undefined,'arr-form'),term=control('input','Search the channel',{type:'search',maxLength:120,placeholder:'Magazine title'}),findRow=el('div',undefined,'input-row'),found=el('div'),searchTitle=el('legend','Search '+record.settings.channel),searchSet=el('fieldset');find.noValidate=true;
 findRow.append(term,button('Search','primary','submit'));searchSet.append(searchTitle,el('p','Asks the channel’s search bot and lists what it returns. Results are not checked; choosing one fills the Add transfer form.','help-text'),findRow);find.append(searchSet,found);
 find.onsubmit=async event=>{
  event.preventDefault();found.replaceChildren();showProblem(find,null,'');
  if(!record.settings.enabled){found.replaceChildren(offNotice());return;}
  if(!term.value.trim()){showProblem(find,term,'Enter a magazine title to search for.');return;}
  found.replaceChildren(el('p','Searching '+record.settings.channel+'. This can take up to two minutes.','alert info'));
  try{
   const result=await api('/search','POST',{query:term.value.trim()});
   if(!result.items.length){found.replaceChildren(emptyState('No bot in '+record.settings.channel+' offered a match. Try a shorter title.'));return;}
   const results=table(['Filename','Bot','Size','Actions']);
   for(const item of result.items){
    const row=el('tr'),name=el('td',item.filename,'cell-truncate'),actions=el('td',undefined,'cell-actions'),use=button('Use','small');name.title=item.filename||'';use.title='Fill the Add transfer form with this result';
    use.onclick=()=>{mode.value='book';toggle();command.value=item.full;filename.value=item.filename;tell('Request filled in under Add transfer. Check it, tick the confirmation, then queue it.');add.scrollIntoView({block:'center'});confirmed.focus();};
    actions.append(use);row.append(name,el('td',item.server,'cell-nowrap'),el('td',item.size||'','cell-nowrap'),actions);results.body.append(row);
   }
   found.replaceChildren(el('p',result.items.length+' results'+(result.truncated?' (more were hidden)':'')+'.','help-text'),results.wrap);
  }catch(error){found.replaceChildren(el('p',error.message,'alert danger'));}
 };

 // Transfers, drawn like the Queue.
 let issues=[],issuesRead=false;
 // The whole catalogue is only needed to name the issues of a file that waits for review.
 const loadIssues=async()=>{
  if(issuesRead||!record.items.some(job=>job.state==='awaiting-review'))return;
  try{const response=await client.read(base+'/api/v1/issues',{credentials:'same-origin',headers:authorization});if(response.ok){issues=(await response.json()).items||[];issuesRead=true;}}catch{}
 };
 const jobs=table(['Filename','Status','Progress','Actions']),jobsEmpty=emptyState('No IRC transfers yet. Search the channel or add a transfer, and it appears here with its progress.'),queue=el('section',undefined,'irc-block');queue.append(el('h3','IRC transfers'),jobs.wrap,jobsEmpty);
 let drawing=false,timer,drawn='',mounted=false,failures=0;const choices=new Map();
 let progressCells=new Map();const draw=async(force=false)=>{
  if(drawing)return;clearTimeout(timer);
  if(document.hidden&&!force){timer=setTimeout(()=>draw(),1000);return;}
  drawing=true;
  try{
   record={...record,...await api()};failures=0;await loadIssues();// Progress alone changes only the numbers, so a button that is about to be pressed stays where it is.
   const snapshot=JSON.stringify([record.settings.enabled,issues.length,record.items.map(job=>[job.id,job.title,job.state,job.workerError,job.remoteStatus])]);
   if(snapshot===drawn&&!force)for(const job of record.items){const cell=progressCell(job.receivedBytes,job.totalBytes);progressCells.get(job.id)?.replaceWith(cell);progressCells.set(job.id,cell);}
   else{drawn=snapshot;progressCells=new Map();jobs.body.replaceChildren();
    for(const job of record.items){
     const row=el('tr'),name=el('td',job.title,'cell-truncate'),state=jobStates[job.state]||[job.state,''],stateCell=el('td'),actions=el('td',undefined,'cell-actions');name.title=job.title||'';stateCell.append(pill(state[0],state[1]));
     const detail=job.workerError?errorCodeMessage(job.workerError):job.state==='downloading'?job.remoteStatus:job.state==='queued'&&!record.settings.enabled?'Waits until IRC downloads are enabled.':'';if(detail)stateCell.append(el('p',detail,'help-text'));
     const act=(node,work,done)=>{node.onclick=async()=>{node.disabled=true;try{await work();tell(job.title+': '+done,'success');await draw(true);}catch(error){tell(job.title+': '+error.message,'danger');node.disabled=false;}};actions.append(node);};
     if(['queued','downloading'].includes(job.state))act(iconButton('✕','Cancel '+job.title),()=>api('/'+job.id+'/cancel','POST',{}),'cancelled. Anything already downloaded is kept.');
     if(['cancelled','failed'].includes(job.state))act(iconButton('↻','Retry '+job.title),()=>api('/'+job.id+'/retry','POST',{}),'queued again. A kept partial file is resumed when the bot allows it.');
     if(job.state==='awaiting-review'){
      const saved=choices.get(job.id)||{issueId:initial.issueId||'',confirmed:false},select=issueSelect(issues,'Issue for '+job.title,saved.issueId),confirm=control('input','I checked that this file is that issue',{type:'checkbox',checked:saved.confirmed}),confirmLabel=el('label',undefined,'irc-confirm'),copy=button('Import','primary small');
      confirmLabel.append(confirm,' I checked that this file is that issue');select.onchange=()=>{confirm.checked=false;choices.set(job.id,{issueId:select.value,confirmed:false});};confirm.onchange=()=>choices.set(job.id,{issueId:select.value,confirmed:confirm.checked});
      const review=el('div',undefined,'irc-review');review.append(select,confirmLabel);actions.className='cell-actions irc-review-cell';actions.append(review);
      act(copy,async()=>{if(!select.value){select.focus();throw Error(issues.length?'choose the issue this file belongs to.':'there are no issues to import into yet. Add a magazine first under Magazines → Add New.');}if(!confirm.checked){confirm.focus();throw Error('tick the box to confirm that this file is that issue.');}await api('/'+job.id+'/import','POST',{issueId:select.value,confirmed:true});choices.delete(job.id);},'imported as a verified copy. The downloaded file stays where it is.');
     }
     const progress=progressCell(job.receivedBytes,job.totalBytes);progressCells.set(job.id,progress);row.append(name,stateCell,progress,actions);jobs.body.append(row);
    }
    jobs.wrap.hidden=!record.items.length;jobsEmpty.hidden=!!record.items.length;
   }
  }catch(error){failures++;if(force)tell(error.message,'danger');}
  finally{drawing=false;if(queue.isConnected&&record.items.some(job=>['queued','downloading'].includes(job.state)))timer=setTimeout(()=>draw(),retryDelay(1000,failures));}
 };
 // The screen is built in a fragment; polling starts when it is on the page and stops when it leaves.
 const observer=new MutationObserver(()=>{if(queue.isConnected&&!mounted){mounted=true;void draw();}else if(mounted&&!queue.isConnected){clearTimeout(timer);observer.disconnect();}});observer.observe(document.body,{childList:true,subtree:true});

 const refreshSetup=()=>{setupNeeded.hidden=!!record.settings.enabled;searchTitle.textContent='Search '+record.settings.channel;};
 toSettings.onclick=reach(settings);
 const details=el('ul',undefined,'help-text irc-limits');for(const limitation of (record.limitations||[]).slice(1))details.append(el('li',limitation));
 ircPane.append(intro,limits,setupNeeded,notice,queue,find,add,settings,details);refreshSetup();
 // Save Changes saves the settings of the tab in front: IRC settings, or the Relay engine.
 saveButton=pageAction(page,'Save Changes',()=>{if(active==='irc')settings.requestSubmit();else if(relayPanel?.saveChanges)relayPanel.saveChanges();else relayPane.querySelector('.empty-state button')?.focus();});
 pageAction(page,'Search channel',reach(find));pageAction(page,'Add transfer',reach(add));pageAction(page,'IRC settings',reach(settings));
 await draw(true);
 relayPanel=await renderRelayDownloads(relayPane,token,relayOptions);
}
