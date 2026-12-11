import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {MetadataStore} from '../src/metadata-store.mjs';
import {createApi} from '../src/api.mjs';
import {ProfileStore} from '../src/profile-store.mjs';
const token='test-only-token-'.repeat(4);
test('tags API persists empty organization safely and rejects stale or unknown assignments',()=>fixture(async(call)=>{
 const initial=await (await call('/api/v1/tags')).json();assert.deepEqual(initial,{revision:0,items:[]});
 const saved=await call('/api/v1/tags',{method:'PUT',body:JSON.stringify({expectedRevision:0,items:[{id:'tag-test',label:'Science',publicationIds:[]}]})});assert.equal(saved.status,200);
 assert.equal((await call('/api/v1/tags',{method:'PUT',body:JSON.stringify({expectedRevision:0,items:[]})})).status,409);
 assert.equal((await call('/api/v1/tags',{method:'PUT',body:JSON.stringify({expectedRevision:1,items:[{id:'tag-test',label:'Science',publicationIds:['missing']}]})})).status,400);
 assert.equal((await (await call('/api/v1/tags')).json()).items[0].label,'Science');
}));
async function fixture(run) {
  const metadata=new MetadataStore(':memory:');
  const profiles=new ProfileStore(':memory:');
  const server=createApi({metadata,profiles,token,jobs:{all:()=>[{id:'a',state:'imported',downloadUrl:'secret',torrentPath:'private',import:{destination:'library/test.pdf',source:'private/source.pdf',sha256:'abc',size:10,pages:1}}]}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const call=(route,options={})=>fetch(base+route,{...options,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',...options.headers}});
  try{await run(call,base);}finally{await new Promise(resolve=>server.close(resolve));metadata.close();profiles.close();}
}
test('API rejects anonymous, cross-origin and rebinding requests',()=>fixture(async(call,base)=>{
  const shell=await fetch(base+'/');assert.equal(shell.status,200);assert.ok((await shell.text()).includes('Sign in'));assert.ok(shell.headers.get('content-security-policy').includes("script-src 'self'"));
  assert.equal((await fetch(base+'/app.js')).status,200);
  assert.equal((await fetch(base+'/',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,200);
  assert.equal((await call('/api/v1/status',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
  assert.equal((await fetch(base+'/runtime/api-token')).status,401);
  assert.equal((await fetch(base+'/api/v1/status')).status,401);
  assert.equal((await call('/api/v1/status',{headers:{Origin:'https://evil.invalid'}})).status,403);
  const badHostStatus=await new Promise((resolve,reject)=>{const req=http.get(base+'/api/v1/status',{headers:{Host:'evil.invalid',Authorization:`Bearer ${token}`}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);});
  assert.equal(badHostStatus,403);
  assert.equal((await call('/api/v1/status')).status,200);
}));
test('API creates, searches, corrects and tracks metadata with revision conflict handling',()=>fixture(async call=>{
  let response=await call('/api/v1/publications/magpi',{method:'PUT',body:JSON.stringify({expectedRevision:0,document:{title:'The MagPi'}})});assert.equal(response.status,200);
  response=await call('/api/v1/publications/magpi/overrides',{method:'PATCH',body:JSON.stringify({expectedRevision:1,patch:{title:'Corrected title'}})});assert.equal((await response.json()).revision,2);
  response=await call('/api/v1/publications/magpi/overrides',{method:'PATCH',body:JSON.stringify({expectedRevision:1,patch:{title:'Stale'}})});assert.equal(response.status,409);
  assert.equal((await (await call('/api/v1/publications?q=corrected')).json()).items.length,1);
  assert.equal((await (await call('/api/v1/changes?after=1')).json()).items.length,1);
  response=await call('/api/v1/publications/magpi/clear-overrides',{method:'POST',body:JSON.stringify({expectedRevision:2,keys:['title']})});assert.equal((await response.json()).document.title,'The MagPi');
  assert.equal((await call('/api/v1/publications/magpi',{method:'DELETE'})).status,405);
}));
test('API rejects invalid input without reflecting secrets and projects library records',()=>fixture(async call=>{
  const response=await call('/api/v1/issues/bad',{method:'PUT',body:JSON.stringify({expectedRevision:0,document:{privateToken:'secret-value'}})});
  assert.equal(response.status,400);assert.ok(!(await response.text()).includes('secret-value'));
  const library=await(await call('/api/v1/library')).text();assert.ok(!library.includes('private'));assert.ok(!library.includes('secret'));assert.ok(library.includes('library/test.pdf'));
  assert.equal((await call('/api/v1/changes?after=-1')).status,400);
}));
test('quality settings API validates edits and rejects concurrent stale saves',()=>fixture(async call=>{
  const {items}=await(await call('/api/v1/profiles')).json();const original=items[0];
  const update={expectedRevision:original.revision,document:{...original.document,maxBytes:100000000}};
  const saved=await call('/api/v1/profiles',{method:'PUT',body:JSON.stringify(update)});assert.equal(saved.status,200);assert.equal((await saved.json()).document.maxBytes,100000000);
  assert.equal((await call('/api/v1/profiles',{method:'PUT',body:JSON.stringify(update)})).status,409);
  assert.equal((await call('/api/v1/profiles',{method:'PUT',body:JSON.stringify({expectedRevision:2,document:{...update.document,maxBytes:0}})})).status,400);
}));
