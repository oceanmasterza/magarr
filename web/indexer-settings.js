// Settings > Indexers: a card per indexer, + to add one, and the options that apply to every indexer.
import {confirmAction} from './form-controls.js';
const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);return node;};
const typeNames={newznab:'Newznab',torznab:'Torznab'};
// Plain words for the reason the server gives when an indexer test fails.
const reasons={unreachable:'Magarr could not reach it. Check the address, and that it is running.',tls:'The secure connection was refused. Check the certificate, or use http:// if it has no HTTPS.',unauthorized:'The API key was refused.',not_found:'Nothing answered at that address. Check the URL and the API path.',redirect:'The address sends Magarr on to another address. Enter the address it answers on, with https:// if it uses HTTPS.',limit_reached:'The request limit of the account is used up. Try again later.',unexpected_response:'The answer was not that of an indexer. Check the URL and the API path.'};
export const indexerTestText=error=>{const why=reasons[error?.reason];return why?why+(error.detail?' ('+error.detail+')':''):error?.message||'';};
const ownKeys=['id','name','type','baseUrl','apiPath','categories','enableRss','enableAutomaticSearch','enableInteractiveSearch','priority','tagIds','minimumSeeders','downloadClientId'];
const clean=item=>Object.fromEntries(ownKeys.filter(key=>item[key]!==undefined).map(key=>[key,item[key]]));
const defaultRule={rss:true,automaticSearch:true,interactiveSearch:true,priority:25,tagIds:[]};
const categoryList=text=>{const value=String(text||'').trim();if(!value)return null;if(!/^\d{1,6}(?:\s*,\s*\d{1,6})*$/.test(value))throw Error('Enter category numbers separated by commas, for example 7010, 7020.');return [...new Set(value.split(',').map(Number))];};
export async function renderIndexerSettings(host,api,{confirm=confirmAction}={}){
 const panel=el('section'),options=el('section'),message=el('p'),results=el('div'),testAll=el('button','Test All Indexers'),toolbar=document.getElementById?.('page-actions')||null;panel.className='card indexers';options.className='card indexer-options';message.setAttribute('role','status');testAll.type='button';if(toolbar){testAll.className='page-toolbar-button';toolbar.append(testAll);}
 if(host.prepend)host.prepend(panel,options);else host.append(panel,options);
 let own,tags,clients,settings,policy,rss,synced=[],busy=false;const live=()=>panel.isConnected;
 async function load(){[own,tags,clients,settings,policy,rss]=await Promise.all([api('indexer-instances'),api('tags'),api('download-client-instances').catch(()=>({items:[]})),api('ui-settings'),api('source-policy'),api('rss').catch(()=>null)]);}
 // The indexers of Prowlarr are asked for after the page is shown: Prowlarr may be slow or not answering.
 async function loadSynced(){
  const inventory=protocol=>api('indexers?protocol='+protocol).then(result=>result.items||[],()=>[]),[torrent,usenet]=await Promise.all([inventory('torrent'),inventory('usenet')]),mine=new Set(own.items.map(item=>item.number));
  synced=[...torrent.map(item=>({...item,protocol:'torrent'})),...usenet.map(item=>({...item,protocol:'usenet'}))].filter(item=>!mine.has(item.id));if(live())draw();
 }
 try{await load();}catch(error){message.textContent=error.message;panel.append(el('h2','Indexers'),message);return panel;}if(!live())return panel;
 const prowlarr=()=>settings.connections?.document?.prowlarr||null;
 const field=(form,title,node,note)=>{const label=el('label',title);label.className=node.type==='checkbox'?'form-row check-row':'form-row';label.append(node);form.append(label);if(note){const help=el('p',note);help.className='help-text';form.append(help);}return node;};
 const input=(form,title,value='',type='text',note)=>{const node=el('input');node.type=type;node.value=value;return field(form,title,node,note);};
 const check=(form,title,checked,note)=>{const node=input(form,title,'','checkbox',note);node.checked=checked===true;return node;};
 const number=(form,title,value,min,max,note)=>{const node=input(form,title,String(value),'number',note);node.min=String(min);node.max=String(max);node.step='1';node.required=true;return node;};
 const tagChecks=(form,chosen,note)=>{const known=tags.items||[],rows=[...known,...chosen.filter(id=>!known.some(tag=>tag.id===id)).map(id=>({id,label:id+' (deleted tag)'}))].map(tag=>({id:tag.id,node:check(form,'Tag: '+tag.label,chosen.includes(tag.id))}));if(rows.length){const help=el('p',note);help.className='help-text';form.append(help);}return ()=>rows.filter(row=>row.node.checked).map(row=>row.id);};
 // The three switches every indexer has, with the words of upstream.
 const switches=(form,values)=>({rss:check(form,'Enable RSS',values[0],'Will be used when Magarr periodically looks for releases via RSS Sync'),automatic:check(form,'Enable Automatic Search',values[1],'Will be used when automatic searches are performed via the UI or by Magarr'),interactive:check(form,'Enable Interactive Search',values[2],'Will be used when interactive search is used')});
 const priorityNote='Indexer Priority from 1 (Highest) to 50 (Lowest). Default: 25. Used when grabbing releases as a tiebreaker for otherwise equal releases.';
 function open(title,build){
  const dialog=el('dialog'),shell=el('form'),header=el('header'),body=el('div'),footer=el('footer'),status=el('p'),cancel=el('button','Cancel');dialog.className='modal indexer-dialog';shell.className='arr-form';header.className='modal-header';body.className='modal-body';footer.className='modal-footer';status.className='form-status';status.setAttribute('role','status');cancel.type='button';cancel.onclick=()=>dialog.close();header.append(el('h2',title));shell.append(header,body,footer);dialog.append(shell);
  const run=async(button,work)=>{if(busy||!live())return;busy=true;if(button)button.disabled=true;try{await work();}catch(error){if(live())status.textContent=error.reason?'Test failed. '+indexerTestText(error):error.message;}finally{busy=false;if(button)button.disabled=false;}};
  const actions=build({body,status,run,close:()=>dialog.close(),valid:()=>!shell.reportValidity||shell.reportValidity()});body.append(status);
  if(actions.remove){const remove=el('button','Delete');remove.type='button';remove.className='danger';remove.onclick=()=>run(remove,()=>actions.remove());footer.append(remove);}
  if(actions.test){const test=el('button','Test');test.type='button';test.onclick=()=>{if(!actions.valid())return;return run(test,async()=>{status.textContent='Testing…';await actions.test();if(live())status.textContent='Test passed.';});};footer.append(test);}
  if(actions.save){const save=el('button','Save');save.type='submit';save.className='primary';shell.onsubmit=event=>{event.preventDefault();return run(save,async()=>{status.textContent='Saving…';await actions.save();if(live()){dialog.close();draw();message.textContent='Saved.';}});};footer.append(cancel,save);}else{cancel.textContent='Close';footer.append(cancel);}
  dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();return dialog;
 }
 // An indexer Magarr searches itself.
 function editIndexer(item,isNew){
  open((isNew?'Add':'Edit')+' Indexer - '+typeNames[item.type],({body,valid})=>{
   const name=input(body,'Name',item.name),enabled=switches(body,[item.enableRss,item.enableAutomaticSearch,item.enableInteractiveSearch]),url=input(body,'URL',item.baseUrl,'url'),apiPath=input(body,'API Path',item.apiPath||'/api','text','Path to the api, usually /api'),key=input(body,'API Key','','password'),clear=item.hasApiKey?check(body,'Clear saved API key',false):{checked:false};
   name.required=url.required=apiPath.required=true;name.maxLength=100;url.maxLength=1000;key.autocomplete='new-password';key.maxLength=4096;key.placeholder=item.hasApiKey?'Saved':'';
   const categories=input(body,'Categories',(item.categories||[7000,7010,7020]).join(', '),'text','Category numbers to search, separated by commas. 7010 is magazines.');categories.inputMode='numeric';categories.required=true;
   const seeders=item.type==='torznab'?number(body,'Minimum Seeders',item.minimumSeeders??1,0,100000,'Minimum number of seeders required.'):null;
   const priority=number(body,'Indexer Priority',item.priority??25,1,50,priorityNote),client=el('select'),protocol=item.type==='torznab'?'torrent':'usenet';
   for(const [value,title]of [['','(Any)'],...(clients.items||[]).filter(entry=>(['sabnzbd','nzbget','usenet-blackhole','download-station','nzbvortex'].includes(entry.type)?'usenet':'torrent')===protocol).map(entry=>[entry.id,entry.name])]){const option=el('option',title);option.value=value;option.selected=value===(item.downloadClientId||'');client.append(option);}
   field(body,'Download Client',client,'Specify which download client is used for grabs from this indexer');
   const chosenTags=tagChecks(body,item.tagIds||[],'Only use this indexer for magazines with at least one matching tag. With no tag ticked it is used for all magazines.');
   const read=()=>({id:item.id,name:name.value.trim(),type:item.type,baseUrl:url.value.trim(),apiPath:apiPath.value.trim(),categories:categoryList(categories.value)||[],enableRss:enabled.rss.checked,enableAutomaticSearch:enabled.automatic.checked,enableInteractiveSearch:enabled.interactive.checked,priority:Number(priority.value),tagIds:chosenTags(),...(seeders?{minimumSeeders:Number(seeders.value)}:{}),downloadClientId:client.value||null,...(key.value?{apiKey:key.value}:{}),...(clear.checked?{clearApiKey:true}:{})});
   const put=async items=>{own=await api('indexer-instances',{method:'PUT',body:JSON.stringify({expectedRevision:own.revision,items})});};
   return {valid,test:()=>api('indexer-instances/test',{method:'POST',body:JSON.stringify({item:read()})}),save:()=>put([...own.items.filter(entry=>entry.id!==item.id).map(clean),read()]),remove:isNew?null:async()=>{if(!await confirm({title:'Delete indexer',message:'Delete the indexer “'+item.name+'”?'}))return;await put(own.items.filter(entry=>entry.id!==item.id).map(clean));for(const dialog of document.querySelectorAll('dialog.indexer-dialog'))dialog.close();draw();message.textContent='Deleted.';}};
  });
 }
 // An indexer that Prowlarr searches: its address and key are kept in Prowlarr.
 function editSynced(item){
  const id='prowlarr-'+item.id,saved=policy.items.find(rule=>rule.id===id)||defaultRule;
  open('Edit Indexer - '+item.name,({body})=>{
   const enabled=switches(body,[saved.rss,saved.automaticSearch,saved.interactiveSearch]),categories=input(body,'Categories',(saved.categories||[]).join(', '),'text','Category numbers to search, separated by commas. Blank uses 7010 (magazines), or 7000 (books) when the indexer has no magazine category.');categories.inputMode='numeric';
   const seeders=item.protocol==='torrent'?number(body,'Minimum Seeders',saved.minimumSeeders??0,0,100000,'Minimum number of seeders required.'):null,priority=number(body,'Indexer Priority',saved.priority,1,50,priorityNote),chosenTags=tagChecks(body,saved.tagIds||[],'Only use this indexer for magazines with at least one matching tag. With no tag ticked it is used for all magazines.');
   return {save:async()=>{const list=categoryList(categories.value),rule={id,rss:enabled.rss.checked,automaticSearch:enabled.automatic.checked,interactiveSearch:enabled.interactive.checked,priority:Number(priority.value),tagIds:chosenTags(),...(list?{categories:list}:{}),...(seeders&&Number(seeders.value)>0?{minimumSeeders:Number(seeders.value)}:{})};await savePolicy([...policy.items.filter(entry=>entry.id!==id),rule],policy.assumeUntaggedLanguage===true);}};
  });
 }
 async function savePolicy(items,assumeUntaggedLanguage){await api('source-policy',{method:'PUT',body:JSON.stringify({expectedRevision:policy.revision,items,assumeUntaggedLanguage})});policy=await api('source-policy');}
 // The connection to Prowlarr, which adds every indexer it manages.
 function editProwlarr(){
  const current=prowlarr()||{},isNew=!prowlarr();
  open((isNew?'Add':'Edit')+' Indexer - Prowlarr',({body,valid})=>{
   const url=input(body,'URL',current.baseUrl||'','url'),key=input(body,'API Key','','password'),choice=el('select');url.required=true;url.maxLength=1000;key.autocomplete='new-password';key.maxLength=4096;key.placeholder=current.apiKeyEnv?'Saved':'';key.required=!current.apiKeyEnv;
   const torrents=synced.filter(item=>item.protocol==='torrent');for(const [value,title]of [['','(None)'],...torrents.map(item=>[String(item.id),item.name||'Indexer '+item.id]),...(current.indexerId&&!torrents.some(item=>item.id===current.indexerId)?[[String(current.indexerId),'Indexer '+current.indexerId]]:[])]){const option=el('option',title);option.value=value;option.selected=value===String(current.indexerId??'');choice.append(option);}
   field(body,'Default Torrent Indexer',choice,'Searched when a search names no indexer.');
   const category=number(body,'Category',current.category??7010,1,999999,'The category searched on the default indexer. 7010 is magazines.');
   const put=async(next,credentials={})=>{settings.connections=await api('ui-settings',{method:'PUT',body:JSON.stringify({kind:'connections',document:next,expectedRevision:settings.connections.revision,credentials})});await load();synced=[];void loadSynced();};
   return {valid,test:()=>api('indexer-instances/test',{method:'POST',body:JSON.stringify({prowlarr:{baseUrl:url.value.trim(),...(key.value?{apiKey:key.value}:{})}})}),
    save:()=>{const next={...current,baseUrl:url.value.trim(),category:Number(category.value)};if(choice.value)next.indexerId=Number(choice.value);else delete next.indexerId;return put({...settings.connections.document,prowlarr:next},key.value?{prowlarr:{apiKey:key.value}}:{});},
    remove:isNew?null:async()=>{if(!await confirm({title:'Delete indexer',message:'Remove the connection to Prowlarr? Its indexers are no longer searched.'}))return;const rest={...settings.connections.document};delete rest.prowlarr;await put(rest);for(const dialog of document.querySelectorAll('dialog.indexer-dialog'))dialog.close();draw();message.textContent='Deleted.';}};
  });
 }
 // The kinds of indexer, grouped as upstream; choosing one opens its window.
 function pick(){
  const dialog=open('Add Indexer',({body,close})=>{for(const [group,kinds]of [['Usenet',[['Newznab',()=>editIndexer({id:'indexer-'+crypto.randomUUID(),name:'Newznab',type:'newznab',baseUrl:'',apiPath:'/api',enableRss:true,enableAutomaticSearch:true,enableInteractiveSearch:true,priority:25,tagIds:[]},true)]]],['Torrents',[['Torznab',()=>editIndexer({id:'indexer-'+crypto.randomUUID(),name:'Torznab',type:'torznab',baseUrl:'',apiPath:'/api',enableRss:true,enableAutomaticSearch:true,enableInteractiveSearch:true,priority:25,tagIds:[],minimumSeeders:1},true)]]],...(prowlarr()?[]:[['Usenet and torrents',[['Prowlarr',editProwlarr]]]])]){const grid=el('div');grid.className='settings-cards';body.append(el('h3',group),grid);for(const [title,then]of kinds){const button=el('button',title);button.type='button';button.className='settings-card settings-card-name';button.onclick=()=>{close();then();};grid.append(button);}}return {};});
  dialog.className='modal indexer-picker';
 }
 function card(name,labels,edit){const node=el('article'),button=el('button',name),row=el('div');node.className='settings-card';button.type='button';button.className='link-button settings-card-name';button.setAttribute('aria-label','Edit indexer '+name);button.onclick=edit;row.className='settings-card-labels';for(const [text,kind]of labels){const pill=el('span',text);pill.className=kind||'pill';row.append(pill);}node.append(button,row);return node;}
 const enabledLabels=(rss,automatic,interactive)=>!rss&&!automatic&&!interactive?[['Disabled','pill danger']]:[...(rss?[['RSS','pill good']]:[]),...(automatic?[['Automatic Search','pill good']]:[]),...(interactive?[['Interactive Search','pill good']]:[])];
 const testable=()=>own.items.length>0||!!prowlarr();
 function draw(){
  panel.replaceChildren(el('h2','Indexers'),message,results);const grid=el('div');grid.className='settings-cards';
  for(const item of own.items)grid.append(card(item.name,[...enabledLabels(item.enableRss,item.enableAutomaticSearch,item.enableInteractiveSearch),[typeNames[item.type]],...(item.priority!==25?[['Priority: '+item.priority]]:[])],()=>editIndexer(item,false)));
  for(const item of synced){const rule=policy.items.find(entry=>entry.id==='prowlarr-'+item.id)||defaultRule;grid.append(card(item.name||'Indexer '+item.id,[...enabledLabels(rule.rss,rule.automaticSearch,rule.interactiveSearch),['Prowlarr'],...(rule.priority!==25?[['Priority: '+rule.priority]]:[])],()=>editSynced(item)));}
  if(prowlarr())grid.append(card('Prowlarr',[[synced.length===1?'1 indexer':synced.length+' indexers']],editProwlarr));
  const add=el('button','+');add.type='button';add.className='settings-card settings-card-add';add.title='Add indexer';add.setAttribute('aria-label','Add indexer');add.onclick=pick;grid.append(add);panel.append(grid);
  testAll.disabled=!testable();testAll.title=testable()?'Test every indexer':'Add an indexer first';if(!toolbar)panel.append(testAll);
 }
 testAll.onclick=async()=>{if(busy||!live())return;busy=true;testAll.disabled=true;results.replaceChildren();message.textContent='';try{for(const [name,body]of [...own.items.map(item=>[item.name,{id:item.id}]),...(prowlarr()?[['Prowlarr',{prowlarr:{}}]]:[])]){if(!live())break;let passed=false,why='';try{passed=(await api('indexer-instances/test',{method:'POST',body:JSON.stringify(body)})).ok===true;}catch(error){why=reasons[error?.reason]?indexerTestText(error):'';}if(live()){const line=el('p',name+': '+(passed?'Passed':'Failed'+(why?'. '+why:'')));line.className=passed?'alert success':'alert danger';results.append(line);}}}finally{busy=false;testAll.disabled=!testable();}};
 // Options that apply to every indexer, as upstream, and the one rule for release names without a language.
 function drawOptions(){
  const form=el('form'),status=el('p'),save=el('button','Save'),effective=settings.effective||{};form.className='arr-form';status.className='form-status';status.setAttribute('role','status');save.type='submit';save.className='primary';
  const age=number(form,'Minimum Age',effective.usenetMinimumAgeMinutes??0,0,10080,'Usenet only: Minimum age in minutes of NZBs before they are grabbed. Use this to give new releases time to propagate to your usenet provider.'),retention=number(form,'Retention',effective.usenetRetentionDays??0,0,36500,'Usenet only: Set to zero to set for unlimited retention'),size=number(form,'Maximum Size',effective.maximumSizeMiB??0,0,1048576,'Maximum size for a release to be grabbed in MB. Set to zero to set to unlimited'),interval=rss?number(form,'RSS Sync Interval',rss.enabled?rss.intervalMinutes:0,0,1440,'Interval in minutes, from 15. Set to zero to disable (this will stop all automatic release grabbing)'):null,untagged=check(form,'Accept releases that carry no language tag',policy.assumeUntaggedLanguage===true,'A release name that names no language is treated as the language of the wanted issue. When this is off, such a release waits for review.');
  form.append(save,status);options.replaceChildren(el('h2','Options'),form);
  form.onsubmit=async event=>{event.preventDefault();if(busy||!live())return;const minutes=interval?Number(interval.value):0;if(interval&&minutes!==0&&minutes<15){status.textContent='The RSS Sync Interval is 0 or at least 15 minutes.';return;}busy=true;save.disabled=true;status.textContent='Saving…';
   try{
    const document={...settings.settings.document,usenetMinimumAgeMinutes:Number(age.value),usenetRetentionDays:Number(retention.value),maximumSizeMiB:Number(size.value)},result=await api('ui-settings',{method:'PUT',body:JSON.stringify({kind:'settings',document,expectedRevision:settings.settings.revision})});settings.settings=result;Object.assign(effective,{usenetMinimumAgeMinutes:document.usenetMinimumAgeMinutes,usenetRetentionDays:document.usenetRetentionDays,maximumSizeMiB:document.maximumSizeMiB});
    if(untagged.checked!==(policy.assumeUntaggedLanguage===true))await savePolicy(policy.items,untagged.checked);
    if(interval&&(minutes===0?rss.enabled:!rss.enabled||minutes!==rss.intervalMinutes)){await api('rss',{method:'PUT',body:JSON.stringify({enabled:minutes!==0,intervalMinutes:minutes||rss.intervalMinutes,expectedRevision:rss.revision})});rss=await api('rss');}
    if(live())status.textContent=result.applied?.includes('indexerOptions')?'Saved.':'Saved. Restart Magarr to apply.';
   }catch(error){if(live())status.textContent=error.message;}finally{busy=false;save.disabled=false;}};
 }
 draw();drawOptions();panel.ready=loadSynced();return panel;
}
