// Measures adding magazines over the real API and stores, with the retailer and the title source replaced by a
// mock on 127.0.0.1. Reports how long the browser waits for each answer and the longest time the server did not
// answer GET /api/v1/health while adds ran.
// Usage: node scripts/benchmark-add.mjs [--publications 2000] [--issues 20] [--adds 50] [--bulk 200] [--port 19590] [--json out.json]
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {monitorEventLoopDelay,performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {apiCaller,createAddStack,seedLibrary,startMockSources} from '../test/fixtures/add-stack.mjs';

const {values:options}=parseArgs({options:{publications:{type:'string',default:'2000'},issues:{type:'string',default:'20'},adds:{type:'string',default:'50'},bulk:{type:'string',default:'200'},port:{type:'string',default:'19590'},json:{type:'string'},drain:{type:'string',default:'0'}}});
const root=await mkdtemp(path.join(tmpdir(),'magarr-add-bench-')),result={node:process.version,library:null,scenarios:{}};
const mock=await startMockSources({port:Number(options.port),titles:600});
const stack=await createAddStack({root,retailOrigin:mock.origin,rootFirstPersistDelayMs:1500});
const started=performance.now();result.library=seedLibrary(stack,{publications:Number(options.publications),issuesEach:Number(options.issues)});result.library.seedMs=Math.round(performance.now()-started);
const api=apiCaller(stack),round=value=>+value.toFixed(1),summary=list=>{const sorted=[...list].sort((a,b)=>a-b);return sorted.length?{count:sorted.length,p50:round(sorted[Math.floor(sorted.length/2)]),max:round(sorted.at(-1))}:{count:0};};
const found=(await api.get('publication-discovery?query='+encodeURIComponent('Mock Monthly')+'&first=1')).data.items;
if(found.length<300)throw Error('The mock title source returned too few titles: '+found.length);
let next=0;const take=count=>found.slice(next,next+=count);
// The longest wait for GET /api/v1/health, asked again 5 ms after each answer, while `work` runs.
async function watched(work){
 let running=true,longest=0;const loop=monitorEventLoopDelay({resolution:5});loop.enable();
 const pinger=(async()=>{while(running){const answer=await api.get('health');longest=Math.max(longest,answer.ms);await delay(5);}})();
 try{return {value:await work(),healthMaxMs:round(longest)};}finally{running=false;await pinger;loop.disable();longest=Math.max(longest,0);result.lastLoopMaxMs=round(loop.max/1e6);}
}
const prepare=item=>api.post('magazine-add/prepare',{query:'Mock Monthly',candidateId:item.id,candidate:item});
const add=draft=>api.post('magazine-add',{...draft.defaults,draftId:draft.draftId,confirmed:true});
async function addOne(item){const prepared=await prepare(item);if(prepared.status!==200||prepared.data.alreadyAdded)return {prepareMs:prepared.ms,prepareStatus:prepared.status,error:prepared.data?.error};const added=await add(prepared.data);return {prepareMs:prepared.ms,addMs:added.ms,addStatus:added.status,error:added.data?.error};}
const background=typeof stack.magazineAddWorkflow.idle==='function';
async function drained(limitMs){const from=performance.now();if(!background)return 0;while(performance.now()-from<limitMs){const status=(await api.get('magazine-add/status')).data;if(!status.items.some(item=>!item.waiting&&!item.attention))return Math.round(performance.now()-from);await delay(50);}return null;}
async function scenario(name,count,{sources}={}){
 if(sources)sources();const items=take(count);
 const run=await watched(async()=>{const rows=[];for(const item of items)rows.push(await addOne(item));return rows;});
 const rows=run.value;result.scenarios[name]={titles:count,prepare:summary(rows.map(row=>row.prepareMs)),add:summary(rows.filter(row=>row.addMs!==undefined).map(row=>row.addMs)),refused:rows.filter(row=>row.error).map(row=>row.error),healthMaxMs:run.healthMaxMs,eventLoopMaxMs:result.lastLoopMaxMs};
 mock.set('retail','ok');mock.set('titles','ok');
}
await scenario('first add after start',1);
await scenario('five single adds',5);
await scenario(options.adds+' adds in a row',Number(options.adds));
await scenario('retailer answers after 10 s',2,{sources:()=>mock.set('retail','slow',10000)});
await scenario('retailer answers 500',3,{sources:()=>mock.set('retail','error')});
await scenario('retailer resets the connection',3,{sources:()=>mock.set('retail','reset')});
await scenario('retailer never answers',2,{sources:()=>mock.set('retail','hang')});
// A bulk add: one request when the server offers it, otherwise prepare and add for each title in turn.
{
 const items=take(Number(options.bulk)),run=await watched(async()=>{
  const from=performance.now(),answer=await api.post('magazine-add/bulk',{items:items.map(item=>({query:'Mock Monthly',candidateId:item.id,candidate:item}))});
  if(answer.status===404||answer.status===405){for(const item of items)await addOne(item);return {oneRequest:false,answerMs:round(performance.now()-from)};}
  // The list is in the library once every title has been accepted; the issue lists follow in the background.
  let progress=answer.data;while(answer.status===202&&progress.accepted<progress.total){await delay(20);progress=(await api.get('magazine-add/bulk/'+answer.data.batchId)).data;}
  return {oneRequest:true,answerMs:round(answer.ms),status:answer.status,allInLibraryMs:round(performance.now()-from),added:progress.added,skipped:progress.skipped,failed:progress.failed};
 });
 result.scenarios['bulk add of '+options.bulk]={...run.value,healthMaxMs:run.healthMaxMs,eventLoopMaxMs:result.lastLoopMaxMs};
}
// What the magazine page reads after an add.
{
 const lists=['publications','editions','issues','library','publication-monitors','monitors','cutoff-unmet'],from=performance.now(),answers=await Promise.all(lists.map(route=>api.get(route)));
 result.scenarios['magazine page lists after an add']={ms:round(performance.now()-from),kB:round(answers.reduce((sum,answer)=>sum+answer.bytes,0)/1024),each:Object.fromEntries(lists.map((route,index)=>[route,round(answers[index].ms)]))};
 // The same page reading only the added magazine's records, where the server can answer that.
 const added=stack.metadata.list('publication').at(-1),scope='?publicationId='+added.id,scoped=lists.map(route=>route==='publications'?route:route+scope),began=performance.now(),own=await Promise.all(scoped.map(route=>api.get(route)));
 if(typeof stack.magazineAddWorkflow.idle==='function')result.scenarios['magazine page, this magazine only']={ms:round(performance.now()-began),kB:round(own.reduce((sum,answer)=>sum+answer.bytes,0)/1024),each:Object.fromEntries(lists.map((route,index)=>[route,round(own[index].ms)]))};
}
if(Number(options.drain)){const ms=await drained(Number(options.drain)*1000);result.backgroundDrainedMs=ms;}
result.added=stack.metadata.list('publication').length-result.library.publications;
result.memoryMB=Math.round(process.memoryUsage().rss/1048576);
api.close();await stack.close();await mock.close();await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});
if(options.json)await writeFile(options.json,JSON.stringify(result,null,1)+'\n');
console.log(JSON.stringify(result,null,1));
