import {createHash} from 'node:crypto';
import {readBoundedResponse} from './bounded-response.mjs';
import {privateJson} from './private-json.mjs';
import {GoogleBooks} from './google-books.mjs';
import {remoteMetadataTtlHours} from './metadata-cache.mjs';
const defaults={enabledPocketmags:true,enabledGoogleBooks:true};
const fail=(status,code)=>Object.assign(Error(code),{status,code});
const clean=(value,max=300)=>typeof value==='string'?value.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max):'';
const normalized=value=>clean(value).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const candidate=(source,id,title,sourceUrl,extra={})=>({id:source+'-'+createHash('sha256').update(String(id)).digest('hex').slice(0,20),title:clean(title),source,sourceUrl,publisher:'',language:'',recordType:'publication-title',circulationStatus:'unverified',latestIssueVerified:false,...extra});
export function pocketmagsTitles(html){
 const match=html.match(/<script\b(?=[^>]*\bid=["']__NUXT_DATA__["'])[^>]*>([\s\S]*?)<\/script>/i);if(!match)throw fail(502,'publication_provider_layout_changed');
 let data;try{data=JSON.parse(match[1]);}catch{throw fail(502,'publication_provider_invalid');}if(!Array.isArray(data)||data.length>100000)throw fail(502,'publication_provider_invalid');
 const ref=index=>Number.isInteger(index)&&index>=0&&index<data.length?data[index]:undefined;
 const result=data.find(value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.hasOwn(value,'titles')&&Object.hasOwn(value,'specialIssues')&&Object.hasOwn(value,'regularIssues'));
 const rows=result&&ref(result.titles);if(!Array.isArray(rows))throw fail(502,'publication_provider_layout_changed');
 const items=[];for(const index of rows.slice(0,200)){const row=ref(index);if(!row||ref(row.kind)!=='title')continue;const title=clean(ref(row.titleName)),href=ref(row.href);if(!title||typeof href!=='string')continue;let url;try{url=new URL(href,'https://pocketmags.com');}catch{continue;}if(url.protocol!=='https:'||url.hostname!=='pocketmags.com'||url.username||url.password||url.hash)continue;
  items.push(candidate('Pocketmags',ref(row.titleId)??url.pathname,title,url.href,{coverage:'Retailer title catalogue; listing does not confirm current circulation or issue completeness.'}));
 }return items;
}
export function googleMagazineTitles(data){if(!data||typeof data!=='object'||data.items!==undefined&&!Array.isArray(data.items))throw fail(502,'publication_provider_invalid');const items=[];for(const row of (data.items||[]).slice(0,40)){const info=row.volumeInfo;if(!info||info.printType!=='MAGAZINE'||!clean(info.title)||typeof row.id!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(row.id))continue;items.push(candidate('Google Books',row.id,info.title,'https://books.google.com/books?id='+encodeURIComponent(row.id),{publisher:clean(info.publisher),language:clean(info.language,20),coverage:'Magazine volume index; distinct titles are deduplicated, current circulation and latest issue are not verified.'}));}return items;}
export class PublicationDiscovery{
 constructor({fetcher=fetch,clock=Date.now,record,persist=async()=>{},metadataCache}={}){Object.assign(this,{fetcher,clock,persist,metadataCache});this.record={revision:record?.revision??0,settings:{enabledPocketmags:record?.settings?.enabledPocketmags??true,enabledGoogleBooks:record?.settings?.enabledGoogleBooks??true},googleBooksApiKey:record?.googleBooksApiKey||''};this.cache=new Map();this.lastRequest=null;this.busy=false;this.saving=false;this.google=new GoogleBooks({fetcher,clock,getKey:()=>this.record.googleBooksApiKey,metadataCache});}
 static async fromRoot(root,{metadataCache}={}){const storage=privateJson(root,'publication-discovery.json');return new PublicationDiscovery({record:await storage.read(),persist:record=>storage.write(record),metadataCache});}
 status(){return {revision:this.record.revision,settings:structuredClone(this.record.settings),hasGoogleBooksApiKey:Boolean(this.record.googleBooksApiKey),providers:[{name:'Pocketmags',setting:'enabledPocketmags',role:'Primary title catalogue',coverage:'Retailer listings; not all magazines or confirmed current circulation.'},{name:'Google Books',setting:'enabledGoogleBooks',role:'Fallback when no exact primary title matches; manual issue search',coverage:'Historical magazine volumes; API key required, quota limited.'}],coverage:'Title discovery does not confirm latest issues, editions or download availability.'};}
 async save({expectedRevision,settings}={}){if(this.busy||this.saving||this.google.busy)throw fail(409,'publication_search_busy');if(expectedRevision!==this.record.revision)throw fail(409,'revision_conflict');if(!settings||typeof settings!=='object'||Array.isArray(settings)||Object.entries(settings).some(([key,value])=>key==='googleBooksApiKey'?typeof value!=='string'||value.length>200||value!==''&&!/^[A-Za-z0-9_-]{10,200}$/.test(value):key==='clearGoogleBooksApiKey'?typeof value!=='boolean':!Object.hasOwn(defaults,key)||typeof value!=='boolean')||settings.clearGoogleBooksApiKey&&settings.googleBooksApiKey)throw fail(400,'invalid_publication_discovery_settings');this.saving=true;try{const {googleBooksApiKey,clearGoogleBooksApiKey,...publicSettings}=settings;const record={revision:this.record.revision+1,settings:{...this.record.settings,...publicSettings},googleBooksApiKey:clearGoogleBooksApiKey?'':googleBooksApiKey||this.record.googleBooksApiKey};await this.persist(record);this.record=record;this.cache.clear();this.lastRequest=null;this.google.reset();return this.status();}finally{this.saving=false;}}
 async testGoogleBooks(){if(this.saving||this.busy)throw fail(409,'publication_search_busy');return this.google.test();}
 async googleIssues({query,startIndex=0,force=false}={}){if(this.saving||this.busy)throw fail(409,'publication_search_busy');if(!this.record.settings.enabledGoogleBooks)throw fail(400,'google_books_disabled');return this.google.search({query,startIndex,force});}
 async request(url,format){const response=await this.fetcher(url,{signal:AbortSignal.timeout(12000),redirect:'error',headers:{Accept:format==='json'?'application/json':'text/html'}});if(response.status===429){await response.body?.cancel();throw fail(429,'publication_provider_rate_limited');}if(!response.ok){await response.body?.cancel();throw fail(502,'publication_provider_unavailable');}const text=(await readBoundedResponse(response,2*1024*1024)).toString('utf8');if(format!=='json')return text;try{return JSON.parse(text);}catch{throw fail(502,'publication_provider_invalid');}}
 async search({query,force=false}={}){
  if(!this.metadataCache)return this.searchUncached({query,force});
  const credentialHash=createHash('sha256').update(this.record.googleBooksApiKey).digest('hex');
  const key=JSON.stringify([typeof query==='string'?query.trim().toLowerCase():query,this.record.settings,credentialHash]);
  return this.metadataCache.wrap('publication-discovery',key,()=>this.searchUncached({query,force}),{force,ttlHours:remoteMetadataTtlHours});
 }
 async searchUncached({query,force=false}){
  if(typeof query!=='string'||query.trim().length<2||query.length>100||/[\u0000-\u001f]/.test(query))throw fail(400,'invalid_publication_query');const key=normalized(query);if(key.length<2)throw fail(400,'invalid_publication_query');const cached=this.cache.get(key);if(!this.metadataCache&&!force&&cached&&cached.expiresAt>this.clock())return {...structuredClone(cached.result),cached:true};if(this.busy||this.saving)throw fail(409,'publication_search_busy');if(this.lastRequest!==null&&this.clock()-this.lastRequest<2000)throw Object.assign(fail(429,'publication_search_rate_limited'),{quota:false});this.busy=true;this.lastRequest=this.clock();
  try{
   const errors=[],sources=[],items=[];const pocket=new URL('https://pocketmags.com/search/results');pocket.searchParams.set('term',query.trim());
   if(this.record.settings.enabledPocketmags)try{const loadPocket=async()=>({items:pocketmagsTitles(await this.request(pocket,'html'))});const rows=(this.metadataCache?await this.metadataCache.wrap('pocketmags',key,loadPocket,{force,ttlHours:remoteMetadataTtlHours}):await loadPocket()).items;items.push(...rows);sources.push({name:'Pocketmags',status:'responded',returned:rows.length,recordType:'publication-title'});}catch(error){errors.push({source:'Pocketmags',code:error.code||'publication_provider_unavailable'});}
   // The retailer is fast and provides explicit title records. The volume index is
   // a fallback, not an assertion that every historical volume is in circulation.
   if(this.record.settings.enabledGoogleBooks&&!items.some(item=>normalized(item.title)===key)){try{const result=await this.google.search({query,force});const rows=result.items.map(item=>candidate('Google Books',item.id,item.title,item.sourceUrl,{publisher:item.publisher,language:item.language,coverage:result.coverage}));items.push(...rows);sources.push({name:'Google Books',status:'responded',returned:rows.length,recordType:'magazine-volume-title'});}catch(error){errors.push({source:'Google Books',code:error.code||'publication_provider_unavailable'});}}
   const deduped=new Map(),words=key.split(' ');for(const item of items){const title=normalized(item.title);if(!words.every(word=>title.includes(word)))continue;const identity=title+'|'+normalized(item.publisher)+'|'+item.language;if(!deduped.has(identity))deduped.set(identity,item);}
   const resultLimit=200;const result={query:query.trim(),items:[...deduped.values()].slice(0,resultLimit),sources,errors,partialFailure:errors.length>0,limited:deduped.size>resultLimit,cached:false,checkedAt:new Date(this.clock()).toISOString(),coverage:'External magazine-title discovery, not your local library. No provider guarantees all magazines in circulation. Title matches do not verify editions, latest issues or download availability.'};
   this.cache.set(key,{expiresAt:this.clock()+300000,result});if(this.cache.size>100)this.cache.delete(this.cache.keys().next().value);return structuredClone(result);
  }finally{this.busy=false;}
 }
}



