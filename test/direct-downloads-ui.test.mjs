import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal DOM: enough for the direct download view to build and update its table.
function fakeDocument(){
 const node=tag=>({tag,children:[],textContent:'',attributes:{},isConnected:true,append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},setAttribute(name,value){this.attributes[name]=value;}});
 return {createElement:node,querySelector:()=>null};
}
const text=node=>[node.textContent,...node.children.map(text)].join(' ');
const find=(node,match)=>match(node)?node:node.children.map(child=>find(child,match)).find(Boolean);
const json=value=>({ok:true,status:200,json:async()=>value});

test('direct queue shows the failure reason, preselects the queued issue and updates progress in place',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const previous={document:globalThis.document,fetch:globalThis.fetch};
 const job=(extra={})=>({id:'direct-00000000-0000-4000-8000-000000000001',title:'Fixture 001.pdf',provider:'https',state:'downloading',receivedBytes:1048576,totalBytes:4194304,canResume:false,issueId:null,...extra});
 let items=[job(),job({id:'direct-00000000-0000-4000-8000-000000000002',title:'Login.pdf',state:'failed',workerError:'host_returned_web_page',receivedBytes:40,totalBytes:null}),job({id:'direct-00000000-0000-4000-8000-000000000003',title:'Ready.pdf',state:'awaiting-review',receivedBytes:4194304,issueId:'issue-2'})],statusCalls=0;
 globalThis.document=fakeDocument();
 globalThis.fetch=async url=>{
  if(url.endsWith('/api/v1/direct-downloads')){statusCalls++;return json({settings:{revision:1,enabled:true,maxFileMiB:512,minimumFreeSpaceMiB:1024,pixeldrainKeyConfigured:false},proxyMode:'pinned',items:structuredClone(items)});}
  if(url.endsWith('/api/v1/direct-feeds'))return json({revision:0,items:[]});
  if(url.endsWith('/api/v1/issues'))return json({items:[{id:'issue-1',document:{coverLabel:'One'}},{id:'issue-2',document:{coverLabel:'Two'}}]});
  return json({items:[]});
 };
 try{
  const {renderDirectDownloads,directReason}=await import('../web/direct-downloads.js');const root=globalThis.document.createElement('main');
  await renderDirectDownloads(root,'');
  assert.match(text(root),/Failed The host sent a web page \(login, quota or error page\) instead of the file\./);
  assert.match(text(root),/1\.0 MiB \/ 4\.0 MiB \(25%\)/);
  const select=find(root,node=>node.tag==='select');assert.equal(select.value,'issue-2');
  // The owner picks another issue while the first job is still downloading.
  select.value='issue-1';const before=statusCalls;items[0].receivedBytes=3145728;
  t.mock.timers.tick(2000);for(let turn=0;turn<20;turn++)await Promise.resolve();
  assert.equal(statusCalls,before+1);assert.match(text(root),/3\.0 MiB \/ 4\.0 MiB \(75%\)/);
  assert.equal(find(root,node=>node.tag==='select'),select);assert.equal(select.value,'issue-1');
  // Leaving the view stops the polling.
  for(const node of root.children)node.isConnected=false;const idle=statusCalls;t.mock.timers.tick(2000);for(let turn=0;turn<20;turn++)await Promise.resolve();assert.equal(statusCalls,idle);
  assert.equal(directReason('some_new_code'),'some new code');
 }finally{globalThis.document=previous.document;globalThis.fetch=previous.fetch;}
});

test('a failed feed preview tells the owner why instead of reporting success',async()=>{
 const previous={document:globalThis.document,fetch:globalThis.fetch};const feed={id:'publisher',name:'Publisher',enabled:false,autoQueue:false,intervalMinutes:360,endpointHost:'feeds.fixture.example',status:'not-checked',error:null,preview:[]};
 globalThis.document=fakeDocument();
 globalThis.fetch=async(url,options={})=>options.method==='POST'?json({revision:1,items:[{...feed,status:'failed',error:'direct_feed_not_json'}]}):json({revision:1,items:[feed]});
 try{
  const {renderDirectFeeds}=await import('../web/direct-feeds.js');const root=globalThis.document.createElement('main');await renderDirectFeeds(root,'');
  const preview=find(root,node=>node.tag==='button'&&node.textContent==='Preview latest files');await preview.onclick();
  const notice=find(root,node=>node.attributes.role==='status');assert.equal(notice.textContent,'Feed check failed: the address did not return JSON, RSS or Atom (a web page or error page came back)');
  assert.match(text(root),/feeds\.fixture\.example — the address did not return JSON/);
 }finally{globalThis.document=previous.document;globalThis.fetch=previous.fetch;}
});

