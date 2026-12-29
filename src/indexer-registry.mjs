import {privateJson} from './private-json.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
import {testFailureReason} from './client-registry.mjs';
import {magnetInfo} from './torrent.mjs';
// Newznab and Torznab indexers set up in Magarr itself, as upstream Settings > Indexers. Each one is searched
// directly. Indexers that Prowlarr holds are still searched through Prowlarr's own API (clients.mjs).
const fail=(status,code,extra={})=>Object.assign(Error(code),{status,code,...extra});
const types={newznab:'usenet',torznab:'torrent'};
// A search layer written for Prowlarr numbers its indexers. Indexers of this registry take numbers from here up,
// far above anything Prowlarr hands out, so the two never meet.
export const firstIndexerNumber=900000001;
const defaultCategories=[7000,7010,7020];
const legacyId='legacy-newznab';
const reasonError=(reason,detail='',message='Indexer request failed')=>Object.assign(Error(message),{reason,detail});
const decode=text=>String(text).replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/,'$1').replace(/&#x([0-9a-f]{1,6});/gi,(all,hex)=>String.fromCodePoint(Math.min(parseInt(hex,16),0x10ffff))).replace(/&#(\d{1,7});/g,(all,number)=>String.fromCodePoint(Math.min(Number(number),0x10ffff))).replace(/&quot;/g,'"').replace(/&apos;|&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
const attribute=(tag,name)=>{const match=new RegExp('\\b'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')','i').exec(tag);return match?decode(match[1]??match[2]):null;};
// Newznab error numbers: 100 to 199 are account and key problems, 429 and 500 the request limit.
function apiError(xml){
 const tag=/<error\b[^>]*>/i.exec(xml)?.[0]||'',code=Number(attribute(tag,'code'))||0;
 if(code>=100&&code<200)return reasonError('unauthorized','code '+code);
 if(code===429||code===500||code===501)return reasonError('limit_reached','code '+code);
 return reasonError('unexpected_response',code?'code '+code:'');
}
// A gateway error or a maintenance page means the indexer is down, not that the address is wrong.
const httpReason=status=>status===401||status===403?'unauthorized':status===404?'not_found':status===429?'limit_reached':status>=502&&status<=504?'unreachable':'unexpected_response';
// Reads a Newznab or Torznab answer. Both are RSS with extra <newznab:attr> or <torznab:attr> values.
export function parseFeed(xml){
 if(typeof xml!=='string')throw reasonError('unexpected_response');
 if(/<error\b/i.test(xml)&&!/<channel\b/i.test(xml))throw apiError(xml);
 if(!/<rss\b/i.test(xml)||!/<channel\b/i.test(xml))throw reasonError('unexpected_response','not a feed');
 const releases=[];
 for(const [,item] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)){
  const text=name=>{const match=new RegExp('<'+name+'\\b[^>]*>([\\s\\S]*?)</'+name+'>','i').exec(item);return match?decode(match[1]).trim():'';};
  const attrs={};for(const [tag] of item.matchAll(/<(?:newznab|torznab):attr\b[^>]*>/gi)){const name=attribute(tag,'name'),value=attribute(tag,'value');if(name&&value!==null&&!(name.toLowerCase() in attrs))attrs[name.toLowerCase()]=value;}
  const enclosure=/<enclosure\b[^>]*>/i.exec(item)?.[0]||'',link=attribute(enclosure,'url')||text('link');
  const whole=value=>{if(value===null||value===undefined||String(value).trim()==='')return null;const number=Number(value);return Number.isSafeInteger(number)&&number>=0?number:null;};
  const size=whole(attrs.size)??whole(text('size'))??whole(attribute(enclosure,'length')),seeders=whole(attrs.seeders),peers=whole(attrs.peers);
  const release={title:text('title'),guid:text('guid')||link,size:size||null,publishDate:text('pubDate')||null,seeders,leechers:seeders!==null&&peers!==null?Math.max(0,peers-seeders):null};
  const magnet=attrs.magneturl||(/^magnet:/i.test(link)?link:'');if(magnet)release.magnetUrl=magnet;
  if(link&&!/^magnet:/i.test(link))release.downloadUrl=link;
  if(/^[a-f0-9]{40}$/i.test(attrs.infohash||''))release.infoHash=attrs.infohash.toLowerCase();
  if(release.title)releases.push(release);
 }
 return releases;
}
function endpoint(value){let url;try{url=new URL(value);}catch{throw fail(400,'invalid_indexer_url');}if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||String(value).length>1000)throw fail(400,'invalid_indexer_url');return url.href.replace(/\/$/,'');}
const publicItem=item=>({id:item.id,number:item.number,name:item.name,type:item.type,protocol:types[item.type],baseUrl:item.baseUrl,apiPath:item.apiPath,hasApiKey:!!item.apiKey,categories:[...item.categories],enableRss:item.enableRss,enableAutomaticSearch:item.enableAutomaticSearch,enableInteractiveSearch:item.enableInteractiveSearch,priority:item.priority,tagIds:[...item.tagIds],minimumSeeders:item.minimumSeeders,downloadClientId:item.downloadClientId});
// Why an indexer request failed, as one fixed word and a short detail. Never the address or the key.
export function indexerFailure(error){
 if(typeof error?.reason==='string')return {reason:error.reason,detail:typeof error.detail==='string'?error.detail:''};
 return testFailureReason(error);
}
export class IndexerRegistry{
 constructor({record={revision:0,items:[]},persist=async()=>{},fetcher=fetch,health=null,tags=null,clients=null,clock=Date.now,timeoutMs=30000,pageSize=100,maxPages=3}={}){Object.assign(this,{record:structuredClone(record),persist,fetcher,health,tags,clients,clock,timeoutMs,pageSize,maxPages});this.busy=false;}
 static async fromRoot(root,options={}){const file=privateJson(root,'indexers.json'),record=await file.read();return new IndexerRegistry({...options,record:{revision:0,items:[],...record},persist:value=>file.write(value)});}
 status(){return {revision:this.record.revision,items:this.record.items.map(publicItem)};}
 byNumber(number){return this.record.items.find(item=>item.number===number)||null;}
 // The indexers of one protocol, in the shape the search layer lists Prowlarr's.
 list(protocol){return this.record.items.filter(item=>types[item.type]===protocol).map(item=>({id:item.number,name:item.name,category:[...item.categories]}));}
 names(){return Object.fromEntries(this.record.items.map(item=>[item.id,item.name]));}
 normalize(value,current=this.record.items,seen=new Set()){
  if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,127}$/.test(value.id)||seen.has(value.id))throw fail(400,'invalid_indexer_id');seen.add(value.id);
  const before=current.find(item=>item.id===value.id);
  if(!Object.hasOwn(types,value.type)||before&&before.type!==value.type)throw fail(400,'invalid_indexer_type');
  if(typeof value.name!=='string'||!value.name.trim()||value.name.length>100||/[\x00-\x1f\x7f]|:\/\//.test(value.name))throw fail(400,'invalid_indexer_name');
  const apiPath=value.apiPath===undefined||value.apiPath===''?'/api':value.apiPath;
  if(typeof apiPath!=='string'||!/^\/[a-zA-Z0-9/._-]{0,200}$/.test(apiPath)||apiPath.includes('..'))throw fail(400,'invalid_indexer_api_path');
  const categories=value.categories===undefined?defaultCategories:value.categories;
  if(!Array.isArray(categories)||!categories.length||categories.length>20||new Set(categories).size!==categories.length||categories.some(id=>!Number.isInteger(id)||id<1||id>999999))throw fail(400,'invalid_indexer_categories');
  for(const key of ['enableRss','enableAutomaticSearch','enableInteractiveSearch'])if(typeof (value[key]??true)!=='boolean')throw fail(400,'invalid_indexer');
  const priority=value.priority??25;if(!Number.isInteger(priority)||priority<1||priority>50)throw fail(400,'invalid_indexer_priority');
  const tagIds=value.tagIds??[],known=this.tags?.get().items||null;
  if(!Array.isArray(tagIds)||tagIds.length>200||new Set(tagIds).size!==tagIds.length||tagIds.some(id=>typeof id!=='string'||known&&!known.some(tag=>tag.id===id)&&!before?.tagIds.includes(id)))throw fail(400,'invalid_indexer_tags');
  const minimumSeeders=value.type==='torznab'?value.minimumSeeders??1:0;
  if(!Number.isInteger(minimumSeeders)||minimumSeeders<0||minimumSeeders>100000||value.type!=='torznab'&&value.minimumSeeders)throw fail(400,'invalid_indexer_minimum_seeders');
  const downloadClientId=value.downloadClientId||null;
  if(downloadClientId!==null){const client=typeof downloadClientId==='string'?this.clients?.status().items.find(entry=>entry.id===downloadClientId):null;if(!this.clients||!client||(['sabnzbd','nzbget','usenet-blackhole','download-station','nzbvortex'].includes(client.type)?'usenet':'torrent')!==types[value.type])throw fail(400,'invalid_indexer_download_client');}
  if(value.clearApiKey!==undefined&&typeof value.clearApiKey!=='boolean'||value.apiKey!==undefined&&(typeof value.apiKey!=='string'||value.apiKey.length>4096||/[\r\n\0]/.test(value.apiKey)))throw fail(400,'invalid_indexer_credentials');
  return {id:value.id,number:before?.number??0,name:value.name.trim(),type:value.type,baseUrl:endpoint(value.baseUrl),apiPath,apiKey:value.clearApiKey?'':value.apiKey||before?.apiKey||'',categories:[...categories],enableRss:value.enableRss??true,enableAutomaticSearch:value.enableAutomaticSearch??true,enableInteractiveSearch:value.enableInteractiveSearch??true,priority,tagIds:[...tagIds],minimumSeeders,downloadClientId};
 }
 async save({expectedRevision,items}={}){
  if(this.busy)throw fail(409,'indexer_registry_busy');if(expectedRevision!==this.record.revision)throw fail(409,'revision_conflict');if(!Array.isArray(items)||items.length>100)throw fail(400,'invalid_indexers');this.busy=true;
  try{
   const seen=new Set(),next=items.map(value=>this.normalize(value,this.record.items,seen));
   let number=Math.max(firstIndexerNumber-1,this.record.lastNumber||0,...this.record.items.map(item=>item.number));
   // A number is never given out twice, so a result of a deleted indexer can never be taken for a new one.
   for(const item of next)if(!item.number)item.number=++number;
   const record={...this.record,revision:this.record.revision+1,lastNumber:number,items:next};
   await this.persist(structuredClone(record));this.record=record;this.health?.keep('indexer:',next.map(item=>item.id));return this.status();
  }finally{this.busy=false;}
 }
 // The Newznab connection of an older build becomes an ordinary indexer, once, with the search settings it had.
 async adoptLegacy(config,rule={}){
  if(!config||this.record.adopted?.includes('newznab')||this.record.items.some(item=>item.id===legacyId))return false;
  const pick=(value,fallback)=>typeof value==='boolean'?value:fallback,number=Math.max(firstIndexerNumber-1,this.record.lastNumber||0,...this.record.items.map(item=>item.number))+1;
  const categories=Array.isArray(rule.categories)&&rule.categories.length?rule.categories:Array.isArray(config.categories)&&config.categories.length?config.categories:defaultCategories;
  const item={id:legacyId,number,name:'Newznab',type:'newznab',baseUrl:endpoint(config.baseUrl),apiPath:config.apiPath||'/api',apiKey:config.apiKey||'',categories:[...categories],enableRss:pick(rule.rss,true),enableAutomaticSearch:pick(rule.automaticSearch,true),enableInteractiveSearch:pick(rule.interactiveSearch,true),priority:Number.isInteger(rule.priority)?rule.priority:25,tagIds:Array.isArray(rule.tagIds)?[...rule.tagIds]:[],minimumSeeders:0,downloadClientId:null};
  const record={...this.record,revision:this.record.revision+1,lastNumber:number,items:[...this.record.items,item],adopted:[...(this.record.adopted||[]),'newznab']};
  await this.persist(structuredClone(record));this.record=record;return true;
 }
 url(item,params){const url=new URL(item.baseUrl+'/'+item.apiPath.replace(/^\/+/,''));if(item.apiKey)params.set('apikey',item.apiKey);url.search=params;return url;}
 async read(item,params,signal){
  // The address carries the API key: it is never logged and never part of an error.
  const response=await this.fetcher(this.url(item,params),{redirect:'error',signal});
  if(!response.ok){await response.body?.cancel();throw reasonError(httpReason(response.status),'HTTP '+response.status);}
  return (await readBoundedResponse(response,16*1024*1024)).toString('utf8');
 }
 // One search of one indexer. An empty query reads its newest releases (the RSS sync).
 // deadlineMs is how long the search that asks is willing to wait: the request is given up then.
 async search(number,query,categories,{deadlineMs}={}){
  const item=this.byNumber(number);if(!item)throw fail(400,'unknown_indexer');
  const key='indexer:'+item.id,started=this.clock();
  if(this.health?.waiting(key))return {id:number,status:'cooldown',items:[],retryAt:this.health.retryAt(key)};
  const chosen=[...new Set((Array.isArray(categories)?categories:categories?[categories]:item.categories).map(Number).filter(value=>Number.isSafeInteger(value)&&value>0))],cat=(chosen.length?chosen:item.categories).join(',');
  const rows=[],seen=new Set(),signal=AbortSignal.timeout(Number.isFinite(deadlineMs)&&deadlineMs>0?Math.min(this.timeoutMs,deadlineMs):this.timeoutMs),maxPages=query?this.maxPages:1;let limited=false,pages=0;
  try{
   for(let page=0;page<maxPages;page++){
    const params=new URLSearchParams({t:'search',cat,limit:String(this.pageSize)});if(query)params.set('q',query);if(page)params.set('offset',String(page*this.pageSize));
    let found;try{found=parseFeed(await this.read(item,params,signal));}catch(error){if(!page)throw error;limited=true;break;} // Keep the pages already read.
    pages++;let added=0;
    for(const release of found){const identity=String(release.guid||release.downloadUrl||release.magnetUrl||release.title);if(seen.has(identity))continue;seen.add(identity);rows.push({...release,indexerId:number,indexerName:item.name});added++;}
    if(found.length<this.pageSize||!added)break;
    if(page+1>=maxPages)limited=true;
   }
   this.health?.succeeded(key);
   return {id:number,status:'responded',durationMs:this.clock()-started,pages,limited,items:rows};
  }catch(error){
   const why=indexerFailure(error);this.health?.failed(key,why);
   return {id:number,status:why.detail==='timeout'?'timeout':'error',code:why.detail==='timeout'?'indexer_timeout':'indexer_'+why.reason,durationMs:this.clock()-started,items:[]};
  }
 }
 // Tests a saved indexer by id, or the values of an open form ({item}) before they are saved.
 async test(target,{timeoutMs=20000}={}){
  let item;
  if(target&&typeof target==='object')item=this.normalize(target.item);
  else{item=this.record.items.find(entry=>entry.id===target);if(!item)throw fail(400,'unknown_indexer');}
  const signal=AbortSignal.timeout(Math.min(this.timeoutMs,timeoutMs));
  try{
   const caps=await this.read(item,new URLSearchParams({t:'caps'}),signal);
   if(/<error\b/i.test(caps)&&!/<caps\b/i.test(caps))throw apiError(caps);
   if(!/<caps\b/i.test(caps))throw reasonError('unexpected_response','not an indexer');
   // Many indexers answer caps without a key, so a search of one release proves the key.
   parseFeed(await this.read(item,new URLSearchParams({t:'search',cat:item.categories.join(','),limit:'1'}),signal));
   if(typeof target!=='object')this.health?.succeeded('indexer:'+item.id);
   return {id:item.id,ok:true};
  }catch(error){if(error?.status)throw error;throw fail(502,'indexer_test_failed',indexerFailure(error));}
 }
 // The connection to Prowlarr, tested with the typed values. A blank key is the saved one, and only for the saved address.
 async testProwlarr(input={},{timeoutMs=20000}={}){
  const saved=await Promise.resolve().then(()=>this.prowlarrConfig?.()).catch(()=>null),baseUrl=endpoint(input?.baseUrl??saved?.baseUrl),typed=typeof input?.apiKey==='string'&&input.apiKey?input.apiKey:null,apiKey=typed??(saved&&endpoint(saved.baseUrl)===baseUrl?saved.apiKey:null);
  if(typeof apiKey!=='string'||!apiKey||apiKey.length>4096||/[\r\n\0]/.test(apiKey))throw fail(400,'invalid_indexer_credentials');
  try{
   const response=await this.fetcher(baseUrl+'/api/v1/indexer',{headers:{'X-Api-Key':apiKey},redirect:'error',signal:AbortSignal.timeout(Math.min(this.timeoutMs,timeoutMs))});
   if(!response.ok){await response.body?.cancel();throw reasonError(httpReason(response.status),'HTTP '+response.status);}
   const text=(await readBoundedResponse(response,4194304)).toString('utf8');let rows;try{rows=JSON.parse(text);}catch{throw reasonError('unexpected_response','not Prowlarr');}
   if(!Array.isArray(rows))throw reasonError('unexpected_response','not Prowlarr');
   return {id:'prowlarr',ok:true,indexers:rows.length};
  }catch(error){if(error?.status)throw error;throw fail(502,'indexer_test_failed',indexerFailure(error));}
 }
 // The scheduled check of one saved indexer, or of the saved Prowlarr connection ('prowlarr'): the requests Test
 // makes, and the answer is kept for System > Status.
 async check(id,options){
  const key='indexer:'+id;
  try{if(id==='prowlarr'){await this.testProwlarr({},options);this.health?.succeeded(key);}else await this.test(id,options);return {id,ok:true};}
  catch(error){if(error?.code!=='indexer_test_failed')throw error;const why={reason:error.reason,detail:error.detail};this.health?.failed(key,why);return {id,ok:false,...why};}
 }
 trusted(item,link){let url;try{url=new URL(link);}catch{throw Error('Untrusted download endpoint');}if(url.origin!==new URL(item.baseUrl).origin||url.username||url.password)throw Error('Untrusted download endpoint');return url;}
 // A magnet link, a link that redirects to one, or the torrent file itself. Any other redirect is refused.
 async fetchTorrent(release){
  const item=this.byNumber(release.indexerId);if(!item||item.type!=='torznab')throw Error('Untrusted torrent download endpoint');
  const link=release.downloadUrl||release.magnetUrl,direct=magnetInfo(link);if(direct)return direct;
  const response=await this.fetcher(this.trusted(item,link),{redirect:'manual',signal:AbortSignal.timeout(60000)});
  if(response.status>=300&&response.status<400){const magnet=magnetInfo(response.headers.get('location')||'');await response.body?.cancel();if(!magnet)throw Error('Torrent retrieval redirected');return magnet;}
  if(!response.ok){await response.body?.cancel();throw Error('Torrent retrieval HTTP '+response.status);}
  return readBoundedResponse(response,4*1024*1024);
 }
 async getNzb(release){
  const item=this.byNumber(release.indexerId);if(!item||item.type!=='newznab')throw Error('Untrusted NZB download endpoint');
  const response=await this.fetcher(this.trusted(item,release.downloadUrl),{redirect:'error',signal:AbortSignal.timeout(60000)});
  if(!response.ok){await response.body?.cancel();throw Error('NZB retrieval HTTP '+response.status);}
  const bytes=await readBoundedResponse(response,16*1024*1024),text=bytes.toString('utf8');if(!/<nzb\b/i.test(text)||/<error\b/i.test(text))throw Error('Invalid NZB payload');return bytes;
 }
}
const notConfigured=error=>error?.code==='connection_not_configured'||/not configured|credential missing/i.test(error?.message||'');
// One indexer list for the search layer: Prowlarr's indexers and the registry's, behind the calls it already makes.
export function combinedIndexers({prowlarr,registry,health=null}){
 const own=id=>registry.byNumber(id);
 // Prowlarr itself is one source in System > Status: its indexer list is the call that shows whether it answers.
 const inventory=async protocol=>{try{const rows=await prowlarr.indexers(protocol);health?.succeeded('indexer:prowlarr');return rows;}catch(error){if(!notConfigured(error))health?.failed('indexer:prowlarr',testFailureReason(error));else health?.succeeded('indexer:prowlarr');throw error;}};
 return {
  async indexers(protocol){
   const direct=registry.list(protocol);
   try{return [...await inventory(protocol),...direct];}catch(error){if(!direct.length)throw error;return direct;}
  },
  async search(query,ids,category,options){
   const list=Array.isArray(ids)?ids:[ids],mine=list.filter(id=>own(id)),theirs=list.filter(id=>!own(id)),parts=[];
   await Promise.all([
    ...(theirs.length?[(async()=>{try{const rows=await prowlarr.search(query,Array.isArray(ids)?theirs:theirs[0],category,options);parts.push({rows,sources:Array.isArray(rows.sources)?rows.sources:theirs.map(id=>({id,status:'responded',returned:rows.filter(row=>row?.indexerId===id).length})),limited:rows.limited===true,failed:rows.partialFailure===true});}catch(error){if(notConfigured(error)&&mine.length)return;if(!mine.length)throw error;parts.push({rows:[],sources:Array.isArray(error?.sources)?error.sources:theirs.map(id=>({id,status:'error',code:typeof error?.code==='string'?error.code:'indexer_unavailable',returned:0})),limited:false,failed:true});}})()]:[]),
    ...mine.map(async id=>{const {items,...report}=await registry.search(id,query,category,options);parts.push({rows:items,sources:[{...report,returned:items.length}],limited:report.limited===true,failed:report.status!=='responded'});})
   ]);
   // Interleave sources so one large result set cannot hide every other indexer.
   const rows=[],longest=Math.max(0,...parts.map(part=>part.rows.length));
   for(let index=0;index<longest;index++)for(const part of parts)if(part.rows[index])rows.push(part.rows[index]);
   rows.sources=parts.flatMap(part=>part.sources);rows.partialFailure=parts.some(part=>part.failed);rows.limited=parts.some(part=>part.limited);
   if(rows.sources.length&&rows.sources.every(source=>source.status!=='responded'))throw Object.assign(Error('indexer_search_failed'),{code:'indexer_search_failed',sources:rows.sources});
   return rows;
  },
  fetchTorrent(release){return own(release?.indexerId)?registry.fetchTorrent(release):prowlarr.fetchTorrent(release);},
  getNzb(release){return own(release?.indexerId)?registry.getNzb(release):prowlarr.getNzb(release);}
 };
}
// The per-indexer search settings the search layer asks for: the registry's own for its indexers, the saved
// policy rows for the ones Prowlarr holds.
export function indexerSettings({registry,policy}){
 const own=id=>{const match=/^prowlarr-(\d{1,15})$/.exec(String(id));return match?registry.byNumber(Number(match[1])):null;};
 return {
  settings:()=>policy.settings(),
  allows(id,mode,context={}){const item=own(id);if(!item)return policy.allows(id,mode,context);const flag={rss:'enableRss',automatic:'enableAutomaticSearch',interactive:'enableInteractiveSearch'}[mode];if(!flag||!item[flag])return false;return !item.tagIds.length||policy.matchesTags(item.tagIds,context);},
  priority(id){const item=own(id);return item?item.priority:policy.priority(id);},
  categories(id){const item=own(id);return item?[...item.categories]:policy.categories(id);},
  minimumSeeders(id){const item=own(id);return item?item.minimumSeeders:policy.minimumSeeders(id);},
  downloadClientId(id){return own(id)?.downloadClientId||null;}
 };
}
