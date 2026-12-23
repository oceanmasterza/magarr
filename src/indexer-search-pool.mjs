import {createHash} from 'node:crypto';
import {readBoundedResponse} from './bounded-response.mjs';
const pools=new WeakMap();
export class IndexerSearchPool{
 constructor({fetcher=fetch,clock=Date.now,timeoutMs=60000,concurrency=6,health=true,pageSize=100,maxPages=3}={}){Object.assign(this,{fetcher,clock,timeoutMs,concurrency,health,pageSize,maxPages});this.active=0;this.waiters=[];this.cache=new Map();this.flights=new Map();this.failures=new Map();this.holds=new Map();this.healthChecks=new Map();}
 async checkHealth(config){if(!this.health)return;const key=createHash('sha256').update(config.baseUrl+'|'+config.apiKey).digest('hex'),old=this.healthChecks.get(key);if(old?.until>this.clock())return old.promise;
  const promise=(async()=>{try{const r=await this.fetcher(config.baseUrl+'/api/v1/indexerstatus',{headers:{'X-Api-Key':config.apiKey},redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok){await r.body?.cancel();return;}const rows=JSON.parse((await readBoundedResponse(r,1024*1024)).toString('utf8'));if(!Array.isArray(rows))return;for(const held of this.holds.keys())if(held.startsWith(key+'|'))this.holds.delete(held);for(const row of rows){const until=Date.parse(row.disabledTill);if(Number.isInteger(row.indexerId)&&until>this.clock())this.holds.set(key+'|'+row.indexerId,until);}}catch{}})();this.healthChecks.set(key,{until:this.clock()+60000,promise});if(this.healthChecks.size>20)this.healthChecks.delete(this.healthChecks.keys().next().value);await promise;
 }
 async slot(fn){while(this.active>=this.concurrency)await new Promise(resolve=>this.waiters.push(resolve));this.active++;try{return await fn();}finally{this.active--;this.waiters.shift()?.();}}
 async one(config,query,id,category){
  const account=createHash('sha256').update(config.baseUrl+'|'+config.apiKey).digest('hex'),source=account+'|'+id,categories=[...new Set((Array.isArray(category)?category:[category]).map(Number).filter(value=>Number.isSafeInteger(value)&&value>0))],key=[source,categories.join(','),query.toLowerCase()].join('|');
  const cached=this.cache.get(key);if(cached?.until>this.clock())return {...cached.result,cached:true};
  if(this.flights.has(key))return this.flights.get(key);
  if(this.holds.get(source)>this.clock())return {id,status:'unavailable',code:'prowlarr_backoff',items:[],retryAt:this.holds.get(source)};
  if(this.failures.get(source)>this.clock())return {id,status:'cooldown',items:[],retryAt:this.failures.get(source)};
  const flight=this.slot(async()=>{
   const start=this.clock();
   try{
    // A full page means the indexer may hold more. Ask for the next page, and
    // stop when a page is short or repeats rows (indexers that ignore offset).
    const items=[],seen=new Set(),deadline=AbortSignal.timeout(this.timeoutMs);let pages=0,limited=false;
    for(let page=0;page<this.maxPages;page++){
     const params=new URLSearchParams({query});for(const value of categories)params.append('categories',String(value));
     params.set('type','search');params.set('limit',String(this.pageSize));if(page)params.set('offset',String(page*this.pageSize));params.set('indexerIds',String(id));
     const url=new URL(config.baseUrl+'/api/v1/search');url.search=params;
     let rows;
     try{
      const response=await this.fetcher(url,{redirect:'error',headers:{'X-Api-Key':config.apiKey},signal:deadline});
      if(!response.ok){await response.body?.cancel();throw Object.assign(Error('indexer_http_error'),{code:'http_'+response.status});}
      rows=JSON.parse((await readBoundedResponse(response,8*1024*1024)).toString('utf8'));if(!Array.isArray(rows))throw Error('invalid_indexer_response');
     }catch(error){if(!page)throw error;limited=true;break;} // Keep the pages already read.
     pages++;const own=rows.filter(r=>r?.indexerId===id);let added=0;
     for(const row of own){const identity=String(row.guid||row.downloadUrl||row.magnetUrl||row.infoUrl||row.title);if(seen.has(identity))continue;seen.add(identity);items.push(row);added++;}
     if(own.length<this.pageSize||!added)break;
     if(page+1>=this.maxPages)limited=true;
    }
    const result={id,status:'responded',durationMs:this.clock()-start,pages,limited,items};
    this.failures.delete(source);this.cache.set(key,{until:this.clock()+300000,result});if(this.cache.size>300)this.cache.delete(this.cache.keys().next().value);return result;
   }catch(error){this.failures.set(source,this.clock()+120000);return {id,status:error.name==='TimeoutError'?'timeout':'error',code:error.name==='TimeoutError'?'indexer_timeout':typeof error.code==='string'?error.code:'indexer_unavailable',durationMs:this.clock()-start,items:[]};}
  });this.flights.set(key,flight);try{return await flight;}finally{this.flights.delete(key);}
 }
 async search(config,query,ids,category){
  await this.checkHealth(config);
  const results=await Promise.all(ids.map(id=>this.one(config,query,id,category))),rows=[];
  // Interleave sources so one large result set cannot hide every other indexer.
  const longest=Math.max(0,...results.map(result=>result.items.length));
  for(let i=0;i<longest;i++)for(const result of results)if(result.items[i])rows.push(result.items[i]);
  rows.sources=results.map(({items,...r})=>({...r,returned:items.length}));rows.partialFailure=results.some(r=>r.status!=='responded');rows.limited=results.some(r=>r.limited===true);
  if(results.every(r=>r.status!=='responded'))throw Object.assign(Error('indexer_search_failed'),{code:'indexer_search_failed',sources:rows.sources});
  return rows;
 }
}
export function pooledIndexerSearch(config,query,ids,category,fetcher=fetch){let pool=pools.get(fetcher);if(!pool){pool=new IndexerSearchPool({fetcher});pools.set(fetcher,pool);}return pool.search(config,query,ids,category);}
