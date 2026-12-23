import test from 'node:test';
import assert from 'node:assert/strict';
import {createApiClient,retryDelay,timeoutMessage,uncertainMessage,unreachableMessage} from '../web/api-client.js';

const url=name=>'/api/v1/'+name;
const json=(value,status=200)=>({ok:status<400,status,json:async()=>structuredClone(value)});
const settle=async()=>{for(let turn=0;turn<20;turn++)await Promise.resolve();};
// A server whose answers are released one by one, and which rejects like fetch when a request is aborted.
function server(){
 const calls=[];
 const fetcher=(target,options)=>new Promise((resolve,reject)=>{
  const call={target,options,answer:resolve,fail:reject,aborted:false};
  options.signal.addEventListener('abort',()=>{call.aborted=true;reject(new DOMException('aborted','AbortError'));});
  calls.push(call);
 });
 return {calls,fetcher};
}

test('identical list reads under way share one request, other reads and later reads do not',async()=>{
 const {calls,fetcher}=server(),client=createApiClient({fetcher});
 const both=[client.read(url('jobs')),client.read(url('jobs'))],others=[client.read(url('tasks')),client.read(url('tasks'))];
 assert.equal(calls.length,3);
 for(const call of calls)call.answer(json({items:[1]}));
 const [a,b]=await Promise.all(both);await Promise.all(others);
 assert.equal(await a.json(),await b.json());
 const later=client.read(url('jobs'));
 assert.equal(calls.length,4,'job state is never reused after it was answered');
 calls[3].answer(json({}));await later;
});

test('catalogue lists are reused briefly, never after a change, a refresh or their time',async()=>{
 let time=1e6;const asked=[];
 const client=createApiClient({now:()=>time,fetcher:async(target,{method='GET'}={})=>{asked.push(method+' '+target);return json({items:[asked.length]});}});
 const read=async()=>(await (await client.read(url('issues'))).json()).items[0];
 assert.equal(await read(),1);assert.equal(await read(),1);
 time+=15001;assert.equal(await read(),2);
 client.invalidate();assert.equal(await read(),3);
 await client.request(url('issues/1/overrides'),{method:'PATCH'});
 assert.equal(await read(),5);
 assert.equal(await read(),6,'work that follows a change may still be adding issues');
 time+=60001;assert.equal(await read(),7);assert.equal(await read(),7);
});

test('a read that began before a change is not handed to a page opened after it',async()=>{
 const {calls,fetcher}=server(),client=createApiClient({fetcher});
 const before=client.read(url('issues')),change=client.request(url('issues'),{method:'POST'}),during=client.read(url('issues'));
 calls[1].answer(json({}));await change;
 const after=client.read(url('issues'));
 assert.equal(calls.length,4);
 for(const [index,value]of [[0,'old'],[2,'maybe'],[3,'new']])calls[index].answer(json(value));
 assert.equal(await (await after).json(),'new');
 await Promise.all([before,during]);
 const again=client.read(url('issues'));assert.equal(calls.length,5);
 calls[4].answer(json('new'));await again;
});

test('leaving a page stops its reads unless something else still waits for them',async()=>{
 const {calls,fetcher}=server(),client=createApiClient({fetcher}),page=new AbortController();
 const alone=client.read(url('issues'),{signal:page.signal}),shared=client.read(url('jobs'),{signal:page.signal}),badge=client.read(url('jobs'));
 page.abort();
 await assert.rejects(alone,{code:'cancelled'});await assert.rejects(shared,{code:'cancelled'});
 assert.equal(calls[0].aborted,true);assert.equal(calls[1].aborted,false);
 calls[1].answer(json({items:[]}));assert.equal((await badge).ok,true);
 assert.equal(client.online,true,'a cancelled read says nothing about the server');
 const next=client.read(url('issues'));assert.equal(calls.length,3);calls[2].answer(json({}));await next;
});

test('a read runs into its limit before and during the answer; a change has no limit and is sent once',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const {calls,fetcher}=server(),client=createApiClient({fetcher,listMs:1000,readMs:5000});
 const silent=assert.rejects(client.read(url('jobs')),{code:'timeout',message:timeoutMessage});
 t.mock.timers.tick(1000);await silent;assert.equal(client.online,false);
 const stalled=assert.rejects(client.read(url('jobs')),{code:'timeout'});
 calls[1].answer({ok:true,status:200,json:()=>new Promise((_,reject)=>calls[1].options.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError'))))});
 await settle();t.mock.timers.tick(4999);await settle();assert.equal(calls[1].aborted,false,'a slow download is given longer than the first byte');
 t.mock.timers.tick(1);await stalled;
 const change=client.request(url('grab'),{method:'POST'});
 t.mock.timers.tick(3600000);await settle();assert.equal(calls[2].aborted,false);
 calls[2].fail(new TypeError('Failed to fetch'));
 await assert.rejects(change,{code:'unreachable',message:uncertainMessage});
 assert.equal(calls.length,3);
});

test('a lost server is reported once, checked less and less often, and announced when it answers',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const events=[],checks=[];let up=false;
 const client=createApiClient({fetcher:async target=>{if(target===url('session'))checks.push(target);if(!up)throw new TypeError('Failed to fetch');return json({error:'authentication_required'},401);}});
 client.watch(url('session'),{onLost:()=>events.push('lost'),onRestored:()=>events.push('restored')});
 for(let poll=0;poll<3;poll++)await assert.rejects(client.read(url('jobs')),{code:'unreachable',message:unreachableMessage});
 assert.deepEqual(events,['lost']);
 const waits=[];
 for(let second=0;second<120;second++){const before=checks.length;t.mock.timers.tick(1000);await settle();if(checks.length>before)waits.push(second+1);}
 assert.deepEqual(waits,[2,6,14,30,60,90,120]);
 up=true;await client.probe();
 assert.deepEqual(events,['lost','restored'],'any answer counts, also one that asks for a new sign-in');
 const quiet=checks.length;t.mock.timers.tick(600000);await settle();assert.equal(checks.length,quiet);
});

test('a proxy page for a stopped server counts as lost, an error from Magarr does not',async()=>{
 const page={ok:false,status:502,json:async()=>{throw new SyntaxError('Unexpected token <');}};let reply=page;
 const client=createApiClient({fetcher:async()=>reply});
 const response=await client.read(url('jobs'));
 assert.equal(response.gateway,true);assert.equal(client.online,false);await assert.rejects(response.json(),SyntaxError);
 reply=json({error:'google_books_unavailable'},502);
 assert.equal((await client.read(url('jobs'))).gateway,false);assert.equal(client.online,true);
});

test('poll delays grow to thirty seconds and never drop below the normal interval',()=>{
 assert.deepEqual([0,1,2,3,4,50].map(failures=>retryDelay(3000,failures)),[3000,6000,12000,24000,30000,30000]);
 assert.equal(retryDelay(60000,3),60000);
});
