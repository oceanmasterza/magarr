import {createHash} from 'node:crypto';
import {privateJson} from './private-json.mjs';
import {directUrl,classifyDownload} from './download-hosts.mjs';
import {pinnedRequest} from './direct-download-network.mjs';
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function validate(items){
 if(!Array.isArray(items)||items.length>10)throw fail('invalid_direct_feeds');const ids=new Set();
 for(const item of items){if(!item||typeof item.id!=='string'||!/^[a-zA-Z0-9-]{1,64}$/.test(item.id)||ids.has(item.id)||typeof item.name!=='string'||!item.name.trim()||item.name.length>100||typeof item.enabled!=='boolean'||typeof item.autoQueue!=='boolean'||!Number.isInteger(item.intervalMinutes)||item.intervalMinutes<60||item.intervalMinutes>10080)throw fail('invalid_direct_feeds');directUrl(item.url);ids.add(item.id);}
}
export function parseDirectFeed(value){
 if(!value||!Array.isArray(value.items)||value.items.length>100)throw fail('invalid_direct_feed');const ids=new Set();
 return value.items.map(item=>{if(!item||typeof item.id!=='string'||!item.id||item.id.length>200||ids.has(item.id)||typeof item.filename!=='string'||item.filename.length>180||!/^[^\\/:*?"<>|\x00-\x1f]+\.(pdf|epub|cbz|cbr)$/i.test(item.filename)||item.filename.startsWith('.')||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(item.filename))throw fail('invalid_direct_feed_item');const source=classifyDownload(item.url);ids.add(item.id);return {id:item.id,filename:item.filename,url:source.url,provider:source.provider};});
}
export class DirectFeeds{
 constructor({directDownloads,record={revision:0,items:[]},state={},persist=async()=>{},persistState=async()=>{},request=pinnedRequest,clock=Date.now}){validate(record.items);if(!Number.isSafeInteger(record.revision)||record.revision<0)throw fail('invalid_direct_feeds');Object.assign(this,{directDownloads,record,state,persist,persistState,request,clock});}
 static async fromRoot(root,directDownloads){const settings=privateJson(root,'direct-feeds.json'),cache=privateJson(root,'direct-feed-state.json');return new DirectFeeds({directDownloads,record:await settings.read(),state:await cache.read(),persist:value=>settings.write(value),persistState:value=>cache.write(value)});}
 status(){return {revision:this.record.revision,items:this.record.items.map(({url,...item})=>{const cache=this.state[item.id];return {...item,endpointHost:new URL(url).host,configured:true,status:cache?.status||'not-checked',checkedAt:cache?.checkedAt||null,nextCheckAt:cache?.nextCheckAt||null,error:cache?.error||null,seenCount:cache?.seen?.length||0,previewDigest:cache?.previewDigest||null,preview:(cache?.preview||[]).map(({url,...row})=>({...row,host:new URL(url).host,seen:!!cache.seen?.includes(digest(row.id))}))};})};}
 async save({items,expectedRevision,confirmed=false}){
  if(this.busy)throw fail('direct_feeds_busy',409);this.busy=true;
  try{if(expectedRevision!==this.record.revision)throw fail('revision_conflict',409);if(!Array.isArray(items))throw fail('invalid_direct_feeds');
   const next=items.map(item=>({id:item.id,name:item.name,url:item.url||this.record.items.find(old=>old.id===item.id)?.url,enabled:item.enabled,autoQueue:item.autoQueue,intervalMinutes:item.intervalMinutes}));validate(next);
   const state=structuredClone(this.state);
   for(let index=0;index<next.length;index++){const item=next[index],old=this.record.items.find(row=>row.id===item.id),cache=state[item.id],changed=old?.url!==item.url;
    if(item.autoQueue&&(!old?.autoQueue||changed)){
     if(confirmed!==true||!cache?.previewDigest||cache.endpointDigest!==digest(item.url)||cache.checkedAt+1800000<this.clock()||items[index].previewDigest!==cache.previewDigest)throw fail('direct_feed_preview_required',409);
     // Enabling starts with future items. Existing preview items become a baseline.
     cache.seen=[...new Set([...(cache.seen||[]),...cache.preview.map(row=>digest(row.id))])];if(cache.seen.length>10000)throw fail('direct_feed_seen_limit');cache.autoApproved=true;
    }else if(changed)delete state[item.id];
   }
   for(const id of Object.keys(state))if(!next.some(item=>item.id===id))delete state[id];
   // Persist baseline first: a crash must not enable automatic historical downloads.
   await this.persistState(state);const record={revision:this.record.revision+1,items:next};await this.persist(record);this.state=state;this.record=record;return this.status();
  }finally{this.busy=false;}
 }
 async refresh(id,{automatic=false}={}){
  if(this.busy)throw fail('direct_feeds_busy',409);const item=this.record.items.find(row=>row.id===id);if(!item)throw fail('direct_feed_missing',404);if(!automatic&&this.state[id]?.checkedAt+10000>this.clock())throw fail('direct_feed_rate_limited',429);
  this.busy=true;const controller=new AbortController();this.controller=controller;const timeout=setTimeout(()=>controller.abort(),30000);timeout.unref();let response;
  try{
   response=await this.request(item.url,{headers:{Accept:'application/json','Accept-Encoding':'identity'},signal:controller.signal});if(response.statusCode!==200)throw fail('direct_feed_unavailable');if(response.headers['content-encoding']&&response.headers['content-encoding']!=='identity')throw fail('direct_feed_encoding');
   if(Number(response.headers['content-length'])>1048576)throw fail('direct_feed_too_large');const parts=[];let bytes=0;for await(const part of response){bytes+=part.length;if(bytes>1048576)throw fail('direct_feed_too_large');parts.push(part);}if(controller.signal.aborted)throw fail('direct_feed_cancelled');
   const preview=parseDirectFeed(JSON.parse(Buffer.concat(parts).toString('utf8'))),old=this.state[id],seen=old?.endpointDigest===digest(item.url)?old.seen||[]:[];
   const cache={status:'preview-ready',checkedAt:this.clock(),nextCheckAt:this.clock()+item.intervalMinutes*60000,endpointDigest:digest(item.url),preview,previewDigest:digest([item.url,preview]),seen,autoApproved:old?.endpointDigest===digest(item.url)&&old?.autoApproved===true};this.state[id]=cache;
   await this.persistState(this.state);
   if(automatic&&item.enabled&&item.autoQueue&&!this.stopped){if(!cache.autoApproved)throw fail('direct_feed_preview_required');let queued=0;for(const entry of preview){if(cache.seen.includes(digest(entry.id)))continue;if(cache.seen.length>=10000)throw fail('direct_feed_seen_limit');if(queued>=10){cache.status='more-pending';break;}if(controller.signal.aborted||this.stopped)throw fail('direct_feed_cancelled');await this.directDownloads.queue({url:entry.url,filename:entry.filename,confirmed:true});cache.seen.push(digest(entry.id));queued++;await this.persistState(this.state);}if(cache.status!=='more-pending')cache.status=queued?'queued-new-items':'up-to-date';}
   await this.persistState(this.state);
  }catch(error){const cache=this.state[id]||{};this.state[id]={...cache,status:'failed',checkedAt:this.clock(),nextCheckAt:this.clock()+item.intervalMinutes*60000,error:/^[a-z_]+$/.test(error.code||'')?error.code:'direct_feed_failed'};await this.persistState(this.state);}
  finally{response?.destroy();clearTimeout(timeout);this.controller=null;this.busy=false;}
  return this.status();
 }
 start(){if(this.timer)return;this.stopped=false;this.timer=setInterval(()=>{if(this.busy)return;const item=this.record.items.find(row=>row.enabled&&(!this.state[row.id]?.nextCheckAt||this.state[row.id].nextCheckAt<=this.clock()));if(item)this.running=this.refresh(item.id,{automatic:true}).catch(()=>{});},60000);this.timer.unref();}
 async stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;this.controller?.abort();await this.running;}
}
