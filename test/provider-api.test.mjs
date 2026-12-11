import test from 'node:test';
import assert from 'node:assert/strict';
import {createApi} from '../src/api.mjs';
const token='provider-api-test-token-'.repeat(3);
test('provider routes require authentication and reject foreign origins before dispatch',async()=>{
 const calls=[];
 const service=new Proxy({},{get:(_,name)=>(...args)=>{calls.push({name,args});return {ok:true};}});
 const server=createApi({token,metadataReconciliation:service,discoveryProviders:service,publicationDiscovery:service,publicationIssues:service,magazineIdentity:service,magazineMetadata:service,metadataCache:service,directDownloads:service,ircDownloads:service,directFeeds:service,opds:service});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const routes=[['GET','metadata-cache'],['PUT','metadata-cache'],['POST','metadata-sources/backfill'],['GET','metadata-sources/identity?query=bird'],['GET','metadata-sources/status'],['PUT','metadata-sources/settings'],['PUT','metadata-sources/mappings'],['POST','metadata-sources/preview'],['POST','metadata-sources/apply'],['POST','metadata-sources/refresh'],['POST','publication-discovery/test-google'],['POST','publication-discovery/google-issues'],['POST','publication-issues/preview'],['GET','publication-discovery?query=bird'],['GET','publication-discovery/settings'],['PUT','publication-discovery/settings'],['GET','irc-downloads'],['PUT','irc-downloads/settings'],['POST','irc-downloads/queue'],['POST','irc-downloads/irc-00000000-0000-0000-0000-000000000001/cancel'],['POST','direct-downloads/direct-00000000-0000-0000-0000-000000000001/resume'],['GET','direct-feeds'],['PUT','direct-feeds'],['POST','direct-feeds/fixture/preview'],['GET','opds/settings'],['PUT','opds/settings'],['GET','metadata-reconciliation/inspect?kind=issue&id=fixture'],['POST','metadata-reconciliation/preview'],['POST','metadata-reconciliation/edit'],['GET','discovery'],['PUT','discovery'],['POST','discovery/search'],['POST','discovery/details'],['POST','discovery/irc/search'],['POST','discovery/catalogue/search'],['GET','direct-downloads'],['PUT','direct-downloads/settings'],['POST','direct-downloads/queue'],['POST','direct-downloads/direct-00000000-0000-0000-0000-000000000001/cancel']];
 try{for(const [method,route]of routes){const options={method,headers:{'Content-Type':'application/json'},...(method==='GET'?{}:{body:'{}'})};
  assert.equal((await fetch(base+'/api/v1/'+route,options)).status,401);
  assert.equal((await fetch(base+'/api/v1/'+route,{...options,headers:{...options.headers,Authorization:'Bearer '+token,Origin:'https://foreign.invalid'}})).status,403);
  assert.equal(calls.length,0);
  assert.ok([200,202].includes((await fetch(base+'/api/v1/'+route,{...options,headers:{...options.headers,Authorization:'Bearer '+token}})).status));assert.equal(calls.length,route==='publication-issues/preview'?2:1);calls.length=0;
 }
 for(const asset of ['metadata-sources.js','irc-downloads.js','magazine-search.mjs','opds.js','direct-feeds.js','metadata-editor.js','direct-downloads.js','discovery-providers.js']){const response=await fetch(base+'/'+asset);assert.equal(response.status,200);assert.match(response.headers.get('content-security-policy'),/script-src 'self'/);}
 }finally{await new Promise(r=>server.close(r));}
});
