import {createHash} from 'node:crypto';
import {privateJson} from './private-json.mjs';
import {directUrl,classifyDownload} from './download-hosts.mjs';
import {pinnedRequest,transferReason} from './direct-download-network.mjs';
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
// RSS 2.0 and Atom, read tolerantly without an XML library: no DTD or entity expansion happens here.
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
const unescapeXml=value=>value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi,(whole,name)=>{if(name[0]!=='#')return entities[name.toLowerCase()]??whole;const point=name[1].toLowerCase()==='x'?parseInt(name.slice(2),16):Number(name.slice(1));return point>0&&point<=0x10ffff&&!(point>=0xd800&&point<=0xdfff)?String.fromCodePoint(point):'';}).trim();
const element=(block,name)=>{const match=new RegExp('<'+name+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+name+'\\s*>','i').exec(block);return match?unescapeXml(match[1]):'';};
const attribute=(tag,name)=>{const match=new RegExp('\\s'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')','i').exec(tag);return match?unescapeXml(match[1]??match[2]):'';};
const mediaTypes={'application/pdf':'pdf','application/epub+zip':'epub','application/vnd.comicbook+zip':'cbz','application/x-cbz':'cbz','application/vnd.comicbook-rar':'cbr','application/x-cbr':'cbr'};
const extensionOf=value=>/\.(pdf|epub|cbz|cbr)$/i.exec(value||'')?.[1].toLowerCase()||'';
function feedFilename(title,url,type){
 let basename='';try{basename=decodeURIComponent(new URL(url).pathname.split('/').pop()||'');}catch{}
 const extension=extensionOf(basename)||mediaTypes[String(type||'').split(';')[0].trim().toLowerCase()]||extensionOf(title);if(!extension)return '';
 const clean=value=>value.replace(/[\\/:*?"<>|\x00-\x1f]+/g,' ').replace(/\s+/g,' ').replace(/^[. ]+/,'').trim();
 let stem=clean(extensionOf(title)?title.replace(/\.[a-z]+$/i,''):title)||clean(basename.replace(/\.[a-z]+$/i,''));if(!stem)return '';
 stem=stem.slice(0,170).trim();if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem))stem='issue '+stem;return stem+'.'+extension;
}
// Cuts out each <item>/<entry> block with a single forward scan. A regular expression here re-reads the rest of
// the document for every unclosed opening tag, so a hostile feed of nothing but opening tags could stall the server.
function feedBlocks(text,name){
 const lower=text.toLowerCase(),open='<'+name,close='</'+name,blocks=[];let at=0;
 while(blocks.length<1000){
  const start=lower.indexOf(open,at);if(start<0)break;
  const next=lower[start+open.length];if(next!=='>'&&!/\s/.test(next||'')){at=start+open.length;continue;}
  const end=lower.indexOf(close,start+open.length);if(end<0)break;
  const finish=lower.indexOf('>',end);if(finish<0)break;
  blocks.push(text.slice(start,finish+1));at=finish+1;
 }
 return blocks;
}
export function isXmlFeed(text){return /^\ufeff?\s*(?:<\?xml(?:(?!\?>)[\s\S])*\?>\s*)?(?:<!--(?:(?!-->)[\s\S])*-->\s*)*<(rss|feed|rdf:RDF)[\s>]/i.test(text);}
// Turns RSS items / Atom entries that carry a document into the same {id,url,filename} list
// the JSON format uses. Ordinary article entries are skipped, not treated as errors.
export function parseXmlFeed(text){
 if(typeof text!=='string'||!isXmlFeed(text))throw fail('invalid_direct_feed');
 const atom=/^\ufeff?\s*(?:<\?xml(?:(?!\?>)[\s\S])*\?>\s*)?(?:<!--(?:(?!-->)[\s\S])*-->\s*)*<feed[\s>]/i.test(text),blocks=feedBlocks(text,atom?'entry':'item'),items=[],ids=new Set();
 for(const block of blocks){
  if(items.length>=100)break;const title=element(block,'title');let url='',type='';
  if(atom){const links=(block.match(/<link\s[^>]*>/gi)||[]).map(tag=>({href:attribute(tag,'href'),rel:attribute(tag,'rel')||'alternate',type:attribute(tag,'type')})).filter(link=>link.href);const chosen=links.find(link=>link.rel==='enclosure')||links.find(link=>extensionOf(link.href.split(/[?#]/)[0])||mediaTypes[link.type.toLowerCase()])||links.find(link=>link.rel==='alternate');if(chosen)({href:url,type}=chosen);}
  else{const enclosure=/<enclosure\s[^>]*>/i.exec(block)?.[0];if(enclosure){url=attribute(enclosure,'url');type=attribute(enclosure,'type');}else url=element(block,'link');}
  const filename=feedFilename(title,url,type);if(!url||!filename)continue;
  let source;try{source=classifyDownload(url);}catch{continue;}
  let id=element(block,atom?'id':'guid')||source.url;if(id.length>200)id='sha256-'+createHash('sha256').update(id).digest('hex');if(ids.has(id))continue;ids.add(id);items.push({id,url,filename});
 }
 if(!items.length)throw fail(blocks.length?'direct_feed_no_documents':'direct_feed_empty');
 return {items};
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
   response=await this.request(item.url,{headers:{Accept:'application/json, application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8','Accept-Encoding':'identity'},signal:controller.signal});if(response.statusCode!==200)throw fail([401,403].includes(response.statusCode)?'direct_feed_access_denied':[404,410].includes(response.statusCode)?'direct_feed_not_found':response.statusCode===429?'direct_feed_rate_limited':'direct_feed_unavailable');if(response.headers['content-encoding']&&response.headers['content-encoding']!=='identity')throw fail('direct_feed_encoding');
   if(Number(response.headers['content-length'])>1048576)throw fail('direct_feed_too_large');const parts=[];let bytes=0;for await(const part of response){bytes+=part.length;if(bytes>1048576)throw fail('direct_feed_too_large');parts.push(part);}if(controller.signal.aborted)throw fail('direct_feed_cancelled');
   const body=Buffer.concat(parts).toString('utf8');let document;if(isXmlFeed(body))document=parseXmlFeed(body);else try{document=JSON.parse(body.replace(/^\ufeff/,''));}catch{throw fail('direct_feed_not_json');}
   const preview=parseDirectFeed(document),old=this.state[id],seen=old?.endpointDigest===digest(item.url)?old.seen||[]:[];
   const cache={status:'preview-ready',checkedAt:this.clock(),nextCheckAt:this.clock()+item.intervalMinutes*60000,endpointDigest:digest(item.url),preview,previewDigest:digest([item.url,preview]),seen,autoApproved:old?.endpointDigest===digest(item.url)&&old?.autoApproved===true};this.state[id]=cache;
   await this.persistState(this.state);
   if(automatic&&item.enabled&&item.autoQueue&&!this.stopped){if(!cache.autoApproved)throw fail('direct_feed_preview_required');let queued=0;for(const entry of preview){if(cache.seen.includes(digest(entry.id)))continue;if(cache.seen.length>=10000)throw fail('direct_feed_seen_limit');if(queued>=10){cache.status='more-pending';break;}if(controller.signal.aborted||this.stopped)throw fail('direct_feed_cancelled');await this.directDownloads.queue({url:entry.url,filename:entry.filename,confirmed:true});cache.seen.push(digest(entry.id));queued++;await this.persistState(this.state);}if(cache.status!=='more-pending')cache.status=queued?'queued-new-items':'up-to-date';}
   await this.persistState(this.state);
  }catch(error){const cache=this.state[id]||{},failures=(cache.failures||0)+1;
   // A short outage must not cost a whole interval: ask again after an hour, then less often.
   this.state[id]={...cache,status:'failed',failures,checkedAt:this.clock(),nextCheckAt:this.clock()+Math.min(item.intervalMinutes*60000,3600000*2**Math.min(failures-1,10)),error:controller.signal.aborted&&!this.stopped&&!/^direct_feed_/.test(error.code||'')?'direct_feed_timeout':transferReason(error,'direct_feed_failed')};await this.persistState(this.state);}
  finally{response?.destroy();clearTimeout(timeout);this.controller=null;this.busy=false;}
  return this.status();
 }
 start(){if(this.timer)return;this.stopped=false;this.timer=setInterval(()=>{if(this.busy)return;const item=this.record.items.find(row=>row.enabled&&(!this.state[row.id]?.nextCheckAt||this.state[row.id].nextCheckAt<=this.clock()||this.state[row.id].nextCheckAt>this.clock()+row.intervalMinutes*60000));if(item)this.running=this.refresh(item.id,{automatic:true}).catch(()=>{});},60000);this.timer.unref();}
 async stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;this.controller?.abort();await this.running;}
}
