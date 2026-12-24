import test from 'node:test';
import assert from 'node:assert/strict';
import {MetadataStore} from '../src/metadata-store.mjs';
import {TagStore} from '../src/tags.mjs';
import {tagUsage,refuseRemovingUsedTags} from '../src/tag-usage.mjs';
import {createApi} from '../src/api.mjs';
import {renderTagSettings,tagLinks} from '../web/tag-settings.js';

class Node{constructor(tag){this.tagName=tag;this.children=[];this.parent=null;this.text='';this._value=null;}get isConnected(){return this.root||!!this.parent?.isConnected;}get value(){return this._value??'';}set value(v){this._value=String(v);}get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}set textContent(t){this.text=String(t);this.children=[];}append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}replaceChildren(...nodes){for(const n of this.children)n.parent=null;this.children=[];this.text='';this.append(...nodes);}setAttribute(k,v){(this.attributes??={})[k]=v;}remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}}
const all=n=>[n,...n.children.flatMap(all)];

function fixture(){
 const metadata=new MetadataStore(':memory:');
 metadata.insertBatch([{kind:'publication',id:'pub-a',document:{title:'Alpha Monthly'}},{kind:'publication',id:'pub-b',document:{title:'Beta Weekly'}}],{provider:'test',record:'fixture',retrievedAt:new Date().toISOString()});
 const tags=new TagStore(metadata);
 tags.save({expectedRevision:0,items:[{id:'tag-news',label:'News',publicationIds:['pub-a','pub-b']},{id:'tag-clients',label:'Seedbox',publicationIds:[]},{id:'tag-spare',label:'Spare',publicationIds:[]},{id:'tag-old',label:'Old',publicationIds:[]}]});
 const stores={delayProfiles:{settings:()=>({items:[{profileId:'p',tagIds:['tag-news']},{profileId:'q',tagIds:['tag-news','tag-news']}]})},connect:{status:()=>({items:[{id:'a',tagIds:['tag-news']}]})},downloadClients:{status:()=>({items:[{id:'c',tagIds:['tag-clients']},{id:'d'}]})},sourcePolicy:{settings:()=>{throw Error('unavailable');}}};
 return {metadata,tags,stores};
}

test('each tag is counted where it is used, and a tag a setting uses cannot be deleted',async()=>{
 const {metadata,tags,stores}=fixture();
 try{
  assert.deepEqual(tagUsage(tags,stores),[
   {id:'tag-news',label:'News',publications:2,delayProfiles:2,connections:1,downloadClients:0,indexers:0,inUse:true},
   {id:'tag-clients',label:'Seedbox',publications:0,delayProfiles:0,connections:0,downloadClients:1,indexers:0,inUse:true},
   {id:'tag-spare',label:'Spare',publications:0,delayProfiles:0,connections:0,downloadClients:0,indexers:0,inUse:false},
   {id:'tag-old',label:'Old',publications:0,delayProfiles:0,connections:0,downloadClients:0,indexers:0,inUse:false}]);
  assert.deepEqual(tagUsage(tags).map(row=>row.inUse),[true,false,false,false]);
  const items=tags.get().items;
  assert.throws(()=>refuseRemovingUsedTags(tags,stores,{items:items.filter(tag=>tag.id!=='tag-clients')}),{status:409,code:'tag_in_use'});
  assert.throws(()=>refuseRemovingUsedTags(tags,stores,{items:[]}),{status:409,code:'tag_in_use'});
  refuseRemovingUsedTags(tags,stores,{items:items.filter(tag=>tag.id!=='tag-spare')});refuseRemovingUsedTags(tags,stores,{items});refuseRemovingUsedTags(tags,stores,null);refuseRemovingUsedTags(tags,stores,{items:'x'});
  // A tag only magazines carry may go: its links are part of the tag itself.
  refuseRemovingUsedTags(tags,{},{items:[]});
  const token='tag-usage-token-'.repeat(3),server=createApi({token,metadata,connect:stores.connect,downloadClients:stores.downloadClients,delayProfiles:stores.delayProfiles});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/',headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  try{
   assert.equal((await fetch(base+'tags/usage')).status,401);
   const usage=await (await fetch(base+'tags/usage',{headers})).json();assert.deepEqual(usage.items.map(row=>[row.label,row.inUse]),[['News',true],['Seedbox',true],['Spare',false],['Old',false]]);
   const refused=await fetch(base+'tags',{method:'PUT',headers,body:JSON.stringify({expectedRevision:1,items:items.filter(tag=>tag.id!=='tag-news')})});assert.equal(refused.status,409);assert.deepEqual(await refused.json(),{error:'tag_in_use'});assert.equal(tags.get().items.length,4);
   const removed=await fetch(base+'tags',{method:'PUT',headers,body:JSON.stringify({expectedRevision:1,items:items.filter(tag=>tag.id!=='tag-old')})});assert.equal(removed.status,200);assert.deepEqual(tags.get().items.map(tag=>tag.id),['tag-news','tag-clients','tag-spare']);
  }finally{await new Promise(resolve=>server.close(resolve));}
 }finally{metadata.close();}
});

