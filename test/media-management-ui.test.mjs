import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// The smallest page the Media Management form needs.
class Node{
  constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.text='';this.value='';this.checked=false;this.disabled=false;this.className='';this.open=false;}
  get textContent(){return this.text+this.children.map(child=>typeof child==='string'?child:child.textContent).join('');}
  set textContent(value){this.text=String(value);this.children=[];}
  append(...nodes){for(const node of nodes){if(typeof node!=='string')node.parent=this;this.children.push(node);}}
  prepend(...nodes){for(const node of nodes)if(typeof node!=='string')node.parent=this;this.children.unshift(...nodes);}
  replaceChildren(...nodes){this.text='';this.children=[];this.append(...nodes);}
  setAttribute(name,value){this.attributes[name]=String(value);}
  getAttribute(name){return this.attributes[name]??null;}
  focus(){}
  showModal(){this.open=true;}
  close(){this.open=false;this.onclose?.();}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(node=>node!==this);}
  all(){return this.children.filter(node=>typeof node!=='string').flatMap(node=>[node,...node.all()]);}
}
const page={body:new Node('body'),createElement:tag=>new Node(tag)};
globalThis.document=page;
const {renderMediaManagement}=await import('../web/media-management.js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const labelOf=control=>control.attributes['aria-label']||control.parent?.textContent.trim();
const rowOf=control=>{let node=control;while(node&&!/form-row/.test(node.className))node=node.parent;return node;};

async function render({document={downloadRoot:'D:\\Downloads',libraryRoot:'D:\\Library',port:8786,libraryWatch:{watchLibrary:false,rescan:'afterManual'},mediaManagement:{issueTitleRequired:'never',recycleBinCleanupDays:7}},failSave=null}={}){
  const calls=[],host=new Node('div');
  const api=async(route,options={})=>{
    calls.push([route,options.method||'GET',options.body?JSON.parse(options.body):null]);
    if(route==='ui-settings'&&!options.method)return {settings:{document:structuredClone(document),revision:'r1'},effective:{downloadRoot:'D:\\Downloads',libraryRoot:'D:\\Library',namingTemplate:null,minimumFreeSpaceMiB:1024,metadataSidecars:false,extraFiles:{enabled:false,extensions:[]},mediaManagement:{createEmptyMagazineFolders:false,deleteEmptyFolders:false,skipFreeSpaceCheckWhenImporting:false,autoUnmonitorPreviouslyDownloadedIssues:false,fileDate:'none',recycleBin:'',recycleBinCleanupDays:7}}};
    if(route==='ui-settings'){if(failSave)throw Error(failSave);return {revision:'r2',document:JSON.parse(options.body).document};}
    if(route==='naming-preview'){const input=JSON.parse(options.body);if(String(input.template).includes('{Title}'))throw Error('The naming format uses a token Magarr does not know. Use the File Name Tokens.');return {path:'D:\\Library\\'+(input.template||'standard')+(input.issueId?' for '+input.issueId:''),tokens:[{token:'{Magazine}',example:'The Example Magazine'},{token:'{Year}',example:'2026'}]};}
    if(route==='issues')return {items:[{id:'issue-1',document:{coverLabel:'November 2026'}}]};
    if(route==='library/rename/preview')return {items:[],total:0,truncated:false,namingPattern:'x'};
    throw Error('unexpected '+route);
  };
  const panel=await renderMediaManagement(host,api);await tick();await tick();
  const controls=panel.all().filter(node=>['input','select'].includes(node.tagName));
  const find=label=>controls.find(node=>labelOf(node)===label)||assert.fail('no control '+label);
  return {panel,calls,controls,find,form:panel.all().find(node=>node.tagName==='form'),status:()=>panel.all().filter(node=>node.attributes.role==='status').at(-1).textContent};
}

test('every option on the Media Management page either works or is switched off and says "Not used"',async()=>{
  const {panel,controls}=await render();
  const working=[],unused=[];
  for(const control of controls){
    const row=rowOf(control),help=row?.children.find(node=>node.tagName==='p')?.textContent||'';
    if(/^Not used: /.test(help)){assert.equal(control.disabled,true,labelOf(control));unused.push(labelOf(control));}
    else{assert.equal(control.disabled,false,labelOf(control));working.push(labelOf(control));}
    // One short line of help per field.
    assert.ok(help.length<=160,labelOf(control)+': '+help);
    assert.doesNotMatch(help,/\n/);
  }
  assert.deepEqual(unused,['Issue Title Required','Skip Free Space Check When Grabbing','Use Hardlinks instead of Copy','Import Using Script','User Rejected Extensions','Pack Upgrade','Download Propers and Repacks','Analyse document files','Rescan Magazine Folder after Refresh']);
  assert.deepEqual(working,['Standard Issue Format','Example issue','Download folder','Library root folder','Create Empty Magazine Folders','Delete Empty Folders','Skip Free Space Check','Minimum free space (MB)','Import Extra Files','Extra file extensions','Write magazine JSON and OPF sidecars','Unmonitor Deleted Issues','Change File Date','Recycling Bin','Recycling Bin Cleanup']);
  assert.deepEqual(panel.all().filter(node=>node.tagName==='legend').map(node=>node.textContent),['Issue Naming','Folders','Importing','File Management']);
  // A folder is chosen with the folder window.
  for(const label of ['Download folder','Library root folder','Recycling Bin'])assert.ok(rowOf(controls.find(node=>labelOf(node)===label)).all().some(node=>node.tagName==='button'&&/Browse/.test(node.textContent)),label);
  const source=await readFile(new URL('../web/media-management.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/Restart Magarr to apply|\{Publication\}/);
});

test('the naming format has token buttons and an example that follows what is typed',async()=>{
  const {panel,calls,find,status}=await render();
  const format=find('Standard Issue Format'),example=()=>panel.all().find(node=>node.attributes.role==='status'&&/^(Example|The naming)/.test(node.textContent))?.textContent;
  assert.equal(example(),'Example: D:\\Library\\standard');
  assert.deepEqual(calls.find(call=>call[0]==='naming-preview')[2],{template:null});
  const tokens=panel.all().filter(node=>node.tagName==='button'&&/^\{.*\}$/.test(node.textContent));
  assert.deepEqual(tokens.map(node=>node.textContent),['{Magazine}','{Year}']);
  format.value='/';format.selectionStart=format.selectionEnd=0;tokens[0].onclick();await tick();
  format.selectionStart=format.selectionEnd=format.value.length;tokens[1].onclick();await tick();await tick();
  assert.equal(format.value,'{Magazine}/{Year}');
  assert.equal(example(),'Example: D:\\Library\\{Magazine}/{Year}');
  // A real issue can be the example, and a format that cannot be used says why.
  const issue=find('Example issue');assert.deepEqual(issue.children.map(option=>option.textContent),['Sample issue','November 2026']);
  issue.value='issue-1';issue.onchange();await tick();await tick();
  assert.equal(example(),'Example: D:\\Library\\{Magazine}/{Year} for issue-1');
  format.value='{Title}';issue.onchange();await tick();await tick();
  assert.match(example(),/token Magarr does not know/);
  assert.equal(status(),'');
});

test('saving sends the working options, keeps what the page does not show, and says so at once',async()=>{
  const {calls,find,form,status}=await render();
  find('Delete Empty Folders').checked=true;find('Unmonitor Deleted Issues').checked=true;find('Change File Date').value='utcCoverDate';
  find('Recycling Bin').value=' E:\\Recycle ';find('Recycling Bin Cleanup').value='30';find('Minimum free space (MB)').value='2048';find('Standard Issue Format').value=' {Magazine}/{Issue} ';
  find('Extra file extensions').value='.NFO, jpg';find('Import Extra Files').checked=true;
  const saving=form.onsubmit({preventDefault(){}});
  assert.equal(status(),'Saving…');
  await saving;
  assert.equal(status(),'Saved.');
  const sent=calls.find(call=>call[0]==='ui-settings'&&call[1]==='PUT')[2];
  assert.equal(sent.kind,'settings');assert.equal(sent.expectedRevision,'r1');
  assert.deepEqual(sent.document,{downloadRoot:'D:\\Downloads',libraryRoot:'D:\\Library',port:8786,libraryWatch:{watchLibrary:false,rescan:'afterManual'},minimumFreeSpaceMiB:2048,metadataSidecars:false,extraFiles:{enabled:true,extensions:['nfo','jpg']},namingTemplate:'{Magazine}/{Issue}',
    mediaManagement:{issueTitleRequired:'never',createEmptyMagazineFolders:false,deleteEmptyFolders:true,skipFreeSpaceCheckWhenImporting:false,copyUsingHardlinks:false,autoUnmonitorPreviouslyDownloadedIssues:true,fileDate:'utcCoverDate',recycleBin:'E:\\Recycle',recycleBinCleanupDays:30}});
  // A second save uses the new revision; a changed folder asks for a restart.
  find('Library root folder').value='E:\\Magazines';
  await form.onsubmit({preventDefault(){}});
  assert.equal(calls.filter(call=>call[1]==='PUT')[1][2].expectedRevision,'r2');
  assert.equal(status(),'Saved. Restart Magarr to use the new folders.');
});

test('a wrong number is refused on the page and a refused save shows its reason',async()=>{
  const {calls,find,form,status}=await render({failSave:'Choose a recycling bin folder with a full path, outside the root folders and the download folder.'});
  find('Recycling Bin Cleanup').value='-3';
  await form.onsubmit({preventDefault(){}});
  assert.equal(status(),'Enter the days to keep recycled files, from 0 to 3650.');
  find('Recycling Bin Cleanup').value='7';find('Minimum free space (MB)').value='1.5';
  await form.onsubmit({preventDefault(){}});
  assert.match(status(),/minimum free space/);
  assert.equal(calls.some(call=>call[1]==='PUT'),false);
  find('Minimum free space (MB)').value='1024';
  await form.onsubmit({preventDefault(){}});
  assert.match(status(),/Choose a recycling bin folder/);
});
