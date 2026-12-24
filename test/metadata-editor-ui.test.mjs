import test from 'node:test';import assert from 'node:assert/strict';
// The Metadata page: times in the format chosen under Settings → UI, and no explanation paragraphs.
class Node{constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.parentNode=null;this._text='';this.attributes={};this._value='';}
 get value(){return this.tagName==='SELECT'?(this.children.find(n=>n.selected)||this.children[0])?._value||'':this._value;}set value(v){this._value=v;}
 get textContent(){return this._text+this.children.map(n=>n.textContent).join('');}set textContent(v){this._text=String(v);this.children=[];}
 append(...items){for(const n of items){const node=typeof n==='string'?Object.assign(new Node('#text'),{_text:n}):n;node.parentNode=this;this.children.push(node);}}
 replaceChildren(...items){this.children=[];this._text='';this.append(...items);}setAttribute(k,v){this.attributes[k]=v;}addEventListener(){}}
const all=n=>[n,...n.children.flatMap(all)];
const record={kind:'issue',id:'i1',revision:3,historyTruncated:false,fields:[{key:'coverLabel',base:'June 2026',value:'June 2026',locked:false,provenance:{base:{provider:'Publisher',record:'https://example.test/june',retrievedAt:'2026-12-24T20:52:08.087Z'}}},{key:'kind',base:'regular',value:'regular',locked:true,provenance:{}}],history:[{revision:3,action:'edit',createdAt:'2026-12-24T20:52:08.087Z',provenance:{provider:'user',record:'manual'}},{revision:2,action:'import',createdAt:'not a time',provenance:{provider:'user',record:'manual'}}]};
test('the Metadata page shows times in the chosen format and no explanation paragraphs',async()=>{
 const beforeDocument=globalThis.document,beforeFetch=globalThis.fetch,root=new Node('div');
 globalThis.document={createElement:tag=>new Node(tag),createTextNode:text=>Object.assign(new Node('#text'),{_text:text}),querySelector:()=>null};
 globalThis.fetch=async url=>({ok:true,status:200,headers:{get:()=>'application/json'},json:async()=>String(url).includes('inspect')?record:{items:[{id:'i1',document:{coverLabel:'June 2026'}}]}});
 try{
  const {renderMetadataEditor}=await import('../web/metadata-editor.js');
  await renderMetadataEditor(root,'',()=>{},{kind:'issue',id:'i1'},{formatTime:value=>'24 Dec 2026 22:52'});
  const text=root.textContent;
  assert.doesNotMatch(text,/2026-12-24T20:52:08\.087Z/);assert.match(text,/Publisher · https:\/\/example\.test\/june · 24 Dec 2026 22:52/);assert.match(text,/Revision 3 · edit · 24 Dec 2026 22:52 · user/);assert.match(text,/Revision 2 · import · not a time/);
  assert.doesNotMatch(text,/A checked lock preserves|Unchecking restores|Compare source values, lock local corrections/);
  const lock=all(root).find(n=>n.tagName==='LABEL'&&n.textContent==='Lock Cover label');assert.equal(lock.title,'Keep this value when the source is refreshed');
  const plain=new Node('div');await renderMetadataEditor(plain,'',()=>{},{kind:'issue',id:'i1'});assert.match(plain.textContent,/2026-12-24T20:52:08\.087Z/,'without a formatter the value is shown as it is');
  const broken=new Node('div');await renderMetadataEditor(broken,'',()=>{},{kind:'issue',id:'i1'},{formatTime:()=>{throw Error('bad');}});assert.match(broken.textContent,/2026-12-24T20:52:08\.087Z/);
 }finally{globalThis.document=beforeDocument;globalThis.fetch=beforeFetch;}
});
