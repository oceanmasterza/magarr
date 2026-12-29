import test from 'node:test';
import assert from 'node:assert/strict';
import {magazineSummary,renderMagazineHeader,renderIssueRow,issueColumns,renderYearSummary,setYearMonitored,openMagazineDelete,openMagazineEdit,monitorToggle,frequencyName,frequencyChoices} from '../web/magazine-details.js';
class Node{constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.dataset={};this._text='';this.disabled=false;this.className='';}get textContent(){return this._text+this.children.map(c=>c.textContent).join(' ');}set textContent(v){this._text=String(v);this.children=[];}append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}setAttribute(k,v){this.attributes[k]=v;}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}remove(){this.removed=true;if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}}
const doc=()=>({body:new Node('body'),createElement:tag=>new Node(tag)});
const all=(node,found=[])=>{found.push(node);for(const child of node.children)all(child,found);return found;};
const byClass=(node,name)=>all(node).filter(n=>n.className.split(' ').includes(name));
const settings={date:'iso'},today='2026-12-24';
const issue=(id,document)=>({id,document:{coverLabel:id,number:null,coverDate:null,datePrecision:'unknown',status:'user-verified',...document}});
test('the header facts come from the root folder, the library copies, the monitor and the editions',()=>{
 const publication={id:'p',document:{title:'Garden <b>"Life"</b>',publisher:'Bloom',aliases:['GL'],summary:'About gardens.'}};
 const files=new Map([['a',[{import:{sha256:'1',destination:'x',size:1048576}},{import:{sha256:'1',destination:'x',size:1048576}}]],['b',[{import:{sha256:'2',destination:'y',size:524288}}]],['other',[{import:{sha256:'3',destination:'z',size:9}}]]]);
 const summary=magazineSummary({publication,editions:[{id:'e1',document:{language:'en',market:'GB'}},{id:'e2',document:{language:'de',market:null}}],issues:[{id:'a'},{id:'b'},{id:'c'}],files,
  rootFolders:{items:[{id:'r1',path:'D:\\Magazines'},{id:'r2',path:'E:\\More'}],assignments:[{publicationId:'p',rootFolderId:'r2'}]},
  publicationMonitors:[{editionId:'e1',enabled:false,profileId:'x'},{editionId:'e2',enabled:true,profileId:'magazine-pdf'},{editionId:'zz',enabled:true,profileId:'x'}],profiles:[{document:{id:'magazine-pdf',name:'Magazine PDF'}}]});
 assert.deepEqual(summary,{title:'Garden <b>"Life"</b>',publisher:'Bloom',frequency:null,overview:'About gardens.',aliases:['GL'],monitored:true,path:'E:\\More',rootFolderId:'r2',sizeBytes:1572864,fileCount:2,issueCount:3,profile:'Magazine PDF',languages:['English','German'],countries:['United Kingdom']});
 const bare=magazineSummary({publication:{id:'q',document:{title:'Q'}},rootFolders:{items:[{id:'r1',path:'D:\\M'},{id:'r2',path:'E:\\M'}],assignments:[]}});
 assert.equal(bare.path,null);assert.equal(bare.monitored,false);assert.equal(bare.profile,null);assert.deepEqual(bare.languages,[]);
 const {hero}=renderMagazineHeader({document:doc(),summary,coverUrl:'/api/v1/covers/p'});
 assert.match(hero.textContent,/Garden <b>"Life"<\/b>/);assert.match(hero.textContent,/E:\\More/);assert.match(hero.textContent,/1\.5 MiB/);assert.match(hero.textContent,/Magazine PDF/);assert.match(hero.textContent,/2 \/ 3/);assert.match(hero.textContent,/English, German/);assert.match(hero.textContent,/About gardens\./);
 assert.doesNotMatch(hero.textContent,/not recorded|not supplied|unspecified|coverage/i);
 const image=all(hero).find(n=>n.tagName==='img');assert.equal(image.src,'/api/v1/covers/p');image.onerror();assert.equal(image.removed,true,'a missing cover leaves the name on the poster');
 const plain=renderMagazineHeader({document:doc(),summary:bare}).hero;assert.equal(all(plain).some(n=>n.tagName==='img'),false);assert.doesNotMatch(plain.textContent,/Path|Publisher|Language|Quality Profile/);
 // A magazine whose frequency is not stored says so; a stored one is named as the add window names it.
 const fact=node=>byClass(node,'magazine-label').map(n=>n.children.map(c=>c.textContent)).find(([name])=>name==='Frequency')?.[1];
 assert.equal(fact(hero),'Unknown');assert.equal(fact(plain),'Unknown');
 const stated=magazineSummary({publication:{id:'q',document:{title:'Q',frequency:'quarterly'}}});assert.equal(stated.frequency,'quarterly');assert.equal(fact(renderMagazineHeader({document:doc(),summary:stated}).hero),'Quarterly');
});
test('the Edit window sets the frequency: only a changed one is sent, and Unknown clears it',async()=>{
 const src=await import('../src/magazine-add.mjs');
 // The page names the frequencies as the add window does.
 for(const stated of ['','semimonthly','every 4 months','three times a month'])assert.deepEqual(frequencyChoices(stated),src.frequencyOptions(stated),stated);
 assert.deepEqual([frequencyName('annual'),frequencyName(' Fortnightly '),frequencyName(''),frequencyName(null),frequencyName('every 4 months')],['Yearly','Every 2 Weeks','Unknown','Unknown','Every 4 Months']);
 const open=document=>{const calls=[],publication={id:'p',revision:4,document:{title:'Garden Life',publisher:'Bloom',aliases:['GL'],...document}};let saved=0;
  const {controls}=openMagazineEdit({document:doc(),publication,api:async(route,options)=>{calls.push([route,options.method,JSON.parse(options.body)]);return {};},onSaved:()=>{saved++;}});
  return {controls,calls,save:async()=>{await controls.form.onsubmit({preventDefault(){}});return saved;}};};
 let edit=open({});
 assert.equal(edit.controls.frequency.value,'unknown');assert.deepEqual(edit.controls.frequency.children.map(n=>n.textContent),['Unknown','Daily','Weekly','Every 2 Weeks','Monthly','Every 2 Months','Quarterly','Twice a Year','Yearly']);
 assert.equal(await edit.save(),1);assert.deepEqual(edit.calls,[],'nothing changed, nothing sent');
 edit=open({});edit.controls.frequency.value='quarterly';await edit.save();
 assert.deepEqual(edit.calls,[['publications/p/overrides','PATCH',{expectedRevision:4,patch:{frequency:'quarterly'}}]]);
 edit=open({frequency:'monthly'});assert.equal(edit.controls.frequency.value,'monthly');edit.controls.frequency.value='unknown';edit.controls.title.value='Garden Living';await edit.save();
 assert.deepEqual(edit.calls,[['publications/p/overrides','PATCH',{expectedRevision:4,patch:{title:'Garden Living',publisher:'Bloom',aliases:['GL'],frequency:null}}]]);
 edit=open({frequency:'monthly'});edit.controls.publisher.value='Petal';await edit.save();
 assert.deepEqual(edit.calls[0][2].patch,{title:'Garden Life',publisher:'Petal',aliases:['GL']});
});
test('the monitored toggle says what a press does, sends the opposite and ignores a second press while saving',async()=>{
 const calls=[];let release;const wait=new Promise(resolve=>{release=resolve;});
 const on=monitorToggle({document:doc(),monitored:true,onToggle:async value=>{calls.push(value);await wait;}});
 assert.equal(on.title,'Monitored, click to unmonitor');assert.equal(on.attributes['aria-pressed'],'true');assert.match(on.className,/is-monitored/);
 const first=on.onclick();assert.equal(on.disabled,true);await on.onclick();release();await first;assert.deepEqual(calls,[false]);assert.equal(on.disabled,false);
 const off=monitorToggle({document:doc(),monitored:false,onToggle:async value=>calls.push(value)});assert.equal(off.title,'Unmonitored, click to monitor');await off.onclick();assert.deepEqual(calls,[false,true]);
 const errors=[];const failing=monitorToggle({document:doc(),monitored:false,onToggle:async()=>{throw Error('Reload first');},report:text=>errors.push(text)});await failing.onclick();assert.deepEqual(errors,['Reload first']);assert.equal(failing.disabled,false);
 assert.equal(monitorToggle({document:doc(),monitored:true}).disabled,true);
});
test('an issue row shows number, title, dates in the chosen format and a status a reader understands',()=>{
 assert.deepEqual(issueColumns(false),['Monitored','#','Title','Cover date','Release date','Status','Actions']);assert.deepEqual(issueColumns(true)[3],'Edition');
 const cells=options=>{const {row,status}=renderIssueRow({document:doc(),settings,today,publicationTitle:'Garden',...options});return {values:row.children.slice(1,-1).map(c=>c.textContent),sort:row.children.map(c=>c.dataset.sortValue),row,status};};
 const missing=cells({issue:issue('January 2026',{number:'7',coverDate:'2026-01',datePrecision:'month'})});
 assert.deepEqual(missing.values,['7','January 2026','January 2026','—','Missing']);assert.equal(missing.sort[1],'000000000007');assert.equal(missing.sort[3],'2026-01-00');
 const future=cells({issue:issue('February 2027',{coverDate:'2027-02',datePrecision:'month',status:'forecast'})});
 assert.deepEqual(future.values,['—','February 2027','February 2027','—','Not released']);assert.doesNotMatch(future.row.textContent,/Metadata review/);
 const dated=cells({issue:issue('Week 52',{coverDate:'2026-12-31',datePrecision:'day',releaseDate:'2026-12-20',releaseDateStatus:'estimated'}),settings:{date:'dmy'}});
 assert.deepEqual(dated.values,['—','Week 52','31/12/2026','20/12/2026 (estimated)','Missing'],'an issue whose release date has passed is missing even when its cover date is ahead');
 const owned=cells({issue:issue('March 2026',{coverDate:'2026-03',datePrecision:'month'}),files:[{import:{format:'pdf',size:2097152}}],editionLabel:'English'});
 assert.deepEqual(owned.values,['—','March 2026','English','March 2026','—','PDF · 2.0 MiB']);assert.equal(owned.status.id,'downloaded');
 const hostile=cells({issue:issue('<img src=x onerror=alert(1)>',{})});assert.equal(hostile.values[1],'<img src=x onerror=alert(1)>');assert.equal(all(hostile.row).some(n=>n.tagName==='img'),false);
 assert.equal(cells({issue:issue('x',{}),downloading:true}).values.at(-1),'Downloading');
});
test('row buttons: the toggle saves the opposite, automatic search needs a monitored released missing issue, the rest opens from Details',async()=>{
 const calls=[],handlers={onMonitor:async p=>calls.push(['monitor',p.enabled,p.issueId]),onQueueSearch:async p=>{calls.push(['search',p.issueIds]);return {queued:p.issueIds};},onInteractiveSearch:p=>calls.push(['interactive',p.issueId]),onEditMetadata:r=>calls.push(['edit',r.id]),onChanged:()=>calls.push(['changed'])};
 const document=doc(),{row,controls}=renderIssueRow({document,issue:issue('a',{coverDate:'2026-01',datePrecision:'month'}),monitored:true,publicationTitle:'Garden',settings,today,handlers});
 await controls.toggle.onclick();assert.deepEqual(calls.splice(0),[['monitor',false,'a'],['changed']]);
 assert.equal(controls.automatic.disabled,false);assert.equal(controls.automatic.attributes['aria-label'],'Automatic search for Garden, a');
 await controls.automatic.onclick();assert.deepEqual(calls.splice(0),[['search',['a']],['changed']]);assert.equal(controls.message.textContent,'Search queued');
 const [,interactive,more]=byClass(row,'icon-button').slice(1);assert.equal(interactive.title,'Interactive search for Garden, a');await interactive.onclick();assert.deepEqual(calls.splice(0),[['interactive','a']]);
 await more.onclick();const dialog=document.body.children[0];assert.equal(dialog.open,true);assert.match(dialog.textContent,/Garden, a/);
 const edit=all(dialog).find(n=>n.tagName==='button'&&n.textContent==='Edit metadata');await edit.onclick();assert.deepEqual(calls.splice(0),[['edit','a']]);assert.equal(dialog.open,false);
 for(const [options,reason] of [[{monitored:false},'Unmonitored'],[{monitored:true,files:[{import:{format:'pdf'}}]},'Downloaded'],[{monitored:true,issue:issue('f',{coverDate:'2027-06',datePrecision:'month'})},'Not released']]){
  const made=renderIssueRow({document:doc(),issue:issue('a',{coverDate:'2026-01',datePrecision:'month'}),settings,today,handlers,...options});assert.equal(made.controls.automatic.disabled,true,reason);assert.equal(made.controls.automatic.title,reason);await made.controls.automatic.onclick?.();}
 assert.deepEqual(calls,[]);
 const failing=renderIssueRow({document:doc(),issue:issue('a',{}),monitored:true,settings,today,handlers:{...handlers,onQueueSearch:async()=>{throw Error('Indexer unavailable');}}});await failing.controls.automatic.onclick();assert.equal(failing.controls.message.textContent,'Indexer unavailable');
});
test('a year has its own toggle and count, and monitoring a year saves only the issues that differ',async()=>{
 const issues=[{id:'a',monitored:true,status:'available',released:true,document:{number:'1'}},{id:'b',monitored:false,status:'missing',released:true,document:{number:'2'},monitor:{revision:4,query:'kept'}},{id:'c',monitored:false,status:'missing',released:false,document:{number:'3'}}];
 const toggled=[],summary=renderYearSummary({document:doc(),year:'2026',issues,onToggleMonitored:async value=>toggled.push(value)});
 assert.match(summary.textContent,/2026/);assert.match(summary.textContent,/1 \/ 2/);assert.match(summary.textContent,/3 issues/);
 const events=[];await summary.children[0].onclick({preventDefault:()=>events.push('prevent'),stopPropagation:()=>events.push('stop')});assert.deepEqual(toggled,[false]);assert.deepEqual(events,['prevent','stop'],'the toggle does not also open or close the year');
 assert.match(renderYearSummary({document:doc(),year:'2025',issues:[{monitored:false,status:'missing'}]}).textContent,/1 issue(?!s)/);
 const sent=[],api=async(route,options)=>{sent.push([route,options.method,JSON.parse(options.body)]);};
 assert.equal(await setYearMonitored(api,issues,true),2);assert.deepEqual(sent.map(s=>[s[0],s[1],s[2].issueId,s[2].enabled,s[2].expectedRevision]),[['monitors','PUT','b',true,4],['monitors','PUT','c',true,0]]);assert.equal(sent[0][2].query,'kept');
 sent.length=0;assert.equal(await setYearMonitored(api,issues,false),1);assert.deepEqual(sent.map(s=>[s[2].issueId,s[2].enabled]),[['a',false]]);
});
test('Delete asks first: nothing is sent until Delete is pressed, and files go only when the box is ticked',async()=>{
 const calls=[],preview={files:3,fileBytes:3145728,keptFiles:1,runningDownloads:0};
 const api=async(route,options)=>{calls.push([route,options?.method||'GET',options?.body?JSON.parse(options.body):null]);return options?.method==='DELETE'?{deleted:true}:preview;};
 const document=doc(),deleted=[],ui=await openMagazineDelete({document,api,publication:{id:'p 1',document:{title:'Garden "Life"'}},onDeleted:result=>deleted.push(result)});
 assert.equal(ui.dialog.open,true);assert.match(ui.dialog.textContent,/Delete - Garden "Life"/);assert.match(ui.dialog.textContent,/Delete 3 Issue Files/);assert.match(ui.dialog.textContent,/3 issue files totaling 3\.0 MiB/);
 assert.deepEqual(calls,[['publications/p%201/removal','GET',null]]);assert.equal(ui.controls.files.checked,undefined,'the files box starts unticked');
 const submit=ui.controls.form.onsubmit({preventDefault(){}});assert.equal(ui.controls.confirm.disabled,true);await ui.controls.form.onsubmit({preventDefault(){}});await submit;
 assert.deepEqual(calls.slice(1),[['publications/p%201','DELETE',{confirmed:true,deleteFiles:false}]],'a second press while deleting sends nothing');assert.deepEqual(deleted,[{deleted:true}]);assert.equal(ui.dialog.open,false);
 calls.length=0;const withFiles=await openMagazineDelete({document:doc(),api,publication:{id:'p',document:{title:'G'}}});withFiles.controls.files.checked=true;await withFiles.controls.form.onsubmit({preventDefault(){}});assert.deepEqual(calls[1][2],{confirmed:true,deleteFiles:true});
 const none=await openMagazineDelete({document:doc(),api:async()=>({files:0,fileBytes:0,runningDownloads:0}),publication:{id:'p',document:{title:'G'}}});assert.equal(none.controls.files.disabled,true);assert.match(none.dialog.textContent,/Delete 0 Issue Files/);
 const busy=await openMagazineDelete({document:doc(),api:async()=>({files:1,fileBytes:1,runningDownloads:1}),publication:{id:'p',document:{title:'G'}}});assert.equal(busy.controls.confirm.disabled,true);assert.match(busy.controls.status.textContent,/1 download is being imported/);
 const failedPreview=await openMagazineDelete({document:doc(),api:async()=>{throw Error('Not found');},publication:{id:'p',document:{title:'G'}}});assert.equal(failedPreview.controls.confirm.disabled,true);assert.equal(failedPreview.controls.status.textContent,'Not found');
 let attempt=0;const retry=await openMagazineDelete({document:doc(),api:async(route,options)=>{if(options?.method==='DELETE'&&!attempt++)throw Error('A download is being imported');return preview;},publication:{id:'p',document:{title:'G'}}});
 await retry.controls.form.onsubmit({preventDefault(){}});assert.equal(retry.controls.status.textContent,'A download is being imported');assert.equal(retry.controls.confirm.disabled,false);assert.equal(retry.dialog.open,true);
 retry.controls.close.onclick();assert.equal(retry.dialog.open,false);
});

