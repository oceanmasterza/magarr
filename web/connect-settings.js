import {confirmAction} from './form-controls.js';
import {cardGrid,settingsCard,addCard,formRow,modalForm,footerButton,helpText} from './settings-cards.js';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const clean=item=>({id:item.id,name:item.name,provider:item.provider||'webhook',enabled:item.enabled,events:[...item.events],tagIds:[...(item.tagIds||[])],topic:item.topic||'',allowPrivateNetwork:item.allowPrivateNetwork===true,chatId:item.chatId||'',topicId:item.topicId||'',sendSilently:item.sendSilently===true,includeAppName:item.includeAppName===true,includeInstanceName:item.includeInstanceName===true});
const reasons={address_blocked:'The address is not a public one. An address on a home or office network needs the private network option; an address on this computer is never used.',dns:'The host name was not found.',refused:'The server refused the connection.',timeout:'The server did not answer in time.',tls:'The server\'s certificate was not accepted.',redirect:'The server answered with a redirect. Redirects are not followed.',connection_lost:'The connection closed before the server answered.',unreachable:'The server could not be reached.',payload_too_large:'The notification is too large to send.',invalid_address:'The address is not a valid HTTPS address.'};
// Why a test or a delivery failed, in words.
export function failureText(result){const code=result?.http_status??(typeof result?.status==='number'?result.status:null);return result?.reason==='http_status'&&code?'The server answered HTTP '+code+'.':reasons[result?.reason]||'The notification was not delivered.';}
const statusNames={pending:'Waiting',retry:'Will retry',sent:'Sent',failed:'Failed',cancelled:'Cancelled'};
const providerHelp={gotify:'The address of the Gotify server.',ntfy:'The address of the ntfy server, without the topic.',discord:'The Discord webhook address.',webhook:'Magarr posts each notification to this address as JSON.'};
export async function renderConnectSettings(host,api,{confirm=confirmAction,displayTime=value=>new Date(value).toLocaleString()}={}){
 const panel=el('section'),message=el('p');panel.className='card';message.setAttribute('role','status');host.append(panel);let state,tags,busy=false,opened=null;const live=()=>panel.isConnected;
 try{[state,tags]=await Promise.all([api('connect'),api('tags')]);}catch(e){panel.append(el('p',e.message));return panel;}if(!live())return panel;
 const triggers=()=>state.triggers||state.events.map(id=>({id,label:id})),providers=()=>state.providers||[{id:'webhook',label:'Generic webhook'}],providerName=id=>providers().find(p=>p.id===(id||'webhook'))?.label||id;
 const input=(form,title,value='',type='text',help)=>{const node=el('input');node.type=type;node.value=value;return formRow(form,title,node,help);};
 async function save(items,status=message){if(busy||!live())return;busy=true;try{state=await api('connect',{method:'PUT',body:JSON.stringify({expectedRevision:state.revision,items})});if(live()){opened?.close();draw();}}catch(e){if(live())status.textContent=e.message;}finally{busy=false;}}
 function openDialog(item,isNew){
  const {dialog,form:shell,body:form,footer,status,show}=modalForm(isNew?'Add Connection':'Edit Connection - '+item.name,'connect-dialog');
  const name=input(form,'Name',item.name),provider=el('select');name.required=true;name.maxLength=100;
  for(const p of providers()){const option=el('option',p.label);option.value=p.id;option.selected=p.id===(item.provider||'webhook');provider.append(option);}provider.disabled=!isNew;formRow(form,'Provider',provider);
  const enabled=input(form,'Enable','','checkbox');enabled.checked=item.enabled;
  const triggerSet=el('fieldset');triggerSet.append(el('legend','Notification Triggers'));form.append(triggerSet);
  const events=triggers().map(({id,label})=>{const node=input(triggerSet,label,'','checkbox');node.checked=item.events.includes(id);return {event:id,node};});
  const url=input(form,'Address','','password');url.autocomplete='new-password';url.placeholder=item.configured?'Saved. Leave empty to keep.':'https://';url.required=isNew;url.fieldHelp=helpText('');form.append(url.fieldHelp);
  const privateNetwork=input(form,'Allow an address on a private network','','checkbox','For a server on a home or office network (10.x, 172.16-31.x, 192.168.x). An address on this computer is never used.');privateNetwork.checked=item.allowPrivateNetwork===true;
  const providerFields=el('div');form.append(providerFields);let token,clear,topic,chatId,topicId,sendSilently,includeAppName,includeInstanceName;
  function specific(){
   providerFields.replaceChildren();token=clear=topic=chatId=topicId=sendSilently=includeAppName=includeInstanceName=null;const telegram=provider.value==='telegram';
   url.required=isNew&&!telegram;for(const node of [url.fieldLabel,url.fieldHelp,privateNetwork.fieldLabel,privateNetwork.fieldHelp])node.hidden=telegram;url.fieldHelp.textContent=providerHelp[provider.value]||'';
   if(['gotify','ntfy','telegram'].includes(provider.value)){token=input(providerFields,telegram?'Bot Token':'Access token','','password',telegram?'The token BotFather gave for the bot.':provider.value==='ntfy'?'Only for a topic that needs one.':undefined);token.autocomplete='new-password';token.placeholder=item.hasToken?'Saved. Leave empty to keep.':'';if(item.hasToken&&provider.value==='ntfy')clear=input(providerFields,'Remove the saved token','','checkbox');}
   if(provider.value==='ntfy')topic=input(providerFields,'Topic',item.topic||'');
   if(telegram){chatId=input(providerFields,'Chat ID',item.chatId||'','text','The user, group or channel that receives the messages.');topicId=input(providerFields,'Topic ID',item.topicId||'','number','Only for a group with topics. Greater than 1.');sendSilently=input(providerFields,'Send Silently','','checkbox');sendSilently.checked=item.sendSilently===true;includeAppName=input(providerFields,'Include Magarr in Title','','checkbox');includeAppName.checked=item.includeAppName===true;includeInstanceName=input(providerFields,'Include Instance Name in Title','','checkbox');includeInstanceName.checked=item.includeInstanceName===true;}
  }
  provider.onchange=specific;specific();
  const known=tags.items||[],tagSet=el('fieldset');tagSet.append(el('legend','Tags'));
  const tagInputs=[...known,...(item.tagIds||[]).filter(id=>!known.some(tag=>tag.id===id)).map(id=>({id,label:'Deleted tag'}))].map(tag=>{const node=input(tagSet,tag.label,'','checkbox');node.checked=(item.tagIds||[]).includes(tag.id);return {id:tag.id,node};});
  if(tagInputs.length){form.append(tagSet);tagSet.append(helpText('Only send notifications for magazines with at least one matching tag. Health and update notifications are always sent.'));}
  const read=()=>{const value={id:item.id,name:name.value.trim(),provider:provider.value,enabled:enabled.checked,events:events.filter(v=>v.node.checked).map(v=>v.event),tagIds:tagInputs.filter(v=>v.node.checked).map(v=>v.id),topic:topic?.value.trim()||'',allowPrivateNetwork:provider.value==='telegram'?false:privateNetwork.checked};if(provider.value!=='telegram'&&url.value)value.url=url.value.trim();if(token?.value)value.token=token.value;if(clear?.checked)value.clearToken=true;if(chatId)value.chatId=chatId.value.trim();if(topicId&&topicId.value)value.topicId=Number(topicId.value);if(sendSilently)value.sendSilently=sendSilently.checked;if(includeAppName)value.includeAppName=includeAppName.checked;if(includeInstanceName)value.includeInstanceName=includeInstanceName.checked;return value;};
  const complete=value=>{if(!value.events.length){status.textContent='Choose at least one notification trigger.';return false;}return true;};
  shell.onsubmit=e=>{e.preventDefault();if(busy||!live())return;const value=read();if(!complete(value))return;return save([...state.items.filter(v=>v.id!==item.id).map(clean),value],status);};
  const test=footerButton('Test',{title:'Send a test notification with what is entered here'}),cancel=footerButton('Cancel'),submit=footerButton('Save',{className:'primary',type:'submit'});
  test.onclick=async()=>{if(busy||!live())return;const value=read();if(!complete(value))return;busy=true;test.disabled=true;status.textContent='Testing…';let text;try{const result=await api('connect/test',{method:'POST',body:JSON.stringify({item:value})});text=result.passed?'Test notification sent.':'Test failed. '+failureText(result);}catch(e){text=e.message;}finally{busy=false;test.disabled=false;}if(live())status.textContent=text;};
  cancel.onclick=()=>dialog.close();
  if(!isNew){const remove=footerButton('Delete',{className:'danger'});remove.onclick=async()=>{if(!await confirm({title:'Delete Connection',message:'Delete the connection “'+item.name+'”?'}))return;return save(state.items.filter(v=>v.id!==item.id).map(clean),status);};footer.append(remove);}
  footer.append(test,cancel,submit);opened=dialog;const closed=dialog.onclose;dialog.onclose=()=>{if(opened===dialog)opened=null;closed();};show();
 }
 function draw(){
  panel.replaceChildren(el('h2','Connections'),message);const grid=cardGrid();
  for(const item of state.items){const on=triggers().filter(trigger=>item.events.includes(trigger.id));grid.append(settingsCard({name:item.name,label:'Edit connection '+item.name,onOpen:()=>openDialog(item,false),labels:[[providerName(item.provider),''],...(item.enabled?on.map(trigger=>[trigger.label,'good']):[['Disabled','danger']])]}));}
  grid.append(addCard('Add connection',()=>openDialog({id:'hook-'+crypto.randomUUID(),name:'',provider:'webhook',enabled:true,events:['downloading','imported','upgraded'],tagIds:[]},true)));panel.append(grid);
  if(state.deliveries?.length){
   const table=el('table'),head=el('tr');table.className='arr-table';for(const title of ['Connection','Trigger','Notification','Status','Attempts','Last attempt','Next attempt'])head.append(el('th',title));table.append(head);
   for(const delivery of state.deliveries){const row=el('tr'),trigger=triggers().find(item=>item.id===delivery.event),failed=['retry','failed'].includes(delivery.status);
    for(const value of [delivery.name||'Deleted connection',trigger?.label||'',delivery.title||'',(statusNames[delivery.status]||delivery.status)+(failed?'. '+failureText(delivery):''),delivery.attempts+(failed&&state.maximumAttempts?' of '+state.maximumAttempts:''),delivery.updated_at?displayTime(delivery.updated_at):'',delivery.next_at?displayTime(delivery.next_at):''])row.append(el('td',String(value)));table.append(row);}
   panel.append(el('h3','Recent deliveries'),table);
  }
 }
 draw();return panel;
}
