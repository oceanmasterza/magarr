import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderCustomFormats} from '../web/custom-formats.js';
import {renderQualityProfiles} from '../web/quality-profiles.js';
import {renderMetadataSettings} from '../web/metadata-settings.js';

class Node{constructor(tag){this.tagName=tag;this.children=[];this.parent=null;this.text='';this._value=null;this.className='';}get value(){return this._value??(this.tagName==='select'?(this.children.find(n=>n.selected)||this.children[0])?.value:'')??'';}set value(v){this._value=String(v);}get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}set textContent(t){this.text=String(t);this.children=[];}append(...nodes){for(const n of nodes){if(typeof n==='string')continue;n.parent=this;this.children.push(n);}}prepend(...nodes){for(const n of nodes)n.parent=this;this.children.unshift(...nodes);}replaceChildren(...nodes){for(const n of this.children)n.parent=null;this.children=[];this.text='';this.append(...nodes);}setAttribute(k,v){(this.attributes??={})[k]=v;}addEventListener(){}querySelector(){return null;}remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}}
const all=n=>[n,...n.children.flatMap(all)];
const cards=host=>all(host).filter(n=>n.className==='settings-card').map(card=>[card.children[0].text,...all(card).filter(n=>String(n.className).startsWith('pill')).map(n=>n.text)]);
const page=async run=>{const before=globalThis.document,body=new Node('body');globalThis.document={createElement:tag=>new Node(tag),body};try{const host=new Node('main');await run(host,body);}finally{globalThis.document=before;}};

test('the six list tabs all use the card layout and none opens with a sentence about the concept',()=>{
 for(const [file,intro] of [['connect-settings.js',/Connections send Magarr events/],['tag-settings.js',/Tags organize/],['custom-formats.js',/Named rules add or subtract/],['quality-profiles.js',/Profiles decide which/],['metadata-settings.js',/Metadata consumers write/],['import-list-settings.js',/HTTPS feeds support/]]){
  const source=readFileSync(new URL('../web/'+file,import.meta.url),'utf8');
  assert.ok(/cardGrid\(|settings-cards/.test(source),file+' does not use the card grid');assert.ok(/settingsCard\(|settings-card/.test(source),file);assert.doesNotMatch(source,intro,file+' still opens with an explanation');assert.doesNotMatch(source,/className='grid'|'grid'\)/,file+' still uses the old grid');
 }
});

test('custom formats are cards; one is edited in a window and deleted only after a question',async()=>{
 await page(async(host,body)=>{
  const puts=[],asked=[];let answer=false,items=[{id:'fmt-1',name:'True PDF',mode:'all',conditions:[{type:'title',value:'truepdf',negate:false},{type:'format',value:'pdf',negate:false}]},{id:'fmt-2',name:'Scans',mode:'any',conditions:[{type:'title',value:'scan',negate:false}]}];
  await renderCustomFormats(host,async(route,options)=>{if(!options)return {revision:4,items};const input=JSON.parse(options.body);puts.push(input);items=input.items;return {revision:input.expectedRevision+1,items};},{confirm:async question=>{asked.push(question);return answer;}});
  assert.deepEqual(cards(host),[['True PDF','2 conditions','All'],['Scans','1 condition','Any']]);
  assert.equal(all(host).filter(n=>n.className==='settings-card settings-card-add').length,1);assert.equal(all(host).filter(n=>n.tagName==='p'&&n.text).length,0);
  all(host).find(n=>n.attributes?.['aria-label']==='Edit custom format Scans').onclick();
  const dialog=all(body).find(n=>n.tagName==='dialog');assert.equal(dialog.className,'modal custom-format-dialog');assert.equal(all(dialog).find(n=>n.tagName==='h2').text,'Edit Custom Format - Scans');
  const footer=all(dialog).find(n=>n.className==='modal-footer').children;assert.deepEqual(footer.map(n=>n.text),['Delete','Cancel','Save']);
  await footer[0].onclick();assert.equal(puts.length,0);assert.deepEqual(asked,[{title:'Delete Custom Format',message:'Are you sure you want to delete the custom format “Scans”?'}]);
  answer=true;await footer[0].onclick();assert.deepEqual(puts[0].items.map(item=>item.id),['fmt-1']);assert.equal(puts[0].expectedRevision,4);assert.deepEqual(cards(host),[['True PDF','2 conditions','All']]);assert.equal(all(body).some(n=>n.tagName==='dialog'),false);
  all(host).find(n=>n.attributes?.['aria-label']==='Add custom format').onclick();assert.equal(all(all(body).find(n=>n.tagName==='dialog')).find(n=>n.tagName==='h2').text,'Add Custom Format');
 });
});

test('quality profiles are cards with their qualities as labels and the cutoff marked',async()=>{
 await page(async(host,body)=>{
  const base={schemaVersion:1,minBytes:1,maxBytes:2,preferredTerms:[],rejectedTerms:[],minimumScore:0,upgradeCutoff:30};
  await renderQualityProfiles(host,async()=>({items:[{revision:2,document:{...base,id:'magazine-pdf',name:'Magazine PDF',formats:['pdf','epub'],formatCutoff:'pdf',allowUpgrades:true}},{revision:1,document:{...base,id:'profile-b',name:'Any',formats:['cbz'],allowUpgrades:false}}]}));
  assert.deepEqual(cards(host),[['Any','CBZ','Upgrades not allowed'],['Magazine PDF','PDF','EPUB','Upgrade until PDF']]);
  assert.equal(all(host).find(n=>n.text==='PDF').className,'pill good');assert.equal(all(host).find(n=>n.text==='EPUB').className,'pill');
  assert.equal(all(host).filter(n=>n.className==='settings-card settings-card-add').length,1);assert.deepEqual(all(host).filter(n=>n.tagName==='button'&&n.text==='Clone').map(n=>n.title),['Add a copy of Any','Add a copy of Magazine PDF']);
  assert.equal(all(host).filter(n=>n.tagName==='p'&&n.text).length,0);
 });
});

test('metadata shows its three parts as cards',async()=>{
 await page(async(host,body)=>{
  const puts=[];
  await renderMetadataSettings(host,async(route,options)=>{if(!options)return {revision:1,settings:{enabled:false,intervalHours:24}};const input=JSON.parse(options.body);puts.push(input);return {revision:2,settings:input.settings};},{catalogue:()=>new Node('div'),publisher:()=>new Node('div')});
  assert.deepEqual(cards(host),[['Issue source checks','Disabled'],['Publisher catalogue','Publisher issue lists'],['Catalogue JSON','Import and export']]);assert.equal(all(host).filter(n=>n.tagName==='p'&&n.text).length,0);
  all(host).find(n=>n.attributes?.['aria-label']==='Metadata Issue source checks').onclick();const dialog=all(body).find(n=>n.tagName==='dialog');assert.equal(dialog.className,'modal metadata-dialog');
  const form=all(dialog).find(n=>n.tagName==='form');assert.deepEqual(all(form).filter(n=>n.tagName==='label').map(n=>n.text),['Enable','Interval']);
  all(form).find(n=>n.tagName==='label').children[0].checked=true;await form.onsubmit({preventDefault(){}});assert.deepEqual(puts,[{expectedRevision:1,settings:{enabled:true,intervalHours:24}}]);
  assert.deepEqual(cards(host)[0],['Issue source checks','Enabled']);assert.equal(all(host).find(n=>n.text==='Enabled').className,'pill good');
 });
});
