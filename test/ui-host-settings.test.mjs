import test from 'node:test';
import assert from 'node:assert/strict';
import {uiHostSettings} from '../src/ui-host-settings.mjs';
import {createApi} from '../src/api.mjs';
import {SessionStore} from '../src/sessions.mjs';
test('URL base validation rejects origin changes, traversal and cookie delimiters',()=>{
 for(const urlBase of ['//evil.invalid','@evil.invalid','/../x','/x/','/x;y','/x?z','/x%2fy'])assert.throws(()=>uiHostSettings({urlBase}));
 assert.equal(uiHostSettings({urlBase:'/apps/magarr'}).urlBase,'/apps/magarr');
});
test('URL base scopes assets, authenticated APIs and cookies while escaping the instance label',async()=>{
 const sessions=new SessionStore(':memory:'),token='test-url-base-token-'.repeat(3),server=createApi({token,sessions,settings:{urlBase:'/apps/magarr',instanceName:'Home "<script>"'}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 try{
  const redirect=await fetch(base+'/',{redirect:'manual'});assert.equal(redirect.status,308);assert.equal(redirect.headers.get('location'),'/apps/magarr/');
  const html=await (await fetch(base+'/apps/magarr/')).text();const script=/src="(\/apps\/magarr\/v-[\w-]+\/app\.js)"/.exec(html)[1];assert.equal((await fetch(base+script)).status,200);assert.ok(html.includes('content="Home &quot;&lt;script&gt;&quot;"'));assert.equal((await fetch(base+'/apps/magarr/app.js')).status,200);
  assert.equal((await fetch(base+'/api/v1/status',{headers:{Authorization:'Bearer '+token}})).status,404);
  assert.equal((await fetch(base+'/apps/magarr/api/v1/status')).status,401);
  const result=await fetch(base+'/apps/magarr/api/v1/session',{method:'POST',headers:{Authorization:'Bearer '+token}});assert.equal(result.status,200);assert.match(result.headers.get('set-cookie'),/Path=\/apps\/magarr\/api\/v1/);
 }finally{await new Promise(resolve=>server.close(resolve));sessions.close();}
});