test('the Tags page shows a card for each tag with its links, and deletes only what is free',async()=>{
 assert.deepEqual(tagLinks({publications:1,connections:2}),['1 magazine','2 connections']);assert.deepEqual(tagLinks({publications:0}),['No links']);assert.deepEqual(tagLinks(undefined),['No links']);
 const before=globalThis.document,body=new Node('body');globalThis.document={createElement:tag=>new Node(tag),body};
 const {metadata,tags,stores}=fixture();
 try{
  const host=new Node('main');host.root=true;const puts=[],asked=[];let answer=true,changed=0;
  const api=async(route,options)=>{if(options){const input=JSON.parse(options.body);puts.push(input);refuseRemovingUsedTags(tags,stores,input);return tags.save(input);}return route==='tags'?tags.get():route==='tags/usage'?{items:tagUsage(tags,stores)}:{items:metadata.list('publication')};};
  await renderTagSettings(host,api,{confirm:async question=>{asked.push(question);return answer;},onChanged:()=>{changed++;}});
  const cards=()=>all(host).filter(n=>n.className==='settings-card').map(card=>[card.children[0].text,...all(card).filter(n=>n.className==='pill').map(n=>n.text)]);
  assert.deepEqual(cards(),[['News','2 magazines','2 delay profiles','1 connection'],['Seedbox','1 download client'],['Spare','No links'],['Old','No links']]);
  assert.equal(all(host).some(n=>/organize magazines/.test(n.text)),false);
  const open=label=>{all(host).find(n=>n.attributes?.['aria-label']==='Edit tag '+label).onclick();return all(body).find(n=>n.tagName==='dialog');},button=(dialog,text)=>all(dialog).find(n=>n.tagName==='button'&&n.text===text);
  // In use by a setting: Delete is there but cannot be pressed, and says why.
  let dialog=open('Seedbox');assert.equal(button(dialog,'Delete').disabled,true);assert.equal(button(dialog,'Delete').title,'Cannot delete a tag that is in use');assert.ok(all(dialog).some(n=>n.text==='Used by 1 download client.'));button(dialog,'Cancel').onclick();assert.equal(all(body).some(n=>n.tagName==='dialog'),false);
  // Rename and tick a magazine.
  dialog=open('Spare');assert.equal(button(dialog,'Delete').disabled,false);
  const fields=all(dialog).filter(n=>n.tagName==='label');assert.deepEqual(fields.map(n=>n.text),['Label','Alpha Monthly','Beta Weekly']);
  fields[0].children[0].value='Science';fields[2].children[0].checked=true;await all(dialog).find(n=>n.tagName==='form').onsubmit({preventDefault(){}});
  assert.deepEqual(puts.at(-1).items.map(tag=>tag.id),['tag-news','tag-clients','tag-spare','tag-old']);assert.deepEqual(tags.get().items.find(tag=>tag.id==='tag-spare'),{id:'tag-spare',label:'Science',publicationIds:['pub-b']});
  assert.equal(all(body).some(n=>n.tagName==='dialog'),false);assert.equal(changed,1);assert.deepEqual(cards()[2],['Science','1 magazine']);
  // A refused name stays in the window with the reason.
  dialog=open('Old');all(dialog).find(n=>n.tagName==='label').children[0].value='news';await all(dialog).find(n=>n.tagName==='form').onsubmit({preventDefault(){}});
  assert.equal(all(dialog).find(n=>n.className==='form-status').textContent,'Tag name already exists');assert.ok(all(body).includes(dialog));button(dialog,'Cancel').onclick();
  // Delete Unused Tags names what goes and asks first.
  const clear=()=>all(host).find(n=>n.tagName==='button'&&n.text==='Delete Unused Tags');
  assert.equal(clear().title,'Delete the 1 tag with no links');answer=false;const count=puts.length;await clear().onclick();assert.equal(puts.length,count);assert.deepEqual(asked.at(-1),{title:'Delete Unused Tags',message:'Delete “Old”?'});
  answer=true;await clear().onclick();assert.deepEqual(tags.get().items.map(tag=>tag.label),['News','Seedbox','Science']);assert.equal(clear(),undefined);
  // Deleting a tag magazines carry says how many lose it.
  dialog=open('Science');await button(dialog,'Delete').onclick();assert.deepEqual(asked.at(-1),{title:'Delete Tag',message:'Are you sure you want to delete the tag “Science”? It is removed from 1 magazine.'});assert.deepEqual(tags.get().items.map(tag=>tag.label),['News','Seedbox']);
  // Adding one.
  all(host).find(n=>n.attributes?.['aria-label']==='Add tag').onclick();dialog=all(body).find(n=>n.tagName==='dialog');assert.equal(all(dialog).find(n=>n.tagName==='h2').text,'Add Tag');assert.equal(button(dialog,'Delete'),undefined);
  all(dialog).find(n=>n.tagName==='label').children[0].value='Comics';await all(dialog).find(n=>n.tagName==='form').onsubmit({preventDefault(){}});assert.deepEqual(cards().at(-1),['Comics','No links']);assert.match(puts.at(-1).items.at(-1).id,/^tag-[0-9a-f-]{36}$/);
 }finally{globalThis.document=before;metadata.close();}
});
