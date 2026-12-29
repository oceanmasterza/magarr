import test from 'node:test';
import assert from 'node:assert/strict';
import {readHubCover,imageType,coverFromHub,gpuProfile} from '../src/gpu-hub.mjs';
import {combineCover} from '../src/gpu-cover.mjs';

const png=()=>{const b=Buffer.alloc(33);Buffer.from('89504e470d0a1a0a','hex').copy(b);b.write('IHDR',12);b.writeUInt32BE(800,16);b.writeUInt32BE(1200,20);return b;};
const id='a'.repeat(32);
const done={id,state:'done',result:{profile:gpuProfile,ocr:'Flower Garden Issue 42 December 2026',description:'A flower magazine.',codes:['9771234567003'],ocr_truncated:false,vision_truncated:false,cover:{title:'Flower Garden',issueNumber:'42',coverDate:'2026-12',confidence:.8}}};
function harness(respond){
 let time=0,entries={};const calls=[];
 const options={key:'test-only',now:()=>time,sleep:async ms=>{time+=ms;},save:async change=>{const copy=structuredClone(entries),out=await change(copy);entries=copy;return structuredClone(out);},request:async(key,route,options)=>{calls.push({key,route,options});if(route==='/v1/worker-state')return {status:200,data:{ready:true,vision:true,ocr:true}};if(route==='/v1/image-profiles')return {status:200,data:{project:'Magarr Covers',profiles:[gpuProfile]}};return respond(route,options,calls);}};
 return {options,calls,get entries(){return entries;}};
}
test('one raw POST feeds both models, persists ID, and reuses completed result',async()=>{
 const h=harness((route,options)=>options?.method==='POST'?{status:202,data:{id,profile:gpuProfile}}:{status:200,data:done});
 const result=await readHubCover('one',png(),h.options);
 assert.equal(result.vision.title,'Flower Garden');assert.equal(result.hub.id,id);
 const post=h.calls.find(c=>c.options?.method==='POST');assert.equal(post.options.mimeType,'image/png');assert.deepEqual(post.options.body,png());
 await readHubCover('one',png(),h.options);
 assert.equal(h.calls.filter(c=>c.options?.method==='POST').length,1);
 assert.equal(Object.values(h.entries)[0].state,'done');
});
test('five-minute pending deadline resumes by GET without a second POST',async()=>{
 let complete=false;
 const h=harness((route,options)=>options?.method==='POST'?{status:202,data:{id,profile:gpuProfile}}:{status:200,data:complete?done:{id,state:'running',result:null}});
 await assert.rejects(readHubCover('pending',png(),{...h.options,waitMs:9000}),{code:'GPU_HUB_PENDING',jobId:id});
 complete=true;await readHubCover('pending',png(),h.options);
 assert.equal(h.calls.filter(c=>c.options?.method==='POST').length,1);
});
test('ambiguous POST is never automatically repeated, including a later call',async()=>{
 const h=harness(()=>{throw Error('network');});
 await assert.rejects(readHubCover('ambiguous',png(),h.options),/uncertain/);
 await assert.rejects(readHubCover('ambiguous',png(),h.options),/uncertain/);
 assert.equal(h.calls.filter(c=>c.options?.method==='POST').length,1);
});
test('429 backs off, GET failures retry, and secrets are not part of stored jobs',async()=>{
 let posts=0,gets=0;
 const h=harness((route,options)=>options?.method==='POST'?(++posts===1?{status:429,retryAfter:'5'}:{status:202,data:{id,profile:gpuProfile}}):(++gets===1?{status:503}:{status:200,data:done}));
 const result=await readHubCover('backoff',png(),h.options);
 assert.equal(posts,2);assert.equal(gets,2);assert.ok(result.elapsedMs>=17000);assert.ok(!JSON.stringify(h.entries).includes('test-only'));
});
test('wrong project and old Hub fail before image submission',async()=>{
 for(const data of [{project:'Rocket.Chat',profiles:[gpuProfile]},{project:'Magarr Covers',profiles:[]}]){
  let calls=0;const h=harness(()=>{});h.options.request=async()=>{calls++;return {status:200,data};};
  await assert.rejects(readHubCover('wrong'+calls+JSON.stringify(data),png(),h.options));assert.equal(calls,1);
 }
});
test('stopped, paused, missing and unreachable workers refuse covers before submission',async()=>{
 for(const response of [{status:200,data:{ready:false,vision:true,ocr:true}},{status:200,data:{ready:true,vision:false,ocr:true}},{status:200,data:{ready:true,vision:true,ocr:false}},{status:200,data:{}},{status:503}]){
  const h=harness(()=>{throw Error('Must not submit');});
  const request=h.options.request;
  h.options.request=(key,route,options)=>route==='/v1/worker-state'?Promise.resolve(response):request(key,route,options);
  await assert.rejects(readHubCover('unavailable-'+JSON.stringify(response),png(),h.options),{code:'GPU_HUB_UNAVAILABLE'});
  assert.equal(h.calls.filter(c=>c.options?.method==='POST').length,0);
  assert.deepEqual(h.entries,{});
 }
});
test('image limits reject excess dimensions and unsupported bytes before network',()=>{
 const large=png();large.writeUInt32BE(25000000,16);
 assert.throws(()=>imageType(large),/24 million/);assert.throws(()=>imageType(Buffer.from('not-image')),/JPEG or PNG/);
 assert.throws(()=>imageType(Buffer.alloc(10*1024**2+1)),/10 MiB/);
 assert.equal(imageType(png()),'image/png');
});
test('generic result cannot masquerade as cover metadata and truncation warns',()=>{
 assert.throws(()=>coverFromHub({state:'done',result:{ocr:'Flower',description:'A magazine'}}),/magazine-cover/);
 const result=coverFromHub({...done,result:{...done.result,cover:null,ocr_truncated:true,vision_truncated:true,cover_error:'vision_truncated'}});
 assert.equal(result.warnings.length,2);assert.deepEqual(result.vision,{});
});
test('Hub fields feed magazine matching without turning cover date into release date',()=>{
 const raw=coverFromHub(done),result=combineCover(raw,'unknown.pdf');
 assert.equal(result.publicationTitle,'Flower Garden');assert.equal(result.issueNumber,'42');assert.equal(result.coverDate,'2026-12');assert.equal(result.releaseDate,undefined);
});
test('two simultaneous callers share one submission',async()=>{
 const h=harness((route,options)=>options?.method==='POST'?{status:202,data:{id,profile:gpuProfile}}:{status:200,data:done});
 const [one,two]=await Promise.all([readHubCover('parallel',png(),h.options),readHubCover('parallel',png(),h.options)]);
 assert.equal(one.hub.id,two.hub.id);assert.equal(h.calls.filter(c=>c.options?.method==='POST').length,1);
});
test('rejected or errored jobs do not leak a response body or automatically resubmit',async()=>{
 const h=harness((route,options)=>options?.method==='POST'?{status:202,data:{id,profile:gpuProfile}}:{status:200,data:{id,state:'error',result:{error:'private body'}}});
 await assert.rejects(readHubCover('failed',png(),h.options),error=>!error.message.includes('private body'));
 await assert.rejects(readHubCover('failed',png(),h.options),/Saved GPU Hub job failed/);
 assert.equal(h.calls.filter(c=>c.options?.method==='POST').length,1);
});
test('unacknowledged profile saves ID and never repeats a POST',async()=>{
 const h=harness((route,options)=>options?.method==='POST'?{status:202,data:{id}}:{status:200,data:done});
 await assert.rejects(readHubCover('no-profile',png(),h.options),/did not acknowledge/);
 assert.equal(Object.values(h.entries)[0].id,id);
 await readHubCover('no-profile',png(),h.options);
 assert.equal(h.calls.filter(c=>c.options?.method==='POST').length,1);
});
