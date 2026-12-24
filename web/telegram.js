import {request,retryDelay} from './api-client.js';
import {addBrowse} from './folder-browser.js';
import {apiErrorMessage} from './api-errors.js';
const types=['document','photo','video','audio','voice','animation','sticker','video_note'];
const installCommand='powershell -ExecutionPolicy Bypass -File scripts\\Install-TelegramSupport.ps1';
const errors={telegram_invalid_search_group:'Enter a group name and 1–50 non-empty terms, each no longer than 200 characters.',telegram_search_group_changed:'This group changed in another session. Refresh before editing it again.',telegram_unknown_search_group:'This saved group no longer exists. Refresh the page.',telegram_search_group_limit:'The maximum of 100 saved groups has been reached.',telegram_dependency_missing:'The Telegram runtime is not installed on this PC. Follow step 1 at the top of the Telegram page, then select Check again.',telegram_setup_required:'Save your Telegram API ID and hash first (step 2 at the top of the Telegram page).',telegram_login_required:'Sign in to Telegram first (step 3 at the top of the Telegram page).',telegram_busy:'Telegram is working on another request. Try again shortly.',telegram_invalid_code:'Telegram rejected that code. Check it and try again.',telegram_code_expired:'That code expired. Select “Change number or request another code” to get a new one.',telegram_invalid_password:'Telegram rejected the two-step verification password.',telegram_flood_wait:'Telegram requested a wait. Automatic work will retry after its required delay.',telegram_size_limit:'This file exceeds your configured size limit. Raise it under Settings on the Telegram page.',telegram_protected_content:'This channel restricts saving its content. Magarr will not download it.',telegram_existing_account_configuration:'An account is already configured. Account switching is not supported in this beta.',telegram_root_overlap:'Choose a separate Telegram folder outside magazine downloads, the library and application runtime.',telegram_connection_failed:'Telegram could not be reached.',telegram_request_rejected:'Telegram rejected the request. Check account access and channel identity.'};
Object.assign(errors,{telegram_channel_required:'Choose a magazine broadcast channel instead of a personal account or group.',telegram_approval_required:'Confirm this channel carries magazines first.',telegram_magazines_only:'Only approved magazine channels are available.',telegram_invalid_public_search:'Enter one magazine search term, or select a saved group.',telegram_public_cursor_expired:'This public search expired or Magarr restarted. Start a new search.',telegram_dialog_cursor_expired:'Refresh the channel list to start again.',telegram_invalid_phone:'Enter your phone number with its country code.',telegram_timeout:'Telegram did not respond within 60 seconds. Check your connection before retrying.',telegram_bridge_failed:'The Telegram adapter could not complete the request.'});
Object.assign(errors,{telegram_python_missing:'The Python that Telegram support was installed with can no longer be found. Run scripts/Install-TelegramSupport.ps1 again.',telegram_bridge_unavailable:'The Telegram adapter could not be started. Run scripts/Install-TelegramSupport.ps1 again.',telegram_bridge_crashed:'The Telegram adapter stopped before it answered. Try again; if it repeats, run scripts/Install-TelegramSupport.ps1 again.',telegram_invalid_response:'The Telegram adapter returned an answer Magarr could not read. Try again.',telegram_response_too_large:'The Telegram adapter returned more data than Magarr accepts. Try a narrower request.',telegram_invalid_request:'Magarr sent the Telegram adapter a request it could not read. Refresh the page and try again.',telegram_private_folder_unprotected:'Magarr could not protect its private Telegram folder, so nothing was sent to Telegram.',telegram_credentials_unavailable:'The saved Telegram account details could not be read.',telegram_session_unavailable:'The saved Telegram session is in use or could not be opened. Wait a moment and try again.',telegram_cancelled:'The Telegram request was stopped.',telegram_invalid_api_credentials:'Telegram rejected the API ID and hash. Enter them again exactly as shown at my.telegram.org.',telegram_invalid_credentials:'Enter a numeric API ID and the 32-character API hash.',telegram_too_many_attempts:'Telegram is refusing sign-in attempts for this number for now. Wait before trying again.',telegram_channel_not_found:'Telegram could not find that channel. Check the @username or link, and that this account can open it.',telegram_channel_private:'That channel is private or this account was removed from it.',telegram_invalid_channel:'Enter a channel @username, a t.me link or a numeric channel ID.',telegram_unknown_channel:'This channel is no longer in the list. Refresh the page.',telegram_invalid_channel_settings:'These channel settings were not accepted. Refresh the page and try again.',telegram_invalid_settings:'Enter an absolute download folder, 1–1440 minutes and 1–4096 MiB.',telegram_invalid_filter:'This search filter was not accepted. Shorten the search text or clear the extension.',telegram_unknown_media:'This file is no longer in the index. Search again.',telegram_invalid_media:'Telegram described a file in a form Magarr does not accept.',telegram_unknown_job:'This download is no longer listed. Refresh the page.',telegram_job_not_resumable:'This download is already queued or running.',telegram_media_unavailable:'The message no longer has a file. It may have been deleted from the channel.',telegram_media_changed:'The file in this message changed after it was indexed. Index the channel again and queue the new file.',telegram_destination_exists:'A different file with this name is already in the Telegram download folder. Nothing was overwritten.',telegram_unsafe_destination:'The download folder resolves outside the configured Telegram folder. Check Settings.',telegram_partial_invalid:'The retained partial is larger than the file. Resume starts a new partial.',telegram_size_mismatch:'The downloaded size differs from the size Telegram reported. Resume continues or restarts the transfer.',telegram_empty_file:'Telegram sent an empty file.',telegram_type_mismatch:'The content is not the PDF, EPUB or CBZ its name claims. It was not passed to import.',telegram_storage_failed:'The file could not be written. Check free space and access to the Telegram download folder.',telegram_download_failed:'The download failed. Resume to try again.',telegram_sync_failed:'The channel could not be checked.',telegram_plugin_disabled:'Telegram is switched off in Settings → Plugins.',telegram_route_not_found:'This Telegram action is not available in this version.',telegram_invalid_action:'This Telegram action is not available. Refresh the page and try again.',telegram_invalid_job:'This download is no longer listed. Refresh the page.',telegram_unknown_action:'The Telegram adapter does not know this action. Run scripts/Install-TelegramSupport.ps1 again to update it.',interrupted:'Magarr stopped during this download. Resume continues from the retained partial.'});
const reason=(code,status)=>errors[code]||(typeof code==='string'&&code?'Telegram request failed: '+code.replace(/^telegram_/,'').replaceAll('_',' ')+'.':'Telegram request failed ('+status+').');
const element=(tag,text,className)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(className)e.className=className;return e;};
let fieldCount=0;
// One settings row: label above the control, help text under it.
function field(label,value='',type='text',help=''){
 const wrap=element('div',undefined,'form-row'),name=element('label',label),input=element('input'),id='telegram-field-'+(++fieldCount);
 input.type=type;input.value=value;input.id=id;name.htmlFor=id;if(type==='password')input.autocomplete='off';
 wrap.append(name,input);if(help)wrap.append(element('p',help,'help-text'));
 return {wrap,input};
}
function checkbox(label,checked,help=''){
 const wrap=element('div',undefined,'form-row check-row'),name=element('label'),input=element('input');
 input.type='checkbox';input.checked=!!checked;name.append(input,document.createTextNode(label));wrap.append(name);if(help)wrap.append(element('p',help,'help-text'));
 return {wrap,input};
}
function select(label,choices,value,help=''){
 const wrap=element('div',undefined,'form-row'),name=element('label',label),input=element('select'),id='telegram-field-'+(++fieldCount);
 input.id=id;name.htmlFor=id;replaceChoices(input,choices,value);wrap.append(name,input);if(help)wrap.append(element('p',help,'help-text'));
 return {wrap,input};
}
function replaceChoices(input,choices,value){input.replaceChildren();for(const [id,name]of choices){const option=element('option',name);option.value=id;option.selected=id===value;input.append(option);}}
function button(label,action,kind=''){const b=element('button',label,kind);b.type='button';b.onclick=action;return b;}
// A settings group. Append its .form (the owning form element) to the page.
function fieldSet(title,description){const form=element('form',undefined,'arr-form'),node=element('fieldset');form.noValidate=true;form.onsubmit=event=>event.preventDefault();node.append(element('legend',title));if(description)node.append(element('p',description,'help-text'));form.append(node);return node;}
function actions(...buttons){const row=element('div',undefined,'form-actions');row.append(...buttons);return row;}
function table(columns){
 const wrap=element('div',undefined,'table-viewport'),node=element('table',undefined,'arr-table'),head=element('thead'),row=element('tr'),body=element('tbody');
 for(const name of columns)row.append(element('th',name,name?'':'cell-actions'));
 head.append(row);node.append(head,body);wrap.append(node);
 return {wrap,body};
}
function empty(text,...extra){const node=element('div',undefined,'empty-state');node.append(element('p',text),...extra);return node;}
function link(text,href,external=false){const a=element('a',text);a.href=href;if(external){a.target='_blank';a.rel='noopener noreferrer';}return a;}
const mib=bytes=>((Number(bytes)||0)/1048576).toFixed(1)+' MiB';
const stateNames={queued:'Queued',downloading:'Downloading',paused:'Paused',cancelled:'Cancelled',retry:'Waiting to retry',attention:'Needs attention',completed:'Completed'};
const channelStates={ready:'Ready',retry:'Waiting to retry',attention:'Needs attention'};
export function filterTelegramDialogs(items,query,limit=40){
 const list=Array.isArray(items)?items:[];
 const needle=String(query||'').trim().toLowerCase().replace(/^@/,'');
 const matched=list.filter(item=>!needle||`${item?.title||''} ${item?.username||''} ${item?.id||''}`.toLowerCase().includes(needle));
 return {total:list.length,matched:matched.length,shown:matched.slice(0,limit)};
}
let telegramTab='Search',lastSessionCheck=0;
let filter={channelId:'',query:'',groupId:'',type:'',extension:'',offset:0};
export function telegramJobSummary(job){
 const size=Number(job.size)||0,bytes=Math.max(0,Math.min(size,Number(job.bytes)||0)),percent=size?Math.floor(100*bytes/size):0;
 return job.state+' · '+(bytes/1048576).toFixed(1)+' / '+(size/1048576).toFixed(1)+' MiB'+(job.state==='completed'?'':' · '+percent+'%')+(job.attempts&&job.state!=='completed'?' · attempt '+(job.attempts+1):'');
}
export function telegramJobPercent(job){const size=Number(job.size)||0,bytes=Math.max(0,Math.min(size,Number(job.bytes)||0));return job.state==='completed'?100:size?Math.floor(100*bytes/size):0;}
export function telegramErrorText(code,status){return reason(code,status);}
export function telegramPhone(value){
 const number=value.trim().replace(/[\s()-]/g,'').replace(/^00/,'+');
 if(!/^\+?[1-9]\d{6,14}$/.test(number))throw Error('Enter the country code and number, for example +27 followed by the mobile number without its initial 0.');
 return number.startsWith('+')?number:'+'+number;
}
// The one thing a new user has to do next. Everything else on the page waits for 'ready'.
export function telegramSetupStep(status){
 if(!status?.available)return 'runtime';
 if(!status.configured||status.credentialsRejected)return 'credentials';
 if(status.authorized)return 'ready';
 if(status.passwordRequired)return 'password';
 if(status.codePending)return 'code';
 return 'phone';
}
const stepBlocks={runtime:'Install the Telegram runtime first (step 1 at the top of this page).',credentials:'Save your Telegram API ID and hash first (step 2 at the top of this page).',phone:'Sign in to Telegram first (step 3 at the top of this page).',code:'Enter the sign-in code first (step 3 at the top of this page).',password:'Enter your two-step verification password first (step 3 at the top of this page).'};
// Checked before anything is sent, so a typing mistake never reaches Telegram.
export function telegramCredentialProblem(apiId,apiHash){
 const id=String(apiId??'').trim(),hash=String(apiHash??'').trim();
 if(!id&&!hash)return 'Enter the API ID and API hash from my.telegram.org.';
 if(!/^[1-9]\d{0,14}$/.test(id))return 'The API ID is a number, shown as “App api_id” at my.telegram.org.';
 if(!/^[a-f0-9]{32}$/i.test(hash))return 'The API hash is 32 letters a–f and digits, shown as “App api_hash” at my.telegram.org. Copy it without spaces.';
 return '';
}
export function telegramCodeProblem(code){return /^\d{4,8}$/.test(String(code??'').trim())?'':'Enter the digits of the code Telegram sent you, without spaces.';}
export function telegramChannelProblem(value){
 const channel=telegramChannelName(value);
 if(!channel)return 'Enter a channel @username, a t.me link or a numeric channel ID.';
 return /^(@?[a-zA-Z][\w]{3,63}|-?\d{3,20}|https:\/\/t\.me\/[a-zA-Z][\w]{3,63})$/.test(channel)?'':'That does not look like a channel. Use its @username (for example @examplemagazines), its https://t.me/… link, or its numeric ID.';
}
export function telegramChannelName(value){return String(value??'').trim().replace(/^(?:https?:\/\/)?t[.]me[/]/,'https://t.me/').replace(/[/]$/,'');}
export function telegramSettingsProblem({downloadRoot,pollMinutes,maxFileMiB}){
 if(!String(downloadRoot??'').trim())return 'Enter the folder Telegram downloads are saved in.';
 if(!Number.isInteger(pollMinutes)||pollMinutes<1||pollMinutes>1440)return 'Check for new files every 1 to 1440 minutes.';
 if(!Number.isInteger(maxFileMiB)||maxFileMiB<1||maxFileMiB>4096)return 'The maximum file size is 1 to 4096 MiB.';
 return '';
}
// Shown in place of the page while the plugin is switched off.
export function renderTelegramDisabled(root,openPlugins){
 const box=fieldSet('Telegram downloads are switched off');
 box.append(
  element('p','Telegram downloads let Magarr list the PDF, EPUB and CBZ files posted in magazine channels you choose, match them to the magazines in your library, and download the issues you pick with your own Telegram account. A finished file waits in Activity → Queue for your review before anything is copied into the library.'),
  element('p','It is an optional plugin and is off until you enable it.','help-text'),
  actions(button('Open Settings → Plugins',openPlugins,'primary')));
 const page=element('section',undefined,'tg-page');page.append(box.form);root.append(page);
}
export async function renderTelegram(root,token,onUnauthorized=()=>{}){
 const appBase=document.querySelector('meta[name=magarr-base]')?.content||'';
 const panel=element('section');root.append(panel);
 const api=async(route,options={})=>{const response=await request(appBase+'/api/v1/telegram/'+route,{...options,credentials:'same-origin',headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'}});let data;try{data=await response.json();}catch{data=null;}if(!response.ok){if(response.status===401)onUnauthorized();throw new Error(reason(data?.error,response.status));}if(!data||typeof data!=='object')throw new Error('Magarr returned an answer the Telegram page could not read ('+response.status+').');return data;};
 // The folder window reads folders through Magarr's own API, not the Telegram one.
 const localApi=async(route,options={})=>{const response=await request(appBase+'/api/v1/'+route,{...options,credentials:'same-origin',headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'}}),data=await response.json().catch(()=>null);if(!response.ok){if(response.status===401)onUnauthorized();throw Error(apiErrorMessage(response.status,data?.error));}return data;};
 let [status,channels,groups]=await Promise.all([api('status'),api('channels'),api('search-groups')]);
 panel.className='tg-page';
 let refreshJobs=async()=>{},jobsVisible=()=>false,toolbarNodes=[];
 const load=async()=>{[status,channels,groups]=await Promise.all([api('status'),api('channels'),api('search-groups')]);};
 const build=(message='')=>{
  panel.replaceChildren();
  if(filter.groupId&&!groups.items.some(group=>group.id===filter.groupId))filter.groupId='';
  if(filter.channelId&&!channels.items.some(channel=>channel.id===filter.channelId))filter.channelId='';
  const notice=element('p',message,'alert info tg-notice');notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');notice.hidden=!message;
  const say=text=>{notice.textContent=text;notice.hidden=!text;};
  const act=async(control,work)=>{control.disabled=true;say('Working…');try{await work();if(notice.textContent==='Working…')say('Done.');}catch(e){say(e.message);}finally{control.disabled=false;}};
  // Anything that needs Telegram says which setup step is missing instead of failing with a code.
  const blocked=()=>{const step=telegramSetupStep(status);if(step==='ready')return false;say(stepBlocks[step]);panel.querySelector('.tg-setup')?.scrollIntoView({block:'nearest'});return true;};
  const rebuild=async text=>{try{await load();}catch(e){say(e.message);return;}build(text);};

  // Toolbar: page actions.
  // The shell's page toolbar when it is there (it already carries Refresh for the whole page); otherwise a toolbar row of our own.
  const shellBar=document.getElementById?.('page-actions')||null,toolbar=shellBar||element('div',undefined,'arr-toolbar');
  for(const old of toolbarNodes)old.remove();
  const refresh=button('Refresh',()=>act(refresh,()=>rebuild('')));
  const addChannel=button('Add Channel',()=>{openTab('Channels');channelInput.input.focus();});
  const matches=button('Check Matches',()=>act(matches,async()=>{openTab('Search');await showMatches();}));
  const session=button('Check Session',()=>{if(['runtime','credentials'].includes(telegramSetupStep(status))){blocked();return;}act(session,async()=>{const result=await api('auth/check',{method:'POST',body:'{}'});lastSessionCheck=Date.now();await rebuild(result.authorized?'Magarr is signed in to Telegram.':'Magarr is not signed in to Telegram. Complete step 3 above.');});});session.title='Ask Telegram whether Magarr’s saved session is still signed in';
  const guide=button('Guide',()=>window.open('https://magarr.media/wiki/telegram.html','_blank','noopener'));guide.title='Open the Telegram guide on magarr.media in a new tab';
  toolbarNodes=[...(shellBar?[]:[refresh]),addChannel,matches,session,guide];for(const node of toolbarNodes)node.classList.add('page-toolbar-button');
  toolbar.append(...toolbarNodes);if(!shellBar)panel.append(toolbar);
  panel.append(element('p','Telegram downloads list the PDF, EPUB and CBZ files posted in magazine channels you choose and download the ones you pick. Nothing is downloaded until you queue it or switch on automatic downloads, and a finished file waits in the queue for your review.','tg-intro'),notice);

  // Setup: only the step that is needed now.
  const step=telegramSetupStep(status);let phoneControls=[];
  const feedback=element('p',undefined,'alert info');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');feedback.hidden=true;
  const showFeedback=(state,text)=>{feedback.className='alert '+({pending:'info',success:'success',error:'danger'})[state];feedback.textContent=text;feedback.hidden=!text;};
  const setupWork=async(control,label,work)=>{
   if(control.disabled)return;
   const original=control.textContent;control.disabled=true;control.textContent=label;showFeedback('pending',label);
   try{const text=await work();if(text)showFeedback('success',text);}
   catch(e){showFeedback('error',e.message);}
   finally{control.textContent=original;control.disabled=false;}
  };
  if(step==='ready'){
   const connected=element('p','Signed in to Telegram. The session is saved on this PC.','alert success');connected.setAttribute('role','status');panel.append(connected);
  }else{
   const setup=fieldSet('Set up Telegram');setup.classList.add('tg-setup');
   const order=['runtime','credentials','phone'],current=order.indexOf(step==='code'||step==='password'?'phone':step),progress=element('ol',undefined,'tg-steps');
   ['Install the Telegram runtime','Enter your API ID and hash','Sign in with your phone'].forEach((name,index)=>{const item=element('li',name);item.dataset.state=index<current?'done':index===current?'current':'todo';if(index===current)item.setAttribute('aria-current','step');progress.append(item);});
   setup.append(progress);
   if(step==='runtime'){
    setup.append(element('h3','Step 1: install the Telegram runtime'));
    if(status.platform&&status.platform!=='win32'){
     setup.append(element('p','The Telegram runtime is packaged for Windows only at the moment. On this system Telegram downloads cannot be switched on yet; indexers, download clients, IRC and direct downloads are not affected.'));
    }else{
     setup.append(element('p','Telegram downloads need a small private runtime: Python with the Telethon library, kept inside Magarr’s own folder (runtime\\telegram-python). It is an optional part of Magarr Setup and is not on this PC yet. Nothing is installed system-wide and no other Python is used.'));
     const list=element('ol',undefined,'tg-instructions'),first=element('li','Run Magarr Setup again and tick “Install Telegram runtime” under Optional features. Or open PowerShell as administrator in the Magarr folder (C:\\ProgramData\\Magarr unless you chose another) and run:'),command=element('code',installCommand,'tg-command'),copy=button('Copy command',async()=>{try{await navigator.clipboard.writeText(installCommand);showFeedback('success','Command copied.');}catch{showFeedback('error','Copying is not allowed in this browser. Select the command and copy it.');}});
     first.append(command,copy);
     list.append(first,element('li','Wait for it to finish. It needs an internet connection: it downloads Python from python.org and four packages from files.pythonhosted.org, checks each against a pinned checksum, and takes a few minutes.'),element('li','Come back here and select Check again. Magarr does not need a restart.'));
     setup.append(list);
    }
    const again=button('Check again',()=>setupWork(again,'Checking…',async()=>{
     const result=await api('runtime/check',{method:'POST',body:'{}'});
     if(!result.available)throw Error('The Telegram runtime is still not installed: runtime\\telegram-python was not found in the Magarr folder. If the script reported an error, run it again and read its last line.');
     await rebuild('The Telegram runtime is installed. Continue with step 2.');
    }),'primary');
    setup.append(actions(again));
   }
   if(step==='credentials'){
    setup.append(element('h3','Step 2: enter your API ID and hash'));
    if(status.credentialsRejected)setup.append(element('p',errors.telegram_invalid_api_credentials,'alert warning'));
    const where=element('p','Telegram gives every app its own ID and hash, free of charge. Open ');where.append(link('my.telegram.org/apps','https://my.telegram.org/apps',true),', sign in with your phone number, choose “API development tools”, create an application (any name will do) and copy “App api_id” and “App api_hash”. They are saved on this PC only and are never shown again.');
    const id=field('API ID','','text','The number shown as “App api_id”.'),hash=field('API hash','','password','The 32-character value shown as “App api_hash”.');id.input.inputMode='numeric';id.input.autocomplete='off';
    const save=button('Save',()=>setupWork(save,'Saving…',async()=>{
     const problem=telegramCredentialProblem(id.input.value,hash.input.value);if(problem)throw Error(problem);
     await api('credentials',{method:'PUT',body:JSON.stringify({apiId:Number(id.input.value.trim()),apiHash:hash.input.value.trim()})});hash.input.value='';
     await rebuild('API ID and hash saved. Continue with step 3.');
    }),'primary');
    id.input.onkeydown=hash.input.onkeydown=e=>{if(e.key==='Enter')save.click();};
    setup.append(where,id.wrap,hash.wrap,actions(save));
   }
   if(step==='phone'){
    setup.append(element('h3','Step 3: sign in with your phone'),element('p','Magarr signs in as its own device on your Telegram account, even if Telegram is open in your browser. Telegram sends a sign-in code to your Telegram app, or by SMS if you have no other device.'));
    const phone=field('Phone number','','tel','With the country code, for example +27 82 000 0000.');phone.input.autocomplete='tel';phone.input.placeholder='+27 82 000 0000';
    const send=button('Send code',()=>setupWork(send,'Requesting a sign-in code…',async()=>{
     const number=telegramPhone(phone.input.value);phone.input.value=number;
     const result=await api('auth/send-code',{method:'POST',body:JSON.stringify({phone:number})});
     await rebuild(result.authorized?'Magarr is signed in to Telegram.':'Code requested. Check your Telegram messages.');
    }),'primary');
    const check=button('I already signed in — check',()=>setupWork(check,'Checking Magarr’s Telegram session…',async()=>{
     const result=await api('auth/check',{method:'POST',body:'{}'});lastSessionCheck=Date.now();
     if(!result.authorized)throw Error('Magarr is not signed in. Request a code, even if Telegram Web is open.');
     await rebuild('Magarr is signed in to Telegram.');
    }));
    phone.input.onkeydown=e=>{if(e.key==='Enter')send.click();};
    setup.append(phone.wrap,actions(check,send));phoneControls=[check,send];
   }
   if(step==='code'){
    setup.append(element('h3','Step 3: enter the sign-in code'),element('p','Telegram sent a code to the Telegram app on your phone or computer, in the chat named “Telegram”. Enter it here within a few minutes. Do not share it with anyone else.'));
    const code=field('Sign-in code','','text','Digits only.');code.input.autocomplete='one-time-code';code.input.inputMode='numeric';
    const verify=button('Verify code',()=>setupWork(verify,'Verifying code…',async()=>{
     const problem=telegramCodeProblem(code.input.value);if(problem)throw Error(problem);
     let result;try{result=await api('auth/verify-code',{method:'POST',body:JSON.stringify({code:code.input.value.trim()})});}finally{code.input.value='';}
     if(!result.passwordRequired&&!result.authorized)throw Error('Telegram did not confirm sign-in. Check the code and try again.');
     await rebuild(result.passwordRequired?'Code accepted. Enter your two-step verification password to finish.':'Code verified. Magarr is signed in to Telegram.');
    }),'primary');
    const change=button('Change number or request another code',()=>{status.codePending=false;build('');});
    code.input.onkeydown=e=>{if(e.key==='Enter')verify.click();};
    setup.append(code.wrap,actions(change,verify));
   }
   if(step==='password'){
    setup.append(element('h3','Step 3: enter your two-step verification password'),element('p','This account has two-step verification switched on. Enter the password you chose in Telegram under Settings → Privacy and Security → Two-Step Verification. It is sent to Telegram once and is not saved.'));
    const password=field('Two-step verification password','','password');
    const verify=button('Verify password',()=>setupWork(verify,'Verifying password…',async()=>{
     if(!password.input.value)throw Error('Enter your two-step verification password.');
     let result;try{result=await api('auth/verify-password',{method:'POST',body:JSON.stringify({password:password.input.value})});}finally{password.input.value='';}
     if(!result.authorized)throw Error('Telegram did not confirm sign-in. Try again.');
     await rebuild('Password verified. Magarr is signed in to Telegram.');
    }),'primary');
    password.input.onkeydown=e=>{if(e.key==='Enter')verify.click();};
    setup.append(password.wrap,actions(verify));
   }
   setup.append(feedback);panel.append(setup.form);
  }
  // A saved session may already be signed in: ask once, quietly, instead of making the user request a code.
  // Telegram takes one request at a time, so the sign-in buttons wait for this answer.
  if(step==='phone'&&status.authState==='not-checked'&&Date.now()-lastSessionCheck>30000){lastSessionCheck=Date.now();for(const control of phoneControls)control.disabled=true;showFeedback('pending','Checking whether Magarr is already signed in…');api('auth/check',{method:'POST',body:'{}'}).then(result=>{if(result.authorized&&panel.isConnected)return rebuild('Magarr is signed in to Telegram.');}).catch(()=>{}).finally(()=>{for(const control of phoneControls)control.disabled=false;if(feedback.textContent.startsWith('Checking whether'))showFeedback('pending','');});}

  const tabs=element('div',undefined,'module-tabs tg-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Telegram sections');panel.append(tabs);

  // Search: indexed files and catalogue matches.
  const searchPanel=element('div',undefined,'tg-section');
  const matchHost=element('div');
  const queueButton=(item,label='Download')=>{const queue=button(item.protected?'Saving restricted':label,()=>act(queue,async()=>{const result=await api('jobs',{method:'POST',body:JSON.stringify({mediaId:item.id})});queue.textContent=result.existing?'Already '+(stateNames[result.state]||result.state).toLowerCase():'Queued';say(result.processing===false?'Queued. It starts once “Run Telegram downloads” is switched on under Settings on this page.':result.existing?'This file is already in Downloads.':'Queued. Follow it under Downloads.');await refreshJobs();}));queue.title=item.protected?'This channel restricts saving its content.':'Queue this file for download';queue.disabled=!!item.protected;return queue;};
  const showMatches=async()=>{
   const r=await api('matches');matchHost.replaceChildren();
   const box=fieldSet('Catalogue matches',r.scanned+' indexed PDF, EPUB and CBZ files checked against your library: '+r.issueMatches+' match an issue ('+r.missingMatches+' of '+r.missing+' missing issues found), '+(r.titleMatches-r.issueMatches)+' match a title only. Score 100 is a missing issue, 80 an issue you already have, 40 a title without a recognized issue. Nothing is queued until you select Download.');
   if(!r.items.length)box.append(empty(r.scanned?'No indexed file matches a magazine in your library yet.':'No PDF, EPUB or CBZ file is indexed yet. Add a channel under Channels and index its history.',link('Add a magazine','#add')));
   else{
    const list=table(['Score','Status','Magazine','Issue','File','Channel','']);
    for(const item of r.items){const row=element('tr'),file=element('td',item.name,'cell-truncate'),action=element('td',undefined,'cell-actions');file.title=item.name;if(item.mediaId)action.append(queueButton({id:item.mediaId,protected:item.protected}));row.append(element('td',String(item.score)),element('td',item.status),element('td',item.title),element('td',item.label||'—'),file,element('td',item.channel?'@'+item.channel:'—'),action);list.body.append(row);}
    box.append(list.wrap);
    if(r.titleMatches-r.issueMatches>25)box.append(element('p','Showing the first 25 title-only candidates.','help-text'));
   }
   matchHost.append(box.form);say('');
  };
  const channelNames=new Map(channels.items.map(channel=>[channel.id,channel.title]));
  const channelSelect=select('Channel',[['','All channels'],...channels.items.map(c=>[c.id,c.title])],filter.channelId),mediaGroup=select('Saved group',[['','No saved group'],...groups.items.map(group=>[group.id,group.name])],filter.groupId),query=field('Filename contains',filter.query),type=select('Type',[['','All types'],...types.map(t=>[t,t.replace('_',' ')])],filter.type),ext=field('Extension',filter.extension);
  query.input.type='search';query.input.placeholder='New Scientist';ext.input.placeholder='pdf';
  const items=element('div'),counts=element('p',undefined,'help-text'),matchedTerms=element('p',undefined,'help-text');
  const previous=button('Previous',()=>act(previous,async()=>{filter.offset=Math.max(0,filter.offset-50);await draw();})),next=button('Next',()=>act(next,async()=>{filter.offset+=50;await draw();})),pager=actions(previous,next);
  const draw=async()=>{
   const result=await api('media?'+new URLSearchParams({...filter,limit:'50'}));
   counts.textContent=result.total?result.total+' matching files · showing '+(filter.offset+1)+'–'+(filter.offset+result.items.length):'';
   matchedTerms.textContent=result.group?'Group '+result.group.name+' matches any of: '+result.group.terms.join(' / '):'';matchedTerms.hidden=!result.group;
   items.replaceChildren();pager.hidden=result.total<=50;
   if(!result.items.length){
    const filtered=filter.query||filter.groupId||filter.type||filter.extension||filter.channelId;
    if(!channels.items.length){const go=button('Add a channel',()=>addChannel.click());items.append(empty('No files are listed yet. Add a magazine channel, then index its history to list its files here.',go));}
    else items.append(empty(filtered?'No indexed file matches these filters.':'No files are indexed yet. Open Channels and select Index older on a channel to list its files.'));
   }else{
    const list=table(['Filename','Channel','Type','Size','Date','']);
    for(const item of result.items){
     const row=element('tr'),name=element('td',undefined,'cell-path'),action=element('td',undefined,'cell-actions');name.append(element('span',item.name));name.title=item.name;
     if(item.caption){const detail=element('details');detail.append(element('summary','Caption'),element('p',item.caption.slice(0,600)));name.append(detail);}
     action.append(queueButton(item));
     row.append(name,element('td',channelNames.get(item.channelId)||item.channelId),element('td',String(item.type).replace('_',' ')),element('td',mib(item.size),'cell-nowrap'),element('td',item.date?.slice(0,10)||'Unknown','cell-nowrap'),action);list.body.append(row);
    }
    items.append(list.wrap);
   }
   previous.disabled=filter.offset===0;next.disabled=filter.offset+result.items.length>=result.total;
  };
  const search=button('Search',()=>act(search,async()=>{filter={channelId:channelSelect.input.value,query:query.input.value.trim(),groupId:mediaGroup.input.value,type:type.input.value,extension:ext.input.value.trim().replace(/^\./,'').toLowerCase(),offset:0};if(!/^[a-z0-9]{0,12}$/.test(filter.extension)){filter.extension='';throw Error('Enter the extension as letters and digits only, for example pdf.');}await draw();}),'primary');
  const filters=element('div',undefined,'tg-filters');filters.append(query.wrap,channelSelect.wrap,mediaGroup.wrap,type.wrap,ext.wrap,actions(search));
  query.input.onkeydown=ext.input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search.click();}};
  searchPanel.append(matchHost,filters,counts,matchedTerms,items,pager);

  // Channels: add form and table.
  const channelPanel=element('div',undefined,'tg-section');
  const addBox=fieldSet('Add a magazine channel','Add only broadcast channels you have checked for magazines. Adding a channel downloads nothing: Magarr records where the channel is now and waits for you to index or queue files. It never joins channels, sends messages or reads your chats.');
  const channelInput=field('Channel','','text','Its @username, its https://t.me/… link or its numeric ID.'),approve=checkbox('This channel carries magazines',false,'Required: Magarr only lists channels you have confirmed.');
  channelInput.input.placeholder='@examplemagazines';
  const add=button('Add channel',()=>{
   const problem=telegramChannelProblem(channelInput.input.value);if(problem){say(problem);channelInput.input.focus();return;}
   if(!approve.input.checked){say('Tick “This channel carries magazines” first.');approve.input.focus();return;}
   if(blocked())return;
   act(add,async()=>{const result=await api('channels',{method:'POST',body:JSON.stringify({channel:telegramChannelName(channelInput.input.value),magazineApproved:true})});telegramTab='Channels';await rebuild('Added '+result.title+'. Select Index older to list its files.');});
  },'primary');
  channelInput.input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();add.click();}};
  addBox.append(channelInput.wrap,approve.wrap,actions(add));channelPanel.append(addBox.form);
  if(!channels.items.length)channelPanel.append(empty('No channels yet. Channels you add appear here with their indexing and automatic download settings.'));
  else{
   const list=table(['Channel','Status','History','Automatic downloads','']);
   for(const channel of channels.items){
    const row=element('tr'),name=element('td',undefined,'cell-path'),state=element('td'),action=element('td',undefined,'cell-actions');
    state.append(element('span',channelStates[channel.status]||channel.status,'pill '+(channel.status==='ready'?'good':channel.status==='attention'?'danger':'warning')));name.append(element('span',channel.title));if(channel.username)name.append(element('small',' @'+channel.username));name.title='Channel '+channel.id;
    if(channel.error&&channel.status!=='ready')state.append(element('p','Last check failed: '+reason(channel.error),'help-text'));
    const editor=element('tr',undefined,'tg-editor'),cell=element('td');cell.colSpan=5;editor.hidden=true;
    const automatic=checkbox('Download new matching files automatically',channel.autoDownload,'Applies to files posted after the channel was added, while “Run Telegram downloads” is on under Settings.'),history=checkbox('Index older history in the background',channel.historyScanning,'Up to 100 messages every 15 seconds across channels. Indexing never downloads.'),nameFilter=field('Filename contains',channel.nameFilter,'text','Automatic downloads take only files whose name contains this text. Leave empty for every file.');
    const typeGroup=element('div',undefined,'form-row'),typeChoices=element('div',undefined,'tg-types');typeGroup.append(element('label','File types for automatic downloads'),typeChoices,element('p','Leave all unticked for every type. Magazines are documents.','help-text'));
    const typeFields=types.map(kind=>({kind,...checkbox(kind.replace('_',' '),channel.types.includes(kind))}));for(const item of typeFields)typeChoices.append(item.wrap);
    const save=button('Save',()=>act(save,async()=>{await api('channels/'+channel.id,{method:'PUT',body:JSON.stringify({autoDownload:automatic.input.checked,historyScanning:history.input.checked,nameFilter:nameFilter.input.value,types:typeFields.filter(f=>f.input.checked).map(f=>f.kind)})});telegramTab='Channels';await rebuild('Saved '+channel.title+'.');}),'primary'),close=button('Cancel',()=>{editor.hidden=true;});
    cell.append(automatic.wrap,history.wrap,nameFilter.wrap,typeGroup,actions(close,save));editor.append(cell);
    const newer=button('Check new',()=>{if(blocked())return;act(newer,async()=>{const result=await api('channels/'+channel.id+'/sync',{method:'POST',body:'{}'});await draw();say(result.indexed?'Listed '+result.indexed+' new files from '+channel.title+'.':'No new files in '+channel.title+'.');});});newer.title='List files posted since the last check';
    const older=button('Index older',()=>{if(blocked())return;act(older,async()=>{const result=await api('channels/'+channel.id+'/history',{method:'POST',body:'{}'});older.disabled=result.complete;historyCell.textContent=result.complete?'Complete':'Partial';await draw();say('Listed '+result.indexed+' files from '+channel.title+'. '+(result.complete?'Its history is complete.':'More history remains: select Index older again.'));});});older.title='List the next 100 older messages';older.disabled=channel.historyComplete;
    const edit=button('Edit',()=>{editor.hidden=!editor.hidden;});edit.title='Automatic download settings for this channel';
    const historyCell=element('td',channel.historyComplete?'Complete':channel.historyScanning?'Indexing in the background':'Partial');
    action.append(newer,older,edit);row.append(name,state,historyCell,element('td',channel.autoDownload?'On':'Off'),action);list.body.append(row,editor);
   }
   channelPanel.append(list.wrap);
  }

  // Downloads: one row per job, like the queue.
  const jobsPanel=element('div',undefined,'tg-section'),jobsNote=element('p',undefined,'alert warning'),jobRows=element('div');
  const openSettings=button('Open Settings',()=>openTab('Settings'));
  jobsPanel.append(jobsNote,jobRows,element('p','The latest 1,000 downloads are shown. Pausing or cancelling keeps finished files and partial downloads; Resume continues from the partial.','help-text'));
  let jobsDrawn='',progressCells=new Map();jobsVisible=()=>!jobsPanel.hidden;
  const showProgress=(cell,job)=>{const bar=element('progress'),percent=telegramJobPercent(job);bar.max=100;bar.value=percent;bar.setAttribute('aria-label','Download progress');cell.replaceChildren(bar,element('span',percent+'% · '+mib(Math.min(Number(job.size)||0,Number(job.bytes)||0))+' of '+mib(job.size)));};
  refreshJobs=async()=>{
   // Progress alone changes only the numbers, so a button that is about to be pressed stays where it is.
   const result=await api('jobs'),current=JSON.stringify([result.items.map(({bytes,...job})=>job),status.settings.enabled]);
   if(current===jobsDrawn){for(const job of result.items){const cell=progressCells.get(job.id);if(cell){showProgress(cell,job);cell.parentElement.title=telegramJobSummary(job);}}return;}
   jobsDrawn=current;progressCells=new Map();jobRows.replaceChildren();
   const waiting=result.items.some(job=>['queued','retry'].includes(job.state))&&!status.settings.enabled;
   jobsNote.hidden=!waiting;if(waiting)jobsNote.replaceChildren('Queued downloads are waiting: “Run Telegram downloads” is switched off. ',openSettings);
   if(!result.items.length){const go=button('Open Search',()=>openTab('Search'));jobRows.append(empty('No Telegram downloads yet. Files you queue from Search appear here with their progress.',go));return;}
   const list=table(['File','Status','Progress','Details','']);
   for(const job of result.items){
    const row=element('tr'),name=element('td',job.name,'cell-truncate'),progress=element('td',undefined,'tg-progress'),detailCell=element('td'),detail=element('div',undefined,'tg-detail'),action=element('td',undefined,'cell-actions');detailCell.append(detail);
    name.title=job.name;row.title=telegramJobSummary(job);progressCells.set(job.id,progress);showProgress(progress,job);
    if(job.state==='completed'){
     const path=element('span',undefined,'path');path.title=job.destination||'';for(const part of String(job.destination||'').split(/(?<=[\\/])/))path.append(part,element('wbr'));detail.append(path);
     if(job.handoff==='queued'){const note=element('p','Waiting for your review in ','help-text');note.append(link('Activity → Queue','#queue'),'.');detail.append(note);}
     else if(job.handoff){const note=element('p','Downloaded, but the import queue did not accept it. Use ','help-text');note.append(link('Manual import','#manual'),'.');detail.append(note);}
    }else{
     if(job.error)detail.append(element('span',job.error==='telegram_bridge_crashed'?'The download stopped before it finished. The part already downloaded is kept; Resume continues from it.':reason(job.error)));
     if(job.attempts)detail.append(element('p','Attempt '+(job.attempts+1)+(job.state==='retry'?' starts automatically.':'.'),'help-text'));
     const stopped=['paused','cancelled','attention','retry'].includes(job.state);
     for(const [verb,label,kind]of stopped?[['resume','Resume',''],['cancel','Cancel','']]:[['pause','Pause',''],['cancel','Cancel','']]){
      if(verb==='cancel'&&job.state==='cancelled')continue;
      const control=button(label,()=>act(control,async()=>{await api('job-action',{method:'POST',body:JSON.stringify({id:job.id,action:verb})});await refreshJobs();}),kind);control.title=label+' this download (files and partials are kept)';action.append(control);
     }
    }
    const state=element('td');state.append(element('span',stateNames[job.state]||job.state,'pill '+({completed:'good',downloading:'info',queued:'info',attention:'danger'}[job.state]||'warning')));row.append(name,state,progress,detailCell,action);list.body.append(row);
   }
   jobRows.append(list.wrap);
  };

  // Saved search groups.
  const groupPanel=element('div',undefined,'tg-section'),groupBox=fieldSet('Saved search groups','A group finds files whose name contains any one of its terms, across all channels. Groups only search; they never switch on downloads.');
  const groupEditor=select('Group',[['','Create a new group'],...groups.items.map(group=>[group.id,group.name])],''),groupName=field('Name'),groupTermsWrap=element('div',undefined,'form-row'),groupTerms=element('textarea');
  groupTerms.id='telegram-field-'+(++fieldCount);const termsLabel=element('label','Magazine names or aliases');termsLabel.htmlFor=groupTerms.id;groupTerms.rows=5;groupTerms.placeholder='New Scientist\nThe MagPi\nBBC Science Focus';groupTermsWrap.append(termsLabel,groupTerms,element('p','One per line, up to 50.','help-text'));
  let editingGroup=null;
  groupEditor.input.onchange=()=>{editingGroup=groups.items.find(group=>group.id===groupEditor.input.value)||null;groupName.input.value=editingGroup?.name||'';groupTerms.value=editingGroup?.terms.join('\n')||'';useGroup.disabled=!editingGroup;};
  const saveGroup=button('Save group',()=>act(saveGroup,async()=>{
   const terms=groupTerms.value.split(/\r?\n/).map(term=>term.trim()).filter(Boolean);
   if(!groupName.input.value.trim())throw Error('Enter a name for the group.');
   if(!terms.length)throw Error('Enter at least one magazine name, one per line.');
   const id=editingGroup?.id,saved=await api(id?'search-groups/'+id:'search-groups',{method:id?'PUT':'POST',body:JSON.stringify({name:groupName.input.value,terms,expectedRevision:editingGroup?.revision||0})});
   groups.items=[...groups.items.filter(group=>group.id!==saved.id),saved].sort((a,b)=>a.name.localeCompare(b.name));editingGroup=saved;groupName.input.value=saved.name;groupTerms.value=saved.terms.join('\n');
   replaceChoices(groupEditor.input,[['','Create a new group'],...groups.items.map(group=>[group.id,group.name])],saved.id);replaceChoices(mediaGroup.input,[['','No saved group'],...groups.items.map(group=>[group.id,group.name])],filter.groupId);useGroup.disabled=false;
   if(filter.groupId===saved.id){filter.offset=0;await draw();}
   say('Saved '+saved.name+' with '+saved.terms.length+' terms.');
  }),'primary');
  const useGroup=button('Search this group',()=>act(useGroup,async()=>{mediaGroup.input.value=editingGroup.id;channelSelect.input.value='';query.input.value='';filter={channelId:'',query:'',groupId:editingGroup.id,type:type.input.value,extension:'',offset:0};ext.input.value='';await draw();openTab('Search');}));useGroup.disabled=true;useGroup.title='Save or choose a group first';
  groupBox.append(groupEditor.wrap,groupName.wrap,groupTermsWrap,actions(useGroup,saveGroup));groupPanel.append(groupBox.form);

  // Settings form.
  const settingsPanel=element('div',undefined,'tg-section'),settings=fieldSet('Downloads');
  const enabled=checkbox('Run Telegram downloads',status.settings.enabled,'Starts queued downloads and automatic channel checks. Switching it off pauses the running download and keeps every file and partial.'),downloadRoot=field('Download folder',status.settings.downloadRoot,'text','A folder of its own, outside the magazine library and the download client folders. Finished files stay here; imports are copies.'),interval=field('Check for new files every (minutes)',status.settings.pollMinutes,'number','1 to 1440. Applies to channels with automatic downloads on.'),maximum=field('Maximum file size (MiB)',status.settings.maxFileMiB,'number','1 to 4096. Larger files are listed but not downloaded.');
  {const row=element('div',undefined,'path-row');downloadRoot.input.replaceWith(row);row.append(downloadRoot.input,addBrowse(downloadRoot.input,{api:localApi,allowCreate:true,title:'Choose the Telegram download folder'}));}
  interval.input.min='1';interval.input.max='1440';maximum.input.min='1';maximum.input.max='4096';
  const saveSettings=button('Save',()=>act(saveSettings,async()=>{
   const value={enabled:enabled.input.checked,downloadRoot:downloadRoot.input.value.trim(),pollMinutes:Number(interval.input.value),maxFileMiB:Number(maximum.input.value)},problem=telegramSettingsProblem(value);if(problem)throw Error(problem);
   status.settings=await api('settings',{method:'PUT',body:JSON.stringify(value)});downloadRoot.input.value=status.settings.downloadRoot;await refreshJobs();say('Settings saved.');
  }),'primary');
  settings.append(enabled.wrap,downloadRoot.wrap,interval.wrap,maximum.wrap,element('p','Magarr keeps downloading while its browser tab is closed, for as long as Magarr itself is running.','help-text'),actions(saveSettings));
  const account=fieldSet('Account'),accountText=element('p',step==='ready'?'Signed in to Telegram with API ID '+status.apiId+'. The session is saved on this PC.':status.configured?'API ID '+status.apiId+' is saved. Sign-in is not finished: see the setup steps at the top of this page.':'No Telegram account is set up yet: see the setup steps at the top of this page.');
  account.append(accountText,element('p','The API hash, codes and passwords are never shown. One account is supported; switching accounts is not available in this beta.','help-text'));
  settingsPanel.append(settings.form,account.form);

  const sections={Search:searchPanel,Channels:channelPanel,Downloads:jobsPanel,'Search groups':groupPanel,Settings:settingsPanel};
  const openTab=name=>{telegramTab=name;for(const [label,node]of Object.entries(sections)){node.hidden=label!==name;const tab=tabs.querySelector('[data-tab="'+label+'"]');tab.setAttribute('aria-selected',String(label===name));tab.classList.toggle('active',label===name);}};
  for(const [name,node]of Object.entries(sections)){const tab=button(name,()=>{openTab(name);if(name==='Downloads')refreshJobs().catch(()=>{});});tab.dataset.tab=name;tab.setAttribute('role','tab');tabs.append(tab);panel.append(node);}
  openTab(Object.hasOwn(sections,telegramTab)?telegramTab:'Search');
  draw().catch(e=>say(e.message));refreshJobs().catch(e=>say(e.message));
 };
 build();
 let failures=0;
 const poll=()=>setTimeout(async()=>{
  if(!panel.isConnected)return;
  if(!document.hidden&&jobsVisible())try{await refreshJobs();failures=0;}catch{failures++;}
  poll();
 },retryDelay(3000,failures));
 poll();
}
