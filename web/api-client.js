// The one path from a page to the Magarr API: shared reads, time limits, and whether the server answers.
export const unreachableMessage='Magarr is not responding. This page reconnects when it is back.';
export const timeoutMessage='Magarr took too long to answer. Use Refresh to try again.';
export const uncertainMessage='Magarr did not answer. Check whether the change was saved before you try again.';
// Lists that a page, the sidebar and a poll ask for together. Callers share one parsed answer and must not modify it.
const sharedList=/\/api\/v1\/(?:jobs|health|publications|editions|issues|monitors|publication-monitors|library|cutoff-unmet|backlog)$/;
// Catalogue records are the largest lists and rarely change, so they may be reused briefly while browsing.
const catalogueList=/\/api\/v1\/(?:publications|editions|issues)$/;
const fail=(message,code)=>Object.assign(new Error(message),{code});
// Wait longer after each failure in a row, so a page left open does not hammer a server that is starting.
export const retryDelay=(base,failures)=>Math.min(Math.max(base,30000),base*2**Math.min(failures,10));

export function createApiClient({fetcher=(...input)=>globalThis.fetch(...input),now=()=>Date.now(),
 keepMs=15000,settleMs=60000,listMs=60000,readMs=120000,probeMs=2000}={}){
 const pending=new Map(),kept=new Map();
 let online=true,changes=0,changedAt=-Infinity,watch=null,probeTimer,failures=0,probing=false;

 const probe=async()=>{
  clearTimeout(probeTimer);
  if(online||!watch||probing)return;
  probing=true;
  try{await request(watch.url,{credentials:'same-origin',limitMs:10000});}catch{}
  finally{probing=false;}
  if(!online)probeTimer=setTimeout(probe,retryDelay(probeMs,++failures));
 };
 const lost=()=>{
  if(!online)return;
  online=false;failures=0;
  if(watch){probeTimer=setTimeout(probe,probeMs);watch.onLost();}
 };
 const answered=()=>{
  if(online)return;
  online=true;clearTimeout(probeTimer);
  watch?.onRestored();
 };
 // After a change nothing read earlier may be shown, including an answer that is still on its way.
 const invalidate=()=>{changes++;pending.clear();kept.clear();};
 const changed=()=>{invalidate();changedAt=now();};

 // Like fetch, but the answer is read completely, so a stalled body also runs into the limit.
 // A change has no time limit and is never repeated: it may have been applied without an answer.
 async function request(url,{signal,limitMs=sharedList.test(url)?listMs:readMs,...options}={}){
  const change=!['GET','HEAD'].includes((options.method||'GET').toUpperCase());
  const controller=new AbortController(),stop=()=>controller.abort();
  let timer,timedOut=false;
  const limit=ms=>{clearTimeout(timer);timer=setTimeout(()=>{timedOut=true;stop();},ms);timer.unref?.();};
  if(signal?.aborted)stop();else signal?.addEventListener('abort',stop,{once:true});
  if(change)changed();else limit(limitMs);
  try{
   const response=await fetcher(url,{...options,signal:controller.signal});
   // A slow connection that is still delivering a large list gets extra time.
   if(!change)limit(Math.max(limitMs,readMs));
   let data,unreadable;
   try{data=await response.json();}catch(error){if(!(error instanceof SyntaxError))throw error;unreadable=error;}
   // A reverse proxy answers for a stopped Magarr with its own page; Magarr itself always sends JSON.
   const gateway=!!unreadable&&[502,503,504].includes(response.status);
   if(gateway)lost();else answered();
   return {ok:response.ok,status:response.status,gateway,json:async()=>{if(unreadable)throw unreadable;return data;}};
  }catch(error){
   if(signal?.aborted)throw fail('Request cancelled.','cancelled');
   if(timedOut){lost();throw fail(timeoutMessage,'timeout');}
   lost();
   throw fail(change?uncertainMessage:unreachableMessage,'unreachable');
  }finally{
   clearTimeout(timer);signal?.removeEventListener('abort',stop);
   if(change)changed();
  }
 }

 // Joins an identical read that is under way. The request itself stops only when every caller has left.
 function join(entry,signal){
  entry.waiting++;
  if(!signal)return entry.answer;
  return new Promise((resolve,reject)=>{
   const leave=()=>{
    if(!--entry.waiting){entry.drop();entry.controller.abort();}
    reject(fail('Request cancelled.','cancelled'));
   };
   if(signal.aborted)return leave();
   signal.addEventListener('abort',leave,{once:true});
   entry.answer.then(resolve,reject).finally(()=>signal.removeEventListener('abort',leave));
  });
 }
 function read(url,{signal,...options}={}){
  if(!sharedList.test(url))return request(url,{...options,signal});
  const recent=kept.get(url);
  if(recent&&recent.until>now())return Promise.resolve(recent.response);
  let entry=pending.get(url);
  if(!entry){
   const controller=new AbortController();
   entry={controller,waiting:0,drop(){if(pending.get(url)===entry)pending.delete(url);}};
   pending.set(url,entry);
   entry.answer=request(url,{...options,signal:controller.signal}).then(response=>{
    // Work that follows a change can still be filling the catalogue, so reuse starts only once it has settled.
    if(response.ok&&pending.get(url)===entry&&catalogueList.test(url)&&now()-changedAt>settleMs){
     const record={response,until:now()+keepMs};
     kept.set(url,record);
     setTimeout(()=>{if(kept.get(url)===record)kept.delete(url);},keepMs).unref?.();
    }
    return response;
   }).finally(entry.drop);
   entry.answer.catch(()=>{});
  }
  return join(entry,signal);
 }
 return {
  request,read,invalidate,probe,
  // Report a lost server once and check for it until it answers again.
  watch(url,{onLost,onRestored}){watch={url,onLost,onRestored};},
  get online(){return online;},
  get changes(){return changes;}
 };
}
export const client=createApiClient();
export const request=client.request;
