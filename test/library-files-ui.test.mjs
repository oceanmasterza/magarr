import test from 'node:test';
import assert from 'node:assert/strict';
import {fileDeleteButton,deleteQuestion,deleteResultText,openRenamePreview} from '../web/library-files.js';
import {renderIssueActions} from '../web/issue-actions.js';

class Node{
  constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.text='';this.value='';this.checked=false;this.disabled=false;this.open=false;}
  get textContent(){return this.text+this.children.map(child=>child.textContent).join('');}
  set textContent(value){this.text=String(value);this.children=[];}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
  replaceChildren(...nodes){this.text='';this.children=[];this.append(...nodes);}
  setAttribute(name,value){this.attributes[name]=String(value);}
  showModal(){this.open=true;}
  close(){this.open=false;this.onclose?.();}
  remove(){this.parent.children=this.parent.children.filter(node=>node!==this);}
  all(){return this.children.flatMap(node=>[node,...node.all()]);}
}
const page=()=>({body:new Node('body'),createElement:tag=>new Node(tag)});
const record={id:'job-1',import:{destination:'D:\\Library\\Example\\Example - November 2026 - 0123456789ab.pdf',format:'pdf',size:1048576,sha256:'hash'}};

test('the delete question says where the file goes, and the answer says what happened',()=>{
  assert.equal(deleteQuestion('D:\\a.pdf',{recycleBin:false}),"Are you sure you want to delete 'D:\\a.pdf'? This cannot be undone. The download is not touched.");
  assert.equal(deleteQuestion('D:\\a.pdf',{recycleBin:true}),"Are you sure you want to delete 'D:\\a.pdf'? It is moved to the recycling bin. The download is not touched.");
  assert.equal(deleteResultText({reason:'deleted',recycled:false,unmonitored:false}),'Deleted.');
  assert.equal(deleteResultText({reason:'deleted',recycled:true,unmonitored:true}),'Moved to the recycling bin. The issue is no longer monitored.');
  assert.equal(deleteResultText({reason:'missing',recycled:false,unmonitored:false}),'The file was no longer on disk.');
});

test('Delete file asks first, shows that it is working, and reports a refusal without losing the button',async()=>{
  const document=page(),calls=[],asked=[];let answer=false,fail=null,changed=0,hold=null;
  const api=async(route,options)=>{calls.push([route,JSON.parse(options.body)]);await hold;if(fail)throw Error(fail);return {jobId:'job-1',reason:'deleted',recycled:true,unmonitored:false};};
  const control=fileDeleteButton({document,api,record,options:Promise.resolve({recycleBin:true}),confirm:text=>{asked.push(text);return answer;},onDeleted:()=>{changed++;}});
  const [button,status]=control.children;
  assert.equal(button.textContent,'Delete file');
  await button.onclick();
  assert.match(asked[0],/recycling bin/);assert.equal(calls.length,0,'declined: nothing is sent');
  answer=true;fail='The library file is open in another program. Close it and try again.';
  await button.onclick();
  assert.deepEqual(calls[0],['library/files/delete',{jobId:'job-1',confirmed:true}]);
  assert.match(status.textContent,/open in another program/);assert.equal(button.disabled,false);
  fail=null;
  let release;hold=new Promise(resolve=>{release=resolve;});
  const running=button.onclick();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(button.disabled,true);assert.equal(status.textContent,' Deleting…');
  release();await running;
  assert.equal(status.textContent,' Moved to the recycling bin.');assert.equal(changed,1);assert.equal(button.disabled,true);
});

test('File details shows the delete control for a recorded library file only',async()=>{
  const document=page(),issue={id:'i',document:{coverLabel:'November 2026'}},made=[];
  const node=renderIssueActions({document,issue,files:[record,{import:{destination:'no record id'}}],fileControls:item=>{made.push(item.id);const control=new Node('p');control.textContent='control for '+item.id;return control;}});
  await node.children.find(child=>child.textContent==='File details').onclick();
  const dialog=document.body.children[0];
  assert.deepEqual(made,['job-1']);
  assert.match(dialog.textContent,/control for job-1/);
  assert.equal(dialog.children.filter(child=>child.tagName==='button').length,1,'Close stays the only button of the window itself');
});

