import test from 'node:test';
import assert from 'node:assert/strict';
import {QbitClient} from '../src/clients.mjs';
test('qBittorrent accepts a real SID that contains slashes',async()=>{
 const client=new QbitClient({username:'user',password:'secret'},async(url,options)=>{
  if(url.pathname.endsWith('/login'))return new Response('Ok.',{headers:{'Set-Cookie':'SID=/pOM09Xwfu4yD8D86/AtzSuwacrpA9mS; HttpOnly; path=/; SameSite=Strict'}});
  assert.equal(options.headers.Cookie,'SID=/pOM09Xwfu4yD8D86/AtzSuwacrpA9mS');
  return new Response('v4.6.3');
 });
 assert.equal(await client.request('app/version'),'v4.6.3');
});
test('qBittorrent shares a login and uses the returned session cookie name',async()=>{
 let logins=0;const client=new QbitClient({username:'user',password:' secret '},async(url,options)=>{
  assert.equal(options.redirect,'error');if(url.pathname.endsWith('/login')){logins++;assert.equal(options.body.get('password'),' secret ');return new Response('Ok.',{headers:{'Set-Cookie':'QBT_SID_8080=token123; HttpOnly; Path=/'}});}
  assert.equal(options.headers.Cookie,'QBT_SID_8080=token123');return new Response('v5.1.4');
 });
 await Promise.all([client.request('app/version'),client.request('app/version')]);assert.equal(logins,1);
});
test('failed login is redacted and rate-limited; forbidden operations cannot trigger login',async()=>{
 let calls=0;const client=new QbitClient({username:'user',password:'private-password'},async()=>{calls++;return new Response('Fails.');});
 await assert.rejects(client.request('torrents/delete',{},'POST'),/forbidden/);assert.equal(calls,0);
 await assert.rejects(client.request('app/version'),e=>e.message==='qBittorrent authentication failed');await assert.rejects(client.request('app/version'),/unavailable/);assert.equal(calls,1);
});
test('expired sessions retry reads once but never replay mutations',async()=>{
 let logins=0,reads=0,writes=0;const client=new QbitClient({username:'user',password:'password',cookie:'SID=old'},async(url)=>{
  if(url.pathname.endsWith('/login')){logins++;return new Response(null,{status:204,headers:{'Set-Cookie':'SID=new; Path=/'}});}
  if(url.pathname.endsWith('/version'))return ++reads===1?new Response('',{status:403}):new Response('v5.2');
  writes++;return new Response('',{status:403});
 });
 assert.equal(await client.request('app/version'),'v5.2');assert.equal(logins,1);assert.equal(reads,2);
 await assert.rejects(client.request('torrents/setShareLimits',{hashes:'a'.repeat(40),ratioLimit:-1,seedingTimeLimit:-1,inactiveSeedingTimeLimit:-1},'POST'),/403/);assert.equal(writes,1);assert.equal(logins,1);assert.equal(client.cookie,'');
});