test('a fresh install says what direct downloads do, how to turn them on, and what is wrong with a link',async()=>{
 const previous={document:globalThis.document,fetch:globalThis.fetch};const sent=[];let enabled=false;
 globalThis.document=fakeDocument();
 globalThis.fetch=async(url,options={})=>{
  if(url.endsWith('/api/v1/direct-downloads/settings')){const body=JSON.parse(options.body);sent.push(body);enabled=body.enabled;}
  if(url.endsWith('/api/v1/direct-downloads/queue')){sent.push(JSON.parse(options.body));return {ok:false,status:400,json:async()=>({error:'direct_downloads_disabled'})};}
  if(url.includes('/api/v1/direct-downloads'))return json({settings:{revision:0,enabled,maxFileMiB:512,minimumFreeSpaceMiB:1024,pixeldrainKeyConfigured:false},proxyMode:'pinned',items:[]});
  if(url.endsWith('/api/v1/direct-feeds'))return json({revision:0,items:[]});
  return json({items:[]});
 };
 try{
  const {renderDirectDownloads,directReason,linkProblem,filenameFromLink}=await import('../web/direct-downloads.js');const root=globalThis.document.createElement('main');
  await renderDirectDownloads(root,'');
  const notice=find(root,node=>node.attributes.role==='status'),button=label=>find(root,node=>node.tag==='button'&&text(node).trim()===label),inputs=type=>{const found=[];const walk=node=>{if(node.tag==='input'&&node.type===type)found.push(node);node.children.forEach(walk);};walk(root);return found;};
  assert.match(text(root),/Direct downloads are off\. When on, Magarr downloads a magazine file from a link you paste here/);
  assert.match(text(root),/No direct downloads yet\. Paste a link under Add direct download/);assert.match(text(root),/No feeds yet\./);
  assert.equal(find(root,node=>node.tag==='table'),undefined);assert.equal(button('No Changes').disabled,true);
  // Every refusal is a sentence that says what to do; nothing reaches the server until the link is usable.
  await button('Add to queue').onclick();assert.equal(notice.textContent,'Paste the link to the file first.');
  const [link]=inputs('url'),[saveAs]=inputs('text');
  link.value='http://files.fixture.example/Issue.pdf';await button('Add to queue').onclick();assert.match(notice.textContent,/must start with https:\/\//);
  link.value='https://files.fixture.example/Issue%2001.pdf';link.onchange();assert.equal(saveAs.value,'Issue 01.pdf');
  await button('Add to queue').onclick();assert.equal(notice.textContent,'Tick "Download this file for review" first.');assert.equal(sent.length,0);
  for(const box of inputs('checkbox'))if(box.id!=='direct-enabled')box.checked=true;
  await button('Add to queue').onclick();assert.match(notice.textContent,/Direct downloads are turned off\. Tick "Enable direct downloads" under Settings on this page and select Save Changes\./);assert.equal(sent.length,1);
  // One click turns the feature on and the explanation goes away.
  await button('Turn on direct downloads').onclick();assert.equal(sent[1].enabled,true);assert.equal(notice.textContent,'Settings saved. Direct downloads are on.');assert.equal(find(root,node=>node.className==='alert info direct-intro').hidden,true);
  assert.equal(linkProblem('https://files.fixture.example/a','','x'),'Enter the name to save the file as, ending in .pdf, .epub, .cbz or .cbr.');assert.equal(linkProblem('https://files.fixture.example/a.pdf','a.pdf',true),'');
  assert.equal(filenameFromLink('https://files.fixture.example/download?id=4'),'');assert.equal(filenameFromLink('not a link'),'');
  // Every reason the server can give for the cases a new user meets is a sentence, not a code.
  for(const code of ['direct_size_limit','insufficient_download_space','host_returned_web_page','invalid_download_url','mega_public_file_link_required','pixeldrain_single_file_required','invalid_direct_settings','direct_import_review_required','download_tls_failed','pdf_inspection_executable_is_not_configured'])assert.match(directReason(code),/^[A-Z].*\.$/,code);
  assert.match(directReason('direct_size_limit'),/Raise "Maximum file size"/);assert.match(directReason('insufficient_download_space'),/Free some space/);
 }finally{globalThis.document=previous.document;globalThis.fetch=previous.fetch;}
});