// The page itself, run from the real web/app.js with the real modules and a stand-in document.
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as details from '../web/magazine-details.js';
import * as order from '../web/issue-order.mjs';
import {renderPublicationActions} from '../web/publication-actions.js';
import {renderYearGroupActions} from '../web/year-group-actions.js';
import {isIssueMonitored} from '../web/issue-actions.js';
test('the magazine page shows the header, the toolbar in the page bar and the newest year first with newest issue first',async()=>{
 const source=readFileSync(new URL('../web/app.js',import.meta.url),'utf8'),from=source.indexOf('async function publicationDetails(root){'),to=source.indexOf('async function editableSettings(section){');
 const document=doc(),before=globalThis.document;globalThis.document=document;
 try{
  const hosts={'page-actions':new Node('div'),'page-actions-right':new Node('div'),content:new Node('section'),message:new Node('p')},root=hosts.content,requests=[],fetched=[];
  Object.defineProperty(Node.prototype,'childElementCount',{get(){return this.children.length;},configurable:true});
  const issues=[['i1','2025-11','11'],['i2','2026-02','14'],['i3','2026-11','23'],['i4','2027-03','27'],['i5',null,null]].map(([id,coverDate,number])=>({id,document:{editionId:'e1',coverLabel:'Issue '+id,number,coverDate,datePrecision:coverDate?'month':'unknown',status:id==='i4'?'forecast':'user-verified'}}));
  const data={publications:[{id:'p1',revision:1,document:{title:'Garden Life',aliases:[],publisher:'Bloom'}},{id:'p2',revision:1,document:{title:'Other'}}],editions:[{id:'e1',document:{publicationId:'p1',label:'English',language:'en',market:'GB'}}],issues:[issues[1],issues[4],issues[0],issues[3],issues[2]],
   library:[{id:'j1',issueId:'i2',state:'imported',import:{sha256:'a',destination:'x',format:'pdf',size:1048576}}],'publication-monitors':[{editionId:'e1',enabled:true,mode:'all',revision:2,profileId:'magazine-pdf',baselineIds:[]}],monitors:[{issueId:'i3',enabled:true,revision:1}],'cutoff-unmet':[],
   'root-folders':{revision:1,items:[{id:'r',path:'D:\\Magazines',available:true}],assignments:[]},profiles:[{document:{id:'magazine-pdf',name:'Magazine PDF'}}],jobs:[{id:'j2',issueId:'i3',state:'downloading'}]};
  const context={view:'publication',selectedPublication:'p1',renderSequence:1,publicationTitle:'',publicationFilter:'',releaseQuery:'',appBase:'',sessionStorage:{setItem(){},removeItem(){}},document,encodeURIComponent,JSON,Map,Set,Promise,
   apiGet:async route=>{fetched.push(route);const name=route.split('?')[0];return name==='root-folders'?data[name]:{items:data[name]};},api:async(route,options)=>{requests.push([route,options?.method||'GET',options?.body?JSON.parse(options.body):null]);return route.startsWith('metadata-coverage')?{bindings:[]}:{};},
   el:(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;},$:id=>hosts[id],displayPreferences:()=>({date:'iso'}),editionName:label=>label,navigate(){},render(){requests.push(['render']);},
   enhanceTable(){},yearGroupExpanded:()=>true,searchingApi:async()=>({queued:[]}),monitorEditor:()=>new Node('div'),renderAcquisitionHistory:async()=>{},editCatalogueRecord(){},catalogueEditor(){},openIssueCorrection(){},
   ...details,watchAddProgress:()=>({check:async()=>false}),...order,renderPublicationActions,renderYearGroupActions,isIssueMonitored};
  vm.createContext(context);vm.runInContext(source.slice(from,to),context);
  await context.publicationDetails(root);
  // The page asks for this magazine's records only, not the whole library's.
  assert.deepEqual(fetched,['publications','editions?publicationId=p1','issues?publicationId=p1','library?publicationId=p1','publication-monitors?publicationId=p1','monitors?publicationId=p1','cutoff-unmet?publicationId=p1','root-folders','profiles','jobs']);
  assert.equal(context.publicationTitle,'Garden Life');
  const hero=root.children[0];assert.match(hero.className,/publication-detail/);assert.match(hero.textContent,/Garden Life/);assert.match(hero.textContent,/D:\\Magazines/);assert.match(hero.textContent,/Magazine PDF/);assert.match(hero.textContent,/English/);assert.match(hero.textContent,/United Kingdom/);assert.match(hero.textContent,/Bloom/);
  assert.doesNotMatch(root.textContent,/Metadata coverage|Metadata review|not recorded|Magazine folder|unspecified/);
  assert.deepEqual(hosts['page-actions'].children[0].children.filter(n=>n.tagName==='button').map(n=>n.textContent),['Refresh & Scan','Search Monitored','Preview Rename','Manage Issues','Add Issue','History','Issue Monitoring','Edit','Delete']);
  assert.deepEqual(hosts['page-actions-right'].children[0].children.map(n=>n.textContent),['Expand All','Collapse All']);
  const years=root.children.filter(n=>n.tagName==='details');assert.deepEqual(years.map(y=>byClass(y,'year-title')[0].textContent),['2027','2026','2025','Undated']);
  const rows=years[1].children.find(n=>n.tagName==='table').children[1].children;assert.deepEqual(rows.map(r=>r.children[2].textContent),['Issue i3','Issue i2'],'newest issue first inside a year');
  assert.deepEqual(rows.map(r=>r.children.at(-2).textContent),['Downloading','PDF · 1.0 MiB']);
  assert.equal(years[0].children.find(n=>n.tagName==='table').children[1].children[0].children.at(-2).textContent,'Not released');
  assert.match(byClass(years[1],'year-progress')[0].textContent,/1 \/ 2/);
  await byClass(hero,'monitor-toggle')[0].onclick();
  assert.deepEqual(requests.filter(r=>r[0]==='publication-monitors/bulk'),[['publication-monitors/bulk','PUT',{items:[{editionId:'e1',expectedRevision:2}],patch:{enabled:false}}]]);assert.deepEqual(requests.at(-1),['render']);
 }finally{globalThis.document=before;delete Node.prototype.childElementCount;}
});
test('a magazine that is still being added says "Fetching issues…" and is drawn again when the add has finished',async()=>{
 const {watchMagazineAdd}=details,host=new Node('div'),timers=[],arrived=[];let items=[{publicationId:'p1',stage:'catalogue'},{publicationId:'other'}],live=true,calls=0;
 const watch=watchMagazineAdd({document:doc(),api:async route=>{calls++;assert.equal(route,'magazine-add/status');return {running:true,items};},publicationId:'p1',host,onArrived:()=>arrived.push(true),connected:()=>live,schedule:(run,ms)=>timers.push([run,ms])});
 assert.equal(watch.note.hidden,true,'nothing is shown before the first answer, and the page never waits for it');
 assert.equal(await watch.check(),true);assert.equal(watch.note.hidden,false);assert.equal(watch.note.textContent,'Fetching issues…');assert.deepEqual(timers.map(t=>t[1]),[3000]);
 items=[{publicationId:'other'}];assert.equal(await timers.shift()[0](),false);assert.equal(watch.note.hidden,true);assert.deepEqual(arrived,[true]);assert.equal(timers.length,0);
 const idle=watchMagazineAdd({document:doc(),api:async()=>({items:[]}),publicationId:'p1',host:new Node('div'),onArrived:()=>arrived.push('idle'),schedule:()=>{throw Error('must not poll');}});
 assert.equal(await idle.check(),false);assert.deepEqual(arrived,[true],'a magazine that is not being added is not redrawn');
 const held=watchMagazineAdd({document:doc(),api:async()=>({items:[{publicationId:'p1',suspended:true}]}),publicationId:'p1',host:new Node('div'),schedule:()=>{throw Error('must not poll');}});assert.equal(await held.check(),false);
 const failing=watchMagazineAdd({document:doc(),api:async()=>{throw Error('offline');},publicationId:'p1',host:new Node('div'),schedule:()=>{throw Error('must not poll');}});assert.equal(await failing.check(),false);
 items=[{publicationId:'p1'}];const left=watchMagazineAdd({document:doc(),api:async()=>({items}),publicationId:'p1',host:new Node('div'),connected:()=>live,schedule:(run,ms)=>timers.push([run,ms])});
 assert.equal(await left.check(),true);live=false;const before=calls;assert.equal(await timers.shift()[0](),false);assert.equal(calls,before,'leaving the page stops the checks');
});
