import {pocketmagsData} from './pocketmags-data.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
import {sourceCoverUrl} from './source-covers.mjs';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
const clean=(v,n=200)=>typeof v==='string'?v.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,n):'';
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
const id=v=>Number.isSafeInteger(v)&&v>0?v:null;
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:null;
export function pocketmagsTitleUrl(input){
 let u;try{u=new URL(input);}catch{throw fail(400,'invalid_publication_source_url');}
 if(u.protocol!=='https:'||u.hostname!=='pocketmags.com'||u.port||u.username||u.password||u.search||u.hash||!/^\/(?:[a-z]{2}\/)?[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(u.pathname))throw fail(400,'invalid_publication_source_url');
 u.pathname=u.pathname.replace(/\/$/,'');return u;
}
export function parsePocketmagsIssuePreview(html,sourceUrl,checkedAt=new Date().toISOString()){
 const url=pocketmagsTitleUrl(sourceUrl),slug=url.pathname.split('/').at(-1),{data,ref}=pocketmagsData(html);
 const page=data.find(v=>v&&typeof v==='object'&&!Array.isArray(v)&&ref(v.route)==='title'&&v.title!==undefined&&v.issue!==undefined);
 if(!page)throw fail(502,'publication_provider_layout_changed');
 const title=obj(ref(page.title)),sourceTitleId=id(ref(title.id));
 if(ref(title.slug)!==slug||!sourceTitleId||!clean(ref(title.name)))throw fail(502,'publication_provider_identity_mismatch');
 const decodeIssue=value=>{
  const row=obj(value);if(ref(row.kind)!=='issue'||id(ref(row.titleId))!==sourceTitleId||!id(ref(row.issueId))||!clean(ref(row.issueName)))return null;
  let href;try{href=new URL(ref(row.href),'https://pocketmags.com');}catch{return null;}
  if(href.origin!=='https://pocketmags.com'||href.username||href.password||href.search||href.hash||!new RegExp('^/(?:[a-z]{2}/)?'+slug+'(?:/[a-z0-9-]+)?/?$').test(href.pathname))return null;
  let imageUrl=null;try{imageUrl=sourceCoverUrl(ref(obj(ref(row.image)).src));}catch{}
  return {sourceIssueId:ref(row.issueId),coverLabel:clean(ref(row.issueName)),issueNumber:null,onSaleDate:date(ref(row.onSaleDate)),publisherReleaseDate:null,sourceUrl:href.href,imageUrl,isSpecial:typeof ref(row.isSpecial)==='boolean'?ref(row.isSpecial):null};
 };
 const cover=obj(ref(obj(ref(page.issue)).cover)),latestIssue=decodeIssue(cover);
 if(!latestIssue||ref(cover.isLatest)!==true||latestIssue.sourceIssueId!==ref(title.latestIssueId))throw fail(502,'publication_provider_latest_unconfirmed');
 const rails=obj(ref(page.rails)),rail=name=>{const section=obj(ref(rails[name])),refs=ref(section.covers),items=Array.isArray(refs)?refs.slice(0,200).map(i=>decodeIssue(ref(i))).filter(Boolean):[];const raw=ref(section.total),total=Number.isSafeInteger(raw)&&raw>=0?raw:null;return {items,total,complete:total!==null&&items.length===total};};
 const next=obj(ref(title.nextIssue)),publisher=obj(ref(title.publisher));
 return {source:'Pocketmags',sourceUrl:url.href,checkedAt,verification:'retailer-supplied-unverified',requiresReview:true,automaticMonitoring:false,
  publication:{title:clean(ref(title.name)),sourceTitleId,publisher:clean(ref(publisher.name)),language:clean(ref(title.languageCode),20),storefrontRegion:clean(ref(page.region),10),edition:null,issuesPerYear:id(ref(title.issuesPerYear)),retailerClosed:typeof ref(title.closed)==='boolean'?ref(title.closed):null},
  latestIssue:{...latestIssue,latestAtSource:true},nextIssue:ref(next.status)==='scheduled'&&date(ref(next.date))?{estimatedOnSaleDate:date(ref(next.date)),sourceStatus:'scheduled'}:null,
  backIssues:rail('backIssues'),specialIssues:rail('specialIssues'),
  coverage:'Retailer current-issue evidence, not publisher-verified metadata. Storefront region does not establish an edition. On-sale dates may differ between retailers. Back issues may be incomplete; scheduled dates are estimates. Source IDs are not issue numbers.'};
}
export class PublicationIssues{
 constructor({fetcher=fetch,clock=Date.now}={}){Object.assign(this,{fetcher,clock});this.cache=new Map();this.busy=false;this.lastRequest=null;}
 async archivePage({sourceUrl,kind='regular',cursor=null}={}){
  const title=pocketmagsTitleUrl(sourceUrl),page=cursor?.page??1;
  if(!['regular','special'].includes(kind)||!Number.isInteger(page)||page<1||page>250||cursor&&(cursor.sourceUrl!==title.href||cursor.kind!==kind||!Number.isInteger(cursor.total)||cursor.total<0||cursor.total>12000||!Number.isInteger(cursor.titleId)||cursor.titleId<1||cursor.pageSize!==48))throw fail(400,'invalid_archive_cursor');
  const url=new URL(title.href+'/'+(kind==='regular'?'issues':'specialissues'));if(page>1)url.searchParams.set('p',String(page));
  if(this.busy)throw fail(409,'publication_issue_preview_busy');if(this.lastRequest!==null&&this.clock()-this.lastRequest<2000)throw Object.assign(fail(429,'publication_issue_preview_rate_limited'),{quota:false});this.busy=true;this.lastRequest=this.clock();
  try{const response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'text/html'}});if(!response.ok){await response.body?.cancel();throw fail(response.status===429?429:502,'publication_issue_provider_unavailable');}const html=(await readBoundedResponse(response,2*1024*1024)).toString('utf8');return parsePocketmagsArchivePage(html,{sourceUrl:title.href,kind,page,cursor,checkedAt:new Date(this.clock()).toISOString()});}finally{this.busy=false;}
 }
 async preview({sourceUrl}={}){
  const url=pocketmagsTitleUrl(sourceUrl),key=url.href,cached=this.cache.get(key);
  if(cached&&cached.expires>this.clock())return {...structuredClone(cached.result),cached:true};
  if(this.busy)throw fail(409,'publication_issue_preview_busy');
  if(this.lastRequest!==null&&this.clock()-this.lastRequest<2000)throw Object.assign(fail(429,'publication_issue_preview_rate_limited'),{quota:false});
  this.busy=true;this.lastRequest=this.clock();
  try{const response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'text/html'}});
   if(!response.ok){await response.body?.cancel();throw fail(response.status===429?429:502,'publication_issue_provider_unavailable');}
   const html=(await readBoundedResponse(response,2*1024*1024)).toString('utf8');
   const result={...parsePocketmagsIssuePreview(html,key,new Date(this.clock()).toISOString()),cached:false};
   this.cache.set(key,{expires:this.clock()+300000,result});if(this.cache.size>100)this.cache.delete(this.cache.keys().next().value);return structuredClone(result);
  }finally{this.busy=false;}
 }
}
export function parsePocketmagsArchivePage(html,{sourceUrl,kind='regular',page=1,cursor=null,checkedAt=new Date().toISOString()}={}){
 const titleUrl=pocketmagsTitleUrl(sourceUrl),slug=titleUrl.pathname.split('/').at(-1),{data,ref}=pocketmagsData(html),listing=data.find(v=>v&&typeof v==='object'&&ref(v.kind)===(kind==='regular'?'title-issues':'title-specials'));
 if(!listing)throw fail(502,'archive_layout_changed');const title=obj(ref(listing.title)),paging=obj(ref(listing.paging)),sourceTitleId=id(ref(title.id)),total=ref(paging.total),pageSize=ref(paging.pageSize),totalPages=ref(paging.totalPages),actualPage=ref(paging.page),canonical=ref(listing.canonicalPath);
 if(ref(title.slug)!==slug||!sourceTitleId||canonical!==titleUrl.pathname+'/'+(kind==='regular'?'issues':'specialissues'))throw fail(502,'archive_identity_mismatch');
 if(actualPage!==page||pageSize!==48||!Number.isInteger(total)||total<0||total>12000||!Number.isInteger(totalPages)||totalPages!==Math.max(1,Math.ceil(total/pageSize))||page>totalPages)throw fail(502,'archive_paging_invalid');
 if(cursor&&(cursor.total!==total||cursor.titleId!==sourceTitleId||cursor.pageSize!==pageSize))throw fail(409,'archive_changed_restart_required');
 const refs=ref(listing.covers);if(!Array.isArray(refs)||refs.length!==Math.min(pageSize,Math.max(0,total-(page-1)*pageSize)))throw fail(502,'archive_page_gap');
 const seen=new Set(),items=refs.map(index=>{const row=obj(ref(index)),sourceIssueId=id(ref(row.issueId)),coverLabel=clean(ref(row.issueName));if(ref(row.kind)!=='issue'||ref(row.titleId)!==sourceTitleId||!sourceIssueId||!coverLabel||seen.has(sourceIssueId))throw fail(502,'archive_issue_invalid');seen.add(sourceIssueId);let url;try{url=new URL(ref(row.href),titleUrl);}catch{throw fail(502,'archive_issue_invalid');}if(url.origin!==titleUrl.origin||url.username||url.password||url.search||url.hash||!new RegExp('^/(?:[a-z]{2}/)?'+slug+'(?:/[a-z0-9-]+)?/?$').test(url.pathname))throw fail(502,'archive_issue_invalid');return {sourceIssueId:String(sourceIssueId),sourceUrl:url.href,coverLabel,number:null,coverDate:null,datePrecision:'unknown',kind:kind==='special'?'special':'regular',onSaleDate:date(ref(row.onSaleDate))};});
 const nextCursor=page<totalPages?{sourceUrl:titleUrl.href,kind,page:page+1,total,titleId:sourceTitleId,pageSize}:null;
 return {source:{provider:'pocketmags',record:titleUrl.href+'/'+(kind==='regular'?'issues':'specialissues')+(page>1?'?p='+page:''),retrievedAt:checkedAt},verification:'retailer-supplied-unverified',issues:items,nextCursor,page,pageSize,total,totalPages,pageExhausted:nextCursor===null,complete:false,coverage:'One retailer archive page. Completion requires contiguous pages and unique IDs matching the source total; even an exhausted retailer listing is not a complete publication history.'};
}
