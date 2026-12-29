import {createHash} from 'node:crypto';
import {readBoundedResponse} from './bounded-response.mjs';
const pools=new WeakMap();
// As upstream's EscalationBackOff: how long an indexer is left alone after each failure in a row, in seconds.
export const backoffSeconds=[0,60,300,900,1800,3600,10800,21600,43200,86400];
const LATE=Symbol('late');
export class IndexerSearchPool{
 // deadlineMs is how long a search waits for its indexers. One that is still working then is named as timed
 // out; its request carries on and its answer is kept for the next search of the same words.
 // timeoutMs is how long one indexer may take in all before it counts as failed.
 // An indexer whose last answer took longer than a search waits is not waited for that long again: the search
 // gives it slowDeadlineMs, and its answer is still kept when it comes.
 constructor({fetcher=fetch,clock=Date.now,timeoutMs=45000,deadlineMs=10000,concurrency=32,health=true,pageSize=100,maxPages=3}={}){Object.assign(this,{fetcher,clock,timeoutMs,deadlineMs,concurrency,health,pageSize,maxPages});this.active=0;this.waiters=[];this.cache=new Map();this.flights=new Map();this.failures=new Map();this.levels=new Map();this.overdue=new Map();this.pace=new Map();this.holds=new Map();this.healthChecks=new Map();}
 async checkHealth(config){if(!this.health)return;const key=createHash('sha256').update(config.baseUrl+'|'+config.apiKey).digest('hex'),old=this.healthChecks.get(key);if(old?.until>this.clock())return old.promise;
  const promise=(async()=>{try{const r=await this.fetcher(config.baseUrl+'/api/v1/indexerstatus',{headers:{'X-Api-Key':config.apiKey},redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok){await r.body?.cancel();return;}const rows=JSON.parse((await readBoundedResponse(r,1024*1024)).toString('utf8'));if(!Array.isArray(rows))return;for(const held of this.holds.keys())if(held.startsWith(key+'|'))this.holds.delete(held);for(const row of rows){const until=Date.parse(row.disabledTill);if(Number.isInteger(row.indexerId)&&until>this.clock())this.holds.set(key+'|'+row.indexerId,until);}}catch{}})();this.healthChecks.set(key,{until:this.clock()+60000,promise});if(this.healthChecks.size>20)this.healthChecks.delete(this.healthChecks.keys().next().value);await promise;
 }
 // At most concurrency requests are waited for at once. One that a search has stopped waiting for gives its place
 // to the next (release) and finishes beside them: there is never more than one of those for an indexer.
 async slot(fn){
  while(this.active>=this.concurrency)await new Promise(resolve=>this.waiters.push(resolve));
  this.active++;let held=true;const release=()=>{if(!held)return;held=false;this.active--;this.waiters.shift()?.();};
  try{return await fn(release);}finally{release();}
 }
 // Each failure in a row makes the wait longer. A success takes one step back, as upstream's provider status.
 failed(source){const level=Math.min(backoffSeconds.length-1,(this.levels.get(source)||0)+1);this.levels.set(source,level);this.failures.set(source,this.clock()+backoffSeconds[level]*1000);if(this.levels.size>2000){const oldest=this.levels.keys().next().value;this.levels.delete(oldest);this.failures.delete(oldest);}}
 // How long the indexer took the last time, as far as it is known.
 paced(source,ms){this.pace.delete(source);this.pace.set(source,ms);if(this.pace.size>2000)this.pace.delete(this.pace.keys().next().value);}
 succeeded(source){const level=(this.levels.get(source)||0)-1;if(level>0)this.levels.set(source,level);else this.levels.delete(source);this.failures.delete(source);}
 // The pages of one indexer for one set of categories. A full page means the indexer may hold more: the next
 // page is asked, until a page is short or repeats rows (indexers that ignore offset).
 async pages(config,query,id,categories,signal,flight,before=0){
  const items=[],seen=new Set();let pages=0,limited=false;flight.progress={items,pages:before};
  for(let page=0;page<this.maxPages;page++){
   const params=new URLSearchParams({query});for(const value of categories)params.append('categories',String(value));
   params.set('type','search');params.set('limit',String(this.pageSize));if(page)params.set('offset',String(page*this.pageSize));params.set('indexerIds',String(id));
   const url=new URL(config.baseUrl+'/api/v1/search');url.search=params;
   let rows;
   try{
    const response=await this.fetcher(url,{redirect:'error',headers:{'X-Api-Key':config.apiKey},signal});
    if(!response.ok){await response.body?.cancel();throw Object.assign(Error('indexer_http_error'),{code:'http_'+response.status});}
    rows=JSON.parse((await readBoundedResponse(response,8*1024*1024)).toString('utf8'));if(!Array.isArray(rows))throw Error('invalid_indexer_response');
   }catch(error){if(!page)throw error;limited=true;break;} // Keep the pages already read.
   pages++;const own=rows.filter(r=>r?.indexerId===id);let added=0;
   for(const row of own){const identity=String(row.guid||row.downloadUrl||row.magnetUrl||row.infoUrl||row.title);if(seen.has(identity))continue;seen.add(identity);items.push(row);added++;}
   flight.progress={items,pages:before+pages};
   if(own.length<this.pageSize||!added)break;
   if(page+1>=this.maxPages)limited=true;
  }
  return {items,pages,limited};
 }
 // One indexer: an answer that is already known ({value}), or the request that is under way ({flight}).
 start(config,query,id,category,fallbackCategory){
  const account=createHash('sha256').update(config.baseUrl+'|'+config.apiKey).digest('hex'),source=account+'|'+id,categories=[...new Set((Array.isArray(category)?category:[category]).map(Number).filter(value=>Number.isSafeInteger(value)&&value>0))];
  // The wider category is asked only for words, and only when the first categories do not hold it already.
  const wider=query&&Number.isSafeInteger(fallbackCategory)&&fallbackCategory>0&&categories.length&&!categories.includes(fallbackCategory)?fallbackCategory:null,key=[source,categories.join(',')+(wider?'+'+wider:''),query.toLowerCase()].join('|');
  const cached=this.cache.get(key);if(cached?.until>this.clock())return {value:{...cached.result,cached:true}};
  const running=this.flights.get(key);if(running)return {flight:running};
  if(this.holds.get(source)>this.clock())return {value:{id,status:'unavailable',code:'prowlarr_backoff',items:[],retryAt:this.holds.get(source)}};
  if(this.failures.get(source)>this.clock())return {value:{id,status:'cooldown',items:[],retryAt:this.failures.get(source)}};
  // An indexer that is still working on an earlier search is not asked a second thing at the same time.
  if(this.overdue.get(source)>0)return {value:{id,status:'timeout',code:'indexer_timeout',items:[]}};
  const flight={source,running:false,late:false,progress:{items:[],pages:0}};
  flight.promise=this.slot(async release=>{
   const start=this.clock();flight.running=true;flight.release=release;
   try{
    const signal=AbortSignal.timeout(this.timeoutMs);let found=await this.pages(config,query,id,categories,signal,flight),widened=false;
    // Nothing in the magazine category: many trackers file magazines under books, so that category is asked once.
    if(!found.items.length&&wider){
     const more=await this.pages(config,query,id,[wider],signal,flight,found.pages).catch(()=>null);
     if(more?.items.length){found={...more,pages:found.pages+more.pages};widened=true;}
    }
    const result={id,status:'responded',durationMs:this.clock()-start,pages:found.pages,limited:found.limited,items:found.items,...(widened?{widened:true}:{})};
    this.succeeded(source);this.paced(source,result.durationMs);this.cache.set(key,{until:this.clock()+300000,result});if(this.cache.size>300)this.cache.delete(this.cache.keys().next().value);return result;
   }catch(error){this.failed(source);if(error.name==='TimeoutError')this.paced(source,this.timeoutMs);return {id,status:error.name==='TimeoutError'?'timeout':'error',code:error.name==='TimeoutError'?'indexer_timeout':typeof error.code==='string'?error.code:'indexer_unavailable',durationMs:this.clock()-start,items:[]};}
  }).finally(()=>{
   this.flights.delete(key);
   if(flight.late){const left=(this.overdue.get(source)||1)-1;if(left>0)this.overdue.set(source,left);else this.overdue.delete(source);}
  });
  this.flights.set(key,flight);return {flight};
 }
 // What a search takes from an indexer that has not finished when the search stops waiting.
 unfinished(flight,id,waitedMs){
  // Pages that were read are kept. More may follow, so the result is marked as limited.
  if(flight.progress.pages>0)return {id,status:'responded',durationMs:waitedMs,pages:flight.progress.pages,limited:true,items:[...flight.progress.items]};
  if(flight.running)this.paced(flight.source,Math.max(this.pace.get(flight.source)||0,waitedMs+1));
  if(flight.running&&!flight.late){flight.late=true;this.overdue.set(flight.source,(this.overdue.get(flight.source)||0)+1);flight.release();}
  return {id,status:'timeout',code:'indexer_timeout',durationMs:waitedMs,items:[]};
 }
 async search(config,query,ids,category,{deadlineMs=this.deadlineMs,slowDeadlineMs=null,fallbackCategory=null}={}){
  const waitMs=Number.isFinite(deadlineMs)&&deadlineMs>0?Math.min(deadlineMs,this.timeoutMs+1000):this.deadlineMs,shortMs=Number.isFinite(slowDeadlineMs)&&slowDeadlineMs>0&&slowDeadlineMs<waitMs?slowDeadlineMs:null;
  let timer,shortTimer;const late=new Promise(resolve=>{timer=setTimeout(resolve,waitMs,LATE);}),early=shortMs?new Promise(resolve=>{shortTimer=setTimeout(resolve,shortMs,LATE);}):null;
  let results;
  try{
   await Promise.race([this.checkHealth(config),late]);
   results=await Promise.all(ids.map(async id=>{
    const entry=this.start(config,query,id,category,fallbackCategory);if(!entry.flight)return entry.value;
    const slow=early&&this.pace.get(entry.flight.source)>waitMs,value=await Promise.race([entry.flight.promise,slow?early:late]);
    return value===LATE?this.unfinished(entry.flight,id,slow?shortMs:waitMs):value;
   }));
  }finally{clearTimeout(timer);clearTimeout(shortTimer);}
  const rows=[];
  // Interleave sources so one large result set cannot hide every other indexer.
  const longest=Math.max(0,...results.map(result=>result.items.length));
  for(let i=0;i<longest;i++)for(const result of results)if(result.items[i])rows.push(result.items[i]);
  rows.sources=results.map(({items,...r})=>({...r,returned:items.length}));rows.partialFailure=results.some(r=>r.status!=='responded');rows.limited=results.some(r=>r.limited===true);
  if(results.every(r=>r.status!=='responded'))throw Object.assign(Error('indexer_search_failed'),{code:'indexer_search_failed',sources:rows.sources});
  return rows;
 }
}
export function pooledIndexerSearch(config,query,ids,category,fetcher=fetch,options){let pool=pools.get(fetcher);if(!pool){pool=new IndexerSearchPool({fetcher});pools.set(fetcher,pool);}return pool.search(config,query,ids,category,options);}