test('Preview Rename lists existing and new paths, renames the ticked files and says what was not renamed',async()=>{
  const document=page(),calls=[];
  let items=[{jobId:'a',existingPath:'Example\\old a.pdf',newPath:'Example (2026)\\new a.pdf'},{jobId:'b',existingPath:'Example\\old b.pdf',newPath:'Example (2026)\\new b.pdf'},{jobId:'c',existingPath:'Example\\old c.pdf',newPath:null,blocked:'library_path_too_long'}];
  const api=async(route,options)=>{const body=JSON.parse(options.body);calls.push([route,body]);if(route==='library/rename/preview')return {items,total:items.length,truncated:false,namingPattern:'{Magazine} ({Year})/{Issue}'};items=items.filter(item=>item.jobId==='b');return {renamed:[{jobId:'a'}],skipped:[{jobId:'b',reason:'destination_conflict'}]};};
  let renamed=0;
  const dialog=await openRenamePreview({document,api,publicationId:'p',onRenamed:()=>{renamed++;}});
  assert.equal(dialog.open,true);
  assert.deepEqual(calls[0],['library/rename/preview',{publicationId:'p'}]);
  const status=dialog.all().find(node=>node.attributes.role==='status'),button=dialog.all().find(node=>node.tagName==='button'&&node.textContent==='Rename');
  assert.equal(status.textContent,'Naming pattern: {Magazine} ({Year})/{Issue}');
  assert.match(dialog.textContent,/Existing path.*New path/);
  assert.match(dialog.textContent,/Example\\old a\.pdf.*Example \(2026\)\\new a\.pdf/);
  const boxes=dialog.all().filter(node=>node.tagName==='input'&&node.value);
  assert.deepEqual(boxes.map(box=>[box.value,box.checked,box.disabled]),[['a',true,false],['b',true,false],['c',false,true]]);
  assert.equal(button.disabled,false);
  await button.onclick();
  assert.deepEqual(calls[1],['library/rename/apply',{jobIds:['a','b'],confirmed:true}]);
  assert.equal(status.textContent,'1 renamed, 1 not renamed (a different file already has the new name).');
  assert.equal(renamed,1);
  // Nothing ticked: nothing to send.
  const left=dialog.all().filter(node=>node.tagName==='input'&&node.value);left[0].checked=false;left[0].onchange();
  assert.equal(button.disabled,true);
  dialog.all().find(node=>node.tagName==='button'&&node.textContent==='Close').onclick();
  assert.equal(document.body.children.length,0);
  // Nothing to rename.
  items=[];
  const empty=await openRenamePreview({document,api});
  assert.equal(empty.all().find(node=>node.attributes.role==='status').textContent,'No files to rename.');
  assert.deepEqual(calls.at(-1),['library/rename/preview',{}]);
});

import {scanStatusText,proposalText,scanFollowUpText} from '../web/library-scan-text.js';
test('scan results are given in plain words',()=>{
  assert.equal(scanStatusText('untracked'),'Not in Magarr');
  assert.equal(scanStatusText('missing'),'Missing from disk');
  assert.equal(scanStatusText('outside-current-root'),'Outside the root folders');
  assert.equal(scanStatusText('something-new'),'Something new');
  assert.equal(proposalText({registered:true,reasons:['filename-date','pages']}),'Added to the library: date in the file name, page count');
  assert.equal(proposalText({registered:false,decision:'review',reasons:['filename-date','single-signal']}),'Needs review: date in the file name, only one thing matches');
  assert.equal(proposalText({registered:false,reasons:[]}),'Needs review');
  assert.equal(scanFollowUpText(undefined),'');
  assert.equal(scanFollowUpText({released:0,unmonitored:0,dated:0,foldersRemoved:0,foldersCreated:0}),'');
  assert.equal(scanFollowUpText({released:1,unmonitored:1,dated:0,foldersRemoved:2,foldersCreated:0}),'1 missing file removed from the library · 1 issue no longer monitored · 2 empty folders deleted');
});
