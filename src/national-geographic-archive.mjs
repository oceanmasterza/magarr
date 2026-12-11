import {readBoundedResponse} from './bounded-response.mjs';
export const nationalGeographicArchiveUrl='https://ebccls.overdrive.com/ebccls-bloomfield/content/media/11844526';
const parentId='5838492',provider='national-geographic-overdrive';
const fail=(code,status=502)=>Object.assign(Error(code),{code,status});
const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function identity(row){return row&&row.title==='National Geographic Magazine'&&row.parentMagazineTitleId===parentId&&row.type?.id==='magazine'&&row.publisher?.name==='National Geographic Society'&&Array.isArray(row.languages)&&row.languages.length===1&&row.languages[0].id==='en';}
export function parseNationalGeographicArchive(data,{page=1,cursor=null,checkedAt=new Date().toISOString()}={}){
 if(!data||!Array.isArray(data.items)||!Number.isInteger(data.totalItems)||data.totalItems<1||data.totalItems>2400)throw fail('natgeo_archive_invalid');
 const total=data.totalItems,totalPages=Math.ceil(total/24),links=data.links;
 if(links?.self?.page!==page||links?.first?.page!==1||links?.last?.page!==totalPages||page<1||page>totalPages||data.items.length!==Math.min(24,total-(page-1)*24)||page<totalPages&&links?.next?.page!==page+1||page===totalPages&&links?.next!=null)throw fail('natgeo_archive_page_gap');
 if(cursor&&cursor.total!==total)throw fail('archive_changed_restart_required',409);
 const seen=new Set();const issues=data.items.map(row=>{
  if(!identity(row)||typeof row.id!=='string'||!/^\d{1,12}$/.test(row.id)||seen.has(row.id))throw fail('natgeo_archive_identity_mismatch');seen.add(row.id);
  const match=/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) 01 (\d{4})$/.exec(row.edition||'');if(!match||Number(match[2])<1888||Number(match[2])>2100)throw fail('natgeo_archive_edition_invalid');
  const month=String(months.indexOf(match[1])+1).padStart(2,'0');return {sourceIssueId:row.id,sourceUrl:'https://ebccls.overdrive.com/media/'+row.id,coverLabel:row.edition,coverDate:match[2]+'-'+month,datePrecision:'month',number:null,kind:'regular',onSaleDate:null,sourceEditionLabel:row.edition};
 });
 return {source:{provider,record:page===1?nationalGeographicArchiveUrl:'https://ebccls.overdrive.com/rest/media/recentIssues/'+parentId+'?pageNumber='+page,retrievedAt:checkedAt},verification:'retailer-supplied-unverified',editionEvidence:{title:'National Geographic Magazine',language:'en',medium:'OverDrive digital magazine',parentSourceId:parentId,market:null},issues,nextCursor:page<totalPages?{sourceUrl:nationalGeographicArchiveUrl,page:page+1,total,parentId}:null,page,pageSize:24,total,totalPages,pageExhausted:page===totalPages,complete:false,coverage:'Licensed library distributor listing for this English digital title only. Day 01 in distributor edition labels is normalized to cover month, not a confirmed release date. Exhausted source inventory does not establish full publication history or regional print edition equivalence.'};
}
export function parseNationalGeographicArchiveHtml(html,options){
 const match=html.match(/window\.OverDrive\.titleCollection\s*=\s*(\{[^\n]+\});/);if(!match)throw fail('natgeo_archive_layout_changed');let title;try{title=JSON.parse(match[1]);}catch{throw fail('natgeo_archive_invalid');}if(!identity(title))throw fail('natgeo_archive_identity_mismatch');return parseNationalGeographicArchive(title.recentIssues,options);
}
export class NationalGeographicArchive{
 constructor({fetcher=fetch,clock=Date.now}={}){Object.assign(this,{fetcher,clock});this.busy=false;this.lastRequest=null;this.retryAt=0;}
 async archivePage({sourceUrl=nationalGeographicArchiveUrl,kind='regular',cursor=null}={}){
  if(sourceUrl!==nationalGeographicArchiveUrl||kind!=='regular')throw fail('archive_source_unsupported',400);
  if(cursor!==null&&(typeof cursor!=='object'||Array.isArray(cursor)||cursor.sourceUrl!==sourceUrl||cursor.parentId!==parentId||!Number.isInteger(cursor.page)||cursor.page<2||cursor.page>100||!Number.isInteger(cursor.total)||cursor.total<1||cursor.total>2400||cursor.page>Math.ceil(cursor.total/24)))throw fail('invalid_archive_cursor',400);
  if(this.busy)throw fail('archive_busy',409);if(this.clock()<this.retryAt)throw Object.assign(fail('metadata_source_rate_limited',429),{quota:true});if(this.lastRequest!==null&&this.clock()-this.lastRequest<2100)throw Object.assign(fail('metadata_source_rate_limited',429),{quota:false});this.busy=true;this.lastRequest=this.clock();
  const page=cursor?.page||1,url=page===1?sourceUrl:'https://ebccls.overdrive.com/rest/media/recentIssues/'+parentId+'?pageNumber='+page;
  try{let response;try{response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:page===1?'text/html':'application/json'}});}catch{throw fail('natgeo_archive_unavailable');}if(!response.ok){if(response.status===429){const delay=Number(response.headers.get('retry-after'));this.retryAt=this.clock()+Math.max(60000,Math.min(3600000,Number.isFinite(delay)?delay*1000:60000));}await response.body?.cancel();throw fail('natgeo_archive_unavailable',response.status===429?429:502);}const text=(await readBoundedResponse(response,2*1024*1024)).toString('utf8'),options={page,cursor,checkedAt:new Date(this.clock()).toISOString()};if(page===1)return parseNationalGeographicArchiveHtml(text,options);let data;try{data=JSON.parse(text);}catch{throw fail('natgeo_archive_invalid');}if(data.statusCode!==200)throw fail('natgeo_archive_unavailable');return parseNationalGeographicArchive(data.body,options);
  }finally{this.busy=false;}
 }
}
