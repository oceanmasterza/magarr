import test from 'node:test';
import assert from 'node:assert/strict';
import {renderDiscoveryProviders} from '../web/discovery-providers.js';
import {DiscoveryProviders} from '../src/discovery-providers.mjs';

class Node{
 constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.value='';}
 setAttribute(name,value){this[name]=value;}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 insertBefore(node,before){this.children.splice(this.children.indexOf(before),0,node);}
 scrollIntoView(){}
 all(){return [this,...this.children.flatMap(child=>child.all())];}
}
async function page(respond){
 const calls=[],previous={document:globalThis.document,fetch:globalThis.fetch};
 globalThis.document={createElement:tag=>new Node(tag),querySelector:()=>null};
 globalThis.fetch=async(url,options)=>{const body=options.body?JSON.parse(options.body):undefined;calls.push({url,method:options.method||'GET',body});const reply=await respond(url,options.method||'GET',body);return Response.json(reply.body,{status:reply.status||200});};
 const root=new Node('div');await renderDiscoveryProviders(root,'');
 const find=match=>root.all().find(match);
 return {calls,
  button:text=>find(node=>node.tag==='button'&&node.textContent===text),
  input:label=>find(node=>node.tag==='label'&&node.textContent.startsWith(label)).children[0],
  notice:()=>find(node=>node.role==='status').textContent,
  click:async node=>{await node.onclick();},
  close:()=>Object.assign(globalThis,previous)};
}

test('settings page enables all four providers and the saved settings survive a reload',async()=>{
 let saved;const service=new DiscoveryProviders({persist:async record=>{saved=structuredClone(record);}});
 const ui=await page(async(url,method,body)=>({body:method==='PUT'?await service.save(body):service.status()}));
 try{
  for(const label of ['Enable Internet Archive','Enable optional Openbooks',"Enable Anna's Archive",'Enable LibGen'])ui.input(label).checked=true;
  ui.input("Anna's Archive HTTPS").value='https://annas.example/';ui.input('LibGen HTTPS').value='https://libgen.example';
  await ui.click(ui.button('Save discovery settings'));
  assert.equal(ui.notice(),'Done.');
  const reloaded=new DiscoveryProviders({record:saved}).status().settings;
  for(const key of ['archiveEnabled','openbooksEnabled','annasEnabled','libgenEnabled'])assert.equal(reloaded[key],true,key);
  assert.equal(reloaded.annasMirror,'https://annas.example');
  await ui.click(ui.button('Save discovery settings'));assert.equal(ui.notice(),'Done.');assert.equal(saved.revision,2);
 }finally{ui.close();}
});

test('next page follows hasMore and a rate-limited click does not skip a page',async()=>{
 const service=new DiscoveryProviders();let limited=false;
 const ui=await page(async(url,method,body)=>{if(method==='GET')return {body:service.status()};if(limited)return {status:429,body:{error:'discovery_rate_limited'}};return {body:{items:[{id:'a',title:'Flower'}],page:body.page,total:null,hasMore:true}};});
 try{
  await ui.click(ui.button('Search Internet Archive'));
  assert(ui.button('Next page'),'filtered rows must not hide the next page');
  limited=true;await ui.click(ui.button('Next page'));assert.match(ui.notice(),/3 seconds for Internet Archive/);
  limited=false;await ui.click(ui.button('Next page'));
  assert.equal(ui.calls.at(-1).body.page,2);
 }finally{ui.close();}
});

test('provider error codes are shown as plain guidance',async()=>{
 const service=new DiscoveryProviders();
 for(const [code,pattern]of [['openbooks_unavailable',/Could not reach Openbooks/],['openbooks_disabled',/Enable Openbooks/],['openbooks_search_timeout',/did not answer/],['catalogue_mirror_required',/mirror origin/],['invalid_catalogue_mirror',/HTTPS/],['catalogue_unavailable',/could not be reached/],['discovery_busy',/still running/]]){
  const ui=await page(async(url,method)=>method==='GET'?{body:service.status()}:{status:502,body:{error:code}});
  try{await ui.click(ui.button('Search configured Openbooks'));assert.match(ui.notice(),pattern,code);}finally{ui.close();}
 }
});
