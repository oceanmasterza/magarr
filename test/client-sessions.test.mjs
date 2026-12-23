import test from 'node:test';
import assert from 'node:assert/strict';
import {DownloadStationClient} from '../src/download-station-client.mjs';
import {FloodClient} from '../src/flood-client.mjs';

const reply=body=>new Response(JSON.stringify(body),{status:200});
test('parallel Download Station calls share one sign-in, because DSM ends the older session of the same name',async()=>{
 let sid=0,logins=0,expired=false;
 const client=new DownloadStationClient({baseUrl:'http://nas.test:5000',username:'u',password:'p',directory:'downloads'},async(input,options)=>{
  const url=new URL(input),params=options.method==='POST'?options.body:url.searchParams;await new Promise(resolve=>setTimeout(resolve,2));
  if(params.get('method')==='login'){logins++;sid++;expired=false;return reply({success:true,data:{sid:'s'+sid}});}
  if(params.get('api')==='SYNO.API.Info')return reply({success:false});
  if(expired||params.get('_sid')!=='s'+sid)return reply({success:false,error:{code:107}});
  return reply({success:true,data:{tasks:[],shares:[]}});
 });
 await Promise.all([client.queue(),client.history(),client.queue()]);assert.equal(logins,1);
 expired=true;await Promise.all([client.queue(),client.history(),client.queue()]);assert.equal(logins,2);
});
test('a late rejection of the old Flood session does not discard the new one',async()=>{
 let logins=0,session='';const waiting=[],jwt=n=>'jwt=a.b'+n+'.c';
 const client=new FloodClient({baseUrl:'http://flood.test',username:'u',password:'p'},async(input,options)=>{
  if(input.endsWith('/authenticate')){logins++;session=jwt(logins);return new Response('{"success":true}',{status:200,headers:{'set-cookie':session+'; Path=/'}});}
  if(options.headers.Cookie===session)return reply({ok:true});
  return new Promise(resolve=>waiting.push(()=>resolve(new Response('{}',{status:401}))));
 });
 await client.ensureAuth();session='other';const both=[client.http('torrents'),client.http('client/capabilities')];while(waiting.length<2)await new Promise(setImmediate);
 waiting[0]();await both[0];waiting[1]();await both[1];assert.equal(logins,2);
});
