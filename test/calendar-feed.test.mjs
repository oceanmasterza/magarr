import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createApi} from '../src/api.mjs';

const token='k'.repeat(40);
function feed(){
 const issues=[{id:'day',document:{editionId:'e',coverLabel:'24 December 2026',coverDate:'2026-12-24',datePrecision:'day',status:'user-verified'}},
  {id:'month',document:{editionId:'e',coverLabel:'January 2027',coverDate:'2027-01',datePrecision:'month',status:'forecast'}}];
 const server=createApi({token,metadata:{list:()=>issues,get:kind=>kind==='edition'?{document:{publicationId:'p',label:'English'}}:{document:{title:'Flower'}}},
  monitors:{enabled:()=>[{issueId:'month'}]}});
 const [handle]=server.listeners('request');
 return async(url,{method='GET',headers={}}={})=>{
  const request=Object.assign(Readable.from([]),{url,method,headers:{host:'localhost:443',...headers},socket:{localPort:443,remoteAddress:'127.0.0.1',encrypted:true}});
  const result={headers:{}};
  await handle(request,{writeHead(status,head){result.status=status;Object.assign(result.headers,head);},setHeader(key,value){result.headers[key]=value;},end(bytes){result.body=String(bytes??'');}});
  return result;
 };
}
test('the iCal feed answers a calendar app that sends the API key in the address and no sign-in',async()=>{
 const request=feed(),ok=await request('/feed/v1/calendar/magarr.ics?apikey='+token+'&unmonitored=true');
 assert.equal(ok.status,200);assert.match(ok.headers['Content-Type'],/^text\/calendar/);assert.equal(ok.headers['X-Magarr-Event-Count'],'2');
 assert.match(ok.body,/DTSTART;VALUE=DATE:20261224/);assert.match(ok.body,/DTSTART;VALUE=DATE:20270101/);assert.doesNotMatch(ok.body,new RegExp(token));
 const monitored=await request('/feed/v1/calendar/magarr.ics?apikey='+token+'&unmonitored=false');
 assert.equal(monitored.headers['X-Magarr-Event-Count'],'1');assert.match(monitored.body,/Estimated monthly cover date/);
});
test('the feed refuses a missing, wrong or partial key, a browser request from another site, and any other method',async()=>{
 const request=feed();
 for(const query of ['','?apikey=','?apikey=wrong','?apikey='+token.slice(1),'?apikey='+token+'x','?token='+token])assert.equal((await request('/feed/v1/calendar/magarr.ics'+query)).status,401,query);
 assert.equal((await request('/feed/v1/calendar/magarr.ics?apikey='+token,{headers:{'sec-fetch-site':'cross-site'}})).status,403);
 assert.equal((await request('/feed/v1/calendar/magarr.ics?apikey='+token,{method:'POST'})).status,401);
 assert.equal((await request('/feed/v1/calendar/magarr.ics?apikey='+token+'&basis=moon')).status,400);
 assert.equal((await request('/feed/v1/calendar/magarr.ics?apikey='+token+'&futureDays=abc')).status,400);
});
test('a key in the address opens nothing but the feed',async()=>{
 const request=feed();
 for(const route of ['/api/v1/calendar.ics','/api/v1/issues','/api/v1/auth/api-key','/api/v1/status'])assert.equal((await request(route+'?apikey='+token)).status,401,route);
 assert.equal((await request('/api/v1/calendar.ics?pastDays=7&futureDays=28',{headers:{authorization:'Bearer '+token}})).status,200);
});
