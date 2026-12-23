import test from 'node:test';
import assert from 'node:assert/strict';

// web/app.js renders each view into a DocumentFragment: the root handed to the view is never
// "connected", its children are once the fragment has been moved into the page.
function fakeDocument(){
 const node=tag=>({tag,children:[],textContent:'',attributes:{},isConnected:true,append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},setAttribute(name,value){this.attributes[name]=value;}});
 return {createElement:node,querySelector:()=>null};
}
const text=node=>[node.textContent,...node.children.map(text)].join(' ');
const find=(node,match)=>match(node)?node:node.children.map(child=>find(child,match)).find(Boolean);
const json=value=>({ok:true,status:200,json:async()=>value});
const settle=async()=>{for(let turn=0;turn<20;turn++)await Promise.resolve();};

test('progress keeps updating when the view was rendered into a fragment, and stops after leaving',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const previous={document:globalThis.document,fetch:globalThis.fetch};
 const items=[{id:'direct-00000000-0000-4000-8000-000000000001',title:'Fixture.pdf',provider:'https',state:'downloading',receivedBytes:1048576,totalBytes:4194304,canResume:false,issueId:null}];let calls=0;
 globalThis.document=fakeDocument();
 globalThis.fetch=async url=>{
  if(url.endsWith('/api/v1/direct-downloads')){calls++;return json({settings:{revision:1,enabled:true,maxFileMiB:512,minimumFreeSpaceMiB:1024,pixeldrainKeyConfigured:false},proxyMode:'pinned',items:structuredClone(items)});}
  if(url.endsWith('/api/v1/direct-feeds'))return json({revision:0,items:[]});
  return json({items:[]});
 };
 try{
  const {renderDirectDownloads}=await import('../web/direct-downloads.js');const root=globalThis.document.createElement('fragment');root.isConnected=false;
  await renderDirectDownloads(root,'');
  items[0].receivedBytes=3145728;const before=calls;t.mock.timers.tick(2000);await settle();
  assert.equal(calls,before+1);assert.match(text(root),/3\.0 MiB \/ 4\.0 MiB \(75%\)/);
  find(root,node=>node.tag==='table').isConnected=false;
  for(const node of root.children)node.isConnected=false;
  t.mock.timers.tick(2000);await settle();const idle=calls;t.mock.timers.tick(2000);await settle();assert.equal(calls,idle);
 }finally{globalThis.document=previous.document;globalThis.fetch=previous.fetch;}
});

test('a feed can be added from a plain HTTP LAN address where crypto.randomUUID does not exist',async()=>{
 const previous={document:globalThis.document,fetch:globalThis.fetch};let saved;
 globalThis.document=fakeDocument();
 globalThis.fetch=async(url,options={})=>{if(options.method==='PUT')saved=JSON.parse(options.body);return json({revision:0,items:[]});};
 Object.defineProperty(globalThis.crypto,'randomUUID',{value:undefined,configurable:true});
 try{
  const {renderDirectFeeds}=await import('../web/direct-feeds.js');const root=globalThis.document.createElement('main');await renderDirectFeeds(root,'');
  await find(root,node=>node.tag==='button'&&node.textContent==='Add disabled feed').onclick();
  assert.equal(find(root,node=>node.attributes.role==='status').textContent,'Saved.');
  assert.match(saved.items[0].id,/^[a-zA-Z0-9-]{1,64}$/);
 }finally{delete globalThis.crypto.randomUUID;globalThis.document=previous.document;globalThis.fetch=previous.fetch;}
});
