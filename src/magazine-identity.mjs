import {readBoundedResponse} from './bounded-response.mjs';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
const normalize=value=>String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
// Magazine, periodical and serial. A website (Q35127) is not a magazine unless it is also one of these.
const serialClasses=new Set(['Q41298','Q1002697','Q2217301']);
// One search request and one entity request per query; the entity request accepts at most 50 ids.
const searchLimit=40;
export function validIssn(value){if(!/^\d{4}-\d{3}[\dX]$/.test(value||''))return false;const s=value.replace('-','');return [...s].reduce((sum,c,i)=>sum+(c==='X'?10:Number(c))*(8-i),0)%11===0;}
function claims(entity,property){return (entity.claims?.[property]||[]).filter(s=>s.rank!=='deprecated'&&s.mainsnak?.snaktype==='value').map(s=>({value:s.mainsnak.datavalue?.value,rank:s.rank||'normal',qualifiers:structuredClone(s.qualifiers||{}),references:structuredClone(s.references||[]),statementId:s.id||null}));}
export function identityCandidate(entity,search,query){
 if(!entity||!/^Q\d+$/.test(entity.id)||entity.missing!==undefined)return null;
 const types=claims(entity,'P31').map(s=>s.value?.id);if(!types.some(t=>serialClasses.has(t)))return null;
 const title=entity.labels?.en?.value||entity.labels?.mul?.value||search.label||'',aliases=(entity.aliases?.en||[]).map(a=>a.value),words=normalize(query).split(' ');
 // The keyword search stems plurals ("flower" finds "Flowers"); accept the same simple forms here.
 if(![title,...aliases].some(label=>{const tokens=normalize(label).split(' ');return words.every(w=>tokens.includes(w)||tokens.includes(w+'s')||tokens.includes(w+'es'));}))return null;
 const issns=claims(entity,'P236').filter(s=>validIssn(s.value)),issnL=claims(entity,'P7363').filter(s=>validIssn(s.value));
 // Years only: enough to keep a forecast away from a title that had not started or has ended.
 const year=property=>{const years=claims(entity,property).map(s=>/^\+(\d{4})-/.exec(s.value?.time||'')?.[1]).filter(Boolean).map(Number).sort((a,b)=>a-b);return years.length?years[0]:null;};
 return {inceptionYear:year('P571'),endYear:year('P576')??year('P2669')??year('P582'),id:entity.id,title,description:entity.descriptions?.en?.value||search.description||'',aliases,issns,issnL,intervals:claims(entity,'P2896').filter(s=>Number(s.value?.amount)>0&&/^https?:\/\/www\.wikidata\.org\/entity\/Q\d+$/.test(s.value?.unit||'')),languages:claims(entity,'P407'),countries:claims(entity,'P495'),publishers:claims(entity,'P123'),types,source:'Wikidata',sourceUrl:'https://www.wikidata.org/wiki/'+entity.id,revision:entity.lastrevid||null,status:'candidate',latestIssueVerified:false,warnings:['Identity candidate only; review language, market and medium before binding.',...(!issns.length?['No valid active ISSN claim.']:[])]};
}
export class MagazineIdentity{
 constructor({fetcher=fetch,clock=Date.now,sleep=ms=>new Promise(done=>setTimeout(done,ms))}={}){this.fetcher=fetcher;this.clock=clock;this.sleep=sleep;this.cache=new Map();this.busy=false;this.lastRequest=null;this.retryAt=0;this.queued=0;this.tail=Promise.resolve();}
 async request(params,maxBytes=2*1024*1024){const url=new URL('https://www.wikidata.org/w/api.php');url.search=new URLSearchParams({format:'json',...params});let response;try{response=await this.fetcher(url,{signal:AbortSignal.timeout(12000),redirect:'error',headers:{Accept:'application/json','User-Agent':'Magarr/0.1 (magazine metadata; https://magarr.media)'}});}catch{throw fail(502,'identity_provider_unavailable');}if(response.status===429){const delay=Number(response.headers.get('retry-after'));this.retryAt=this.clock()+Math.max(60000,Math.min(3600000,Number.isFinite(delay)?delay*1000:60000));await response.body?.cancel();throw fail(429,'identity_provider_rate_limited');}if(!response.ok){await response.body?.cancel();throw fail(502,'identity_provider_unavailable');}try{const result=JSON.parse((await readBoundedResponse(response,maxBytes)).toString('utf8'));if(result.error)throw Error();return result;}catch{throw fail(502,'identity_provider_invalid');}}
 async search({query}={}){
  if(typeof query!=='string'||query.length>100||/[\u0000-\u001f]/.test(query)||normalize(query).length<2)throw fail(400,'invalid_identity_query');const key=normalize(query),fresh=()=>{const cached=this.cache.get(key);return cached&&cached.expiresAt>this.clock()?{...structuredClone(cached.result),cached:true}:null;},hit=fresh();if(hit)return hit;
  // Searches run one at a time, two seconds apart; a second search waits its turn. A provider cooldown still fails at once.
  if(this.queued>=5)throw Object.assign(fail(429,'identity_search_rate_limited'),{quota:false});this.queued++;this.busy=true;
  const run=this.tail.then(async()=>{const again=fresh();if(again)return again;if(this.clock()<this.retryAt)throw Object.assign(fail(429,'identity_search_rate_limited'),{quota:true});const wait=this.lastRequest===null?0:Math.min(2000,this.lastRequest+2000-this.clock());if(wait>0)await this.sleep(wait);this.lastRequest=this.clock();return this.lookup(query,key);});this.tail=run.catch(()=>{});
  try{return await run;}finally{if(--this.queued===0)this.busy=false;}
 }
 async lookup(query,key){
  // A full-text search limited to serial classes. The entity-name search it replaces returned the ten best
  // matches of any kind, so a plain keyword such as "flower" surfaced plants and films and no magazines.
  const search=await this.request({action:'query',list:'search',srnamespace:'0',srlimit:String(searchLimit),srprop:'',srsearch:key+' haswbstatement:'+[...serialClasses].map(id=>'P31='+id).join('|')});if(!Array.isArray(search.query?.search))throw fail(502,'identity_provider_invalid');const found=search.query.search.filter(s=>/^Q\d+$/.test(s?.title)).slice(0,searchLimit).map(s=>({id:s.title}));let items=[];if(found.length){const data=await this.request({action:'wbgetentities',ids:found.map(s=>s.id).join('|'),props:'labels|aliases|descriptions|claims',languages:'en|mul'},8*1024*1024);if(!data.entities||typeof data.entities!=='object')throw fail(502,'identity_provider_invalid');items=found.map(s=>identityCandidate(data.entities[s.id],s,query)).filter(Boolean);}const result={items,query:query.trim(),cached:false,checkedAt:new Date(this.clock()).toISOString(),warnings:items.length>1?['Several serial identities match; select the intended publication and edition.']:[],coverage:'Bounded Wikidata identity candidates; no issue catalogue or latest-issue guarantee.',rejectedCount:found.length-items.length};this.cache.set(key,{result,expiresAt:this.clock()+300000});if(this.cache.size>100)this.cache.delete(this.cache.keys().next().value);return structuredClone(result);
 }
}
