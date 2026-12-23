import {validIssn} from './magazine-identity.mjs';
import {readBoundedResponse} from './bounded-response.mjs';

const normalize=s=>s.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/['’]/g,'').replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/^the /,'');
const base=s=>normalize(s.replace(/ (?:UK|USA|International(?: Edition)?|Asia Edition)$/i,'').replace(/ \(magazine\)$/i,'').replace(/ Magazine$/i,''));
export function comparable(title,candidate){
 const a=base(title),b=base(candidate);
 return Boolean(a&&a===b);
}
export function references(title,results){
 const rows=[];
 for(const x of results){
  if(!comparable(title,x.title)||/\b(?:newspaper|daily paper|publishing company)\b/i.test(x.description||''))continue;
  const ids=[...new Set(x.ids.filter(id=>validIssn(id)&&id!=='0000-0000'))];
  if(ids.length)rows.push({title:x.title,ids,url:x.url,source:x.source,editionWarning:normalize(title)!==normalize(x.title.replace(/ \(magazine\)$/i,''))});
 }
 return rows;
}
export function magazinePages(query){
 const title=query.replace(/ (?:UK|USA|International(?: Edition)?|Asia Edition)$/i,'');
 return [...new Set([query,title,title.replace(/ Magazine$/i,'')+' (magazine)'])];
}
export function extractMagazinePages(query){
 const rows=[];
 for(const page of query.pages||[]){
  const src=page.revisions?.[0]?.slots?.main?.content||'';
  if(page.ns!==0||!Number.isSafeInteger(page.pageid)||!/\{\{\s*infobox[ _]+(?:magazine|periodical|journal)\b/i.test(src))continue;
  const ids=[...src.matchAll(/\|\s*(?:e?issn|issn\d)\s*=\s*(\d{4}-\d{3}[\dX])\b/ig)].map(m=>m[1].toUpperCase());
  rows.push({title:page.title,ids,url:'https://en.wikipedia.org/?curid='+page.pageid,source:'Wikipedia'});
 }
 return rows;
}
export class SerialLookup{
 constructor(identity,fetcher=fetch){this.identity=identity;this.fetcher=fetcher;this.cache=new Map();this.next=0;}
 async search(title){
  if(typeof title!=='string'||title.length>100||!base(title)||/[\\/:|\x00-\x1f]/.test(title))throw Object.assign(Error('Invalid magazine title'),{status:400});
  const cached=this.cache.get(title);
  if(cached&&cached.expires>Date.now())return cached.result;
  if(Date.now()<this.next)throw Object.assign(Error('Wait before another search'),{status:429});
  this.next=Date.now()+2500;
  const url=new URL('https://en.wikipedia.org/w/api.php');
  url.search=new URLSearchParams({action:'query',titles:magazinePages(title).join('|'),redirects:1,prop:'revisions',rvprop:'content',rvslots:'main',rvsection:'0',format:'json',formatversion:2});
  const wiki=async()=>{
   const r=await this.fetcher(url,{headers:{'User-Agent':'Magarr/0.1 (https://magarr.media)'},signal:AbortSignal.timeout(12000),redirect:'error'});
   if(!r.ok){if(r.status===429)this.next=Date.now()+Math.max(60000,(Number(r.headers.get('retry-after'))||60)*1000);await r.body?.cancel();throw Error('Wikipedia unavailable');}
   const data=JSON.parse((await readBoundedResponse(r,512*1024)).toString());
   return extractMagazinePages(data.query);
  };
  const wikidata=async()=>{
   const data=await this.identity.search({query:title.replace(/ (USA|UK|Asia Edition|International Edition|International)$/i,'').replace(/ Magazine$/i,'')});
   return data.items.map(x=>({title:x.title,description:x.description,ids:x.issns.map(c=>c.value),url:x.sourceUrl,source:'Wikidata'}));
  };
  const results=await Promise.allSettled([wiki(),wikidata()]);
  const result={items:references(title,results.flatMap(r=>r.value||[])),unavailable:['Wikipedia','Wikidata'].filter((_,i)=>results[i].status==='rejected')};
  if(!result.unavailable.length)this.cache.set(title,{expires:Date.now()+86400000,result});
  if(this.cache.size>300)this.cache.delete(this.cache.keys().next().value);
  return result;
 }
}
